import * as T from 'three';
import { keyCenter } from './plan.ts';
import type { MidiNote } from '../types/piano';

export const length = 7.55;
const front = length * 0.382;
const blackHeight = 0.51;
const half = 0.29;
const smooth = (v: number) => T.MathUtils.smoothstep(v, 0, 1);

function body(black: boolean, left: boolean, right: boolean) {
  const y = black ? front : 0.065,
    b = black ? half - 0.027 : 0.466;
  const shape = new T.Shape();
  shape.moveTo(-b, y);
  shape.lineTo(b, y);
  if (!black) {
    shape.lineTo(b, front - 0.075);
    if (right) shape.lineTo(0.18, front - 0.075);
  }
  shape.lineTo(right && !black ? 0.18 : b, length + 0.05);
  shape.lineTo(left && !black ? -0.18 : -b, length + 0.05);
  if (!black) {
    if (left) shape.lineTo(-0.18, front - 0.075);
    shape.lineTo(-b, front - 0.075);
  }
  shape.closePath();
  const geometry = new T.ExtrudeGeometry(shape, {
    depth: black ? 0.83 : 0.63,
    bevelEnabled: true,
    bevelThickness: 0.027,
    bevelSize: 0.025,
    bevelSegments: 3
  });
  geometry.translate(0, 0, black ? -0.857 : -0.657);
  return geometry;
}

export function createKeyboard(scene: T.Scene) {
  const blackAt = new Map<number, number>(),
    whiteAt: number[] = [];
  const centers = Array.from({ length: 61 }, (_, i) => keyCenter(i + 36));
  centers.forEach((x, i) => (Number.isInteger(x) ? blackAt.set(x, i) : whiteAt.push(i)));
  const geometries = new Map<string, T.BufferGeometry>();
  const ivory = new T.Color('#eeeeed'),
    ebony = new T.Color('#171922'),
    accent = new T.Color('#ed2462');
  const keys = centers.map((x, i) => {
    const black = Number.isInteger(x);
    const left = blackAt.has(x - 0.5),
      right = blackAt.has(x + 0.5);
    const id = [black, left, right].join('/');
    if (!geometries.has(id)) geometries.set(id, body(black, left, right));
    const material = new T.MeshStandardMaterial({
      color: black ? ebony : ivory,
      roughness: black ? 0.42 : 0.54
    });
    const mesh = new T.Mesh(geometries.get(id), material);
    mesh.position.set(x, 0, black ? blackHeight : 0);
    mesh.receiveShadow = true;
    mesh.castShadow = black;
    scene.add(mesh);
    return { mesh, black, events: [] as MidiNote[] };
  });
  const heights = new Float64Array(61);
  return {
    prepare(notes: MidiNote[]) {
      for (const key of keys) key.events.length = 0;
      for (const n of notes) keys[n.Key - 36]?.events.push(n);
    },
    update(t: number, pressed: Set<number>) {
      keys.forEach(({ events, black, mesh }, i) => {
        let l = 0,
          r = events.length;
        while (l < r) {
          const m = (l + r) >> 1;
          if (events[m].TimeMs <= t + 36) l = m + 1;
          else r = m;
        }
        let amount = 0;
        for (let j = Math.max(0, l - 2); j < l; j++) {
          const n = events[j],
            age = t - n.TimeMs;
          const end = Math.min(n.DurationMs, (events[j + 1]?.TimeMs ?? Infinity) - n.TimeMs - 38);
          amount = Math.max(
            amount,
            smooth((age + 36) / 36) * (1 - smooth((age - Math.max(0, end)) / 65))
          );
        }
        if (
          !amount &&
          pressed.has(i + 36) &&
          (!l || t - events[l - 1].TimeMs > events[l - 1].DurationMs * 1.67 + 100)
        )
          amount = 1;
        heights[i] = mesh.position.z = (black ? blackHeight : 0) - amount * (black ? 0.16 : 0.2);
        mesh.material.color.copy(black ? ebony : ivory).lerp(accent, amount * 0.96);
        mesh.material.emissive.copy(accent).multiplyScalar(amount * 0.22);
      });
    },
    // Conservative upper surface across a triangle's footprint. Also check
    // the neighbouring raised key when a finger straddles the edge.
    floor(x0: number, x1: number, y1: number) {
      if (y1 < 0 || x1 < 0 || x0 >= 36) return -Infinity;
      let z = -Infinity;
      for (let i = Math.max(0, Math.floor(x0)); i <= Math.min(35, Math.floor(x1)); i++)
        z = Math.max(z, heights[whiteAt[i]]);
      if (y1 >= front - 0.026) {
        for (let b = Math.ceil(x0 - half); b <= x1 + half; b++) {
          const idx = blackAt.get(b);
          if (idx !== undefined) z = Math.max(z, heights[idx]);
        }
      }
      return z;
    },
    dispose() {
      geometries.forEach((g) => g.dispose());
      keys.forEach((k) => k.mesh.material.dispose());
    }
  };
}
