import { voicings } from './voicings.ts';
import * as T from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { subdivideHand } from './subdivide.ts';
import { skinDetail } from './skinDetail.ts';
import { createAnatomy, prepareNormals } from './anatomy.ts';
import { contactProbe } from './contact.ts';
import type { createKeyboard } from './keyboard';
import { keyCenter } from './plan.ts';
import type { sampleHands } from './plan';
const names = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const spread = [-0.1, -0.23, -0.14, -0.06, 0.22];
const stretch = [0.164, 0.066, 0.014, -0.074, -0.3];
// Calibrated flexion angles for the shared contact plane of the five pads.
const down = [0.06, 0.428, 0.29, 0.25, 0.45];
const up = [-0.086, 0.08, 0.05, 0.02, 0.12];

function createSkinTextures() {
  if (typeof document === 'undefined') return null;
  const size = 512;
  // Pack bump height and roughness in the channels sampled by Three.js.
  const texels = new Uint8Array(size * size * 4);
  // Deterministic tileable multi-frequency skin pore & fine transverse crease micro-grain.
  const hash = (x: number, y: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return s - Math.floor(s);
  };
  const vnoise = (u: number, v: number, periodX: number, periodY = periodX) => {
    const fx = u * periodX;
    const fy = v * periodY;
    const ix = Math.floor(fx);
    const iy = Math.floor(fy);
    const tx = fx - ix;
    const ty = fy - iy;
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const x0 = ((ix % periodX) + periodX) % periodX;
    const x1 = (x0 + 1) % periodX;
    const y0 = ((iy % periodY) + periodY) % periodY;
    const y1 = (y0 + 1) % periodY;
    const n00 = hash(x0, y0);
    const n10 = hash(x1, y0);
    const n01 = hash(x0, y1);
    const n11 = hash(x1, y1);
    return (n00 * (1 - sx) + n10 * sx) * (1 - sy) + (n01 * (1 - sx) + n11 * sx) * sy;
  };

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const coarse = vnoise(u, v, 20, 20);
      const mid = vnoise(u, v, 64, 64);
      const fine = vnoise(u, v, 144, 144);
      // Subtle anisotropic micro-creases across knuckles & skin tension lines
      const crease = vnoise(u, v, 24, 96);
      const grain = coarse * 0.25 + mid * 0.3 + fine * 0.25 + crease * 0.2;
      const bVal = Math.round(Math.max(0, Math.min(255, grain * 255)));
      // Matte-satin skin roughness (0.44..0.64) so skin never looks plastic/waxy
      const rVal = Math.round(Math.max(0, Math.min(255, (0.44 + grain * 0.2) * 255)));
      const idx = ((size - 1 - y) * size + x) * 4;
      texels[idx] = bVal;
      texels[idx + 1] = rVal;
      texels[idx + 2] = Math.round(255 * fine);
      texels[idx + 3] = 255;
    }
  }
  const packed = new T.DataTexture(texels, size, size);
  packed.wrapS = packed.wrapT = T.RepeatWrapping;
  packed.repeat.set(1.25, 1.25);
  packed.generateMipmaps = true;
  packed.minFilter = T.LinearMipmapLinearFilter;
  packed.magFilter = T.LinearFilter;
  packed.needsUpdate = true;
  return packed;
}

export function createRig(
  scene: T.Scene,
  asset: T.Group,
  shade?: (material: T.MeshPhysicalMaterial) => void
) {
  const baseMesh = asset.getObjectByName('hand_mesh') as T.SkinnedMesh;
  const skinTex = createSkinTextures();
  const detail = skinTex ? skinDetail(baseMesh) : null;
  const mat = new T.MeshPhysicalMaterial({
    color: 0xdbab95,
    roughness: skinTex ? 1.0 : 0.58,
    metalness: 0,
    vertexColors: true,
    diffuseRoughness: 0.48,
    ior: 1.4,
    specularIntensity: 0.8,
    clearcoat: 0.18,
    clearcoatRoughness: 0.34,
    ...(skinTex ? { bumpMap: skinTex, bumpScale: 0.14, roughnessMap: skinTex } : {})
  });
  // Restrict the clear film to keratin, leaving the skin with one diffuse
  // and one broad dielectric lobe.
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.skinDetailMap = { value: detail };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aNail;
        attribute float aWarmth;
        attribute float aTransmission;
        varying vec4 vDetail;
        varying vec3 vTension;
        varying float vNail;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vNail = aNail;
        vDetail.xy = (position.xy + vec2(0.36, -0.70)) / vec2(0.64, 0.86);
        vDetail.z = smoothstep(0.10, 0.80, -normal.z) * (1.0 - aNail);
        vDetail.w = float(determinant(mat3(modelMatrix)) > 0.0);
        // As the fingers curl the dorsal skin stretches over the joint.
        vTension = vec3(aWarmth, 1.0,aTransmission);
        #ifdef USE_SKINNING
          vTension.y -= 0.46 * smoothstep(0.12, 0.88, 1.0 - skinMatrix[1].y);
        #endif`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vNail;
        varying vec4 vDetail;
        varying vec3 vTension;
        uniform sampler2D skinDetailMap;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.35, vNail);
        #ifdef USE_BUMPMAP
          vec3 detail = texture2D(skinDetailMap, vDetail.xy).rgb * vDetail.z;
          float vein = mix(detail.r, detail.g, vDetail.w);
          float fold = detail.b * vTension.y;
          diffuseColor.rgb *= 1.0 - vec3(0.19,0.043,0.018)*vein;
          diffuseColor.rgb *= 1.0 - vec3(0.16,0.24,0.23)*fold;
          diffuseColor.rgb *= 1.0 - vec3(0.015,0.108,0.085)*vTension.x*vDetail.z;
          roughnessFactor += 0.065*fold + 0.045*vTension.x*vDetail.z;
          vec2 microUv = vBumpMapUv*vec2(2.9,3.8);
          float pore = texture2D(bumpMap,microUv).b-0.5;
          float ridge = texture2D(bumpMap,vBumpMapUv*vec2(4.0,0.65)).r-0.5;
          roughnessFactor += mix(0.055*pore,0.085*ridge,vNail);
          // Absorption softens the cool vein tint below thicker tissue.
          diffuseColor.rgb *= 1.0 - vec3(.05,.008,.0)*vein*vTension.z;
          // Pigment variations follow the skin UVs through every pose.
          float grain = texture2D(bumpMap, vBumpMapUv).r - 0.5;
          diffuseColor.rgb *= 1.0 + grain * vec3(0.10, 0.22, 0.18) * (1.0 - vNail);
        #endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        #ifdef USE_BUMPMAP
          float relief = 0.105 * vein - (0.09+0.08*vTension.y)*fold
            + mix(0.046*pore,0.035*ridge,vNail);
          normal = perturbNormalArb(-vViewPosition, normal, vec2(dFdx(relief), dFdy(relief)), faceDirection);
        #endif`
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
        material.clearcoat *= vNail;`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        // Tint diffuse return near the key-light terminator. Tie the wrap
        // to irradiance so occluded skin cannot glow in the dark.
        #if NUM_DIR_LIGHTS > 0
        vec3 keyDir = directionalLights[0].direction;
        float wrap = (1.0 - vNail) * (1.0 - smoothstep(-0.3, 0.55, dot(normal, keyDir)));
        reflectedLight.indirectDiffuse *= vec3(1.0) + vec3(0.18, 0.025, -0.025) * wrap;
        float backlight = max(0.0,-dot(normal,keyDir));
        reflectedLight.indirectDiffuse *= 1.0 + vec3(.34,.055,.018)*vTension.z*backlight*wrap;
        #endif`
      );
  };
  shade?.(mat);
  // Tint the distal pads, joints, crease AO and anatomically placed fingernails in bind space.

  const geometry = baseMesh.geometry;
  const position = geometry.getAttribute('position');
  // Older cached meshes predate the baked neutral arch.
  if (!baseMesh.morphTargetDictionary) {
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i),
        y = position.getY(i);
      const arch = Math.exp(-(((x - 0.01) / 0.135) ** 2 + ((y - 1.1) / 0.115) ** 2));
      position.setZ(i, position.getZ(i) - 0.032 * arch);
    }
  }
  geometry.computeVertexNormals();
  const normal = geometry.getAttribute('normal');
  const skinIndex = geometry.getAttribute('skinIndex');
  const bones = baseMesh.skeleton.bones;

  // Measure along each distal phalanx. The thumbnail is rotated toward
  // the side of the thumb and would be foreshortened in a palm projection.
  const tipNames = names.map((n) => n + '_03');
  const nailFrames = tipNames.map((name, f) => {
    const index = bones.findIndex((b) => b.name === name);
    const frame = baseMesh.skeleton.boneInverses[index].clone().multiply(baseMesh.bindMatrix);
    if (!f) frame.premultiply(new T.Matrix4().makeRotationY(-0.88));
    return frame;
  });
  const local = new T.Vector3();
  const lengths = tipNames.map(() => 0);
  for (let i = 0; i < position.count; i++) {
    const f = tipNames.indexOf(bones[skinIndex.getX(i)].name);
    if (f < 0) continue;
    local.fromBufferAttribute(position, i).applyMatrix4(nailFrames[f]);
    lengths[f] = Math.max(lengths[f], local.y);
  }
  const lunulaStrength = [0.44, 0.32, 0.28, 0.22, 0.16];
  const nailAttr = new Float32Array(position.count);
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i);
    const nx = normal.getX(i),
      nz = normal.getZ(i);
    const boneName = bones[skinIndex.getX(i)].name;
    const isDigit = /_0[123]$/.test(boneName);

    // Warm rosy subsurface blush at fingertips, knuckles and outer palm edge.
    const warmth = Math.max(
      T.MathUtils.smoothstep(y, 1.28, 1.5),
      0.55 * Math.exp(-Math.pow((y - 1.16) / 0.065, 2)),
      T.MathUtils.smoothstep(-x, 0.22, 0.32)
    );

    // Baked geometric ambient occlusion:
    const interFinger =
      isDigit && !boneName.startsWith('thumb')
        ? Math.abs(nx) *
          T.MathUtils.smoothstep(y, 1.05, 1.22) *
          (1 - T.MathUtils.smoothstep(y, 1.34, 1.5))
        : 0;
    const palmShade = Math.max(0, nz) * 0.2;
    const wristCrease = 0.1 * Math.exp(-Math.pow((y - 0.82) / 0.055, 2));
    const ao = 1 - Math.min(0.36, interFinger * 0.3 + palmShade + wristCrease);

    let r = ao * (1 + 0.04 * (1 - ao));
    let g = ao * (0.99 - 0.14 * warmth) * (1 - 0.08 * (1 - ao));
    let b = ao * (1 - 0.15 * warmth) * (1 - 0.12 * (1 - ao));

    // Anatomical fingernail plate, subtle cuticle rim, lunula (半月牙) & translucent free edge.
    const tipIdx = tipNames.indexOf(boneName);
    let nailMask = 0;
    if (tipIdx >= 0) {
      const frame = nailFrames[tipIdx];
      local.fromBufferAttribute(position, i).applyMatrix4(frame);
      const v = local.y / lengths[tipIdx];
      const u =
        (local.x + [0.002, 0.004, 0.003, 0.002, 0][tipIdx]) /
        [0.03, 0.023, 0.024, 0.022, 0.019][tipIdx];
      const dorsalDot = -local.fromBufferAttribute(normal, i).transformDirection(frame).z;
      const dorsalMask = T.MathUtils.smoothstep(dorsalDot, 0.36, 0.78);

      // Rounded oval base & curved distal tip
      const baseV = tipIdx === 0 ? 0.43 : 0.37;
      const baseCurve = baseV + 0.08 * u * u;
      const tipCurve = 0.965 - 0.075 * u * u;
      const widthMask = 1 - T.MathUtils.smoothstep(Math.abs(u), 0.72, 1.0);
      const lenMask =
        T.MathUtils.smoothstep(v, baseCurve - 0.04, baseCurve + 0.03) *
        (1 - T.MathUtils.smoothstep(v, tipCurve - 0.03, tipCurve + 0.05));
      nailMask = dorsalMask * widthMask * lenMask;

      // Subtle rose cuticle fold just proximal to the nail base
      const cuticle =
        dorsalMask *
        widthMask *
        Math.exp(-Math.pow((v - (baseCurve - 0.035)) / 0.035, 2)) *
        (1 - nailMask);
      if (cuticle > 0.01) {
        r = T.MathUtils.lerp(r, r * 0.96, cuticle * 0.45);
        g = T.MathUtils.lerp(g, g * 0.88, cuticle * 0.45);
        b = T.MathUtils.lerp(b, b * 0.88, cuticle * 0.45);
      }

      if (nailMask > 0.01) {
        // Clean rosy-translucent nail bed (distinct from warmer peach finger skin)
        let nr = 1.04;
        let ng = 0.91;
        let nb = 0.97;

        // Subtle pale milky lunula (半月牙) at the proximal crescent of the nail
        const lunulaArch = baseCurve + 0.16 * Math.max(0, 1 - u * u * 1.15);
        const lunula =
          (1 - T.MathUtils.smoothstep(v, lunulaArch - 0.05, lunulaArch + 0.04)) *
          lunulaStrength[tipIdx];
        nr = T.MathUtils.lerp(nr, 1.14, lunula);
        ng = T.MathUtils.lerp(ng, 1.1, lunula);
        nb = T.MathUtils.lerp(nb, 1.07, lunula);

        // Soft translucent whitish free edge at the distal tip of the nail
        const freeEdge = T.MathUtils.smoothstep(v, tipCurve - 0.12, tipCurve - 0.02) * 0.46;
        nr = T.MathUtils.lerp(nr, 1.15, freeEdge);
        ng = T.MathUtils.lerp(ng, 1.12, freeEdge);
        nb = T.MathUtils.lerp(nb, 1.08, freeEdge);

        r = T.MathUtils.lerp(r, nr, nailMask);
        g = T.MathUtils.lerp(g, ng, nailMask);
        b = T.MathUtils.lerp(b, nb, nailMask);
      }
    }

    nailAttr[i] = nailMask;
    colors.set([r, g, b], i * 3);
  }
  geometry.setAttribute('aNail', new T.BufferAttribute(nailAttr, 1));
  geometry.setAttribute('color', new T.BufferAttribute(colors, 3));
  // Only the renderer needs the dense surface. The worker and the contact
  // probes retain the calibrated mesh and original vertex sampling order.
  const display = skinTex ? subdivideHand(geometry) : geometry;
  if (display !== geometry) prepareNormals(display);
  const hands = [-1, 1].map((dir) => {
    const root = clone(asset);
    const mesh = root.getObjectByName('hand_mesh') as T.SkinnedMesh;
    const probe = contactProbe(mesh, names);
    mesh.geometry = display;
    mesh.material = mat;
    mesh.layers.enable(1); // Hand-only reflection pass.
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;

    const fingers = names.map((n, i) => {
      const base = root.getObjectByName(n + '_01')!;
      const mid = root.getObjectByName(n + '_02')!;
      const tip = root.getObjectByName(n + '_03')!;
      return {
        base,
        mid,
        tip,
        restTip: tip.quaternion.clone(),
        q: base.quaternion.clone(),
        p: mid.quaternion.clone()
      };
    });
    scene.add(root);
    root.scale.set(dir * 11.4, 11.4, -11.4);
    const wrist = root.getObjectByName('hand')!;
    return {
      root,
      dir,
      fingers,
      mesh,
      wrist,
      rest: wrist.quaternion.clone(),
      anatomy: createAnatomy(mesh),
      probe
    };
  });

  return {
    visible(show: boolean) {
      hands.forEach(({ root }) => (root.visible = show));
    },
    pose(poses: ReturnType<typeof sampleHands>, keyboard: ReturnType<typeof createKeyboard>) {
      hands.forEach(({ root, dir, fingers, wrist, rest, probe, anatomy }, i) => {
        const pose = poses[i];
        const { weights, breath } = pose;
        const calibrated = weights.reduce((a, b) => a + b);
        const mix = (base: number, get: (v: (typeof voicings)[number]) => number) =>
          weights.reduce((value, w, j) => value + w * get(voicings[j]), base * (1 - calibrated));
        const contact = calibrated * T.MathUtils.smoothstep(Math.max(...pose.fingers), 0, 0.93);
        const arch = (1 - calibrated) * (1 - pose.wide / 4);
        const impact = Math.max(...pose.fingers);
        const black = pose.contacts.map((key, f) =>
          key !== null && Number.isInteger(keyCenter(key)) ? pose.fingers[f] * (1 - contact) : 0
        );
        wrist.quaternion.copy(rest);
        // Subtle pronation/supination weight transfer toward whichever side
        // of the hand (thumb vs pinky) is actively striking.
        const balance =
          pose.fingers[4] + 0.5 * pose.fingers[3] - (pose.fingers[0] + 0.5 * pose.fingers[1]);
        wrist.rotateY((dir * 0.038 * pose.drift - 0.045 * balance) * (1 - contact));
        const rise = 0.125 * breath + 0.08 * pose.lift + 0.064 * (1 - impact);
        wrist.rotateX(
          mix(-0.045 + 0.027 * impact + rise, (v) => v.wrist) + 0.07 * (calibrated - contact)
        );
        // Pivot close to the knuckles, so the wrist leads a jump without
        // sweeping the whole hand across the keys when rotating.
        const extension = pose.wide / 4;
        const angle = mix(
          -0.05 * pose.drift + 0.025 * dir * pose.lift - dir * 0.36 * extension,
          (v) => v.angle * dir
        );
        root.rotation.z = angle;
        const pivot = 1.35 * 11.4;
        root.position.set(
          pose.x + dir * 0.513 + Math.sin(angle) * pivot,
          mix(2.43 + pose.depth * 1.94 - 0.92 * extension + 0.35 * arch, (v) => v.y) -
            Math.cos(angle) * pivot +
            pose.reach +
            0.23 * pose.lift +
            rise * 2.2 * (1 - contact),
          mix(2.73 - 0.48 * extension + 0.4 * arch, (v) => v.z) +
            rise * 6.2 * (1 - contact) +
            pose.lift * 0.4 -
            pose.drop
        );
        fingers.forEach(({ base, mid, tip, restTip, q, p }, f) => {
          let curl =
            up[f] +
            (down[f] - up[f]) * pose.fingers[f] +
            0.04 * pose.lift +
            0.022 * (impact - pose.fingers[f]);
          if (f === 0) curl -= 0.16 * extension;
          if (f === 4) curl -= 0.1 * extension;
          base.quaternion.copy(q);
          const splay =
            spread[f] + stretch[f] * pose.wide * (f === 4 ? 0.7 + 0.3 * pose.fingers[f] : 1);
          const bend =
            f === 0
              ? 0.12 * (1 - extension)
              : f === 4
                ? 0.58 - 0.53 * extension + 0.23 * arch
                : 0.55 + curl * 0.32 + 0.32 * arch;
          const dip = f === 0 ? 0.04 : 0.2 + arch * (0.19 + 0.12 * (1 - pose.fingers[f]));
          base.rotateZ(mix(splay, (v) => v.joints[f][0]));
          const baseAngle = mix(curl, (v) => v.joints[f][1]);
          const midAngle =
            mix(bend, (v) => v.joints[f][2]) +
            pose.flex[f] -
            black[f] * [0, 0.36, 0.12, 0.1, 0.16][f] * arch;
          base.rotateX(baseAngle);
          mid.quaternion.copy(p);
          mid.rotateX(midAngle);
          anatomy?.digit(f, baseAngle, midAngle, pose);
          tip.quaternion.copy(restTip);
          tip.rotateX(mix(dip, (v) => v.joints[f][3]));
        });
        const onBlack = black.some((w) => w > 0);
        // The last pass uses full triangle footprints to lift only the
        // fingers obstructed by neighbouring keys before moving the wrist.
        const passes = onBlack ? 6 : 3;
        for (let iteration = 0; iteration < passes; iteration++) {
          const refine = onBlack && iteration === passes - 1;
          const { margins, padX } = probe(keyboard, refine);
          fingers.forEach(({ base, mid }, f) => {
            // Correct lateral pad error in local space. Limit abduction
            // at each iteration and preserve calibrated contact angles.
            const key = pose.contacts[f];
            if (!refine && key !== null && Number.isFinite(padX[f])) {
              const error = dir * (padX[f] - keyCenter(key));
              const turn = T.MathUtils.clamp(error * 0.31, -0.09, 0.09);
              base.rotateZ(turn * pose.fingers[f] * (1 - contact));
            }
            const target =
              0.36 * (1 - Math.min(1, pose.fingers[f] + 0.09 * black[f])) + 0.32 * pose.lift;
            const diff = margins[f] - (refine ? 0.012 : target);
            if ((refine && diff >= 0) || !Number.isFinite(diff)) return;
            const adjust = T.MathUtils.clamp(diff / (f === 0 ? 3.7 : 2.7), -0.21, 0.16);
            base.rotateX(adjust * (1 - contact));
            if (f !== 0) mid.rotateX(adjust * 0.12 * (1 - contact));
          });
        }
      });
      // If a neighbouring black key still intersects the posed mesh, lift
      // the entire wrist. A missed stroke is preferable to clipping.
      const check = hands.map((hand) => hand.probe(keyboard, true));
      const overlap = Math.max(0, check[0].high - check[1].low + 0.035);
      return hands.map(({ root, dir, probe }, i) => {
        root.position.x += (dir * overlap) / 2;
        const safe = overlap > 0 ? probe(keyboard, true) : check[i];
        const lift = Math.max(0, 0.008 - safe.min);
        root.position.z += lift;
        // Reuse the final full scan for planning. Its pad arrays are valid
        // until the next probe. The remaining correction is a pure translation.
        for (let f = 0; f < 5; f++) safe.padZ[f] += lift;
        return safe;
      });
    },
    measure(keyboard: ReturnType<typeof createKeyboard>) {
      return hands.map((hand) => hand.probe(keyboard, true));
    },
    dispose() {
      hands.forEach((h) => h.mesh.skeleton.dispose());
      if (display !== geometry) display.dispose();
      geometry.dispose();
      mat.dispose();
      detail?.dispose();
      skinTex?.dispose();
    }
  };
}
