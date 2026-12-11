import * as THREE from 'three';
import GUI from 'lil-gui';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { RGBShiftShader } from 'three/addons/shaders/RGBShiftShader.js';

// Plain values the tuning panel binds to; uniform names match these keys.
const fisheyeParams = { strength: 0.35, radius: 1.0, zoom: 1.0 };
const chromaticParams = { amount: 0.003 };
const bloomParams = { strength: 0.9, threshold: 0.85 };

// Shared so other modules can add their own folders (Horizon lives in main.js).
export const gui = new GUI();

const FishEyeShader = {
  uniforms: {
    tDiffuse: { value: null },
    strength: { value: 0.35 },
    radius: { value: 1.0 },
    zoom: { value: 1.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;

    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float strength;
    uniform float radius;
    uniform float zoom;
    varying vec2 vUv;

    void main() {
      vec2 p = vUv * 2.0 - 1.0;
      float r = length(p) / radius;
      vec2 uv = (p * (1.0 + strength * r * r) / zoom) * 0.5 + 0.5;
      gl_FragColor = texture2D(tDiffuse, uv);
    }
  `,
};

export function createComposer(renderer, scene, camera) {
  const composer = new EffectComposer(renderer);

  composer.addPass(new RenderPass(scene, camera));

  const bloom = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth * 0.5, window.innerHeight * 0.5),
    bloomParams.strength,
    0.4,
    bloomParams.threshold
  );
  composer.addPass(bloom);

  const chromatic = new ShaderPass(RGBShiftShader);
  const fisheye = new ShaderPass(FishEyeShader);
  composer.addPass(chromatic);
  composer.addPass(fisheye);

  // Push every value into the live passes; called on load and on each drag.
  const apply = () => {
    fisheye.uniforms.strength.value = fisheyeParams.strength;
    fisheye.uniforms.radius.value = fisheyeParams.radius;
    fisheye.uniforms.zoom.value = fisheyeParams.zoom;
    chromatic.uniforms.amount.value = chromaticParams.amount;
    bloom.strength = bloomParams.strength;
    bloom.threshold = bloomParams.threshold;
  };
  apply();

  // Live tuning panel, backtick hides/shows it.
  const fishFolder = gui.addFolder('FishEye');
  fishFolder.add(fisheyeParams, 'strength', 0, 2, 0.01);
  fishFolder.add(fisheyeParams, 'radius', 0, 1.5, 0.01);
  fishFolder.add(fisheyeParams, 'zoom', 0.5, 2, 0.01);

  const chromaticFolder = gui.addFolder('Chromatic');
  chromaticFolder.add(chromaticParams, 'amount', 0, 0.02, 0.0005);

  const bloomFolder = gui.addFolder('Bloom');
  bloomFolder.add(bloomParams, 'strength', 0, 2, 0.01);
  bloomFolder.add(bloomParams, 'threshold', 0, 1, 0.01);

  gui.onChange(apply);

  let guiVisible = true;
  window.addEventListener('keydown', (event) => {
    if (event.code !== 'Backquote') return;
    guiVisible = !guiVisible;
    gui.show(guiVisible);
  });

  return composer;
}
