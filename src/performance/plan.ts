import { voicings } from './voicings.ts';
import type { MidiNote } from '../types/piano';

type Hit = { key: number; x: number; black: boolean; vel: number; end: number };
export type Pose = {
  t: number;
  x: number;
  depth: number;
  fingers: number[];
  hold: number;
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
  const urgency = clamp(1 - dt / 450);

  if (k1 === k0) {
    // Same key repeated: same finger is natural at moderate tempo.
    return f1 === f0 ? 0 : 0.25 * urgency;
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

  return penalty;
}

function fit(notes: Hit[], dir: number, last: Pose, t: number) {
  if (!notes.length) return [{ pose: last, cost: 0 }];
  const ordered = dir === 1 ? notes : [...notes].reverse();
  const result: { pose: Pose; cost: number }[] = [];
  const depth = Number(notes.some((n) => n.black));
  const rawDt = t - last.t;
  const dt = Math.min(520, rawDt);
  const hold = Math.min(600, ...notes.map((n) => n.end - t));
  function add(
    digits: number[],
    x: number,
    wide: number,
    depth: number,
    error: number,
    voicing?: number
  ) {
    const travel = Math.abs(x - last.x);
    const cost =
      error +
      transitionCost(last, digits, ordered, dir, rawDt) +
      0.22 * travel +
      (travel / (1.8 + dt * 0.013)) ** 2 +
      0.19 * Math.abs(wide - last.wide) +
      0.2 * Math.abs(depth - last.depth) +
      (t < last.t + last.hold ? 3 : 0);
    const keys = Array<number | null>(5).fill(null),
      fingers = empty();
    digits.forEach((f, j) => {
      keys[f] = ordered[j].key;
      fingers[f] = 0.91 + (0.09 * ordered[j].vel) / 127;
    });
    result.push({ cost, pose: { t, x, depth, wide, hold, keys, fingers, voicing } });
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
  return result.sort((a, b) => a.cost - b.cost).slice(0, 6);
}

export function planHands(notes: MidiNote[]): Plan {
  const plan: Plan = [[], []];
  // Retain alternative splits across closely spaced attacks. This lets a
  // bass note a few milliseconds later reserve the left hand in advance.
  type State = { left: Pose; right: Pose; cost: number; prev?: State };
  let states: State[] = [{ left: rest(11), right: rest(22), cost: 0 }];
  for (let i = 0; i < notes.length; ) {
    const t = notes[i].TimeMs,
      group: Hit[] = [];
    do {
      const n = notes[i++],
        x = keyCenter(n.Key);
      if (!group.some((a) => a.x === x))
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
    // Prefer one hand for an isolated octave unless a jump makes that impractical.
    const splitCost = group.length === 2 && group[1].x - group[0].x === 7 ? 4.6 : 1.46;
    const bestBySig = new Map<number, State>();
    const fingerMask = (p: Pose) =>
      (p.keys[0] !== null ? 1 : 0) |
      (p.keys[1] !== null ? 2 : 0) |
      (p.keys[2] !== null ? 4 : 0) |
      (p.keys[3] !== null ? 8 : 0) |
      (p.keys[4] !== null ? 16 : 0);
    for (const state of states) {
      const { left, right } = state;
      for (let split = Math.max(0, group.length - 5); split <= Math.min(5, group.length); split++) {
        const ls = fit(group.slice(0, split), -1, left, t);
        const rs = fit(group.slice(split), 1, right, t);
        for (const a of ls) {
          const lm = fingerMask(a.pose);
          const lx = Math.max(0, Math.min(63, Math.round(a.pose.x) + 12));
          for (const b of rs) {
            const overlap = clearance(a.pose.wide) + clearance(b.pose.wide) - (b.pose.x - a.pose.x);
            const both = a.pose !== left && b.pose !== right;
            const totalCost =
              state.cost +
              a.cost +
              b.cost +
              Math.max(0, overlap) * (both ? 4 : 1.25) +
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
    const nextGap = i < notes.length ? notes[i].TimeMs - t : Infinity;
    const limit = nextGap > 650 ? 1 : 6;
    states = [...bestBySig.values()].sort((a, b) => a.cost - b.cost).slice(0, limit);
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
  if (black(0)) return 1.88 + 0.24 * p.wide;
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
  const planted = Math.min(a.hold, interval * (a.voicing !== undefined ? 0.66 : 0.32));
  const duration = Math.min(
    interval - planted,
    148 + distance * 34 + Math.abs(b.wide - a.wide) * 32
  );
  const u = Number.isFinite(b.t) ? ease((t - b.t + duration) / duration) : 0;
  const lift =
    Math.sin(Math.PI * u) * Math.min(1, distance * 0.35 + Math.abs(b.depth - a.depth) * 0.5);
  const held = Math.min(a.hold, (b.t - a.t) * (a.voicing !== undefined ? 0.69 : 0.5));
  const release = 1 - ease((t - a.t - held) / Math.min(115, (b.t - a.t - held) * 0.72));
  const press = ease(1 - (b.t - t) / Math.min(82, (b.t - a.t) * 0.55));
  // Relax an open chord during a rest, then prepare the next position.
  // Crossfade through a neutral hand on long rests. Do not reopen the
  // previous chord just before travelling to the next one.
  const released =
    ease((t - a.t - a.hold - 120) / 320) * ease((b.t - a.t - duration - a.hold - 120) / 260);
  const relax = released * (1 - u);
  const previous = (1 - released) * (1 - u);
  return {
    weights: voicings.map((_, j) => (a.voicing === j ? previous : 0) + (b.voicing === j ? u : 0)),
    targets: a.keys.map((key, i) =>
      b.fingers[i] * press > a.fingers[i] * release ? b.keys[i] : key
    ),
    breath:
      (a.breath ?? 0) +
      ((b.breath ?? 0) - (a.breath ?? 0)) * ease((t - a.t) / (b.t - a.t)) +
      0.65 * relax,
    wide: a.wide * previous + b.wide * u,
    proximity: Math.min(600, t - a.t, b.t - t),
    x: a.x + (b.x - a.x) * u,
    depth: a.depth + (b.depth - a.depth) * u,
    reach: blackReach(a) * previous + blackReach(b) * u,
    lift,
    fingers: a.fingers.map((f, i) => Math.max(f * release, b.fingers[i] * press))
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
