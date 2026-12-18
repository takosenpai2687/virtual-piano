import { voicings } from './voicings.ts';
import * as T from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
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

export function createRig(scene: T.Scene, asset: T.Group) {
  const mat = new T.MeshStandardMaterial({
    color: 0xe8ad96,
    roughness: 0.49,
    metalness: 0,
    vertexColors: true
  });
  // Tint the distal pads and joints in bind space so blush follows the skin.
  const geometry = (asset.getObjectByName('hand_mesh') as T.SkinnedMesh).geometry;
  const position = geometry.getAttribute('position');
  // Cup the palm across the metacarpals, tapering to zero at wrist and digits.
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i);
    const arch = Math.exp(-(((x - 0.01) / 0.135) ** 2 + ((y - 1.1) / 0.115) ** 2));
    position.setZ(i, position.getZ(i) - 0.032 * arch);
  }
  geometry.computeVertexNormals();
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i),
      x = position.getX(i);
    const warmth = Math.max(
      T.MathUtils.smoothstep(y, 1.28, 1.5),
      0.55 * Math.exp(-Math.pow((y - 1.16) / 0.065, 2)),
      T.MathUtils.smoothstep(-x, 0.22, 0.32)
    );
    colors.set([1, 0.99 - 0.18 * warmth, 1 - 0.13 * warmth], i * 3);
  }
  geometry.setAttribute('color', new T.BufferAttribute(colors, 3));
  const hands = [-1, 1].map((dir) => {
    const root = clone(asset);
    const mesh = root.getObjectByName('hand_mesh') as T.SkinnedMesh;
    mesh.material = mat;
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
      probe: contactProbe(mesh, names)
    };
  });

  return {
    visible(show: boolean) {
      hands.forEach(({ root }) => (root.visible = show));
    },
    pose(poses: ReturnType<typeof sampleHands>, keyboard: ReturnType<typeof createKeyboard>) {
      hands.forEach(({ root, dir, fingers, wrist, rest, probe }, i) => {
        const pose = poses[i];
        const { weights, breath } = pose;
        const calibrated = weights.reduce((a, b) => a + b);
        const mix = (base: number, get: (v: (typeof voicings)[number]) => number) =>
          weights.reduce((value, w, j) => value + w * get(voicings[j]), base * (1 - calibrated));
        const contact = calibrated * T.MathUtils.smoothstep(Math.max(...pose.fingers), 0, 0.93);
        const arch = (1 - calibrated) * (1 - pose.wide / 4);
        const impact = Math.max(...pose.fingers);
        const black = pose.targets.map((key, f) =>
          key !== null && Number.isInteger(keyCenter(key)) ? pose.fingers[f] * (1 - contact) : 0
        );
        wrist.quaternion.copy(rest);
        wrist.rotateY(dir * 0.038 * pose.drift * (1 - contact));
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
            pose.lift * 0.4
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
          base.rotateX(mix(curl, (v) => v.joints[f][1]));
          mid.quaternion.copy(p);
          mid.rotateX(
            mix(bend, (v) => v.joints[f][2]) - black[f] * [0, 0.36, 0.12, 0.1, 0.16][f] * arch
          );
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
            const key = pose.targets[f];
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
      hands.forEach(({ root, dir, probe }, i) => {
        root.position.x += (dir * overlap) / 2;
        const safe = overlap > 0 ? probe(keyboard, true) : check[i];
        root.position.z += Math.max(0, 0.008 - safe.min);
      });
    },
    measure(keyboard: ReturnType<typeof createKeyboard>) {
      return hands.map((hand) => hand.probe(keyboard, true));
    },
    dispose() {
      hands.forEach((h) => h.mesh.skeleton.dispose());
      geometry.dispose();
      mat.dispose();
    }
  };
}
