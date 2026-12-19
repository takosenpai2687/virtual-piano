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
  assert.equal(mesh.morphTargetInfluences.length, 14);
  const world = new Float32Array(mesh.geometry.attributes.position.count * 3);
  hands.push({ mesh, world, probe: contactProbe(mesh, names, world) });
});
assert.equal(hands.length, 2);
assert.notEqual(hands[0].mesh.morphTargetInfluences, hands[1].mesh.morphTargetInfluences);
const dense = subdivideHand(hands[0].mesh.geometry);
assert.equal(dense.index.count, hands[0].mesh.geometry.index.count * 4);
const denseCount = dense.attributes.position.count;
let clearance = Infinity;
const expected = new T.Vector3(),
  actual = new T.Vector3();
let worst = 0,
  samples = 0;
function sample(t) {
  keyboard.update(t, new Set());
  rig.pose(sampleHands(plan, t), keyboard);
  scene.updateMatrixWorld(true);
  return hands.map(({ mesh, world, probe }) => {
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
    for (let i = 0; i < denseCount; i++) {
      mesh.localToWorld(mesh.getVertexPosition(i, expected));
      if (i < original.attributes.position.count) {
        assert(expected.distanceTo(actual.fromArray(world, 3 * i)) < 0.00002);
      }
      clearance = Math.min(
        clearance,
        expected.z - keyboard.floor(expected.x, expected.x, expected.y)
      );
    }
    mesh.geometry = original;
    return { weights: mesh.morphTargetInfluences.slice(), surface: world.slice() };
  });
}
const a = sample(109091);
const b = sample(117500);
for (const side of [0, 1]) {
  assert.notDeepEqual(a[side].weights, b[side].weights);
  assert(a[side].weights.every((w) => w >= 0 && w <= 1));
}
sample(117840);
sample(31136);
assert.deepEqual(sample(109091), a, 'seeking must restore both posed surfaces');
assert(worst < 0.00002, 'probe differs from Three.js by ' + worst + ' white keys');
console.log({ samples, worst, denseCount, clearance });
assert(clearance >= 0);
dense.dispose();
rig.dispose();
keyboard.dispose();
