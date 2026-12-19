import fs from 'node:fs';
import { MidiConverter } from '../src/services/midiConverter.ts';
import { planHands, keyCenter } from '../src/performance/plan.ts';
for (const width of [6, 32, undefined]) {
  let start = performance.now(),
    same = 0,
    all = 0,
    span = 0,
    over = 0,
    counts = 0;
  for (const song of fs.readdirSync('public').filter((s) => s.endsWith('.mid'))) {
    const notes = await MidiConverter.parseMidiFile(
      new Uint8Array(fs.readFileSync('public/' + song)).buffer
    );
    const map = new Map(notes.map((n) => [n.TimeMs + '/' + n.Key, n]));
    for (const path of planHands(notes, width)) {
      let prev = null,
        held = [];
      for (const p of path) {
        const keys = p.keys.filter(Boolean);
        if (keys.length > 1) {
          counts++;
          if (Math.max(...keys.map(keyCenter)) - Math.min(...keys.map(keyCenter)) > 9) span++;
        }
        if (
          prev &&
          p.t - prev.t <= 400 &&
          keys.length === 1 &&
          prev.keys.filter(Boolean).length === 1 &&
          !prev.keys.includes(keys[0])
        ) {
          all++;
          if (prev.keys[p.keys.indexOf(keys[0])]) same++;
        }
        p.keys.forEach((k, i) => {
          if (!k) return;
          let old = held[i];
          if (old && k !== old.Key && old.TimeMs + old.DurationMs > p.t + 50) over++;
          held[i] = map.get(p.t + '/' + k);
        });
        prev = p;
      }
    }
  }
  console.log({ width, all, same, counts, span, over, ms: performance.now() - start });
}
