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

export type HandStyle = 'male' | 'female';

export async function loadSkin(style: HandStyle) {
  const loader = new T.TextureLoader();
  const textures = await Promise.allSettled(
    ['color', 'normal', 'orm', 'tissue'].map(async (name) => {
      const tex = await loader.loadAsync('/hands/' + style + '-' + name + '.png');
      tex.flipY = false;
      if (name === 'color') tex.colorSpace = T.SRGBColorSpace;
      return tex;
    })
  );
  const dispose = () =>
    textures.forEach((t) => {
      if (t.status === 'fulfilled') t.value.dispose();
    });
  const [color, normal, orm, tissue] = textures;
  if (
    color.status !== 'fulfilled' ||
    normal.status !== 'fulfilled' ||
    orm.status !== 'fulfilled' ||
    tissue.status !== 'fulfilled'
  ) {
    dispose();
    throw new Error('Incomplete skin textures: ' + style);
  }
  return {
    map: color.value,
    normalMap: normal.value,
    orm: orm.value,
    tissue: tissue.value,
    dispose
  };
}

export function createRig(
  scene: T.Scene,
  asset: T.Group,
  shade?: (material: T.MeshPhysicalMaterial) => void,
  relief?: Uint8Array
) {
  const baseMesh = asset.getObjectByName('hand_mesh') as T.SkinnedMesh;
  const octave = baseMesh.userData.openOctave as number[] | undefined;
  const roll = baseMesh.userData.octaveRoll as number[] | undefined;
  const browser = typeof document !== 'undefined';
  const detail = browser ? skinDetail(baseMesh, relief) : null;
  const tissueMap = { value: null as T.Texture | null };
  const mat = new T.MeshPhysicalMaterial({
    color: 0xdbab95,
    roughness: 0.56,
    metalness: 0,
    vertexColors: true,
    diffuseRoughness: 0.48,
    ior: 1.4,
    specularIntensity: 0.8,
    clearcoat: 0.29,
    clearcoatRoughness: 0.29,
    aoMapIntensity: 0.78
  });
  // Restrict the clear film to keratin, leaving the skin with one diffuse
  // and one broad dielectric lobe.
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.tissueMap = tissueMap;
    shader.uniforms.skinDetailMap = { value: detail };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aNail;
        attribute float aWarmth;
        varying vec4 vDetail;
        varying vec2 vTension;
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
        vTension = vec2(aWarmth, 1.0);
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
        varying vec2 vTension;
        uniform sampler2D skinDetailMap;
        uniform sampler2D tissueMap;`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float plate = vNail;
        float thin = 0.0;
        #ifdef USE_NORMALMAP
          vec3 tissue = texture2D(tissueMap,vNormalMapUv).rgb;
          thin = tissue.r;
          plate = mix(plate,tissue.g,.72);
          diffuseColor.rgb += vec3(.038,.026,.024)*tissue.b;
        #endif
        roughnessFactor = mix(roughnessFactor, 0.285, plate);
        #ifdef USE_NORMALMAP
          vec3 detail = texture2D(skinDetailMap, vDetail.xy).rgb * vDetail.z;
          float vein = mix(detail.g, detail.r, vDetail.w);
          float fold = detail.b * vTension.y;
          diffuseColor.rgb *= 1.0 - vec3(.104,.029,.012)*vein;
          diffuseColor.rgb *= 1.0 - vec3(.066,.103,.087)*fold;
          diffuseColor.rgb *= 1.0 - vec3(0.015,0.108,0.085)*vTension.x*vDetail.z;
          roughnessFactor += 0.065*fold + 0.045*vTension.x*vDetail.z;
          vec2 microUv = vNormalMapUv*vec2(2.9,3.8);
          float pore = texture2D(normalMap,microUv).g-0.5;
          float ridge = texture2D(normalMap,vNormalMapUv*vec2(4.0,0.65)).r-0.5;
          roughnessFactor += mix(0.055*pore,0.085*ridge,vNail);
          // Absorption softens the cool vein tint below thicker tissue.
          diffuseColor.rgb *= 1.0 - vec3(.05,.008,.0)*vein*(1.0-thin);
          // Pigment variations follow the skin UVs through every pose.
          float grain = texture2D(normalMap, vNormalMapUv).r - 0.5;
          diffuseColor.rgb *= 1.0 + grain * vec3(0.10, 0.22, 0.18) * (1.0 - vNail);
        #endif`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        #ifdef USE_NORMALMAP
          float relief = 0.028 * vein - (0.04+0.045*vTension.y)*fold
            + mix(0.046*pore,0.035*ridge,vNail);
          normal = normalize(normal - tbn * vec3(dFdx(relief), dFdy(relief), 0.0));
        #endif`
      )
      .replace(
        '#include <lights_physical_fragment>',
        `#include <lights_physical_fragment>
        material.clearcoat *= plate;`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        // Estimate through-light from the baked tissue path and each
        // directional light. Use geometric normals to keep pores out of transmission.
        #if NUM_DIR_LIGHTS > 0
        float distanceInSkin = -log(max(thin,.015));
        vec3 attenuation = exp(-distanceInSkin*vec3(.69,1.71,2.52));
        vec3 through = vec3(0.);
        for(int i=0;i<NUM_DIR_LIGHTS;i++){
          vec3 l=directionalLights[i].direction;
          float back=dot(-nonPerturbedNormal,l);
          float wrap=smoothstep(-.27,.84,back);
          float forward=pow(max(0.,dot(-l,geometryViewDir)),3.);
          through+=directionalLights[i].color * wrap * (.115+.14*forward);
        }
        reflectedLight.indirectDiffuse+=diffuseColor.rgb * (1.-plate) * attenuation * through;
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
  const display = browser
    ? subdivideHand(geometry, relief, baseMesh.morphTargetDictionary)
    : geometry;
  if (display !== geometry) prepareNormals(display);
  const hands = [-1, 1].map((dir) => {
    const root = clone(asset);
    const mesh = root.getObjectByName('hand_mesh') as T.SkinnedMesh;
    const probe = contactProbe(mesh, names);
    mesh.geometry = display;
    if (
      display !== geometry &&
      relief &&
      mesh.morphTargetInfluences &&
      mesh.morphTargetDictionary
    ) {
      const values = mesh.morphTargetInfluences;
      mesh.morphTargetDictionary = {
        ...mesh.morphTargetDictionary,
        vein_left: values.length,
        vein_right: values.length + 1
      };
      values.push(dir < 0 ? 1 : 0, dir > 0 ? 1 : 0);
    }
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
    setStyle(style: HandStyle, skin?: Awaited<ReturnType<typeof loadSkin>>) {
      for (const { mesh, dir } of hands) {
        const target = mesh.morphTargetDictionary?.female;
        const veins = mesh.morphTargetDictionary;
        if (veins && veins.vein_left !== undefined) {
          const side = dir < 0 ? veins.vein_left : veins.vein_right;
          mesh.morphTargetInfluences![side] = style === 'female' ? 0.64 : 1;
        }
        if (target !== undefined) mesh.morphTargetInfluences![target] = Number(style === 'female');
      }
      if (!skin) return;
      mat.color.set(0xffffff);
      tissueMap.value = skin.tissue;
      mat.map = skin.map;
      mat.normalMap = skin.normalMap;
      // glTF ORM channels: R occlusion, G roughness, B metalness (zero for skin).
      mat.aoMap = mat.roughnessMap = mat.metalnessMap = skin.orm;
      mat.roughness = mat.metalness = 1;
      mat.needsUpdate = true;
    },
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
        // Some measured octaves use wide=0. Use their physical span and
        // continuous voicing weights so fingers don't snap at note changes.
        const opening = mix(T.MathUtils.smoothstep(pose.wide, 0, 2.3), (v) =>
          T.MathUtils.smoothstep(v.offsets[v.offsets.length - 1], 3, 7)
        );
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
          // Interpolate free digits toward the Blender spread pose. Restore
          // the full measured joint chain before each pad reaches its key.
          const idle = 1 - T.MathUtils.smoothstep(pose.fingers[f], 0.04, 0.81);
          const relax = octave && f > 0 && f < 4 ? idle * (0.33 + 0.67 * opening) : 0;
          const joint = (base: number, j: number) => {
            const measured = mix(base, (v) => v.joints[f][j]);
            return relax ? T.MathUtils.lerp(measured, octave![4 * f + j], relax) : measured;
          };
          base.rotateZ(joint(splay, 0));
          const baseAngle = joint(curl, 1);
          const midAngle =
            joint(bend, 2) + pose.flex[f] - black[f] * [0, 0.36, 0.12, 0.1, 0.16][f] * arch;
          base.rotateX(baseAngle);
          if (roll)
            base.rotateY(roll[f] * (f === 4 ? mix(0, (v) => (v.blackThumb ? 1 : 0)) : relax));
          mid.quaternion.copy(p);
          mid.rotateX(midAngle);
          // Let the nail follow the middle phalanx as the hand opens.
          // Keep the authored thumb and measured chord contacts intact.
          const coupling = f === 0 ? 0 : (1 - calibrated) * (0.45 + 0.45 * idle) * (1 - relax);
          const distalAngle = T.MathUtils.lerp(
            joint(dip, 3),
            T.MathUtils.clamp(midAngle * (0.43 - 0.12 * pose.fingers[f]), 0.03, 0.43),
            coupling
          );
          anatomy?.digit(f, baseAngle, midAngle, distalAngle, pose);
          tip.quaternion.copy(restTip);
          tip.rotateX(distalAngle);
        });
        const onBlack = black.some((w) => w > 0);
        // The last pass uses full triangle footprints to lift only the
        // fingers obstructed by neighbouring keys before moving the wrist.
        const passes = onBlack ? 6 : 3;
        for (let iteration = 0; iteration < passes; iteration++) {
          const refine = onBlack && iteration === passes - 1;
          const { margins, padX, padY, padZ } = probe(keyboard, refine);
          fingers.forEach(({ base, mid }, f) => {
            // Correct lateral pad error in local space. Limit abduction
            // at each iteration and preserve calibrated contact angles.
            const key = pose.contacts[f];
            if (!refine && key !== null && Number.isFinite(padX[f])) {
              const error = dir * (padX[f] - keyCenter(key));
              const turn = T.MathUtils.clamp(error * 0.31, -0.09, 0.09);
              base.rotateZ(turn * pose.fingers[f] * (1 - contact));
            }
            // Keep the unloaded pads beside a planted finger, not directly
            // above it. Resolve only the lateral component still needed after
            // accounting for height and playing depth. Thumb opposition is free.
            if (!refine && f > 0 && pose.fingers[f] < 0.8 && contact < 1) {
              const free = 1 - T.MathUtils.smoothstep(pose.fingers[f], 0, 0.8);
              let steer = 0;
              for (let j = Math.max(1, f - 1); j <= Math.min(4, f + 1); j++) {
                if (j === f || !Number.isFinite(padX[j] + padX[f])) continue;
                const side = Math.sign(j - f);
                const radius = j === 4 || f === 4 ? 0.63 : 0.72;
                const square =
                  radius * radius - (padY[j] - padY[f]) ** 2 - (padZ[j] - padZ[f]) ** 2;
                if (square <= 0) continue;
                const clearance = dir * side * (padX[j] - padX[f]);
                steer +=
                  side * Math.max(0, Math.sqrt(square) - clearance) * (0.5 + 0.5 * pose.fingers[j]);
              }
              base.rotateZ(T.MathUtils.clamp(steer * 0.23, -0.045, 0.045) * free * (1 - contact));
            }
            const target =
              0.36 * (1 - Math.min(1, pose.fingers[f] + 0.09 * black[f])) + 0.32 * pose.lift;
            const diff = margins[f] - (refine ? 0.012 : target);
            if ((refine && diff >= 0) || !Number.isFinite(diff)) return;
            const adjust = T.MathUtils.clamp(diff / (f === 0 ? 3.7 : 2.7), -0.21, 0.16);
            // An extended idle finger can now reach a raised neighbour. Lift it
            // locally instead of lifting all planted pads with the entire wrist.
            const free = 1 - T.MathUtils.smoothstep(pose.fingers[f], 0.04, 0.81);
            const correction = adjust * (1 - contact + (adjust < 0 ? contact * free : 0));
            base.rotateX(correction);
            if (f !== 0) mid.rotateX(correction * 0.12);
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
    }
  };
}
