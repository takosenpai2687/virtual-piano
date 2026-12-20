import { createServer } from 'vite';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
const server = await createServer({
  server: { middlewareMode: true, hmr: false },
  appType: 'custom'
});
try {
  const { sampleId, releases } = await server.ssrLoadModule('/src/services/pianoBank.ts');
  const { MidiConverter } = await server.ssrLoadModule('/src/services/midiConverter.ts');
  const files = new Set(['fx/pedalD1', 'fx/pedalD2', 'fx/pedalU1', 'fx/pedalU2']);
  for (let key = 21; key <= 108; key++) {
    const layers = new Set();
    for (let v = 1; v <= 127; v++) {
      const id = sampleId(key, v);
      layers.add(id % 100);
      files.add(Math.floor(id / 100) + '-' + (id % 100));
      const { hammer, tail } = releases(key, v);
      files.add('fx/' + hammer);
      if (tail) files.add('fx/' + tail);
    }
    assert.equal(layers.size, 16);
  }
  for (const name of files) assert(existsSync('src/assets/piano/' + name + '.mp3'), name);
  assert.equal(files.size, 641);
  const track = [
    0, 144, 60, 79, 48, 176, 64, 127, 48, 255, 81, 3, 15, 66, 64, 48, 128, 60, 0, 48, 176, 64, 0, 0,
    255, 47, 0
  ];
  const midi = Uint8Array.from([
    77,
    84,
    104,
    100,
    0,
    0,
    0,
    6,
    0,
    0,
    0,
    1,
    0,
    96,
    77,
    84,
    114,
    107,
    0,
    0,
    0,
    track.length,
    ...track
  ]);
  const [note] = await MidiConverter.parseMidiFile(midi.buffer);
  assert.equal(note.DurationMs, 1000);
  assert.deepEqual(note.Pedals, [
    { time: 250, value: 127 },
    { time: 1500, value: 0 }
  ]);
  console.log('Verified 88 keys x 127 velocities, all 641 assets, CC64 and tempo changes');
} finally {
  await server.close();
}
