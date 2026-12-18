// Run from the repository root with Node 24+ and midi-file 1.2.4 (see the report).
const fs = require('node:fs');
const { parseMidi } = require('midi-file');
const { MidiConverter } = require('../src/services/midiConverter.ts');

async function audit(file) {
  const bytes = fs.readFileSync('public/' + file);
  const original = await MidiConverter.parseMidiFile(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  );
  const { header, tracks } = parseMidi(bytes);
  if (!header.ticksPerBeat || header.format === 2) throw Error('Expected type 0/1 with PPQ');
  const events = tracks
    .flatMap((track, index) => {
      let tick = 0;
      return track.map((e) => ({ ...e, track: index, tick: (tick += e.deltaTime) }));
    })
    .sort((a, b) => a.tick - b.tick);
  let tick = 0,
    ms = 0,
    tempo = 500000,
    end = 0,
    peakHeld = 0,
    peakMs = 0,
    unmatched = 0;
  const starts = [],
    active = new Map(),
    perKey = new Map(),
    tempos = new Set(),
    channels = new Set(),
    parts = new Set(),
    chords = new Map();
  for (const e of events) {
    ms += ((e.tick - tick) * tempo) / header.ticksPerBeat / 1000;
    tick = e.tick;
    if (e.type === 'setTempo') {
      tempo = e.microsecondsPerBeat;
      tempos.add(tempo);
    }
    if (e.type !== 'noteOn' && e.type !== 'noteOff') continue;
    const k = e.noteNumber;
    const id = [e.track, e.channel, k].join('/');
    if (e.type === 'noteOn') {
      starts.push({ k, ms });
      parts.add(e.track);
      channels.add(e.channel);
      if (!chords.has(tick)) chords.set(tick, { keys: new Set(), ms });
      chords.get(tick).keys.add(k);
      active.set(id, (active.get(id) || 0) + 1);
      perKey.set(k, (perKey.get(k) || 0) + 1);
    } else {
      if (!active.get(id)) {
        unmatched++;
        continue;
      }
      end = ms;
      active.set(id, active.get(id) - 1);
      if (perKey.get(k) === 1) perKey.delete(k);
      else perKey.set(k, perKey.get(k) - 1);
    }
    // Record occupancy only at the end of each tick below.
    e.held = perKey.size;
    e.ms = ms;
  }
  const notes = events.filter((e) => e.held !== undefined);
  notes.forEach((e, i) => {
    if (notes[i + 1]?.tick !== e.tick && e.held > peakHeld) {
      peakHeld = e.held;
      peakMs = e.ms;
    }
  });
  const keys = starts.map((n) => n.k);
  const appEnd = Math.max(0, ...original.map((n) => n.TimeMs + n.DurationMs));
  const largest = [...chords.values()].sort((a, b) => b.keys.size - a.keys.size)[0];
  const off = (k) => k < 36 || k > 96;
  let j = 0,
    peakRate = 0,
    rateMs = 0;
  for (let i = 0; i < starts.length; i++) {
    while (starts[i].ms - starts[j].ms >= 1000) j++;
    if (i - j + 1 > peakRate) {
      peakRate = i - j + 1;
      rateMs = starts[j].ms;
    }
  }
  return {
    file,
    tracksWithNotes: parts.size,
    channels: channels.size,
    noteOn: keys.length,
    appNotes: original.length,
    uniqueTickKeys: [...chords.values()].reduce((n, c) => n + c.keys.size, 0),
    low: Math.min(...keys),
    high: Math.max(...keys),
    outside61: keys.filter(off).length,
    appOutside61: original.filter((n) => off(n.Key)).length,
    outside88: keys.filter((k) => k < 21 || k > 108).length,
    tempoEvents: events.filter((e) => e.type === 'setTempo').length,
    distinctTempos: tempos.size,
    cc64: events.filter((e) => e.type === 'controller' && e.controllerType === 64).length,
    maxOn: largest?.keys.size || 0,
    maxOnMs: Math.round(largest?.ms || 0),
    peakHeld,
    peakHeldMs: Math.round(peakMs),
    peakRate,
    peakRateMs: Math.round(rateMs),
    lastOffMs: Math.round(end),
    appLastOffMs: appEnd,
    unmatched: unmatched + [...active.values()].reduce((a, b) => a + b, 0)
  };
}

(async () => {
  const rows = [];
  for (const file of fs
    .readdirSync('public')
    .filter((f) => /\.mid$/i.test(f))
    .sort())
    rows.push(await audit(file));
  const quote = (v) => (typeof v === 'string' ? '"' + v.replaceAll('"', '""') + '"' : v);
  console.log(Object.keys(rows[0]).join(','));
  for (const row of rows) console.log(Object.values(row).map(quote).join(','));
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
