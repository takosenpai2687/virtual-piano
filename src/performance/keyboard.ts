import * as T from 'three';
import { keyCenter } from './plan.ts';
import type { MidiNote } from '../types/piano';

export const length = 7.55;
export const MIN_KEY = 21;
export const KEY_COUNT = 88;
export const LEFT_EDGE = -9;
export const RIGHT_EDGE = 43;
export const CHEEK_WIDTH = 0;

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

function createKeyTextures() {
  if (typeof document === 'undefined') return null;
  const makeGrain = (baseRough: number, variance: number, streakX: number, streakY: number) => {
    const size = 256;
    const bCanvas = document.createElement('canvas');
    const rCanvas = document.createElement('canvas');
    bCanvas.width = rCanvas.width = size;
    bCanvas.height = rCanvas.height = size;
    const bCtx = bCanvas.getContext('2d');
    const rCtx = rCanvas.getContext('2d');
    if (!bCtx || !rCtx) return null;
    const bImg = bCtx.createImageData(size, size);
    const rImg = rCtx.createImageData(size, size);
    const hash = (x: number, y: number) => {
      const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
      return s - Math.floor(s);
    };
    const vn = (u: number, v: number, px: number, py: number) => {
      const fx = u * px,
        fy = v * py;
      const ix = Math.floor(fx),
        iy = Math.floor(fy);
      const tx = fx - ix,
        ty = fy - iy;
      const sx = tx * tx * (3 - 2 * tx),
        sy = ty * ty * (3 - 2 * ty);
      const x0 = ((ix % px) + px) % px,
        x1 = (x0 + 1) % px;
      const y0 = ((iy % py) + py) % py,
        y1 = (y0 + 1) % py;
      return (
        (hash(x0, y0) * (1 - sx) + hash(x1, y0) * sx) * (1 - sy) +
        (hash(x0, y1) * (1 - sx) + hash(x1, y1) * sx) * sy
      );
    };
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const g =
          vn(u, v, streakX, streakY) * 0.55 +
          vn(u, v, streakX * 2, streakY * 2) * 0.3 +
          vn(u, v, 64, 64) * 0.15;
        const bv = Math.round(Math.max(0, Math.min(255, g * 255)));
        const rv = Math.round(Math.max(0, Math.min(255, (baseRough + g * variance) * 255)));
        const idx = (y * size + x) * 4;
        bImg.data[idx] = bImg.data[idx + 1] = bImg.data[idx + 2] = bv;
        bImg.data[idx + 3] = 255;
        rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rv;
        rImg.data[idx + 3] = 255;
      }
    }
    bCtx.putImageData(bImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    const bumpMap = new T.CanvasTexture(bCanvas);
    const roughnessMap = new T.CanvasTexture(rCanvas);
    for (const tex of [bumpMap, roughnessMap]) {
      tex.wrapS = tex.wrapT = T.RepeatWrapping;
      tex.repeat.set(0.35, 0.25);
      tex.needsUpdate = true;
    }
    return { bumpMap, roughnessMap };
  };
  return {
    ivory: makeGrain(0.14, 0.1, 28, 6),
    ebony: makeGrain(0.11, 0.14, 44, 6)
  };
}

export function createKeyboard(scene: T.Scene) {
  const keyTex = createKeyTextures();
  const blackAt = new Map<number, number>(),
    whiteAt: number[] = [];
  const centers = Array.from({ length: KEY_COUNT }, (_, i) => keyCenter(i + MIN_KEY));
  centers.forEach((x, i) => (Number.isInteger(x) ? blackAt.set(x, i) : whiteAt.push(i)));
  const geometries = new Map<string, T.BufferGeometry>();

  const ivory = new T.Color('#f2f0eb'),
    ebony = new T.Color('#14161d'),
    accent = new T.Color('#ed2462');

  const bedWidth = RIGHT_EDGE - LEFT_EDGE; // 52 white keys
  const bedCenter = (LEFT_EDGE + RIGHT_EDGE) / 2; // 17

  // Opaque dark keybed strictly underneath the keys (no cabinet frame/borders),
  // leaving the canvas transparent above y = length for overhanging fingers.
  const keybedGeom = new T.PlaneGeometry(bedWidth, length + 0.08);
  const keybedMat = new T.MeshStandardMaterial({
    color: 0x0b0d13,
    roughness: 0.92,
    metalness: 0.05
  });
  const keybed = new T.Mesh(keybedGeom, keybedMat);
  keybed.position.set(bedCenter, (length + 0.04) / 2, -0.68);
  keybed.receiveShadow = true;
  scene.add(keybed);

  const keys = centers.map((x, i) => {
    const black = Number.isInteger(x);
    const left = blackAt.has(x - 0.5),
      right = blackAt.has(x + 0.5);
    const id = [black, left, right].join('/');
    if (!geometries.has(id)) geometries.set(id, body(black, left, right));
    const tex = black ? keyTex?.ebony : keyTex?.ivory;
    const material = new T.MeshPhysicalMaterial({
      color: black ? ebony : ivory,
      roughness: tex ? 1.0 : black ? 0.18 : 0.2,
      metalness: black ? 0.05 : 0,
      clearcoat: black ? 0.8 : 0.62,
      clearcoatRoughness: black ? 0.13 : 0.15,
      envMapIntensity: black ? 1.4 : 1.05,
      ...(tex
        ? {
            bumpMap: tex.bumpMap,
            bumpScale: black ? 0.0022 : 0.0012,
            roughnessMap: tex.roughnessMap
          }
        : {})
    });
    const mesh = new T.Mesh(geometries.get(id), material);
    mesh.position.set(x, 0, black ? blackHeight : 0);
    mesh.receiveShadow = true;
    mesh.castShadow = black;
    scene.add(mesh);
    return { mesh, black, events: [] as MidiNote[] };
  });
  const heights = new Float64Array(KEY_COUNT);
  return {
    prepare(notes: MidiNote[]) {
      for (const key of keys) key.events.length = 0;
      for (const n of notes) keys[n.Key - MIN_KEY]?.events.push(n);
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
          pressed.has(i + MIN_KEY) &&
          (!l || t - events[l - 1].TimeMs > events[l - 1].DurationMs * 1.67 + 100)
        )
          amount = 1;
        heights[i] = mesh.position.z = (black ? blackHeight : 0) - amount * (black ? 0.16 : 0.2);
        mesh.material.color.copy(black ? ebony : ivory).lerp(accent, amount * 0.92);
        mesh.material.emissive.copy(accent).multiplyScalar(amount * 0.36);
      });
    },
    // Conservative upper surface across a triangle's footprint. Also check
    // the neighbouring raised key when a finger straddles the edge.
    floor(x0: number, x1: number, y1: number) {
      if (y1 < 0 || x1 < LEFT_EDGE || x0 >= RIGHT_EDGE) return -Infinity;
      let z = -Infinity;
      const i0 = Math.max(0, Math.floor(x0 - LEFT_EDGE));
      const i1 = Math.min(whiteAt.length - 1, Math.floor(x1 - LEFT_EDGE));
      for (let i = i0; i <= i1; i++) z = Math.max(z, heights[whiteAt[i]]);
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
      keybedGeom.dispose();
      keybedMat.dispose();
      keyTex?.ivory?.bumpMap.dispose();
      keyTex?.ivory?.roughnessMap.dispose();
      keyTex?.ebony?.bumpMap.dispose();
      keyTex?.ebony?.roughnessMap.dispose();
    }
  };
}
