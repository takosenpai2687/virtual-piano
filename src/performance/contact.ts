import * as T from 'three';
import type { createKeyboard } from './keyboard';

type Keyboard = ReturnType<typeof createKeyboard>;

// Mirror GPU skinning with cached bind-space data. Testing triangles rather
// than just joint centres catches an edge of a nail above a neighbouring key.
export function contactProbe(
  mesh: T.SkinnedMesh,
  names: string[],
  world = new Float32Array(mesh.geometry.attributes.position.count * 3)
) {
  const g = mesh.geometry,
    s = mesh.skeleton;
  const { position, skinWeight, skinIndex } = g.attributes;
  const count = position.count;
  const bind = new Float32Array(count * 3),
    weights = new Float32Array(count * 4);
  const offsets = new Uint16Array(count * 4),
    finger = new Int8Array(count),
    distal = new Uint8Array(count);
  const pos = new T.Vector3();
  for (let i = 0; i < count; i++) {
    pos
      .fromBufferAttribute(position, i)
      .applyMatrix4(mesh.bindMatrix)
      .toArray(bind, i * 3);
    distal[i] = Number(s.bones[skinIndex.getX(i)].name.endsWith('_03'));
    finger[i] = names.indexOf(s.bones[skinIndex.getX(i)].name.split('_')[0]);
    for (let j = 0; j < 4; j++) {
      offsets[i * 4 + j] = skinIndex.getComponent(i, j) * 16;
      weights[i * 4 + j] = skinWeight.getComponent(i, j);
    }
  }
  // glTF stores relative corrections before skinning. Compact the sparse
  // offsets once, then reuse the posed surface across all IK iterations.
  const linear = new T.Matrix3().setFromMatrix4(mesh.bindMatrix);
  const deltas = (g.morphAttributes.position ?? []).map((attr) => {
    const data: number[] = [];
    for (let i = 0; i < count; i++) {
      pos.fromBufferAttribute(attr, i);
      if (!pos.lengthSq()) continue;
      pos.applyMatrix3(linear);
      data.push(3 * i, pos.x, pos.y, pos.z);
    }
    return new Float32Array(data);
  });
  const previous = new Float64Array(deltas.length).fill(NaN);
  const deformed = bind.slice();
  function morph() {
    const values = mesh.morphTargetInfluences;
    // The display mesh appends vein morphs outside the contact surface.
    if (!values || !previous.some((w, i) => w !== values[i])) return;
    for (let i = 0; i < previous.length; i++) previous[i] = values[i];
    deformed.set(bind);
    for (let i = 0; i < deltas.length; i++) {
      const w = values[i],
        data = deltas[i];
      if (!w) continue;
      for (let j = 0; j < data.length; j += 4) {
        const k = data[j];
        deformed[k] += data[j + 1] * w;
        deformed[k + 1] += data[j + 2] * w;
        deformed[k + 2] += data[j + 3] * w;
      }
    }
  }
  const idx = g.index!.array;
  const margins = new Float64Array(5),
    padX = new Float64Array(5),
    padY = new Float64Array(5),
    padZ = new Float64Array(5);
  function scan(keyboard: Keyboard, full: boolean) {
    mesh.parent!.updateWorldMatrix(true, true);
    s.update();
    morph();
    const m = s.boneMatrices!;
    margins.fill(Infinity);
    padZ.fill(Infinity);
    padX.fill(NaN);
    padY.fill(NaN);
    let low = Infinity,
      high = -Infinity,
      min = Infinity;
    for (let i = 0; i < count; i += full ? 1 : 4) {
      const k = i * 3,
        x = deformed[k],
        y = deformed[k + 1],
        z = deformed[k + 2];
      let u = 0,
        v = 0,
        h = 0;
      for (let p = i * 4; p < i * 4 + 4; p++) {
        const w = weights[p];
        if (!w) continue;
        const a = offsets[p];
        u += w * (m[a] * x + m[a + 4] * y + m[a + 8] * z + m[a + 12]);
        v += w * (m[a + 1] * x + m[a + 5] * y + m[a + 9] * z + m[a + 13]);
        h += w * (m[a + 2] * x + m[a + 6] * y + m[a + 10] * z + m[a + 14]);
      }
      world[k] = u;
      world[k + 1] = v;
      world[k + 2] = h;
      if (v >= -0.2) {
        low = Math.min(low, u);
        high = Math.max(high, u);
      }
      const d = finger[i];
      if (d >= 0 && distal[i] && h < padZ[d]) {
        padZ[d] = h;
        padX[d] = u;
        padY[d] = v;
      }
      if (!full && d >= 0) margins[d] = Math.min(margins[d], h - keyboard.floor(u, u, v));
    }
    if (full)
      for (let i = 0; i < idx.length; i += 3) {
        const a = 3 * idx[i],
          b = 3 * idx[i + 1],
          c = 3 * idx[i + 2];
        const h = Math.min(world[a + 2], world[b + 2], world[c + 2]);
        if (h > 0.53) continue;
        const y = Math.max(world[a + 1], world[b + 1], world[c + 1]);
        if (y < 0) continue;
        const floor = keyboard.floor(
          Math.min(world[a], world[b], world[c]),
          Math.max(world[a], world[b], world[c]),
          y
        );
        const gap = h - floor;
        min = Math.min(min, gap);
        const f = finger[(world[a + 2] === h ? a : world[b + 2] === h ? b : c) / 3];
        if (f >= 0) margins[f] = Math.min(margins[f], gap);
      }
    return { padX, padY, padZ, margins, low, high, min };
  }
  return scan;
}
