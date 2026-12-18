// Small offline experiment for known hands. Run from the repository root.
// Costs and reach limits are illustrative, not anatomical measurements.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { parseMidi } = require('midi-file');

const axis = [0, 0.5, 1, 1.5, 2, 3, 3.5, 4, 4.5, 5, 5.5, 6];
const x = (k) => 7 * Math.floor(k / 12) + axis[k % 12];
const black = (k) => !Number.isInteger(x(k));
const fingers = [1, 2, 3, 4, 5];
// Key centre distances in white-key widths. Relaxed and maximum for this probe.
const span = {
  12: [1.6, 4.5],
  13: [2.7, 5.5],
  14: [3.8, 6.5],
  15: [5.2, 7.5],
  23: [1, 2.5],
  24: [2, 3.5],
  25: [3.1, 5],
  34: [1, 2],
  35: [2.1, 3.5],
  45: [1, 2.5]
};
const pair = (f, g) => span[10 * Math.min(f, g) + Math.max(f, g)];
function poseCost(notes, dir) {
  if (notes.length > 5) return Infinity;
  let cost = 0;
  for (let i = 0; i < notes.length; i++)
    for (let j = 0; j < i; j++) {
      const a = notes[i],
        b = notes[j],
        dx = dir * (x(a.k) - x(b.k));
      if ((a.f - b.f) * dx <= 0) return Infinity;
      const [relaxed, limit] = pair(a.f, b.f);
      if (Math.abs(dx) > limit) return Infinity;
      cost += 0.3 * (Math.abs(dx) - relaxed) ** 2;
    }
  return cost;
}
function transition(a, b, dir) {
  const dx = dir * (x(b.k) - x(a.k)),
    df = b.f - a.f;
  if (dx === 0) return df === 0 ? 0 : 0.65;
  const gap = Math.max(0, b.t - a.end);
  // A rest permits a fresh position. An intervening note permits a return.
  if (gap >= 280) return 0;
  let effort;
  if (!df) effort = 5 + Math.abs(dx);
  else if (dx * df > 0) effort = 0.45 * (Math.abs(dx) - pair(a.f, b.f)[0]) ** 2;
  else {
    const pivot = a.f === 1 ? b.f : b.f === 1 ? a.f : 0;
    effort = ([2, 3, 4].includes(pivot) ? (pivot === 3 ? 1.1 : 1.6) : 7) + Math.abs(dx) * 0.4;
    if (black(a.f === 1 ? a.k : b.k)) effort += 1;
  }
  return Math.min(effort, 4 + 0.1 * Math.abs(dx)) * (1 - gap / 280);
}
function plan(input, dir = 1, width = 64) {
  const groups = new Map();
  for (const n of input) {
    if (!groups.has(n.t)) groups.set(n.t, []);
    groups.get(n.t).push(n);
  }
  let paths = [{ score: 0, held: [], last: [], prev: null }];
  for (const [t, group] of [...groups].sort((a, b) => a[0] - b[0])) {
    group.sort((a, b) => a.k - b.k);
    const next = new Map();
    for (const prev of paths) {
      const held = prev.held.filter((n) => n.end > t);
      const live = [...held],
        fresh = [];
      function extend(i, cost) {
        if (i === group.length) {
          const score = prev.score + cost + poseCost(live, dir);
          // Each future transition here uses just last attack and still-held notes.
          const key = [...held, ...fresh].map((n) => n.k + '-' + n.f).join(',');
          if (!next.has(key) || next.get(key).score > score)
            next.set(key, { score, held: [...live], last: [...fresh], prev });
          return;
        }
        const n = group[i];
        for (const f of fingers) {
          const b = { ...n, f };
          live.push(b);
          if (Number.isFinite(poseCost(live, dir))) {
            let added = black(n.k) && [1, 5].includes(f) ? 0.55 : 0;
            if (f === 4) added += 0.08;
            const near =
              i === group.length - 1 && dir === 1
                ? prev.last.at(-1)
                : i === 0 && dir === -1
                  ? prev.last[0]
                  : prev.last.toSorted(
                      (a, c) => Math.abs(x(a.k) - x(n.k)) - Math.abs(x(c.k) - x(n.k))
                    )[0];
            if (near) added += transition(near, b, dir);
            fresh.push(b);
            extend(i + 1, cost + added);
            fresh.pop();
          }
          live.pop();
        }
      }
      extend(0, 0);
    }
    paths = [...next.values()].sort((a, b) => a.score - b.score).slice(0, width);
    if (!paths.length) return { blockedAt: t };
  }
  let best = paths[0];
  const steps = [];
  for (let s = best; s.prev; s = s.prev) steps.unshift(s.last);
  return { steps, score: best.score };
}
const line = (keys) => keys.map((k, i) => ({ t: 200 * i, k, end: 200 * (i + 1) }));
const digits = (p) => p.steps.map((g) => g.map((n) => n.f).join('')).join(' ');
const scale = line([60, 62, 64, 65, 67, 69, 71, 72]);
for (const w of [1, 64]) {
  const p = plan(scale, 1, w);
  console.log('C major RH, width', w, digits(p), p.score.toFixed(3));
}
assert.equal(digits(plan(scale)), '1 2 3 1 2 3 4 5');
assert.equal(digits(plan(scale.slice(0, 5))), '1 2 3 4 5');
assert.equal(plan(line([60, 62, 64, 65, 67, 69]).map((n) => ({ ...n, t: 0 }))).blockedAt, 0);
assert.equal(
  plan([
    { t: 0, k: 60, end: 700 },
    { t: 250, k: 84, end: 600 }
  ]).blockedAt,
  250
);
assert.equal(
  digits(
    plan(
      [
        { t: 0, k: 38, end: 800 },
        { t: 0, k: 50, end: 800 }
      ],
      -1
    )
  ),
  '51'
);

function excerpt(file, cut) {
  const { header, tracks } = parseMidi(fs.readFileSync('public/' + file));
  // These two fixtures have one tempo at tick 0 and labelled R/L tracks.
  const tempi = tracks.flat().filter((e) => e.type === 'setTempo');
  assert.equal(tempi.length, 1);
  const unit = tempi[0].microsecondsPerBeat / header.ticksPerBeat / 1000;
  for (const track of tracks) {
    const name = track.find((e) => e.type === 'trackName')?.text;
    if (!/^(R\.H|L\.H|Right Hand|Left Hand)$/.test(name)) continue;
    const active = new Map(),
      notes = [];
    let tick = 0;
    for (const e of track) {
      tick += e.deltaTime;
      const k = e.noteNumber;
      if (e.type === 'noteOn') {
        if (!active.has(k)) active.set(k, []);
        const n = { k, t: tick * unit };
        notes.push(n);
        active.get(k).push(n);
      }
      if (e.type === 'noteOff') {
        active.get(k).shift().end = tick * unit;
        if (!active.get(k).length) active.delete(k);
      }
    }
    const dir = name[0] === 'R' ? 1 : -1;
    const misses = notes.filter((n) => n.k >= 60 !== (dir === 1)).length;
    console.log(file, name, 'C4 split disagrees with track:', misses, '/', notes.length);
    const sample = notes.filter((n) => n.t < cut);
    for (const w of [1, 64]) {
      const p = plan(sample, dir, w);
      if (!p.steps) {
        console.log('width', w, 'blocked at', p.blockedAt);
        continue;
      }
      console.log('width', w, 'cost', p.score.toFixed(3));
      if (w === 64)
        for (const group of p.steps)
          console.log(Math.round(group[0].t), group.map((n) => n.k + '(' + n.f + ')').join(' '));
    }
    assert.equal(active.size, 0);
    const full = plan(notes, dir);
    console.log(
      'whole track',
      full.steps
        ? notes.length + ' notes'
        : 'first blocked at ' + Math.round(full.blockedAt) + ' ms'
    );
    // A second pass grants only overlapping retriggers an early physical release.
    // Never change the MIDI audio. Keep conflicts visible when a rule is insufficient.
    const adjusted = notes.map((n) => ({ ...n }));
    let repairs = 0;
    const last = new Map();
    for (const n of adjusted) {
      const a = last.get(n.k);
      if (a && a.end > n.t && n.t - a.t >= 70) {
        a.end = n.t - 35;
        repairs++;
      }
      last.set(n.k, n);
    }
    if (repairs) {
      const retried = plan(adjusted, dir);
      console.log(
        'retriggers adjusted',
        repairs,
        retried.steps ? 'path found' : 'still blocked at ' + Math.round(retried.blockedAt) + ' ms'
      );
    }
  }
}
excerpt('青鸟 - Naruto Shippuden.mid', 5600);
excerpt('前前前世 - 君の名は。.mid', 2995);
