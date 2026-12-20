import { voicings } from './voicings.ts';
import type { MidiNote } from '../types/piano';

import { markPhrases, type Hit, type Attack } from './phrases.ts';
type Held = { key: number; end: number };
export type Pose = {
  t: number;
  x: number;
  depth: number;
  fingers: number[];
  hold: number;
  ends: number[];
  held?: (Held | null)[];
  busy?: (Held | null)[];
  reachOffset?: number;
  flex?: number[];
  drop?: number;
  keys: (number | null)[];
  voicing?: number;
  breath?: number;
  wide: number;
};
export type Plan = [Pose[], Pose[]];
// Coordinates are in white key widths. Offsets measured at full flexion
// from the skinned pads, relative to the centre of the palm.
const shapes = [
  [-2.38, -0.8, 0.2, 1.18, 2.26],
  [-2.88, -1, 0.22, 1.34, 3.1],
  [-3.64, -1.16, 0.21, 1.65, 3.36],
  [-4.4, -1.32, 0.2, 1.84, 3.6],
  [-5.1, -1.46, 0.16, 2.04, 3.9]
];
const keyX = [0, 0.5, 1, 1.5, 2, 3, 3.5, 4, 4.5, 5, 5.5, 6];
export const keyCenter = (k: number) => 0.5 + 7 * (Math.floor(k / 12) - 3) + keyX[k % 12];
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const ease = (n: number) => {
  const t = clamp(n);
  return t * t * (3 - 2 * t);
};
const empty = () => [0, 0, 0, 0, 0];
const rest = (x: number): Pose => ({
  x,
  keys: Array(5).fill(null),
  t: -1000,
  depth: 0,
  fingers: empty(),
  ends: empty(),
  hold: 0,
  wide: 0
});
// Thumb-side bounds in white key widths, including clearance for wrist roll.
export const clearance = (wide: number) => 3.43 + 0.405 * wide;

const subsets = Array.from({ length: 32 }, (_, mask) =>
  [0, 1, 2, 3, 4].filter((f) => mask & (1 << f))
);

// Ergonomic transition cost between consecutive poses of the same hand.
// Models standard piano pedagogy: avoid repeating the same finger on different
// adjacent pitches, prefer monotonic finger order, allow thumb-under and
// cross-over-thumb, and penalize non-thumb finger crossings.
function transitionCost(last: Pose, digits: number[], ordered: Hit[], dir: number, dt: number) {
  if (dt >= 450 || last.t < 0) return 0;
  const prevDigits: number[] = [];
  for (let f = 0; f < 5; f++) if (last.keys[f] !== null) prevDigits.push(f);
  if (prevDigits.length !== 1 || digits.length !== 1) return 0;

  const f0 = prevDigits[0];
  const k0 = last.keys[f0]!;
  const f1 = digits[0];
  const k1 = ordered[0].key;
  const rest = Math.max(0, last.t + dt - last.ends[f0]);
  const urgency = (0.55 + 0.45 * clamp(1 - dt / 450)) * (1 - 0.85 * ease((rest - 70) / 240));

  if (k1 === k0) {
    // Give a returning key time to reset under an adjacent finger.
    // Slow repetitions stay planted; fast tremolos can alternate 2 and 3.
    const fast = ease((165 - dt) / 55);
    if (f1 === f0) return fast * 2.35;
    return 0.34 * (1 - fast) + 0.42 * (Math.abs(f1 - f0) - 1) + (f1 > 2 ? fast * 0.09 : 0);
  }

  const dx = dir * (ordered[0].x - keyCenter(k0));
  const absDx = Math.abs(dx);
  const df = f1 - f0;
  let penalty = 0;

  if (f1 === f0) {
    // Same finger on two different notes in a connected phrase.
    penalty += (absDx <= 2.5 ? 3.2 : absDx <= 5.5 ? 2.4 : 0.6) * urgency;
  } else if (dx > 0 && df < 0) {
    // Ascending (toward pinky) while switching to a lower-numbered finger.
    if (f1 === 0) {
      // Thumb-under: natural onto a white key, awkward onto a black key or from pinky.
      penalty += (ordered[0].black ? 1.45 : 0.3) * urgency;
      if (f0 === 4) penalty += 0.9 * urgency;
    } else if (absDx < 5) {
      // Non-thumb finger crossing backward while ascending.
      penalty += 2.8 * urgency;
    }
  } else if (dx < 0 && df > 0) {
    // Descending (toward thumb) while switching to a higher-numbered finger.
    if (f0 === 0) {
      // Crossing over the thumb: standard pianist technique (especially 1->2, 1->3, 1->4).
      penalty += (f1 === 4 ? 0.95 : 0.3) * urgency;
    } else if (absDx < 5) {
      // Non-thumb finger crossing over another non-thumb finger.
      penalty += 2.8 * urgency;
    }
  } else if (absDx <= 1.5 && dt < 200 && ((f0 === 3 && f1 === 4) || (f0 === 4 && f1 === 3))) {
    // Mild preference against fast 4-5 adjacent alternation when stronger fingers fit.
    penalty += 0.35 * urgency;
  }

  if (absDx <= 2.5 && (f1 === f0 || (f0 > 0 && f1 > 0 && dx * df < 0))) penalty += 5 * urgency;
  // Price the movement from the previous resting finger position.
  const natural = shapes[0][f1] - shapes[0][f0];
  return penalty + Math.min(3, Math.abs(dx - natural)) * 0.13 * urgency;
}

export type Option = { pose: Pose; cost: number };
// Geometry is independent of path history. Build it once per split.
export function shapesFor(notes: Hit[], dir: number, t: number) {
  const ordered = dir === 1 ? notes : [...notes].reverse();
  const result: Option[] = [];
  const depth = Number(notes.some((n) => n.black));
  const hold = Math.max(...notes.map((n) => n.end - t));
  function add(
    digits: number[],
    x: number,
    wide: number,
    depth: number,
    error: number,
    voicing?: number
  ) {
    const keys = Array<number | null>(5).fill(null),
      fingers = empty(),
      ends = empty();
    digits.forEach((f, j) => {
      const n = ordered[j];
      keys[f] = n.key;
      ends[f] = n.end;
      fingers[f] = 0.91 + (0.09 * n.vel) / 127;
      const hint = n.hint?.[dir === 1 ? 1 : 0] ?? -1;
      if (hint >= 0 && digits.length === 1 && hint !== f) error += 2.2;
    });
    const span = Math.abs(ordered[0].x - ordered[ordered.length - 1].x);
    if (span > 9) error += 30 + 8 * (span - 9) ** 2;
    if (span === 7 && digits.length === 2 && (digits[0] !== 0 || digits[1] !== 4)) error += 1.8;
    // The middle finger reaches over the black-key lip while the outer
    // fingers stay on white fronts. Use the open grip for a sustained octave.
    if (
      hold >= 600 &&
      wide === 2 &&
      keys[0] &&
      keys[2] &&
      keys[4] &&
      digits.length === 3 &&
      !thumb.black &&
      ordered[1].black &&
      !ordered[2].black &&
      span === 7 &&
      voicing === undefined
    ) {
      wide = 3;
      x =
        ordered.reduce((sum, n, i) => sum + n.x - dir * shapes[wide][digits[i]], 0) / digits.length;
    }
    const pose: Pose = { t, x, depth, wide, hold, keys, fingers, ends, voicing };
    // Rest the wrist lower on the front white-key surface. A playing
    // thumb needs a little more depth to stay clear of the front edge.
    if (voicing === undefined && !ordered.some((n) => n.black) && digits.some((f) => f !== 0)) {
      pose.drop = 0.54;
      pose.reachOffset = digits[0] === 0 ? -0.43 : -0.86;
      pose.flex = [0, -0.1, -0.1, -0.1, -0.1];
    }
    result.push({ pose, cost: error });
  }
  const thumb = ordered[0];
  voicings.forEach((v, id) => {
    if (
      thumb.black === Boolean(v.blackThumb) &&
      v.offsets.length === ordered.length &&
      ordered.every((n, j) => dir * (n.x - thumb.x) === v.offsets[j])
    )
      add(v.digits, thumb.x + dir * v.center, v.wide, v.depth, -4, id);
  });
  // Every candidate is a complete, order-preserving injection. For each
  // finger subset the mean offset minimizes squared horizontal error.
  for (const digits of subsets) {
    if (digits.length !== ordered.length) continue;
    for (const [wide, pads] of shapes.entries()) {
      if (wide > 1 && digits.length === 1) break;
      const centers = digits.map((f, j) => ordered[j].x - dir * pads[f]);
      const x = centers.reduce((a, b) => a + b) / centers.length;
      let error = wide * 0.22;
      digits.forEach((f, j) => {
        const miss = Math.abs(x - centers[j]);
        error += miss ** 2 * 8 + Math.max(0, miss - 0.48) ** 2 * 24;
        if (f === 0 || f === 4) error += ordered[j].black ? 0.65 : 0.19;
        // Mildly discourage isolated thumb on black keys, while still letting
        // lookahead anchor the thumb on a black key for wide broken intervals.
        if (f === 0 && ordered[j].black && digits.length === 1) error += 0.55;
      });
      add(digits, x, wide, Math.max(depth, digits[0] === 0 ? 0.4 + wide * 0.17 : 0), error);
    }
  }
  // Bound geometric alternatives before scoring travel for each incoming path.
  return result.sort((a, b) => a.cost - b.cost).slice(0, 12);
}

export function motionCost(last: Pose, p: Pose, dir: number, refining = false) {
  const dt = p.t - last.t;
  const travel = Math.abs(p.x - last.x);
  let cost =
    0.22 * travel +
    (travel / (1.8 + Math.min(520, dt) * 0.013)) ** 2 +
    0.19 * Math.abs(p.wide - last.wide) +
    0.2 * Math.abs(p.depth - last.depth);
  const first = p.keys.findIndex((k) => k !== null);
  if (p.keys.every((k, i) => k === null || i === first)) {
    const key = p.keys[first]!,
      x = keyCenter(key);
    cost += transitionCost(
      last,
      [first],
      [{ x, key, black: Number.isInteger(x), vel: 0, end: p.ends[first] }],
      dir,
      dt
    );
  }
  // Close onsets are often a voiced chord played slightly out of sync.
  // Keep the individual attack times, but avoid a second wrist jump before
  // the first pad has even left the key.
  if (!refining && dt < 65) {
    const linked = ease((65 - dt) / 48);
    // Limit the extra cost of a genuine leap. The usual quadratic travel
    // cost still applies, including when the worker checks a local edit.
    cost += linked * (Math.min(1.85 * travel, 5) * travel + 2 * Math.abs(p.depth - last.depth));
  }
  if (
    !refining &&
    dt < 185 &&
    last.t >= 0 &&
    p.voicing === undefined &&
    last.voicing === undefined &&
    p.keys.some((key, i) => i !== first && key !== null) &&
    last.keys.filter(Boolean).length > 1
  ) {
    const fast = ease((185 - dt) / 100);
    for (let f = 0; f < 5; f++) {
      const from = last.keys[f],
        to = p.keys[f];
      if (from === null || to === null || from === to) continue;
      // Common tones may stay on one finger. Charge changes of pitch
      // between chords without disturbing calibrated octave grips.
      if (!p.keys.includes(from) && !last.keys.includes(to))
        cost += fast * (Math.abs(from - to) <= 5 ? 3.4 : 1.1);
    }
  }
  if (last.busy)
    for (let f = 0; f < 5; f++) {
      const h = last.busy[f];
      if (!h || h.end <= p.t + 15 || p.keys.includes(h.key)) continue;
      const occupied = p.keys[f] !== null;
      const miss = Math.abs(keyCenter(h.key) - p.x - dir * shapes[p.wide][f]);
      const crossing =
        last.held?.[f] &&
        p.keys.some((k, j) => k !== null && j !== f && (k - h.key) * dir * (j - f) < 0);
      cost += occupied
        ? 6.5
        : crossing
          ? 4
          : last.held?.[f]
            ? Math.min(3, Math.max(0, miss - 0.45) * 1.4)
            : 0;
    }
  return cost;
}

// Preserve compatible sustained contacts without counting them as new strikes.
// An incompatible stretch releases the old key rather than crossing fingers.
export function withHolds(p: Pose, prev: Pose | undefined, dir: number): Pose {
  const held = p.keys.map((key, f) => (key === null ? null : { key, end: p.ends[f] }));
  if (prev?.held && p.voicing === undefined)
    for (let f = 0; f < 5; f++) {
      const h = prev.held[f];
      if (!h || held[f] || h.end <= p.t) continue;
      if (Math.abs(keyCenter(h.key) - p.x - dir * shapes[p.wide][f]) > 0.86) continue;
      if (held.some((n, j) => n && (n.key - h.key) * dir * (j - f) <= 0)) continue;
      held[f] = h;
    }
  const busy = held.map((h, i) => {
    const prior = prev?.busy?.[i];
    return h ?? (prior && prior.end > p.t && !p.keys.includes(prior.key) ? prior : null);
  });
  return { ...p, held, busy };
}

function rank(options: Option[], last: Pose, dir: number) {
  if (!options.length) return [{ pose: last, cost: 0 }];
  return options
    .map(({ pose, cost }) => ({ pose, cost: cost + motionCost(last, pose, dir) }))
    .sort((a, b) => a.cost - b.cost)
    .slice(0, 6);
}
export function attacks(notes: MidiNote[]) {
  const events: Attack[] = [];
  for (let i = 0; i < notes.length; ) {
    const t = notes[i].TimeMs,
      group: Hit[] = [];
    do {
      const n = notes[i++],
        x = keyCenter(n.Key);
      const duplicate = group.find((a) => a.x === x);
      if (duplicate) {
        duplicate.end = Math.max(duplicate.end, n.TimeMs + n.DurationMs);
        duplicate.vel = Math.max(duplicate.vel, n.Vel);
      } else
        group.push({
          key: n.Key,
          x,
          black: Number.isInteger(x),
          vel: n.Vel,
          end: n.TimeMs + n.DurationMs
        });
    } while (i < notes.length && notes[i].TimeMs === t);
    if (group.length > 10) {
      group.sort((a, b) => a.x - b.x);
      const inner = group.splice(1, group.length - 2);
      group.push(...inner.sort((a, b) => b.vel - a.vel).slice(0, 8));
    }
    group.sort((a, b) => a.x - b.x);
    events.push({ t, group });
  }
  // A reattack releases the old key even when its MIDI note-off is late.
  const nextOnset = new Map<number, number>();
  for (let i = events.length - 1; i >= 0; i--)
    for (const hit of events[i].group) {
      hit.end = Math.min(hit.end, nextOnset.get(hit.key) ?? Infinity);
      nextOnset.set(hit.key, events[i].t);
    }
  markPhrases(events);
  return events;
}
export function planHands(notes: MidiNote[], fixedWidth?: number): Plan {
  const plan: Plan = [[], []];
  type State = { left: Pose; right: Pose; cost: number; prev?: State };
  let states: State[] = [{ left: rest(11), right: rest(22), cost: 0 }];
  const events = attacks(notes);
  for (const [i, { group, t, complex }] of events.entries()) {
    // Prefer one hand for an isolated octave unless a jump makes that impractical.
    const splitCost = group.length === 2 && group[1].x - group[0].x === 7 ? 4.6 : 1.46;
    const bestBySig = new Map<number, State>();
    const fingerMask = (p: Pose) =>
      (p.keys[0] !== null ? 1 : 0) |
      (p.keys[1] !== null ? 2 : 0) |
      (p.keys[2] !== null ? 4 : 0) |
      (p.keys[3] !== null ? 8 : 0) |
      (p.keys[4] !== null ? 16 : 0);

    for (let split = Math.max(0, group.length - 5); split <= Math.min(5, group.length); split++) {
      const leftShapes = split ? shapesFor(group.slice(0, split), -1, t) : [];
      const rightShapes = split < group.length ? shapesFor(group.slice(split), 1, t) : [];
      for (const state of states) {
        const { left, right } = state;
        const ls = rank(leftShapes, left, -1),
          rs = rank(rightShapes, right, 1);
        for (const a of ls) {
          const lm = fingerMask(a.pose);
          const lx = Math.max(0, Math.min(63, Math.round(a.pose.x) + 12));
          for (const b of rs) {
            const overlap = clearance(a.pose.wide) + clearance(b.pose.wide) - (b.pose.x - a.pose.x);
            // Near-simultaneous attacks in opposite hands still need room
            // for both wrists. Fade to the idle-hand cost as time opens up.
            const simultaneous = ease(1 - Math.abs(a.pose.t - b.pose.t) / 80);
            const totalCost =
              state.cost +
              a.cost +
              b.cost +
              Math.max(0, overlap) * (1.25 + 2.75 * simultaneous) +
              (split > 0 && split < group.length ? splitCost : 0);
            const rm = fingerMask(b.pose);
            const rx = Math.max(0, Math.min(63, Math.round(b.pose.x) + 12));
            // Pack (lm:5, lx:6, rm:5, rx:6) into a 22-bit integer key (zero GC churn).
            const sig = (lm << 17) | (lx << 11) | (rm << 6) | rx;
            const existing = bestBySig.get(sig);
            if (!existing || totalCost < existing.cost) {
              bestBySig.set(sig, { left: a.pose, right: b.pose, cost: totalCost, prev: state });
            }
          }
        }
      }
    }
    // Keep a diverse multi-step beam across phrases so fingerings look ahead
    // instead of collapsing to 1-step greedy choices between eighth notes.
    const nextGap = (events[i + 1]?.t ?? Infinity) - t;
    const difficult =
      complex ||
      group.length >= 4 ||
      nextGap < 80 ||
      (group.length >= 2 && group[group.length - 1].x - group[0].x >= 7);
    const limit = nextGap > 650 ? 1 : (fixedWidth ?? (difficult ? 32 : 6));
    states = [...bestBySig.values()].sort((a, b) => a.cost - b.cost).slice(0, limit);
    for (const s of states) {
      const prev = s.prev!;
      if (s.left !== prev.left) s.left = withHolds(s.left, prev.left, -1);
      if (s.right !== prev.right) s.right = withHolds(s.right, prev.right, 1);
    }
  }
  for (let state = states[0]; state.prev; state = state.prev) {
    if (state.left !== state.prev.left) plan[0].push(state.left);
    if (state.right !== state.prev.right) plan[1].push(state.right);
  }
  for (const path of plan) path.reverse();
  // Group gestures at gaps, strong attacks and larger position changes.
  // A phrase floats up before entry and settles through its accented beat.
  for (const path of plan) {
    let start = 0;
    while (start < path.length) {
      let end = start + 1;
      while (end < path.length) {
        const a = path[end - 1],
          b = path[end];
        const duration = b.t - path[start].t;
        if (
          b.t - a.t > 480 ||
          duration > 2200 ||
          (duration > 620 &&
            (Math.abs(b.x - a.x) > 3.3 || Math.max(...b.fingers) > Math.max(...a.fingers) + 0.04))
        )
          break;
        end++;
      }
      for (let j = start; j < end; j++) {
        const p = path[j],
          phase = (p.t - path[start].t) / Math.max(1, path[end - 1].t - path[start].t);
        p.breath = 0.5 - 0.5 * Math.cos(Math.PI * phase);
      }
      start = end;
    }
  }
  return plan;
}

// Bring the palm forward before a short digit lands on a raised key.
function blackReach(p: Pose) {
  if (p.voicing !== undefined) return 0;
  const black = (i: number) => p.keys[i] !== null && Number.isInteger(keyCenter(p.keys[i]!));
  // At maximum spread the wrist draws the thumb forward. Advance the
  // outside pair together only if no longer finger would overshoot the bed.
  if (black(0)) {
    const outerPair = black(4) && !p.keys[1] && !p.keys[2] && !p.keys[3];
    return 1.88 + 0.24 * p.wide + (outerPair ? 1.46 * ease(p.wide - 3) : 0);
  }
  if (black(4)) return 0.48 + 0.12 * p.wide;
  return 0;
}

function sample(path: Pose[], t: number, home: number) {
  let lo = 0,
    hi = path.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (path[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  const a = path[lo - 1] ?? rest(path[0]?.x ?? home);
  const b = path[lo] ?? { ...a, t: Infinity, fingers: empty() };
  const distance = Math.abs(a.x - b.x);
  // Reserve a contact plateau before moving the wrist towards the next key.
  const interval = b.t - a.t;
  // Bound preparation in milliseconds. A long interval between attacks
  // is not a rest while the current chord is still sounding.
  const travel = 148 + distance * 34 + Math.abs(b.wide - a.wide) * 32;
  const preparation = Math.min(travel, 125 + distance * 12);
  const planted = Math.min(
    a.hold,
    Math.max(interval - preparation, interval * (a.voicing !== undefined ? 0.66 : 0.32))
  );
  const duration = Math.min(interval - planted, travel);
  const u = Number.isFinite(b.t) ? ease((t - b.t + duration) / duration) : 0;
  const lift =
    Math.sin(Math.PI * u) * Math.min(1, distance * 0.35 + Math.abs(b.depth - a.depth) * 0.5);
  const strength = a.fingers.map((v, i) => {
    const h = a.held?.[i];
    if (!h) return 0;
    const continuing = b.t !== Infinity && b.held?.[i]?.key === h.key && b.keys[i] === null;
    if (continuing) return v || 0.94;
    // Reserve a short lift only when the finger must prepare another attack.
    const reset = Math.min(100, interval * (a.voicing !== undefined ? 0.31 : 0.4));
    const down = Math.min(h.end - a.t, interval - reset);
    return (v || 0.94) * (1 - ease((t - a.t - down) / Math.min(100, (interval - down) * 0.78)));
  });
  const press = ease(1 - (b.t - t) / Math.min(82, (b.t - a.t) * 0.55));
  // Relax an open chord during a rest, then prepare the next position.
  // Crossfade through a neutral hand on long rests. Do not reopen the
  // previous chord just before travelling to the next one.
  const released =
    ease((t - a.t - a.hold - 120) / 320) * ease((b.t - a.t - duration - a.hold - 120) / 260);
  const relax = released * (1 - u);
  const previous = (1 - released) * (1 - u);
  return {
    drop: (a.drop ?? 0) * previous + (b.drop ?? 0) * u,
    flex: strength.map((_, i) => (a.flex?.[i] ?? 0) * previous + (b.flex?.[i] ?? 0) * u),
    contacts: a.keys.map((_, i) =>
      b.fingers[i] * press > strength[i] ? b.keys[i] : (a.held?.[i]?.key ?? null)
    ),
    weights: voicings.map((_, j) => (a.voicing === j ? previous : 0) + (b.voicing === j ? u : 0)),
    targets: a.keys.map((key, i) => (b.fingers[i] * press > strength[i] ? b.keys[i] : key)),
    breath:
      (a.breath ?? 0) +
      ((b.breath ?? 0) - (a.breath ?? 0)) * ease((t - a.t - planted) / (interval - planted)) +
      0.65 * relax,
    wide: a.wide * previous + b.wide * u,
    proximity: Math.min(600, t - a.t, b.t - t),
    x: a.x + (b.x - a.x) * u,
    depth: a.depth + (b.depth - a.depth) * u,
    reach:
      (blackReach(a) + (a.reachOffset ?? 0)) * previous +
      (blackReach(b) + (b.reachOffset ?? 0)) * u,
    lift,
    fingers: a.fingers.map((f, i) => Math.max(strength[i], b.fingers[i] * press))
  };
}

function project(plan: Plan, t: number) {
  const l = sample(plan[0], t, 11),
    r = sample(plan[1], t, 22);
  // Keep the complete swept hand silhouettes disjoint even between attacks.
  const overlap = Math.max(0, clearance(l.wide) + clearance(r.wide) + l.x - r.x);
  if (overlap) {
    const share = ease((l.proximity + 32) / (l.proximity + r.proximity + 64));
    l.x -= overlap * share;
    r.x += overlap * (1 - share);
  }
  return [l, r];
}

// A symmetric filter keeps collision corrections smooth when the lead changes.
// Convex combinations of separated poses preserve the clearance bound.
export function sampleHands(plan: Plan, t: number) {
  const poses = project(plan, t);
  const before = project(plan, t - 32),
    after = project(plan, t + 32);
  // Apply the same kernel to both hands. Pin both centres during a
  // calibrated chord so the filter cannot push a finger off its key.
  const k =
    0.25 *
    (1 -
      Math.max(
        ...poses.map((p) =>
          Math.max(
            1 - ease(p.proximity / 48),
            p.weights.reduce((a, b) => a + b)
          )
        )
      ));
  poses.forEach((p, i) => {
    p.x = (1 - 2 * k) * p.x + k * (before[i].x + after[i].x);
    p.wide = (1 - 2 * k) * p.wide + k * (before[i].wide + after[i].wide);
    p.depth = (1 - 2 * k) * p.depth + k * (before[i].depth + after[i].depth);
  });
  return poses.map((p, i) => ({ ...p, drift: Math.tanh((after[i].x - before[i].x) * 0.8) }));
}
