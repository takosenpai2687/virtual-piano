import fs from 'node:fs';
import assert from 'node:assert/strict';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MidiConverter } from '../src/services/midiConverter.ts';
import { keyCenter, planHands, sampleHands } from '../src/performance/plan.ts';
import { createRig } from '../src/performance/rig.ts';
import { createKeyboard, MIN_KEY, KEY_COUNT, length } from '../src/performance/keyboard.ts';

const scene = new T.Scene();
const keyboard = createKeyboard(scene);
const rig = createRig(
  scene,
  (
    await new GLTFLoader().parseAsync(
      new Uint8Array(fs.readFileSync('public/pianist.glb')).buffer,
      ''
    )
  ).scene
);
const pressed = new Set();
const feedback = process.argv.includes('--base')
  ? null
  : await import('../src/performance/feedback.ts');
const stats = {};
function record(name, fail) {
  const s = (stats[name] ??= { total: 0, failed: 0 });
  s.total++;
  if (fail) s.failed++;
}
for (const song of fs
  .readdirSync('public')
  .filter((n) => n.endsWith('.mid') && n.includes(process.env.PIECE ?? ''))
  .filter((_, i) => i % Number(process.env.SHARDS ?? 1) === Number(process.env.SHARD ?? 0))) {
  const notes = await MidiConverter.parseMidiFile(
    new Uint8Array(fs.readFileSync('public/' + song)).buffer
  );
  const start = performance.now();
  const plan = planHands(notes);
  keyboard.prepare(notes);
  const initial = performance.now();
  if (feedback) {
    const { applyEdit, refinePlan } = feedback;
    const replay = structuredClone(plan);
    const counts = refinePlan(plan, notes, rig, keyboard, (pair, t) =>
      applyEdit(replay, structuredClone(pair), t)
    );
    assert.deepEqual(replay, plan);
    console.error(
      song,
      counts,
      Math.round(initial - start),
      Math.round(performance.now() - initial)
    );
  }
  if (process.env.SAVE_PLANS)
    fs.writeFileSync(process.env.SAVE_PLANS + '/' + song + '.json', JSON.stringify(plan));
  const sampled = new Set(notes.filter((_, i) => i % 50 === 0).map((n) => n.TimeMs));
  for (const path of plan) {
    const occupied = Array(5).fill(null);
    const byKey = new Map(notes.map((n) => [n.TimeMs + '/' + n.Key, n]));
    for (const [j, p] of path.entries()) {
      const previous = path[j - 1];
      const count = p.keys.filter(Boolean).length;
      if (
        previous &&
        count === 1 &&
        previous.keys.filter(Boolean).length === 1 &&
        p.t - previous.t <= 400
      ) {
        const i = p.keys.findIndex(Boolean);
        if (p.keys[i] !== previous.keys.find(Boolean)) record('sameFinger', !!previous.keys[i]);
      }
      const xs = p.keys.filter(Boolean).map(keyCenter);
      if (count > 1) record('spanOverTenth', Math.max(...xs) - Math.min(...xs) > 9);
      p.keys.forEach((k, f) => {
        if (k === null) return;
        const n = byKey.get(p.t + '/' + k),
          old = occupied[f];
        record('overlap50', old && old.Key !== k && old.TimeMs + old.DurationMs > p.t + 50);
        occupied[f] = n;
      });
    }
  }
  for (const t of new Set(notes.map((n) => n.TimeMs))) {
    if (process.argv.includes('--sample') && !sampled.has(t)) continue;
    keyboard.update(t, pressed);
    const poses = sampleHands(plan, t);
    rig.pose(poses, keyboard);
    const hands = rig.measure(keyboard);
    record('mesh', hands[0].high >= hands[1].low || hands.some((h) => h.min < 0));
    poses.forEach((p, h) => {
      if (p.proximity !== 0) return;
      p.targets.forEach((key, f) => {
        if (key === null || key < MIN_KEY || key >= MIN_KEY + KEY_COUNT) return;
        const { padX, padY, padZ } = hands[h],
          x = keyCenter(key),
          y = padY[f];
        const dx = Math.abs(padX[f] - x);
        if (Number.isInteger(x)) {
          const gap = padZ[f] - keyboard.floor(x, x, y);
          const miss = !(dx < 0.263 && y > 2.91 && y < length && gap >= 0 && gap < 0.08);
          record('black', miss);
          record('blackFinger' + (f + 1), miss);
          if (sampled.has(t)) record('sampleBlack', miss);
          if (miss && process.argv.includes('--details'))
            console.log(JSON.stringify({ song, t, key, h, f, dx, y, gap }));
        } else {
          record('whiteX', !(dx < 0.48));
          // At the shoulder, the white-key surface narrows only on sides
          // with a black neighbour. Use the white top at the key front.
          const edge =
            y < 2.81
              ? 0.466
              : Number.isInteger(keyCenter(key + Math.sign(padX[f] - x)))
                ? 0.18
                : 0.466;
          const gap = padZ[f] - keyboard.floor(x, x, 1);
          record('whiteXYZ', !(dx < edge && y > 0.065 && y < length && gap >= 0 && gap < 0.12));
        }
      });
    });
  }
  console.error(song);
}
console.log(JSON.stringify(stats, null, 2));
rig.dispose();
keyboard.dispose();
