import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { RGBShiftShader } from 'three/addons/shaders/RGBShiftShader.js';

const FishEyeShader = {
  uniforms: {
    tDiffuse: { value: null },
    strength: { value: 0.35 },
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
    varying vec2 vUv;

    void main() {
      vec2 p = vUv * 2.0 - 1.0;
      p *= 1.0 + strength * dot(p, p);
      gl_FragColor = texture2D(tDiffuse, p * 0.5 + 0.5);
    }
  `,
};

export function createComposer(renderer, scene, camera) {
  const composer = new EffectComposer(renderer);

  composer.addPass(new RenderPass(scene, camera));

  composer.addPass(
    new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth * 0.5, window.innerHeight * 0.5),
      0.9,
      0.4,
      0.85
    )
  );

  const chromaticAberration = new ShaderPass(RGBShiftShader);
  chromaticAberration.uniforms.amount.value = 0.003;
  composer.addPass(chromaticAberration);

  composer.addPass(new ShaderPass(FishEyeShader));

  return composer;
}
