// Node 24+ | node scripts/check-anatomy.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { subdivideHand } from '../src/performance/subdivide.ts';
import { contactProbe } from '../src/performance/contact.ts';
import { createKeyboard } from '../src/performance/keyboard.ts';
import { createRig } from '../src/performance/rig.ts';
import { planHands, sampleHands } from '../src/performance/plan.ts';
import { MidiConverter } from '../src/services/midiConverter.ts';

function bytes(name) {
  return new Uint8Array(fs.readFileSync('public/' + name)).buffer;
}
const scene = new T.Scene();
const keyboard = createKeyboard(scene);
const asset = await new GLTFLoader().parseAsync(bytes('pianist.glb'), '');
const rig = createRig(scene, asset.scene);
const notes = await MidiConverter.parseMidiFile(bytes('Unravel - Animenz.mid'));
const plan = planHands(notes);
keyboard.prepare(notes);
const names = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const hands = [];
scene.traverse((mesh) => {
  if (!mesh.isSkinnedMesh) return;
  assert.equal(mesh.geometry.attributes.position.count, 15655);
  assert.equal(mesh.skeleton.bones.length, 28);
  assert.equal(mesh.morphTargetInfluences.length, 24);
  const world = new Float32Array(mesh.geometry.attributes.position.count * 3);
  hands.push({ mesh, world, probe: contactProbe(mesh, names, world) });
});
assert.equal(hands.length, 2);
assert.notEqual(hands[0].mesh.morphTargetInfluences, hands[1].mesh.morphTargetInfluences);
const relief = new Uint8Array(bytes('hands/relief.bin'));
assert.equal(relief.length, 320 * 430 * 4);
const targets = hands[0].mesh.morphTargetDictionary;
const dense = subdivideHand(hands[0].mesh.geometry, relief, targets);
const veins = dense.morphAttributes.position.slice(-2);
assert.notDeepEqual(veins[0].array, veins[1].array);
for (const attr of veins) assert(attr.array.slice(15655 * 3).some((x) => x < -0.001));
const base = hands[0].mesh.geometry;
assert.equal(dense.attributes.position.count, 31310);
assert.equal(dense.index.count, base.index.count + 6 * base.attributes.position.count);
// No split may introduce a crack or change the original UV boundaries.
function boundary(mesh) {
  const edges = new Map();
  const ids = mesh.index.array;
  for (let i = 0; i < ids.length; i++) {
    const a = ids[i],
      b = ids[i % 3 === 2 ? i - 2 : i + 1];
    assert.notEqual(a, b);
    const key = Math.min(a, b) * 65536 + Math.max(a, b);
    edges.set(key, (edges.get(key) ?? 0) + 1);
  }
  return new Set([...edges].filter(([, n]) => n === 1).map(([k]) => k));
}
assert.deepEqual(boundary(dense), boundary(base));
const denseCount = dense.attributes.position.count;
// Count new vertices that actually move under named corrective targets.
const regions = { veins: 0, tendons: 0, joints: 0, nails: 0 };
const moves = (i, prefix) =>
  names.some((name) => {
    const delta = dense.morphAttributes.position[targets[prefix + '_' + name]];
    return delta && Math.abs(delta.getZ(i)) > 0.0001;
  });
for (let i = base.attributes.position.count; i < denseCount; i++) {
  if (veins.some((attr) => Math.abs(attr.getZ(i)) > 0.0001)) regions.veins++;
  if (moves(i, 'extensor')) regions.tendons++;
  if (moves(i, 'knuckle') || moves(i, 'flex')) regions.joints++;
  if (dense.attributes.aNail.getX(i) > 0.1) regions.nails++;
}
for (const [name, count] of Object.entries(regions))
  assert(count > 0, 'No new vertices for ' + name);
let clearance = Infinity;
const expected = new T.Vector3(),
  actual = new T.Vector3();
let worst = 0,
  samples = 0;
function sample(t) {
  keyboard.update(t, new Set());
  rig.pose(sampleHands(plan, t), keyboard);
  scene.updateMatrixWorld(true);
  return hands.map(({ mesh, world, probe }, side) => {
    probe(keyboard, true);
    for (let i = 0; i < world.length / 3; i++) {
      mesh.localToWorld(mesh.getVertexPosition(i, expected));
      actual.fromArray(world, 3 * i);
      worst = Math.max(worst, actual.distanceTo(expected));
      samples++;
    }
    // Test the browser surface against the original solver and key tops.
    const original = mesh.geometry;
    mesh.geometry = dense;
    const level = mesh.morphTargetInfluences[targets.female] ? 0.64 : 1;
    mesh.morphTargetInfluences.push(side ? 0 : level, side ? level : 0);
    for (let i = 0; i < denseCount; i++) {
      mesh.localToWorld(mesh.getVertexPosition(i, expected));
      // The back of the hand now carries sculpted surface detail.
      if (
        i < original.attributes.position.count &&
        original.attributes.normal.getZ(i) > 0.3 &&
        !original.attributes.aNail.getX(i)
      ) {
        assert(expected.distanceTo(actual.fromArray(world, 3 * i)) < 0.00002);
      }
      clearance = Math.min(
        clearance,
        expected.z - keyboard.floor(expected.x, expected.x, expected.y)
      );
    }
    mesh.morphTargetInfluences.length -= 2;
    mesh.geometry = original;
    return { weights: mesh.morphTargetInfluences.slice(), surface: world.slice() };
  });
}
// Check the posed bones, not just the authored reference angles.
function checkOpenOctave() {
  const mesh = hands[1].mesh;
  const rest = asset.scene.getObjectByName('hand_mesh');
  for (const finger of ['index', 'middle', 'ring']) {
    for (const [joint, limit] of [
      ['_02', 0.42],
      ['_03', 0.23]
    ]) {
      const name = finger + joint;
      const angle = mesh.skeleton
        .getBoneByName(name)
        .quaternion.angleTo(rest.skeleton.getBoneByName(name).quaternion);
      assert(angle < limit, name + ' curled on an idle digit: ' + angle);
    }
  }
  const pads = rig.measure(keyboard)[1];
  for (const f of [0, 4]) {
    const gap = pads.padZ[f] - keyboard.floor(pads.padX[f], pads.padX[f], pads.padY[f]);
    assert(gap >= 0 && gap < 0.05, 'black octave lifted by ' + gap);
  }
}
const a = sample(109091);
checkOpenOctave();
const b = sample(117500);
const squeezes = Object.keys(targets).filter((k) => k.startsWith('squeeze_'));
assert.equal(squeezes.length, 9);
for (const name of squeezes) {
  const delta = dense.morphAttributes.position[targets[name]];
  assert(
    delta.array.some((x) => Math.abs(x) > 0.0002),
    name + ' is empty'
  );
  assert(
    a.some((pose, i) => pose.weights[targets[name]] !== b[i].weights[targets[name]]),
    name + ' is static'
  );
}
for (const side of [0, 1]) {
  assert.notDeepEqual(a[side].weights, b[side].weights);
  assert(a[side].weights.every((w) => w >= 0 && w <= 1));
}
sample(117840);
sample(31136);
assert.deepEqual(sample(109091), a, 'seeking must restore both posed surfaces');
assert(worst < 0.00002, 'probe differs from Three.js by ' + worst + ' white keys');
assert(clearance >= 0);
rig.setStyle('female');
const slim = sample(109091);
checkOpenOctave();
for (const side of [0, 1]) {
  assert.equal(slim[side].weights[hands[side].mesh.morphTargetDictionary.female], 1);
  assert.notDeepEqual(slim[side].surface, a[side].surface);
}
sample(117840);
assert(clearance >= 0, 'female mesh crosses the keys');
rig.setStyle('male');
assert.deepEqual(sample(109091), a);
assert(worst < 0.00002);
assert(clearance >= 0);
console.log({ samples, worst, denseCount, clearance, regions });
dense.dispose();
rig.dispose();
keyboard.dispose();
