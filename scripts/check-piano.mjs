import { createServer } from 'vite';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
const server = await createServer({
  server: { middlewareMode: true, hmr: false },
  optimizeDeps: { noDiscovery: true },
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
  if (!existsSync('dist/index.html')) throw Error('Run npm run build before checking piano packs');
  const { default: manifest } = await server.ssrLoadModule('virtual:piano-packs');
  const { PianoPacks } = await server.ssrLoadModule('/src/services/pianoPacks.ts');
  globalThis.matchMedia = () => ({ matches: false });
  const requests = new Set();
  let calls = 0;
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls++;
    requests.add(url);
    return new Response(readFileSync('dist' + url));
  };
  try {
    const packs = new PianoPacks();
    const names = [...files];
    for (let i = 0; i < names.length; i += 16) {
      await Promise.all(
        names.slice(i, i + 16).map(async (name) => {
          const bytes = await packs.sample(name);
          assert(
            Buffer.from(bytes).equals(readFileSync('src/assets/piano/' + name + '.mp3')),
            name
          );
          structuredClone(bytes, { transfer: [bytes] });
        })
      );
    }
    assert.equal(requests.size, manifest.urls.length);
    assert.equal(calls, requests.size);
    const fetchPack = globalThis.fetch;
    const retry = new PianoPacks();
    let failures = 0;
    globalThis.fetch = async () => {
      failures++;
      return new Response('bad');
    };
    await assert.rejects(retry.sample('fx/pedalD1'), /length/);
    await assert.rejects(retry.sample('fx/pedalU1'), /temporarily/);
    assert.equal(failures, 1);
    globalThis.fetch = fetchPack;
    retry.allowRetry();
    await retry.sample('fx/pedalD1');
    const totals = [];
    for (const file of readdirSync('public').filter((n) => n.endsWith('.mid'))) {
      const notes = await MidiConverter.parseMidiFile(
        Uint8Array.from(readFileSync('public/' + file)).buffer
      );
      const names = new Set(
        [...files].filter((n) => manifest.urls[manifest.entries[n][0]].includes('-boot-'))
      );
      assert.equal(names.size, 14);
      for (const { Key, Vel } of notes) {
        if (Key < 21 || Key > 108) continue;
        const id = sampleId(Key, Vel);
        names.add(Math.floor(id / 100) + '-' + (id % 100));
        const { hammer, tail } = releases(Key, Vel);
        names.add('fx/' + hammer);
        if (tail) names.add('fx/' + tail);
      }
      const groups = new Set([...names].map((n) => manifest.entries[n][0]));
      totals.push([
        names.size,
        groups.size,
        [...names].reduce((s, n) => s + manifest.entries[n][2], 0) / 1e6,
        [...groups].reduce((s, i) => s + manifest.sizes[i], 0) / 1e6
      ]);
    }
    for (let j = 0; j < 4; j++) {
      const sorted = totals.map((row) => row[j]).sort((a, b) => a - b);
      console.log(
        ['Samples', 'Packs', 'Sample MB', 'Pack MB'][j],
        sorted[0],
        sorted[Math.floor(sorted.length / 2)],
        sorted.at(-1)
      );
    }
  } finally {
    globalThis.fetch = nativeFetch;
  }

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
