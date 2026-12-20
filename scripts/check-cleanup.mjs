import assert from 'node:assert/strict';
import { planCleanup } from './oss-cleanup.mjs';
const local = ['assets/index-12345678.js', 'assets/piano-boot-0123456789abcdef.bin'];
const root = 'tako-piano/assets/';
const old = [
  '21-1-AB123456.mp3',
  'harmLFs5-AB123456.mp3',
  'rel81-AB123456.mp3',
  'pedalD1-AB123456.mp3',
  'index-abcd1234.js',
  'piano-boot-abcdef0123456789.bin'
].map((n) => root + n);
const keep = [
  'other/assets/index-abcdefgh.js',
  root + 'private-abcdefgh.js',
  root + 'user.mp3',
  root + 'notes/21-1-AB123456.mp3',
  ...local.map((n) => 'tako-piano/' + n)
];
const remote = new Map([...old, ...keep].map((n) => [n, 'etag']));
const plan = (previous, days) =>
  planCleanup('tako-piano', local, remote, previous, days * 86400000);
const first = plan({}, 0);
assert.deepEqual(first.remove, []);
assert.equal(Object.keys(first.state.pending).length, old.length);
assert.deepEqual(plan(first.state, 6).remove, []);
assert.deepEqual(plan(first.state, 7).remove, old);
remote.set(old[0], 'new-content');
assert.deepEqual(plan(first.state, 8).remove, old.slice(1));
assert.throws(() => planCleanup('', local, remote));
assert.deepEqual(
  planCleanup(
    'tako-piano',
    [...local, 'assets/index-abcd1234.js'],
    remote,
    first.state,
    9 * 86400000
  ).remove,
  old.slice(1).filter((n) => !n.endsWith('.js'))
);
console.log('Verified cleanup scope, grace period, changed objects and rollback');
