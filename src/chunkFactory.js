import * as THREE from 'three';
import {
  generateTower,
  generateSkybridge,
  mergeCityGroup,
  cityMaterials,
} from './city.js';

// ---------------------------------------------------------------------------
// Seeded RNG — mulberry32. Deterministic city layouts on every reload.
// ---------------------------------------------------------------------------
export function mulberry32(seed) {
  let state = seed >>> 0;

  return function rng() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const CITY_SEED = 20261209;

// Warm white / electric teal / soft violet.
export const NEON_COLORS = [0xfff2e0, 0x2ee6d6, 0x9b7bff];

export const ARCHETYPES = ['slab', 'setback', 'twin', 'spire'];

export const TOWER_SIDES = [4, 6, 8, 12];
export const TOWER_PROFILES = ['straight', 'tapered', 'stacked'];

// Largest tower footprint half-depth in makeTowerParams (depth max 20).
const MAX_TOWER_HALF_DEPTH = 10;

// Tower positions inside a district. The road is 6 wide, so towers sit beyond
// x = ±5.5 and lean their centre further out with their own width.
// |z| + MAX_TOWER_HALF_DEPTH stays at 52, so DISTRICT_CONTENT_HALF_LENGTH (and
// therefore the recycle line) is unchanged by any generated footprint.
export const TOWER_SLOTS = [
  { side: -1, z: -10 },
  { side: 1, z: -28 },
  { side: -1, z: -42 },
];

export const DISTRICT_CONTENT_HALF_LENGTH =
  Math.max(...TOWER_SLOTS.map((slot) => Math.abs(slot.z))) +
  MAX_TOWER_HALF_DEPTH; // 52

export const CHUNK_VARIANT_COUNT = 8;

/**
 * Sides for one tower. A box (4 sides) and a cylinder (>4 sides) should sit
 * next to each other, so a tower usually switches family from its neighbour.
 */
function pickSides(rng, previousSides) {
  if (previousSides !== undefined && rng() < 0.75) {
    const opposite = TOWER_SIDES.filter(
      (sides) => (sides === 4) !== (previousSides === 4)
    );
    return opposite[Math.floor(rng() * opposite.length)];
  }
  return TOWER_SIDES[Math.floor(rng() * TOWER_SIDES.length)];
}

/**
 * One tower's randomised parameters, all ranges inclusive of the drawn value.
 * `sides` and `profile` are drawn per tower, so one district mixes boxes and
 * cylinders. `neonColor` comes from the district so the palette still reads as
 * one design.
 */
export function makeTowerParams(rng, style) {
  return {
    sides: pickSides(rng, style.previousSides),
    profile: TOWER_PROFILES[Math.floor(rng() * TOWER_PROFILES.length)],
    height: 20 + rng() * 100, // 20–120
    width: 8 + rng() * 12, // 8–20
    depth: 8 + rng() * 12, // 8–20
    setback: rng() < 0.35,
    archetype: ARCHETYPES[Math.floor(rng() * ARCHETYPES.length)],
    neonColor: style.neonColor,
  };
}

// Translate an archetype into a group of towers. Everything is made of the
// same generateTower parts, so the three shared materials still cover the city.
function buildArchetype(params, rng) {
  const { height, width, depth, sides, profile, archetype, setback, neonColor } =
    params;
  const group = new THREE.Group();

  if (archetype === 'twin') {
    const shaftWidth = Math.max(width * 0.5 - 1, 3.5);
    const heights = [height, height * (0.7 + rng() * 0.25)];

    heights.forEach((shaftHeight, index) => {
      const tower = generateTower({
        height: shaftHeight,
        width: shaftWidth,
        depth,
        sides,
        profile,
        neonColor,
      });
      tower.position.x = (index === 0 ? -1 : 1) * shaftWidth * 0.62;
      group.add(tower);
    });

    return group;
  }

  if (archetype === 'spire') {
    const shaftHeight = height * 0.78;
    const shaft = generateTower({
      height: shaftHeight,
      width: width * 0.5,
      depth: depth * 0.5,
      sides,
      profile,
      neonColor,
    });

    const tip = generateTower({
      height: height - shaftHeight,
      width: width * 0.22,
      depth: depth * 0.22,
      sides,
      profile,
      neonColor,
    });
    tip.position.y = shaftHeight;

    group.add(shaft, tip);
    return group;
  }

  // 'slab' and 'setback' are stacks of shrinking boxes.
  const tierCount =
    archetype === 'setback' ? (setback ? 3 : 2) : setback ? 2 : 1;
  const shares =
    tierCount === 1 ? [1] : tierCount === 2 ? [0.68, 0.32] : [0.55, 0.28, 0.17];

  let base = 0;
  let tierWidth = width;
  let tierDepth = depth;

  for (const share of shares) {
    const tierHeight = height * share;
    const tower = generateTower({
      height: tierHeight,
      width: tierWidth,
      depth: tierDepth,
      sides,
      profile,
      neonColor,
    });
    tower.position.y = base;
    group.add(tower);

    base += tierHeight;
    tierWidth *= 0.72;
    tierDepth *= 0.72;
  }

  return group;
}

// One district: a road slab, 2–3 towers and a skybridge, merged to three draws.
// `neonColor` is shared by the district; sides and profile are per tower.
function buildDistrict(rng, roadGeometry, neonColor) {
  const district = new THREE.Group();

  const road = new THREE.Mesh(roadGeometry, cityMaterials.body);
  road.position.set(0, -0.1, 0);
  district.add(road);

  const towerCount = 2 + (rng() < 0.5 ? 0 : 1);

  let previousSides;

  for (let i = 0; i < towerCount; i++) {
    const slot = TOWER_SLOTS[i];
    const params = makeTowerParams(rng, { previousSides, neonColor });
    previousSides = params.sides;
    const tower = buildArchetype(params, rng);

    tower.position.set(
      slot.side * (5.5 + params.width / 2),
      0,
      slot.z
    );
    district.add(tower);
  }

  const skybridge = generateSkybridge({
    span: 18 + rng() * 10,
    height: 12 + rng() * 10,
  });
  skybridge.position.z = -30;
  district.add(skybridge);

  return mergeCityGroup(district);
}

/**
 * Pre-build exactly 8 district variants. Called once at startup; the pool only
 * ever re-parents these groups afterwards.
 */
export function createChunkVariants({ chunkLength = 60, rng = mulberry32(CITY_SEED) } = {}) {
  const roadGeometry = new THREE.BoxGeometry(6, 0.2, chunkLength);
  // The body's baked floor atlas is a tower-facade texture; a zeroed UV keeps
  // the road on the atlas' black border.
  const roadUV = roadGeometry.attributes.uv;
  for (let i = 0; i < roadUV.count; i++) roadUV.setXY(i, 0, 0);

  const variants = [];

  for (let i = 0; i < CHUNK_VARIANT_COUNT; i++) {
    // Sides and profile vary per tower inside a district; the palette colour
    // still belongs to the district, so the 8 variants stay distinct.
    const neonColor = NEON_COLORS[i % NEON_COLORS.length];
    variants.push(buildDistrict(rng, roadGeometry, neonColor));
  }

  return variants;
}

/** Fisher–Yates copy, so the pool cycles variants in a shuffled order. */
export function shuffled(list, rng) {
  const copy = [...list];

  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }

  return copy;
}
