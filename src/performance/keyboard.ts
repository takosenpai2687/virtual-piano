import * as T from 'three';
import type { sampleHands } from './plan';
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
const taper = 0.135;
const rake = 0.092;
const corner = 0.055;
// Balance rail behind the visible key bed, in white-key widths.
const pivot = 11.5;
const throwAngle = 0.019;
const approach = (n: MidiNote) => 59 - 31 * T.MathUtils.clamp(n.Vel / 127, 0, 1);

const smooth = (v: number) => T.MathUtils.smoothstep(v, 0, 1);

function body(black: boolean, left: boolean, right: boolean) {
  const y = black ? front : 0.065,
    b = black ? half - 0.027 : 0.466;
  const shape = new T.Shape();
  shape.moveTo(-b, y + corner);
  shape.quadraticCurveTo(-b, y, -b + corner, y);
  shape.lineTo(b - corner, y);
  shape.quadraticCurveTo(b, y, b, y + corner);
  if (black) {
    shape.lineTo(b, length + 0.05);
    shape.lineTo(-b, length + 0.05);
  } else {
    shape.lineTo(b, front - 0.075);
    if (right) shape.lineTo(0.18, front - 0.075);
    shape.lineTo(right ? 0.18 : b, length + 0.05);
    shape.lineTo(left ? -0.18 : -b, length + 0.05);
    if (left) shape.lineTo(-0.18, front - 0.075);
    shape.lineTo(-b, front - 0.075);
  }
  shape.closePath();
  const geometry = new T.ExtrudeGeometry(shape, {
    depth: black ? 0.83 : 0.63,
    bevelEnabled: true,
    curveSegments: 4,
    bevelThickness: black ? 0.047 : 0.027,
    bevelSize: 0.025,
    bevelSegments: black ? 5 : 3
  });
  geometry.translate(0, 0, black ? -0.877 : -0.657);
  if (black) {
    // Narrow the cap and rake its front into the existing collision envelope.
    const pos = geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      const rise = Math.max(0, 1 + z / blackHeight);
      const nose = 1 - smooth((pos.getY(i) - front - corner) / 0.32);
      pos.setX(i, pos.getX(i) * (1 - taper * rise));
      // Roll the last few bevel rings back towards the cap. Keep the
      // underside of the nose inside the original collision footprint.
      const shoulder = smooth((z + 0.052) / 0.052);
      pos.setY(i, pos.getY(i) + nose * (rake * rise + 0.074 * shoulder));
    }
    geometry.computeVertexNormals();
  }
  // Extrusion splits the bevel into separate triangles. Average normals
  // across their shared positions without welding the UV seams.
  const pos = geometry.attributes.position,
    normals = geometry.attributes.normal;
  const sums = new Map<string, T.Vector3>();
  const aliases: T.Vector3[] = [];
  const n = new T.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const key = [pos.getX(i), pos.getY(i), pos.getZ(i)].map((v) => Math.round(v * 1e5)).join(',');
    let sum = sums.get(key);
    if (!sum) sums.set(key, (sum = new T.Vector3()));
    aliases.push(sum);
    sum.add(n.fromBufferAttribute(normals, i));
  }
  for (const sum of sums.values()) sum.normalize();
  aliases.forEach(({ x, y, z }, i) => normals.setXYZ(i, x, y, z));
  return geometry;
}

export function createKeyboard(
  scene: T.Scene,
  shade?: (material: T.MeshPhysicalMaterial, index: number, black: boolean) => void
) {
  const blackAt = new Map<number, number>(),
    whiteAt: number[] = [];
  const centers = Array.from({ length: KEY_COUNT }, (_, i) => keyCenter(i + MIN_KEY));
  centers.forEach((x, i) => (Number.isInteger(x) ? blackAt.set(x, i) : whiteAt.push(i)));
  const geometries = new Map<string, T.BufferGeometry>();

  const ivory = new T.Color('#fffdf6'),
    ebony = new T.Color('#171a22'),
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
  // The second attachment carries only skin depth and diffusion weight.
  if (shade)
    keybedMat.onBeforeCompile = (shader) => {
      shader.fragmentShader =
        'layout(location=1) out vec4 skinInfo;\n' +
        shader.fragmentShader.replace(
          '#include <opaque_fragment>',
          '#include <opaque_fragment>\n skinInfo=vec4(0.);'
        );
    };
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
    // Authentic concert grand finish: deep matte-satin ebony top (only the 3D
    // beveled edges catch crisp rim highlights, no full-face mirror glare) & satin ivory.
    const material = new T.MeshPhysicalMaterial({
      color: black ? ebony : ivory,
      roughness: black ? 0.39 : 0.54,
      anisotropy: black ? 0.17 : 0,
      anisotropyRotation: Math.PI / 2,
      metalness: 0,
      clearcoat: black ? 0.09 : 0.025,
      clearcoatRoughness: black ? 0.32 : 0.48,
      specularIntensity: black ? 0.82 : 0.5
    });
    shade?.(material, i, black);
    const mesh = new T.Mesh(geometries.get(id), material);
    mesh.position.set(x, 0, black ? blackHeight : 0);
    mesh.receiveShadow = true;
    mesh.castShadow = black;
    scene.add(mesh);
    return { mesh, black, events: [] as MidiNote[] };
  });
  const slopes = new Float64Array(KEY_COUNT);
  // Intersect the rotated key plane at the actual depth of each pad.
  function surface(i: number, y: number) {
    return (keys[i].black ? blackHeight : 0) + slopes[i] * (Math.min(length + 0.08, y) - pivot);
  }
  const glow = new Float32Array(KEY_COUNT);
  function paint(i: number, amount: number) {
    const { mesh, black } = keys[i];
    mesh.material.color.copy(black ? ebony : ivory).lerp(accent, amount * 0.92);
    mesh.material.emissive.copy(accent).multiplyScalar(amount * 0.16);
  }
  return {
    prepare(notes: MidiNote[]) {
      for (const key of keys) key.events.length = 0;
      for (const n of notes) {
        const events = keys[n.Key - MIN_KEY]?.events;
        if (!events) continue;
        const last = events[events.length - 1];
        if (last?.TimeMs === n.TimeMs) {
          // Two MIDI voices can share a key. There is only one lever.
          events[events.length - 1] = {
            ...n,
            DurationMs: Math.max(n.DurationMs, last.DurationMs),
            Vel: Math.max(n.Vel, last.Vel)
          };
        } else events.push(n);
      }
    },
    update(t: number, pressed: Set<number>) {
      keys.forEach(({ events, black, mesh }, i) => {
        let l = 0,
          r = events.length;
        while (l < r) {
          const m = (l + r) >> 1;
          if (events[m].TimeMs <= t) l = m + 1;
          else r = m;
        }
        let amount = 0;
        for (let j = Math.max(0, l - 1); j <= l && j < events.length; j++) {
          const n = events[j],
            age = t - n.TimeMs;
          const next = events[j + 1];
          const lead = Math.min(
            approach(n),
            0.48 * (n.TimeMs - (events[j - 1]?.TimeMs ?? -Infinity))
          );
          const interval = next ? next.TimeMs - n.TimeMs : Infinity;
          const up = next ? interval - Math.min(approach(next), interval * 0.48) : Infinity;
          const release = Math.min(65, up * 0.68);
          const end = Math.min(n.DurationMs, up - release);
          if (age < -lead || age >= end + release) continue;
          amount = Math.max(
            amount,
            smooth((age + lead) / lead) * (1 - smooth((age - end) / release))
          );
        }
        if (pressed.has(i + MIN_KEY)) amount = 1;
        const angle = amount * throwAngle;
        mesh.rotation.x = angle;
        mesh.position.y = pivot * (1 - Math.cos(angle));
        mesh.position.z = (black ? blackHeight : 0) - pivot * Math.sin(angle);
        slopes[i] = Math.tan(angle);
        paint(i, amount);
      });
    },
    // Only change pigment after solving. Moving the key again would invalidate
    // the collision surface used by the planner and the current pose.
    highlight(
      poses: ReturnType<typeof sampleHands>,
      contacts: { padX: Float64Array; padY: Float64Array; padZ: Float64Array }[],
      manual: Set<number>
    ) {
      glow.fill(0);
      poses.forEach((pose, side) => {
        const { padX, padY, padZ } = contacts[side];
        pose.contacts.forEach((key, f) => {
          if (key === null || !pose.fingers[f]) return;
          const i = key - MIN_KEY;
          if (!keys[i]) return;
          const x = padX[f],
            y = padY[f],
            gap = padZ[f] - surface(i, y);
          const black = keys[i].black;
          if (!(y >= (black ? front + rake : 0.065) && y <= length && gap >= -0.01 && gap < 0.14))
            return;
          const dx = Math.abs(x - centers[i]);
          if (!(dx < (black ? (half - 0.027) * (1 - taper) : 0.466))) return;
          if (
            !black &&
            y >= front - 0.075 &&
            blackAt.has(Math.round(x)) &&
            Math.abs(x - Math.round(x)) < half + 0.03
          )
            return;
          const pressure = smooth(pose.fingers[f] / 0.85) * (1 - smooth((gap - 0.06) / 0.08));
          glow[i] = Math.max(glow[i], pressure);
        });
      });
      keys.forEach((_, i) => paint(i, manual.has(i + MIN_KEY) ? 1 : glow[i]));
    },
    top(key: number, y: number) {
      return surface(key - MIN_KEY, y);
    },
    // Conservative upper surface across a triangle's footprint. Also check
    // the neighbouring raised key when a finger straddles the edge.
    floor(x0: number, x1: number, y1: number) {
      if (y1 < 0 || x1 < LEFT_EDGE || x0 >= RIGHT_EDGE) return -Infinity;
      let z = -Infinity;
      const i0 = Math.max(0, Math.floor(x0 - LEFT_EDGE));
      const i1 = Math.min(whiteAt.length - 1, Math.floor(x1 - LEFT_EDGE));
      for (let i = i0; i <= i1; i++) z = Math.max(z, surface(whiteAt[i], y1));
      if (y1 >= front - 0.026) {
        for (let b = Math.ceil(x0 - half); b <= x1 + half; b++) {
          const idx = blackAt.get(b);
          if (idx !== undefined) z = Math.max(z, surface(idx, y1));
        }
      }
      return z;
    },
    dispose() {
      geometries.forEach((g) => g.dispose());
      keys.forEach((k) => k.mesh.material.dispose());
      keybedGeom.dispose();
      keybedMat.dispose();
    }
  };
}
