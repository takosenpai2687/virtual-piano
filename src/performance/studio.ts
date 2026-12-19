import * as T from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { createRig } from './rig';
import { LEFT_EDGE, RIGHT_EDGE, length } from './keyboard';

// Fixed world-space sampling avoids a moving noise pattern when fingers slide.
// One unit is a white key. A spiral captures both narrow key gaps and the
// space between fingers. Reject distant surfaces to avoid dark hand outlines.
const visibility = /* glsl */ `
  uniform sampler2D stageDepth;
  uniform vec4 stageBounds;
  #ifdef KEY_SURFACE
    uniform vec4 pads[10];
    // The overhead depth map cannot see underneath a fingertip. Approximate
    // its solid angle with a sphere tangent to the measured contact point.
    float padVisibility(vec3 p, vec3 n) {
      float cover = 0.0;
      for (int i = 0; i < 10; i++) {
        vec3 ray = pads[i].xyz - p;
        float inv = inversesqrt(max(0.04, dot(ray,ray)));
        float projected = max(0.0, dot(ray, n) * inv);
        cover += pads[i].w * inv * inv * projected;
      }
      return 1.0 - min(0.84, cover * 0.82);
    }
  #endif

  float stageVisibility(vec3 p, vec3 n) {
    vec2 uv = (p.xy - stageBounds.xy) * stageBounds.zw;
    float blocked = 0.0;
    vec2 axis = vec2(0.966, 0.259);
    for (int i = 0; i < 16; i++) {
      float radius = 0.09 + float(i) * 0.043;
      vec2 delta = radius * axis;
      float z = 10.0 - 12.0 * texture2D(stageDepth, uv + delta * stageBounds.zw).r;
      vec3 ray = vec3(delta, z - p.z);
      float cosine = (dot(n, ray) - 0.025) * inversesqrt(dot(ray, ray));
      blocked += max(cosine, 0.0) / (1.0 + 0.85 * dot(ray, ray));
      axis = mat2(-0.73737, 0.67549, -0.67549, -0.73737) * axis;
    }
    return 1.0 - min(0.76, blocked * (1.65 / 16.0));
  }
`;

export function createStudio(scene: T.Scene, renderer: T.WebGLRenderer) {
  const center = (LEFT_EDGE + RIGHT_EDGE) / 2;
  const room = new RoomEnvironment();
  const pmrem = new T.PMREMGenerator(renderer);
  const environment = pmrem.fromScene(room, 0.07);
  pmrem.dispose();
  room.dispose();
  scene.environment = environment.texture;
  // The room asset is Y-up, the keyboard and the hand rig are Z-up.
  scene.environmentRotation.x = Math.PI / 2;
  scene.environmentIntensity = 0.17;

  // Warm stage left key, cool rear edge and diffuse return from the keybed.
  const fill = new T.HemisphereLight(0xc1d3ff, 0xffd6ba, 0.46);
  fill.position.set(0, 0, 1);
  const main = new T.DirectionalLight(0xffedde, 1.6);
  main.position.set(center - 19, length / 2 + 14, 29);
  main.target.position.set(center, length / 2, 0);
  main.castShadow = true;
  const shadow = main.shadow;
  // Keep the oblique projection of the outermost keys inside the shadow map.
  Object.assign(shadow.camera, {
    left: -26,
    right: 26,
    bottom: -14,
    top: 14,
    near: 1,
    far: 60
  });
  shadow.camera.updateProjectionMatrix();
  const size = Math.min(4096, renderer.capabilities.maxTextureSize);
  shadow.mapSize.set(size, size / 2);
  shadow.radius = 4.2;
  shadow.intensity = 0.93;
  shadow.normalBias = 0.012;
  shadow.bias = -0.00012;

  const rim = new T.DirectionalLight(0xaacbff, 0.5);
  rim.position.set(center + 8, 19, 4);
  rim.target.position.set(center, length / 2, 0);
  // A long, low softbox on the rear edge reflects along the bevels.
  RectAreaLightUniformsLib.init();
  const strip = new T.RectAreaLight(0xd5e1ff, 1.2, 63, 1.7);
  strip.position.set(center, 7.9, 5.6);
  strip.lookAt(center, 4, 0);
  scene.add(fill, main, main.target, rim, rim.target, strip);

  // Orthographic depth captures the posed mesh and key travel directly.
  // The depth pass shares the rig with the beauty pass and casts no shadows.
  const span = RIGHT_EDGE - LEFT_EDGE + 2;
  const depthCamera = new T.OrthographicCamera(-span / 2, span / 2, span / 8, -span / 8, 0, 12);
  depthCamera.position.set(center, length / 2, 10);
  const bounds = new T.Vector4(center - span / 2, length / 2 - span / 8, 1 / span, 4 / span);
  const resolution = Math.min(2048, renderer.capabilities.maxTextureSize);
  const depth = new T.DepthTexture(resolution, resolution / 4);
  const target = new T.WebGLRenderTarget(resolution, resolution / 4, { depthTexture: depth });
  const depthOnly = new T.MeshDepthMaterial({ colorWrite: false });

  const pads = Array.from({ length: 10 }, () => new T.Vector4(0, 0, 0, 0));
  const radii = [0.43, 0.37, 0.38, 0.35, 0.31];
  function shade(material: T.MeshPhysicalMaterial, key: boolean) {
    if (key) material.defines = { ...material.defines, KEY_SURFACE: 1 };
    const compile = material.onBeforeCompile;
    const cacheKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => cacheKey + ':stage-visibility';
    material.onBeforeCompile = function (shader, gl) {
      compile.call(this, shader, gl);
      shader.uniforms.stageDepth = { value: depth };
      shader.uniforms.stageBounds = { value: bounds };
      if (key) shader.uniforms.pads = { value: pads };
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + visibility)
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
          vec3 stagePoint = cameraPosition - vViewPosition * mat3(viewMatrix);
          vec3 stageNormal = normal * mat3(viewMatrix);
          float visibility = stageVisibility(stagePoint, stageNormal);
          #ifdef KEY_SURFACE
            float contact = padVisibility(stagePoint, stageNormal);
            // The rectangular fill has no shadow map. Attenuate its share
            // of direct lighting near the pad, and shade the rear key slot.
            float slot = smoothstep(5.6, 7.65, stagePoint.y);
            reflectedLight.directDiffuse *= mix(0.66, 1.0, contact) * (1.0 - slot * 0.27);
            visibility *= contact * (1.0 - slot * 0.52);
          #endif
          reflectedLight.indirectDiffuse *= visibility;
          reflectedLight.indirectSpecular *= mix(1.0, visibility, 0.72);
        `
        );
    };
  }

  return {
    shadeKey: (material: T.MeshPhysicalMaterial) => shade(material, true),
    shadeSkin: (material: T.MeshPhysicalMaterial) => shade(material, false),
    render(camera: T.Camera, contacts?: ReturnType<ReturnType<typeof createRig>['pose']>) {
      for (let i = 0; i < pads.length; i++) {
        const hand = contacts?.[i < 5 ? 0 : 1],
          f = i % 5,
          r = radii[f];
        if (hand && Number.isFinite(hand.padZ[f]))
          pads[i].set(hand.padX[f], hand.padY[f], hand.padZ[f] + r, r * r);
        else pads[i].set(0, 0, 0, 0);
      }
      renderer.shadowMap.enabled = false;
      scene.overrideMaterial = depthOnly;
      renderer.setRenderTarget(target);
      renderer.render(scene, depthCamera);
      renderer.setRenderTarget(null);
      scene.overrideMaterial = null;
      renderer.shadowMap.enabled = true;
      renderer.render(scene, camera);
    },
    dispose() {
      target.dispose();
      depthOnly.dispose();
      shadow.dispose();
      environment.dispose();
    }
  };
}
