import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------------------
// Shared materials — exactly three for every city mesh (towers, bridges, road).
// ---------------------------------------------------------------------------

// Structural body: warm-white glass/metal.
const bodyMaterial = new THREE.MeshStandardMaterial({
  color: 0xf4efe4,
  roughness: 0.42,
  metalness: 0.1,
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

function towerWindowQuads(width, height, depth, accentColor) {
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

// ---------------------------------------------------------------------------
// Public generators
// ---------------------------------------------------------------------------

/**
 * A beveled tower with vertical neon strips and an instanced window layer.
 */
export function generateTower({
  height = 24,
  width = 7,
  depth = 7,
  neonColor,
} = {}) {
  const group = new THREE.Group();
  const glow = neonColor ?? pick(NEON_PALETTE);

  // Beveled body.
  const body = new THREE.Mesh(beveledBody(width, height, depth), bodyMaterial);
  group.add(body);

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

  // Crown band near the top.
  const crown = new THREE.Mesh(
    paint(new THREE.BoxGeometry(width + 0.12, 0.3, depth + 0.12), glow),
    neonMaterial
  );
  crown.position.y = height - 0.8;
  group.add(crown);

  // Instanced windows.
  const windows = createWindowLayer(
    towerWindowQuads(width, height, depth, neonColor)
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

  const body = new THREE.Mesh(
    beveledBody(span, bodyHeight, depth),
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
