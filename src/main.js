import * as THREE from 'three';
import { generateTower, mergeCityGroup } from './city.js';
import { createComposer, gui } from './postprocessing.js';
import {
  CITY_SEED,
  DISTRICT_CONTENT_HALF_LENGTH,
  createChunkVariants,
  mulberry32,
  shuffled,
} from './chunkFactory.js';

const app = document.querySelector('#app');

// --- Scene -------------------------------------------------------------
const scene = new THREE.Scene();

// One colour for the fog, the sky's bottom and the background: a horizon seam
// is just these three disagreeing.
const FOG_COLOR = 0x0b0d12;
scene.background = new THREE.Color(FOG_COLOR);

// Bird's-eye camera: high above the road, tilted forward so the city reads as
// a map. `CAMERA_Z` also sets the line where chunks and parallax towers recycle,
// so it stays the camera's real z.
const CAMERA_Z = 55;
const CAMERA_Y = 130;
const CAMERA_LOOK_AHEAD = 40;

const camera = new THREE.PerspectiveCamera(
  50,
  window.innerWidth / window.innerHeight,
  0.1,
  4000
);
camera.position.set(0, CAMERA_Y, CAMERA_Z);
camera.lookAt(0, 0, -CAMERA_LOOK_AHEAD);

// --- Renderer ----------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
app.appendChild(renderer.domElement);

const composer = createComposer(renderer, scene, camera);

// The composer runs several passes, and renderer.info resets on every pass, so
// the stats below would only ever show the last one. Reset once per frame
// instead and let the passes accumulate.
renderer.info.autoReset = false;

// --- Lights ------------------------------------------------------------
const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
scene.add(ambientLight);

const directionalLight = new THREE.DirectionalLight(0xffffff, 2.5);
directionalLight.position.set(5, 10, 7);
scene.add(directionalLight);

// --- Horizon -------------------------------------------------------------
// The city floor is y = 0 (road tops), so the ground sits a hair under it.
const horizon = { fogDensity: 0.0022, hazeHeight: 0.12 };

scene.fog = new THREE.FogExp2(FOG_COLOR, horizon.fogDensity);

// Ground: one material, fogged, dark enough to read under the towers and far
// enough to fade entirely into the fog colour at its rim.
const ground = new THREE.Mesh(
  new THREE.CircleGeometry(1500, 64).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0x080a0e })
);
ground.position.y = -0.05;
scene.add(ground);

// Sky dome: a vertical gradient from the fog colour at the horizon, plus a haze
// band of `hazeHeight` (0–1 of the dome's y) that smears that colour upward.
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(1600, 24, 16),
  new THREE.ShaderMaterial({
    uniforms: {
      bottomColor: { value: new THREE.Color(FOG_COLOR) },
      topColor: { value: new THREE.Color(0x151d30) },
      hazeHeight: { value: horizon.hazeHeight },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;

      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 bottomColor;
      uniform vec3 topColor;
      uniform float hazeHeight;
      varying vec3 vDir;

      void main() {
        float h = normalize(vDir).y;
        vec3 color = mix(bottomColor, topColor, smoothstep(0.0, 0.7, h));
        color = mix(color, bottomColor, 1.0 - smoothstep(0.0, max(hazeHeight, 0.001), h));
        gl_FragColor = vec4(color, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
  })
);
scene.add(sky);

const horizonFolder = gui.addFolder('Horizon');
horizonFolder
  .add(horizon, 'fogDensity', 0, 0.01, 0.0001)
  .onChange((value) => (scene.fog.density = value));
horizonFolder
  .add(horizon, 'hazeHeight', 0, 1, 0.01)
  .onChange((value) => (sky.material.uniforms.hazeHeight.value = value));

// --- Player bike ---------------------------------------------------------
// Primitive-only, so the bike needs no external asset. The camera looks at the
// origin, so the bike sits there with its local origin on the road surface.
const playerPosition = new THREE.Vector3(0, 0, 0);

function createBike() {
  const bike = new THREE.Group();

  const ceramic = new THREE.MeshStandardMaterial({
    color: 0xfff4e6,
    roughness: 0.35,
    metalness: 0.1,
    side: THREE.DoubleSide,
  });
  const teal = new THREE.MeshStandardMaterial({
    color: 0x2ee6d6,
    emissive: 0x1a8f88,
    roughness: 0.4,
    metalness: 0.3,
  });
  const dark = new THREE.MeshStandardMaterial({ color: 0x14161c, roughness: 0.6 });

  // Octagonal prism instead of a box: chamfered edges, rear wider than front.
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.17, 2, 8), ceramic);
  body.geometry.rotateX(Math.PI / 2);
  body.geometry.scale(1, 0.78, 1);
  body.position.y = 0.45;
  bike.add(body);

  // Half-cylinder arch over the rear wheel area, axis across the bike.
  const fender = new THREE.Mesh(
    new THREE.CylinderGeometry(0.3, 0.3, 0.5, 12, 1, true, 0, Math.PI),
    ceramic
  );
  fender.geometry.rotateZ(Math.PI / 2);
  fender.geometry.scale(1, 1, 1.6);
  fender.position.set(0, 0.42, 0.6);
  bike.add(fender);

  const fairing = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.07, 0.55, 6), teal);
  fairing.geometry.rotateX(Math.PI / 2);
  fairing.geometry.scale(1.4, 0.9, 1);
  fairing.position.set(0, 0.5, -0.85);
  fairing.rotation.x = -0.35;
  bike.add(fairing);

  const bars = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.62, 6), dark);
  bars.geometry.rotateZ(Math.PI / 2);
  bars.position.set(0, 0.78, -0.55);
  bike.add(bars);

  const underglow = new THREE.Mesh(
    new THREE.PlaneGeometry(0.55, 2),
    new THREE.MeshBasicMaterial({
      color: 0x2ee6d6,
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  underglow.geometry.rotateX(-Math.PI / 2);
  underglow.position.y = 0.02;
  bike.add(underglow);

  // Gradient canvas: opaque at the bike, transparent at the trailing end.
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, 0, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,0.9)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 4, 64);

  const trail = new THREE.Mesh(
    new THREE.PlaneGeometry(0.9, 8),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(canvas),
      color: 0x2ee6d6,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  trail.geometry.rotateX(-Math.PI / 2);
  trail.position.set(0, 0.015, 5);
  bike.add(trail);

  console.log('procedural bike built');
  return bike;
}

const bike = createBike();
bike.position.copy(playerPosition);
scene.add(bike);

// --- World --------------------------------------------------------------
// One group holds all recycled district chunks; moving it simulates travel.
const world = new THREE.Group();
scene.add(world);

const CHUNK_LENGTH = 60;
const CHUNK_COUNT = 7;
// Derived from the pool size so adding a slot can never desync the spacing.
const RECYCLE_DISTANCE = CHUNK_COUNT * CHUNK_LENGTH; // 420

// How far a district's geometry reaches past its centre toward -z: the road
// slab, or the towers that hang off its trailing edge. The factory guarantees
// no generated footprint reaches further, so the value is unchanged.
const CHUNK_CONTENT_HALF_LENGTH =
  Math.max(CHUNK_LENGTH / 2, DISTRICT_CONTENT_HALF_LENGTH) + 1; // 53

// A chunk may only be recycled once all of its geometry is behind the camera.
// Testing the chunk centre against a small fixed z teleports a road slab and
// towers that are still on screen — the whole foreground vanishes and the city
// reads as snapping back to the start.
const CHUNK_RECYCLE_Z = CAMERA_Z + CHUNK_CONTENT_HALF_LENGTH;

// Exactly 8 pre-built district variants. The pool slots only ever re-parent
// these groups; no geometry is created while the game is running.
const rng = mulberry32(CITY_SEED);
const chunkVariants = createChunkVariants({ chunkLength: CHUNK_LENGTH, rng });
const variantOrder = shuffled(chunkVariants, rng);

// The 7 slots are plain containers; their only child is the current variant.
const chunks = [];
for (let i = 0; i < CHUNK_COUNT; i++) {
  const slot = new THREE.Group();
  slot.position.set(0, 0, -i * CHUNK_LENGTH);
  slot.add(chunkVariants[i]);
  world.add(slot);
  chunks.push(slot);
}

// Walk the shuffled order until a variant that no slot is holding turns up.
// With 8 variants in 7 slots exactly one is always free, so this always hits.
let variantCursor = 0;

function nextFreeVariant() {
  for (let i = 0; i < variantOrder.length; i++) {
    const index = (variantCursor + i) % variantOrder.length;
    const candidate = variantOrder[index];

    if (!chunks.some((slot) => slot.children.includes(candidate))) {
      variantCursor = (index + 1) % variantOrder.length;
      return candidate;
    }
  }

  return null;
}

// --- Parallax backgrounds ----------------------------------------------
const PARALLAX_SPACING = 60;
const PARALLAX_COUNT = 6;
const PARALLAX_PERIOD = PARALLAX_SPACING * PARALLAX_COUNT; // 360

function createParallaxLayer({ factor, xBase, xJitter, minHeight, maxHeight }) {
  const group = new THREE.Group();
  const towers = [];

  for (let i = 0; i < PARALLAX_COUNT; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const height = minHeight + ((i * 37) % (maxHeight - minHeight));
    const width = 6 + ((i * 11) % 5);
    const depth = 6 + ((i * 7) % 6);

    // Merged at setup so each background tower costs three draw calls.
    const tower = mergeCityGroup(generateTower({ height, width, depth }));
    tower.position.set(
      side * (xBase + (i % 3) * xJitter),
      0,
      -i * PARALLAX_SPACING
    );
    // Used to recycle only once the tower is fully behind the camera.
    tower.userData.halfDepth = depth / 2;

    group.add(tower);
    towers.push(tower);
  }

  scene.add(group);
  return { group, factor, towers };
}

const nearBG = createParallaxLayer({
  factor: 1,
  xBase: 24,
  xJitter: 3,
  minHeight: 18,
  maxHeight: 40,
});

const midBG = createParallaxLayer({
  factor: 0.5,
  xBase: 44,
  xJitter: 6,
  minHeight: 30,
  maxHeight: 65,
});

const farBG = createParallaxLayer({
  factor: 0.15,
  xBase: 70,
  xJitter: 10,
  minHeight: 45,
  maxHeight: 95,
});

const parallaxLayers = [nearBG, midBG, farBG];

// --- Warm-up ------------------------------------------------------------
// Every district and background tower is pre-built, but three uploads a
// geometry the first time it is actually drawn. Rendering the whole city once
// from far away uploads all of them now, so renderer.info.memory.geometries
// stays flat instead of creeping up as later variants scroll into view.
function warmUpRenderer() {
  // The spare variant (one more than there are slots) is detached; show it
  // for this single frame so its geometry is uploaded too.
  const spareVariant = chunkVariants[CHUNK_COUNT];
  world.add(spareVariant);

  const warmCamera = new THREE.PerspectiveCamera(120, 1, 0.1, 4000);
  warmCamera.position.set(0, 200, 400);
  warmCamera.lookAt(0, 0, -200);

  // Render through the composer: raw renderer.render() would bypass the chain.
  const renderPass = composer.passes[0];
  renderPass.camera = warmCamera;
  composer.render();
  renderPass.camera = camera;

  world.remove(spareVariant);
}

warmUpRenderer();

// --- Resize ------------------------------------------------------------
function onResize() {
  const width = window.innerWidth;
  const height = window.innerHeight;

  camera.aspect = width / height;
  camera.updateProjectionMatrix();

  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(width, height);
  composer.setSize(width, height);
}

window.addEventListener('resize', onResize);

// --- Animation loop ----------------------------------------------------
const clock = new THREE.Clock();
const speed = 6;
let score = 0;
let statsTimer = 0;

function animate() {
  requestAnimationFrame(animate);

  renderer.info.reset();

  const delta = clock.getDelta();

  // Move the world toward the camera at full speed.
  world.position.z += speed * delta;

  // Recycle district chunks that have passed the camera back to the end.
  for (const chunk of chunks) {
    if (world.position.z + chunk.position.z <= CHUNK_RECYCLE_Z) continue;

    chunk.position.z -= RECYCLE_DISTANCE;

    // Swap in a pre-built variant: re-parenting only, nothing is generated.
    const nextVariant = nextFreeVariant();
    const oldVariant = chunk.children[0];

    if (nextVariant && nextVariant !== oldVariant) {
      chunk.remove(oldVariant);
      chunk.add(nextVariant);
    }
  }

  // Background layers drift at their own parallax factors.
  for (const layer of parallaxLayers) {
    layer.group.position.z += speed * layer.factor * delta;

    for (const tower of layer.towers) {
      if (
        layer.group.position.z + tower.position.z >
        CAMERA_Z + tower.userData.halfDepth
      ) {
        tower.position.z -= PARALLAX_PERIOD;
      }
    }
  }

  score += speed * delta;
  console.log(`Score: ${score.toFixed(1)}`);

  composer.render();

  // World-space z of the farthest chunk edge (road slab or trailing towers).
  let farthestEdge = 0;
  for (const chunk of chunks) {
    const rearEdge =
      chunk.position.z + world.position.z - CHUNK_CONTENT_HALF_LENGTH;
    if (rearEdge < farthestEdge) farthestEdge = rearEdge;
  }

  statsTimer += delta;
  if (statsTimer >= 1) {
    statsTimer = 0;
    console.log(
      `farthest chunk edge z: ${farthestEdge.toFixed(1)}`,
      `draw calls: ${renderer.info.render.calls}`,
      `geometries: ${renderer.info.memory.geometries}`
    );
  }
}

animate();
