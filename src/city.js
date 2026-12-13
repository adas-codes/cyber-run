import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------------------
// Shared materials — exactly three for every city mesh (towers, bridges, road).
// ---------------------------------------------------------------------------

// One atlas tile = one floor of facade, shared by two textures on the same
// UVs: an albedo that darkens the slab edge, and a glow map that lights the
// window band between slabs. Emissive can only add light, so the shadow has to
// live in the albedo. Rows 0–2 stay white (albedo) and black (glow): the road
// uses zeroed UVs and samples that corner, so it stays unshadowed.
const ATLAS_WIDTH = 16;
const ATLAS_HEIGHT = 32;

function makeFloorTexture(draw) {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_WIDTH;
  canvas.height = ATLAS_HEIGHT;
  draw(canvas.getContext('2d'));

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Slab shadow at the floor line: a hard dark band plus a short falloff below it.
const floorAlbedo = makeFloorTexture((ctx) => {
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, ATLAS_WIDTH, ATLAS_HEIGHT);

  ctx.fillStyle = 'rgba(10, 14, 20, 0.9)';
  ctx.fillRect(0, 3, ATLAS_WIDTH, 3);

  const falloff = ctx.createLinearGradient(0, 6, 0, 13);
  falloff.addColorStop(0, 'rgba(10, 14, 20, 0.42)');
  falloff.addColorStop(1, 'rgba(10, 14, 20, 0)');
  ctx.fillStyle = falloff;
  ctx.fillRect(0, 6, ATLAS_WIDTH, 7);
});

// Window glow band, kept clear of the shadow rows so the slab edge stays dark.
const floorGlow = makeFloorTexture((ctx) => {
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, ATLAS_WIDTH, ATLAS_HEIGHT);

  const band = ctx.createLinearGradient(0, 14, 0, 30);
  band.addColorStop(0, 'rgba(150, 210, 220, 0.06)');
  band.addColorStop(0.5, 'rgba(205, 235, 245, 0.26)');
  band.addColorStop(1, 'rgba(150, 210, 220, 0.06)');
  ctx.fillStyle = band;
  ctx.fillRect(2, 14, 12, 16);
});

// Structural body: warm-white glass/metal with a dark line at every floor.
const bodyMaterial = new THREE.MeshStandardMaterial({
  color: 0xf4efe4,
  roughness: 0.42,
  metalness: 0.1,
  map: floorAlbedo,
  emissive: 0xffffff,
  emissiveMap: floorGlow,
  emissiveIntensity: 0.8,
});

// Neon strips: unlit vertex-colored material so each tower can carry its own
// neonColor while still sharing one material (per-tower tint lives in geometry
// color attributes). toneMapped:false keeps the glow saturated for bloom.
const neonMaterial = new THREE.MeshBasicMaterial({
  vertexColors: true,
  toneMapped: false,
});

// Window quads: unlit material, tinted per instance via instance colors.
const windowMaterial = new THREE.MeshBasicMaterial({
  color: 0xffffff,
  toneMapped: false,
});

export const cityMaterials = {
  body: bodyMaterial,
  neon: neonMaterial,
  window: windowMaterial,
};

// ---------------------------------------------------------------------------
// Procedural helpers
// ---------------------------------------------------------------------------

const BEVEL = 0.12;

// One quad geometry shared by every instance of every window layer.
const WINDOW_GEOMETRY = new THREE.PlaneGeometry(0.34, 0.46);

const NEON_PALETTE = [0x2ee6d6, 0x9b7bff, 0xffd9a0];
const WINDOW_COLORS = [0xfff4dc, 0x9ff7ea, 0xc7b6ff];

// Deterministic RNG so the city looks identical on every reload.
let rngState = 20261209;

function rand() {
  rngState = (rngState * 1664525 + 1013904223) >>> 0;
  return rngState / 4294967296;
}

function pick(list) {
  return list[Math.floor(rand() * list.length)];
}

// Bake a flat vertex color into a geometry so it can use the shared
// vertex-colored neon material.
function paint(geometry, color) {
  const c = new THREE.Color(color);
  const count = geometry.attributes.position.count;
  const colors = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

// Per-tower UV repeat, baked into the geometry so the shared body material can
// show a different floor count on every tower: `floors` rows up the facade.
function bakeRoundUV(geometry, floors, tiles) {
  const uv = geometry.attributes.uv;

  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * tiles, uv.getY(i) * floors);
  }

  uv.needsUpdate = true;
  return geometry;
}

// Extrude UVs run along the wall height, so the box rebuilds them from position:
// u wraps the footprint, v counts floors from the base.
function bakeBoxUV(geometry, floors, height) {
  const position = geometry.attributes.position;
  const uv = geometry.attributes.uv;

  for (let i = 0; i < position.count; i++) {
    uv.setXY(
      i,
      (position.getX(i) + position.getZ(i)) * 0.25,
      (position.getY(i) / height) * floors
    );
  }

  uv.needsUpdate = true;
  return geometry;
}

// A box with chamfered ("beveled") edges, built by extruding a rectangle.
// Bottom sits at y = 0, centered on x/z.
function beveledBody(width, height, depth, bevel = BEVEL) {
  const halfWidth = width / 2;
  const halfHeight = height / 2;

  const shape = new THREE.Shape();
  shape.moveTo(-halfWidth, -halfHeight);
  shape.lineTo(halfWidth, -halfHeight);
  shape.lineTo(halfWidth, halfHeight);
  shape.lineTo(-halfWidth, halfHeight);
  shape.closePath();

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(depth - bevel * 2, 0.2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 1,
    steps: 1,
  });

  geometry.computeBoundingBox();
  const bb = geometry.boundingBox;
  geometry.translate(
    -(bb.min.x + bb.max.x) / 2,
    -bb.min.y,
    -(bb.min.z + bb.max.z) / 2
  );

  return geometry;
}

// Build a window layer: one InstancedMesh of small quads on all four faces.
function createWindowLayer(quads) {
  if (quads.length === 0) return null;

  const mesh = new THREE.InstancedMesh(
    WINDOW_GEOMETRY,
    windowMaterial,
    quads.length
  );

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  quads.forEach((quad, index) => {
    dummy.position.set(quad.x, quad.y, quad.z);
    dummy.rotation.set(0, quad.rotationY, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);

    color.set(quad.color).multiplyScalar(quad.brightness);
    mesh.setColorAt(index, color);
  });

  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  return mesh;
}

function nonIndexed(geometry) {
  // mergeGeometries needs one consistent layout; extrude output is already
  // non-indexed, so only convert when there is an index buffer to drop.
  return geometry.index ? geometry.toNonIndexed() : geometry;
}

/**
 * Collapse a generated city group into three draw calls: merged body material,
 * merged vertex-coloured neon, and one InstancedMesh of window quads. All the
 * merging happens once at setup — the render loop only ever sees the result.
 */
export function mergeCityGroup(source) {
  source.updateMatrixWorld(true);

  const bodyParts = [];
  const neonParts = [];
  const windowMatrices = [];
  const windowColors = [];
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();

  source.traverse((node) => {
    if (!node.isMesh) return;

    if (node.isInstancedMesh) {
      for (let i = 0; i < node.count; i++) {
        node.getMatrixAt(i, matrix);
        windowMatrices.push(
          matrix.clone().premultiply(node.matrixWorld)
        );

        if (node.instanceColor) {
          color.fromBufferAttribute(node.instanceColor, i);
        } else {
          color.set(0xffffff);
        }
        windowColors.push(color.clone());
      }
      return;
    }

    const geometry = nonIndexed(node.geometry).clone();
    geometry.applyMatrix4(node.matrixWorld);

    if (node.material === bodyMaterial) {
      bodyParts.push(geometry);
    } else if (node.material === neonMaterial) {
      neonParts.push(geometry);
    }
  });

  const group = new THREE.Group();

  if (bodyParts.length > 0) {
    group.add(new THREE.Mesh(mergeGeometries(bodyParts, false), bodyMaterial));
  }

  if (neonParts.length > 0) {
    group.add(new THREE.Mesh(mergeGeometries(neonParts, false), neonMaterial));
  }

  if (windowMatrices.length > 0) {
    const windows = new THREE.InstancedMesh(
      WINDOW_GEOMETRY,
      windowMaterial,
      windowMatrices.length
    );

    windowMatrices.forEach((windowMatrix, index) => {
      windows.setMatrixAt(index, windowMatrix);
      windows.setColorAt(index, windowColors[index]);
    });

    windows.instanceMatrix.needsUpdate = true;
    if (windows.instanceColor) windows.instanceColor.needsUpdate = true;

    group.add(windows);
  }

  return group;
}

function boxWindowQuads(width, height, depth, accentColor) {
  const quads = [];
  const columnGap = 1.0;
  const rowGap = 1.15;

  const addFace = (span, faceAxis, sign) => {
    const cols = Math.max(1, Math.floor((span - 1.4) / columnGap));
    const rows = Math.max(0, Math.floor((height - 4) / rowGap));

    for (let row = 0; row < rows; row++) {
      const y = 2 + row * rowGap;

      for (let col = 0; col < cols; col++) {
        // Leave some windows dark for variation.
        if (rand() < 0.22) continue;

        const offset = (col - (cols - 1) / 2) * columnGap;
        let x = 0;
        let z = 0;
        let rotationY = 0;

        if (faceAxis === 'z') {
          x = offset;
          z = sign * (depth / 2 + 0.04);
          rotationY = sign > 0 ? 0 : Math.PI;
        } else {
          z = offset;
          x = sign * (width / 2 + 0.04);
          rotationY = sign > 0 ? Math.PI / 2 : -Math.PI / 2;
        }

        let color = pick(WINDOW_COLORS);
        if (accentColor !== undefined && rand() < 0.2) color = accentColor;

        quads.push({
          x,
          y,
          z,
          rotationY,
          color,
          brightness: 0.45 + rand() * 0.55,
        });
      }
    }
  };

  addFace(width, 'z', 1);
  addFace(width, 'z', -1);
  addFace(depth, 'x', -1);
  addFace(depth, 'x', 1);

  return quads;
}

// Window quads on a faceted cylinder: one grid per facet, each quad turned to
// face outward. `radiusAt(y)` follows the taper and the stacked step.
function roundWindowQuads(sides, radiusAt, height, accentColor) {
  const quads = [];
  const rowGap = 1.15;
  const facet = (Math.PI * 2) / sides;
  const rows = Math.max(0, Math.floor((height - 4) / rowGap));

  for (let row = 0; row < rows; row++) {
    const y = 2 + row * rowGap;
    const radius = radiusAt(y);
    const facetWidth = 2 * radius * Math.sin(facet / 2);
    const cols = Math.max(1, Math.floor((facetWidth - 0.4) / 1.0));
    const apothem = radius * Math.cos(facet / 2) + 0.05;

    for (let side = 0; side < sides; side++) {
      const center = (side + 0.5) * facet;

      for (let col = 0; col < cols; col++) {
        // Leave some windows dark for variation.
        if (rand() < 0.22) continue;

        const offset = (col - (cols - 1) / 2) * (facetWidth / cols);
        const angle = center + offset / Math.max(apothem, 0.5);

        let color = pick(WINDOW_COLORS);
        if (accentColor !== undefined && rand() < 0.2) color = accentColor;

        quads.push({
          x: Math.sin(angle) * apothem,
          y,
          z: Math.cos(angle) * apothem,
          rotationY: angle,
          color,
          brightness: 0.45 + rand() * 0.55,
        });
      }
    }
  }

  return quads;
}

// ---------------------------------------------------------------------------
// Public generators
// ---------------------------------------------------------------------------

/**
 * A tower body with neon accents and an instanced window layer. `sides === 4`
 * is the beveled box; any other side count is a faceted cylinder.
 */
export function generateTower({
  height = 24,
  width = 7,
  depth = 7,
  sides = 4,
  profile = 'straight',
  neonColor,
} = {}) {
  const group = new THREE.Group();
  const glow = neonColor ?? pick(NEON_PALETTE);
  const round = sides > 4;

  const baseRadius = width / 2;
  const stepHeight = height * 0.55;
  // Derive the baked floor-row count from height so every tower gets rows of
  // the same real-world spacing.
  const floors = Math.max(1, Math.floor(height / 4));

  // Taper and the 0.85 step only exist on cylinder bodies.
  const radiusAt = round
    ? (y) => {
        if (profile === 'tapered') {
          return baseRadius * (1 - 0.3 * Math.min(y / height, 1));
        }
        if (profile === 'stacked' && y >= stepHeight) {
          return baseRadius * 0.85;
        }
        return baseRadius;
      }
    : null;

  if (!round) {
    const body = bakeBoxUV(beveledBody(width, height, depth), floors, height);
    group.add(new THREE.Mesh(body, bodyMaterial));
  } else {
    const heightSegments = Math.min(6, Math.max(1, Math.round(height / 20)));

    const addCylinder = (radius, segmentHeight, baseY) => {
      // UV repeat X stays proportional to the facet count (4 sides = 1 tile).
      const geometry = bakeRoundUV(
        new THREE.CylinderGeometry(
          radius,
          radius,
          segmentHeight,
          sides,
          heightSegments,
          false,
          0,
          Math.PI * 2
        ),
        (floors * segmentHeight) / height,
        sides / 4
      );
      geometry.translate(0, baseY + segmentHeight / 2, 0);
      group.add(new THREE.Mesh(geometry, bodyMaterial));
    };

    if (profile === 'stacked') {
      addCylinder(baseRadius, stepHeight, 0);
      addCylinder(baseRadius * 0.85, height - stepHeight, stepHeight);
    } else if (profile === 'tapered') {
      const geometry = bakeRoundUV(
        new THREE.CylinderGeometry(
          baseRadius * 0.7,
          baseRadius,
          height,
          sides,
          heightSegments,
          false,
          0,
          Math.PI * 2
        ),
        floors,
        sides / 4
      );
      geometry.translate(0, height / 2, 0);
      group.add(new THREE.Mesh(geometry, bodyMaterial));
    } else {
      addCylinder(baseRadius, height, 0);
    }
  }

  if (!round) {
    // Inset neon strips, one per face, sharing a single painted geometry.
    const stripGeometry = paint(
      new THREE.BoxGeometry(0.26, height * 0.72, 0.12),
      glow
    );

    const stripPlacements = [
      { x: 0, z: depth / 2 - 0.02, rotationY: 0 },
      { x: 0, z: -depth / 2 + 0.02, rotationY: Math.PI },
      { x: width / 2 - 0.02, z: 0, rotationY: Math.PI / 2 },
      { x: -width / 2 + 0.02, z: 0, rotationY: -Math.PI / 2 },
    ];

    for (const placement of stripPlacements) {
      const strip = new THREE.Mesh(stripGeometry, neonMaterial);
      strip.position.set(placement.x, height * 0.5, placement.z);
      strip.rotation.y = placement.rotationY;
      group.add(strip);
    }
  } else {
    // Rings instead of strips: a vertical strip would leave a tapered facade.
    for (const share of [0.25, 0.45, 0.78]) {
      const y = height * share;
      const radius = radiusAt(y) + 0.06;
      const ring = new THREE.Mesh(
        paint(
          new THREE.CylinderGeometry(radius, radius, 0.16, sides, 1, true),
          glow
        ),
        neonMaterial
      );
      ring.position.y = y;
      group.add(ring);
    }
  }

  // Crown band near the top.
  const crownY = height - 0.8;
  const crownGeometry = round
    ? paint(
        new THREE.CylinderGeometry(
          radiusAt(crownY) + 0.12,
          radiusAt(crownY) + 0.12,
          0.3,
          sides,
          1,
          true
        ),
        glow
      )
    : paint(new THREE.BoxGeometry(width + 0.12, 0.3, depth + 0.12), glow);
  const crown = new THREE.Mesh(crownGeometry, neonMaterial);
  crown.position.y = crownY;
  group.add(crown);

  // Instanced windows.
  const windows = createWindowLayer(
    round
      ? roundWindowQuads(sides, radiusAt, height, neonColor)
      : boxWindowQuads(width, height, depth, neonColor)
  );
  if (windows) group.add(windows);

  return group;
}

/**
 * A beveled skybridge. `height` is the deck height above the ground; the
 * returned group is already positioned at that y.
 */
export function generateSkybridge({ span = 26, height = 14, depth = 4 } = {}) {
  const group = new THREE.Group();
  group.position.y = height;

  const bodyHeight = 2.2;
  const glow = pick(NEON_PALETTE);

  // Same floor atlas as the towers: one shaded floor line along the deck.
  const body = new THREE.Mesh(
    bakeBoxUV(beveledBody(span, bodyHeight, depth), 1, bodyHeight),
    bodyMaterial
  );
  group.add(body);

  // Horizontal neon strip along both sides.
  const stripGeometry = paint(
    new THREE.BoxGeometry(span * 0.92, 0.16, 0.12),
    glow
  );

  for (const sign of [1, -1]) {
    const strip = new THREE.Mesh(stripGeometry, neonMaterial);
    strip.position.set(0, 0.45, sign * (depth / 2 - 0.02));
    group.add(strip);
  }

  // Instanced window quads along both sides.
  const quads = [];
  const gap = 1.1;
  const cols = Math.max(1, Math.floor((span - 1.6) / gap));

  for (const sign of [1, -1]) {
    for (let col = 0; col < cols; col++) {
      if (rand() < 0.2) continue;

      quads.push({
        x: (col - (cols - 1) / 2) * gap,
        y: 1.45,
        z: sign * (depth / 2 + 0.04),
        rotationY: sign > 0 ? 0 : Math.PI,
        color: pick(WINDOW_COLORS),
        brightness: 0.5 + rand() * 0.5,
      });
    }
  }

  const windows = createWindowLayer(quads);
  if (windows) group.add(windows);

  return group;
}
