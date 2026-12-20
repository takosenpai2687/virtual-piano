// Node 24+  |  node scripts/check-hands.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MidiConverter } from '../src/services/midiConverter.ts';
import { attacks, keyCenter, planHands, sampleHands, clearance } from '../src/performance/plan.ts';
import { createRig } from '../src/performance/rig.ts';
import { applyEdit, refinePlan } from '../src/performance/feedback.ts';
import { MIN_KEY, KEY_COUNT, createKeyboard } from '../src/performance/keyboard.ts';

function file(name) {
  const bytes = fs.readFileSync('public/' + name);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
}
const scene = new T.Scene();
const keyboard = createKeyboard(scene);
const { scene: asset } = await new GLTFLoader().parseAsync(file('pianist.glb'), '');
const rig = createRig(scene, asset);
const pressed = new Set();
const inRange = process.argv.includes('--legacy-range')
  ? (key) => key >= 36 && key <= 96
  : (key) => key >= MIN_KEY && key < MIN_KEY + KEY_COUNT;
assert.equal(keyCenter(36), 0.5);
assert.equal(keyCenter(96), 35.5);
assert.equal(keyCenter(37), 1);
keyboard.update(0, pressed);
assert(keyboard.floor(1, 1, 4) > keyboard.floor(0.5, 0.5, 4));
assert.equal(keyboard.floor(1, 1, 2), 0);
// The skinned-pad solver must see exactly the plane rendered at each depth.
const note = (Key, TimeMs, DurationMs, Vel = 90) => ({ Key, TimeMs, DurationMs, Vel });
for (const key of [60, 61]) {
  const rest = keyboard.top(key, 4);
  keyboard.prepare([note(key, 500, 180, 35), note(key, 500, 60, 110), note(key, 580, 80)]);
  keyboard.update(500, pressed);
  const mesh = scene.children.find((o) => o.position.x === keyCenter(key));
  assert(keyboard.top(key, 3.5) < keyboard.top(key, 6));
  assert(keyboard.top(key, 6) < rest);
  for (const y of [3.5, 6]) {
    const point = mesh.localToWorld(new T.Vector3(0, y, 0));
    assert(Math.abs(point.z - keyboard.top(key, point.y)) < 1e-6);
    assert.equal(keyboard.floor(point.x, point.x, point.y), keyboard.top(key, point.y));
  }
  const bottom = keyboard.top(key, 4);
  keyboard.update(542, pressed);
  assert(keyboard.top(key, 4) > bottom);
  keyboard.update(580, pressed);
  assert.equal(keyboard.top(key, 4), bottom);
  keyboard.update(800, pressed);
  assert.equal(keyboard.top(key, 4), rest);
}
const unison = [note(60, 0, 180, 40), note(60, 0, 80, 108)];
assert.deepEqual(attacks(unison), attacks(unison.slice().reverse()));
assert.equal(attacks(unison)[0].group[0].end, 180);
assert.equal(attacks(unison)[0].group[0].vel, 108);
for (const key of [48, 72]) {
  for (const interval of [95, 275]) {
    const plan = planHands(
      Array.from({ length: 8 }, (_, i) => note(key, 500 + i * interval, interval - 20))
    );
    const path = plan.find((hand) => hand.length === 8);
    assert(path);
    const digits = path.map((p) => p.keys.indexOf(key));
    for (let i = 1; i < digits.length; i++) {
      assert.equal(Math.abs(digits[i] - digits[i - 1]), interval === 95 ? 1 : 0);
    }
  }
}
// Two hands playing simultaneous white-key intervals. Measure the
// actual distal skin rather than the nominal reach in the planner.
for (const top of [84, 86, 88]) {
  const notes = [48, 60, 72, top].map((Key) => ({ Key, TimeMs: 500, DurationMs: 500, Vel: 110 }));
  keyboard.prepare(notes);
  keyboard.update(500, pressed);
  const poses = sampleHands(planHands(notes), 500);
  assert(poses.every((p) => p.fingers[0] > 0.8 && p.fingers[4] > 0.8));
  rig.pose(poses, keyboard);
  scene.updateMatrixWorld(true);
  const mesh = scene.children.at(-1).getObjectByName('hand_mesh');
  const tips = [new T.Vector3(0, 0, Infinity), new T.Vector3(0, 0, Infinity)];
  for (let i = 0; i < mesh.geometry.attributes.position.count; i++) {
    const bone = mesh.skeleton.bones[mesh.geometry.attributes.skinIndex.getX(i)].name;
    if (bone !== 'thumb_03' && bone !== 'pinky_03') continue;
    const tip = tips[bone === 'thumb_03' ? 0 : 1];
    const v = mesh.localToWorld(mesh.getVertexPosition(i, new T.Vector3()));
    if (v.z < tip.z) tip.copy(v);
  }
  tips.forEach((v, i) => {
    assert(Math.abs(v.x - keyCenter(i ? top : 72)) < 0.45 && v.y > 0 && v.y < 2.88);
    const clearance = v.z - keyboard.floor(v.x, v.x, v.y);
    assert(clearance >= 0 && clearance < 0.25);
  });
  console.log(
    'C5 to MIDI',
    top,
    'projected pad span in white-key widths:',
    (tips[1].x - tips[0].x).toFixed(2)
  );
}
// Check the deformed fingertip skin, not just the number of planned attacks.
// The black keys are raised, so an X match alone can be a false positive.
function checkVoicing(t, plan, expected, maxGap = 0.05) {
  keyboard.update(t, pressed);
  const poses = sampleHands(plan, t);
  rig.pose(poses, keyboard);
  scene.updateMatrixWorld(true);
  const meshes = [];
  scene.traverse((obj) => {
    if (obj.isSkinnedMesh) meshes.push(obj);
  });
  assert.equal(meshes.length, 2);
  meshes.forEach((mesh, side) => {
    const names = ['thumb', 'index', 'middle', 'ring', 'pinky'].map((n) => n + '_03');
    const tips = names.map(() => new T.Vector3(0, 0, Infinity));
    const point = new T.Vector3();
    const indices = mesh.geometry.attributes.skinIndex;
    for (let i = 0; i < indices.count; i++) {
      const f = names.indexOf(mesh.skeleton.bones[indices.getX(i)].name);
      if (f < 0) continue;
      mesh.localToWorld(mesh.getVertexPosition(i, point));
      if (point.z < tips[f].z) tips[f].copy(point);
    }
    expected[side].forEach((midi, i) => {
      if (midi === null) return;
      const v = tips[i],
        x = keyCenter(midi),
        black = Number.isInteger(x);
      const msg = [t, midi, ...v.toArray()].join(' ');
      assert(poses[side].fingers[i] > 0.9, msg);
      assert(Math.abs(v.x - x) < (black ? 0.26 : 0.4), msg);
      assert(black ? v.y > 2.9 : v.y > 0 && v.y < 2.8, msg);
      const gap = v.z - keyboard.floor(v.x, v.x, v.y);
      assert(gap >= 0 && gap < maxGap, msg);
    });
  });
}

function checkCoverage(notes, plan) {
  const expected = new Map(),
    actual = new Map();
  for (const n of notes) {
    if (!expected.has(n.TimeMs)) expected.set(n.TimeMs, new Set());
    expected.get(n.TimeMs).add(n.Key);
  }
  for (const [side, path] of plan.entries())
    for (const pose of path) {
      const sample = sampleHands(plan, pose.t)[side];
      if (!actual.has(pose.t)) actual.set(pose.t, []);
      pose.keys.forEach((key, f) => {
        if (key === null) return;
        assert.equal(sample.targets[f], key);
        assert(sample.fingers[f] > 0.9);
        actual.get(pose.t).push(key);
      });
    }
  assert.equal(actual.size, expected.size);
  for (const [t, keys] of expected) {
    const assigned = actual.get(t);
    assert.equal(assigned.length, Math.min(keys.size, 10));
    assert.equal(new Set(assigned).size, assigned.length);
    assert(assigned.every((k) => keys.has(k)));
    assert(assigned.includes(Math.min(...keys)) && assigned.includes(Math.max(...keys)));
  }
  return [...actual.values()].reduce((sum, a) => sum + a.length, 0);
}
for (const base of [36, 69]) {
  const notes = Array.from({ length: 10 }, (_, i) => ({
    TimeMs: 500,
    Key: base + i * 2,
    DurationMs: 200,
    Vel: 95
  }));
  checkCoverage(notes, planHands(notes));
  notes.push({ ...notes[0] }, { ...notes[0], Key: base + 1 }, { ...notes[0], TimeMs: 501 });
  checkCoverage(notes, planHands(notes));
}
// Exercise both mirrored hands on every black-key pitch class.
for (const base of [37, 39, 42, 44, 46]) {
  const notes = [base, base + 12, base + 36, base + 48].map((Key) => ({
    Key,
    TimeMs: 500,
    DurationMs: 250,
    Vel: 100
  }));
  keyboard.prepare(notes);
  checkVoicing(500, planHands(notes), [
    [base + 12, null, null, null, base],
    [base + 36, null, null, null, base + 48]
  ]);
}
// A sustained key must survive an intervening attack by another finger.
// The shorter note must release independently, even before the next hand move.
const sustained = planHands(
  [
    [0, 72, 1000],
    [0, 76, 260],
    [300, 77, 260]
  ].map(([TimeMs, Key, DurationMs]) => ({ TimeMs, Key, DurationMs, Vel: 90 }))
);
function downAt(t) {
  return sampleHands(sustained, t)
    .flatMap((p) => p.contacts.filter((k, f) => k !== null && p.fingers[f] > 0.8))
    .sort();
}
assert.deepEqual(downAt(450), [72, 77]);
assert.deepEqual(downAt(800), [72]);
assert.deepEqual(downAt(1200), []);
for (const root of [0, 2, 4, 7, 9])
  for (const direction of [1, -1])
    for (const dt of [150, 400]) {
      const scale = [0, 2, 4, 5, 7, 9, 11, 12];
      if (direction < 0) scale.reverse();
      const notes = scale.flatMap((k, i) =>
        [36, 60].map((b) => ({
          Key: b + root + k,
          TimeMs: 500 + i * dt,
          DurationMs: dt - 5,
          Vel: 90
        }))
      );
      const hands = planHands(notes);
      hands.forEach((path, h) => {
        const ref = h ? '12312345' : '54321321';
        assert.equal(
          path.map((p) => p.keys.findIndex(Boolean) + 1).join(''),
          direction === 1 ? ref : [...ref].reverse().join('')
        );
      });
    }

// Count transitions in the initial beam plan separately from geometry feedback.
const transitions = { fastRepeats: 0, sameFinger: 0, hops: 0, largeMoves: 0 };
function countTransitions(path) {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i];
    if (b.t - a.t >= 125) continue;
    if (Math.abs(b.x - a.x) > 4) transitions.largeMoves++;
    for (const [f, key] of a.keys.entries()) {
      if (key === null) continue;
      if (b.keys[f] !== null && b.keys[f] !== key) transitions.hops++;
      if (
        a.keys.filter(Boolean).length === 1 &&
        b.keys.filter(Boolean).length === 1 &&
        b.keys.includes(key)
      ) {
        transitions.fastRepeats++;
        if (b.keys[f] === key) transitions.sameFinger++;
      }
    }
  }
}
let blackPads = 0,
  landed = 0;
let outside = 0,
  pads = 0,
  offCenter = 0;
let samples = 0,
  meshes = 0,
  hits = 0,
  total = 0,
  worst = 0;
for (const song of fs.readdirSync('public').filter((n) => n.endsWith('.mid'))) {
  const notes = await MidiConverter.parseMidiFile(file(song));
  const plan = planHands(notes);
  plan.forEach(countTransitions);
  keyboard.prepare(notes);
  if (!process.argv.includes('--base')) {
    const replay = structuredClone(plan);
    const stats = refinePlan(plan, notes, rig, keyboard, (pair, t) =>
      applyEdit(replay, structuredClone(pair), t)
    );
    assert.deepEqual(replay, plan, 'Worker edits must reproduce the validated plan for ' + song);
    if (song.startsWith('Unravel')) assert(stats.refingered > 0 && stats.redistributed > 0);
  }
  if (song.startsWith('Unravel')) {
    // A long right-hand chord over a moving left hand must remain planted
    // all the way to note-off, with or without worker feedback.
    for (const style of ['female', 'male']) {
      rig.setStyle(style);
      for (let t = 23409; t < 25135; t += 16) {
        keyboard.update(t, pressed);
        const poses = sampleHands(plan, t);
        const pads = rig.pose(poses, keyboard)[1];
        for (const key of [86, 94, 98]) {
          const f = poses[1].contacts.indexOf(key);
          assert(f >= 0 && poses[1].fingers[f] > 0.9, style + ' released ' + key + ' at ' + t);
          assert(Math.abs(pads.padX[f] - keyCenter(key)) < 0.22);
          assert(
            pads.padZ[f] - keyboard.top(key, pads.padY[f]) < 0.08,
            style + ' lifted ' + key + ' at ' + t
          );
        }
      }
      checkVoicing(25134, plan, [[], [86, null, 94, null, 98]], 0.08);
    }
    // Previously an eleventh in one hand. Without geometry feedback the
    // new split alone still leaves D5 and F5 hovering above the keys.
    if (!process.argv.includes('--base'))
      checkVoicing(197727, plan, [[65], [74, 77, null, 82]], 0.08);
    for (const t of [108636, 109091, 109145, 109204, 109240, 110909])
      checkVoicing(t, plan, [[], [82, null, null, null, 94]]);
    for (const t of [117500, 117841, 118182])
      checkVoicing(t, plan, [
        [62, null, 58, null, 55],
        [79, 81, 82, 86, 91]
      ]);
    for (const t of [31136, 31250, 31364])
      checkVoicing(t, plan, [
        [55, null, 50, null, 43],
        [57, 58, null, 62, 67]
      ]);
  }
  total += notes.length;
  outside += notes.filter((n) => !inRange(n.Key)).length;
  hits += checkCoverage(notes, plan);
  let prev = sampleHands(plan, 0);
  let closest = Infinity,
    when = 0;
  for (let t = 0; t <= notes.at(-1).TimeMs + 100; t += 16) {
    const hands = sampleHands(plan, t);
    const [l, r] = hands;
    const gap = r.x - l.x - clearance(l.wide) - clearance(r.wide);
    assert(gap >= -1e-5, song + ' at ' + t);
    if (gap < closest) {
      when = t;
      closest = gap;
    }
    for (let i = 0; i < 2; i++) worst = Math.max(worst, Math.abs(prev[i].x - hands[i].x));
    prev = hands;
    samples++;
  }
  // Inspect the entire deformed surface around each closest approach,
  // at evenly spaced attacks, and in the dense Unravel passage.
  const times = Array.from({ length: 11 }, (_, i) => when + i * 16 - 80);
  const start = times.length;
  for (let j = 0; j < notes.length; j += 50) times.push(notes[j].TimeMs);
  const end = times.length;
  if (song.startsWith('Unravel')) for (let t = 117500; t <= 119400; t += 16) times.push(t);
  for (const [index, t] of times.entries()) {
    keyboard.update(t, pressed);
    const poses = sampleHands(plan, t);
    rig.pose(poses, keyboard);
    const [l, r] = rig.measure(keyboard);
    // Check the playing surface, excluding the bevel at the front of the black key.
    if (index >= start && index < end) {
      poses.forEach((pose, side) => {
        if (pose.proximity !== 0) return;
        pose.targets.forEach((key, f) => {
          if (key === null || !inRange(key)) return;
          pads++;
          const x = keyCenter(key);
          const error = Math.abs([l, r][side].padX[f] - x);
          if (Number.isInteger(x)) {
            blackPads++;
            const { padY, padZ } = [l, r][side];
            const gap = padZ[f] - keyboard.floor(x, x, padY[f]);
            if (error < 0.263 && padY[f] > 2.91 && padY[f] < 7.55 && gap >= 0 && gap < 0.08)
              landed++;
            else if (process.argv.includes('--report-misses')) {
              const failed = [];
              if (!(error < 0.263)) failed.push('X');
              if (!(padY[f] > 2.91 && padY[f] < 7.55)) failed.push('Y');
              if (!(gap >= 0 && gap < 0.08)) failed.push('Z');
              const dx = [l, r][side].padX[f] - x;
              console.log(
                'MISS',
                JSON.stringify({
                  song,
                  t,
                  finger: (side ? 'R' : 'L') + (f + 1),
                  key,
                  dx,
                  y: padY[f],
                  gap,
                  failed
                })
              );
            }
          }
          if (!(error < (Number.isInteger(x) ? 0.29 : 0.48))) offCenter++;
        });
      });
    }
    assert(
      l.high < r.low && l.min >= 0 && r.min >= 0,
      song + ' at ' + t + ' ' + [l.high, r.low, l.min, r.min]
    );
    meshes++;
  }
}
console.log(transitions);
console.log({ samples, meshes, hits, total, worst, outside, pads, offCenter, blackPads, landed });
rig.dispose();
keyboard.dispose();
