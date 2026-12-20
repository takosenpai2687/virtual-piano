import {
  attacks,
  keyCenter,
  motionCost,
  sampleHands,
  shapesFor,
  withHolds,
  type Plan,
  type Pose
} from './plan.ts';
import { KEY_COUNT, MIN_KEY, length, type createKeyboard } from './keyboard.ts';
import type { createRig } from './rig';
import type { MidiNote } from '../types/piano';
import type { Attack } from './phrases';

type Rig = ReturnType<typeof createRig>;
type Keyboard = ReturnType<typeof createKeyboard>;
export type Pair = [Pose | undefined, Pose | undefined];
const idle = new Set<number>();

// Evaluate the distal skin after IK, hand separation and final wrist lift.
// White keys have narrow shoulders behind the black-key lip.
function inspect(plan: Plan, t: number, rig: Rig, kb: Keyboard) {
  kb.update(t, idle);
  const poses = sampleHands(plan, t);
  const scans = rig.pose(poses, kb);
  let lateral = 0,
    errors = 0,
    blackMiss = 0,
    horizontal = 0,
    worst = 0,
    sum = 0,
    side = 0,
    deep = 0;
  for (let i = 0; i < 2; i++) {
    if (poses[i].proximity !== 0) continue;
    const { padX, padY, padZ } = scans[i];
    for (const [f, k] of poses[i].targets.entries()) {
      if (k === null || k < MIN_KEY || k >= MIN_KEY + KEY_COUNT) continue;
      const x = keyCenter(k),
        dx = padX[f] - x,
        y = padY[f],
        gap = padZ[f] - kb.top(k, y);
      const black = Number.isInteger(x);
      const edge = black
        ? 0.263
        : y < 2.81
          ? 0.466
          : Number.isInteger(keyCenter(k + Math.sign(dx)))
            ? 0.18
            : 0.466;
      const front = black ? 2.91 : 0.065;
      const outside = Math.abs(dx) >= edge || y <= front || y >= length;
      if (!outside && gap >= 0 && gap < (black ? 0.08 : 0.12)) continue;
      errors++;
      if (black) blackMiss++;
      if (Math.abs(dx) >= (black ? 0.263 : 0.48)) horizontal++;
      const severity =
        (black ? 4 : 1) +
        Math.min(5, Math.abs(dx) + Math.max(0, front - y, y - length) + Math.abs(gap));
      sum += severity;
      if (severity > worst) {
        worst = severity;
        side = i;
        deep = y <= front ? 0.65 : -0.44;
        lateral = Math.max(-0.42, Math.min(0.42, -dx * 1.25));
      }
    }
  }
  return { lateral, errors, blackMiss, horizontal, side, deep, loss: sum + worst };
}

// Rebuild sustained contacts until both paths agree again. Poses outside
// the edit are shared. No mutation of the preceding or rejected plan.
function replace(path: Pose[], i: number, t: number, newPose: Pose | undefined, dir: number) {
  const out = path.slice();
  out.splice(i, Number(path[i]?.t === t), ...(newPose ? [newPose] : []));
  for (let j = i; j < out.length; j++) {
    const old = out[j],
      p = withHolds(old, out[j - 1], dir);
    out[j] = p;

    if (
      j > i &&
      p.busy?.every((h, f) => h?.key === old.busy?.[f]?.key && h?.end === old.busy?.[f]?.end) &&
      p.held?.every((h, f) => h?.key === old.held?.[f]?.key)
    )
      break;
  }
  return out;
}

function alternatives(
  plan: Plan,
  index: number[],
  event: Attack,
  old: Pair,
  side: number,
  deep: number,
  lateral: number
) {
  const { t, group } = event;
  const base = old[side]!;
  const prev = plan.map((path, h) => path[index[h] - 1]);
  const next = plan.map((path, h) => path[index[h] + Number(!!old[h])]);
  const count = old[0]?.keys.filter(Boolean).length ?? 0;
  const choices: { pair: Pair; cost: number }[] = [];
  const transition = (h: number, p?: Pose) => {
    const a = prev[h],
      b = next[h],
      dir = h ? 1 : -1;
    if (!p) return a && b ? motionCost(a, b, dir, true) : 0;
    return (a ? motionCost(a, p, dir, true) : 0) + (b ? motionCost(p, b, dir, true) : 0);
  };
  const initial = transition(0, old[0]) + transition(1, old[1]);
  function offer(pair: Pair, extra: number) {
    const cost = transition(0, pair[0]) + transition(1, pair[1]) - initial + extra;
    // A geometric fix must not force an immediate same-finger slide.
    for (let h = 0; h < 2; h++) {
      const p = pair[h];
      if (!p) continue;
      const f = p.keys.findIndex(Boolean);
      if (p.keys.filter(Boolean).length !== 1 || p.keys[f] === old[h]?.keys[f]) continue;
      if (
        [prev[h], next[h]].some(
          (q) => q && Math.abs(q.t - t) <= 400 && q.keys[f] && q.keys[f] !== p.keys[f]
        )
      )
        return;
    }
    if (cost < 6) choices.push({ pair, cost });
  }
  function substitute(p: Pose, cost: number) {
    const pair: Pair = [...old];
    pair[side] = p;
    offer(pair, cost);
  }
  if (Math.abs(lateral) > 0.14) substitute({ ...base, x: base.x + lateral }, 0.12);
  for (const offset of [deep, -deep]) substitute({ ...base, reachOffset: offset }, 0.1);
  // Keep established scale runs and repeated single-note fingerings stable.
  if (group.some((n) => n.hint) && base.keys.filter(Boolean).length === 1) return choices;
  const subset = side ? group.slice(count) : group.slice(0, count);
  for (const { pose, cost } of shapesFor(subset, side ? 1 : -1, t)) {
    if (
      pose.x === base.x &&
      pose.wide === base.wide &&
      pose.keys.every((k, f) => k === base.keys[f])
    )
      continue;
    substitute({ ...pose, breath: base.breath }, 0.4 + Math.max(0, cost) * 0.3);
  }
  // For large stretches, also try handing an inner note to the other hand.
  if (subset.length > 1 && !old.some((p) => p?.voicing !== undefined)) {
    const split = count + (side ? 1 : -1);
    if (split <= 5 && group.length - split <= 5) {
      const pair: Pair = [undefined, undefined];
      let price = 1;
      for (let h = 0; h < 2; h++) {
        const notes = h ? group.slice(split) : group.slice(0, split);
        const options = shapesFor(notes, h ? 1 : -1, t);
        const best = options.sort(
          (a, b) => a.cost + transition(h, a.pose) - b.cost - transition(h, b.pose)
        )[0];
        pair[h] = { ...best.pose, breath: old[h]?.breath ?? prev[h]?.breath ?? 0 };
        price += Math.max(0, best.cost) * 0.3;
      }
      offer(pair, price);
    }
  }
  return choices.sort((a, b) => a.cost - b.cost).slice(0, 6);
}

export function refinePlan(
  plan: Plan,
  notes: MidiNote[],
  rig: Rig,
  kb: Keyboard,
  progress?: (pair: Pair, t: number) => void
) {
  const events = attacks(notes);
  const index = [0, 0];
  let tested = 0,
    changed = 0,
    refingered = 0,
    redistributed = 0;
  for (const [j, event] of events.entries()) {
    const { t, group } = event;
    const at = (h: number) => {
      const path = plan[h];
      while (index[h] < path.length && path[index[h]].t < t) index[h]++;
      return path[index[h]]?.t === t ? path[index[h]] : undefined;
    };
    const old: Pair = [at(0), at(1)];
    if (
      !old.some(
        (p) =>
          p &&
          p.voicing === undefined &&
          (p.wide >= 2 ||
            p.keys.some((k) => k !== null && Number.isInteger(keyCenter(k))) ||
            p.keys.filter(Boolean).length >= 3)
      )
    )
      continue;
    tested++;
    const original = inspect(plan, t, rig, kb);
    if (!original.errors || old[original.side]?.voicing !== undefined) continue;
    const choices = alternatives(
      plan,
      index,
      event,
      old,
      original.side,
      original.deep,
      original.lateral
    );
    let best = original.loss,
      chosen: Plan | undefined,
      chosenPair: Pair | undefined;
    for (const { pair, cost } of choices) {
      const trial: Plan = [
        replace(plan[0], index[0], t, pair[0], -1),
        replace(plan[1], index[1], t, pair[1], 1)
      ];
      const score = inspect(trial, t, rig, kb);
      if (
        score.blackMiss > original.blackMiss ||
        score.horizontal > original.horizontal ||
        (score.errors >= original.errors &&
          score.blackMiss >= original.blackMiss &&
          score.horizontal >= original.horizontal)
      )
        continue;
      const loss = score.loss + 0.15 * Math.max(0, cost);
      if (loss < best) {
        chosen = trial;
        chosenPair = pair;
        best = loss;
      }
      if (!score.errors) break;
    }
    // When a mixed chord is blocked by the raised keys, combine a
    // lower wrist with a shallower palm. Let long fingers curl back
    // towards the white key fronts while extending onto the black keys.
    if (best > 0 && (group.length > 1 || original.blackMiss)) {
      const seed = chosenPair ?? old;
      const h = original.side;
      const pose = seed[h];
      if (pose && pose.voicing === undefined) {
        const mixed =
          pose.keys.some((k) => k !== null && Number.isInteger(keyCenter(k))) &&
          pose.keys.some((k) => k !== null && !Number.isInteger(keyCenter(k)));
        const offsets = mixed ? [-1.15, -0.64, -1.55] : [0, original.deep];
        for (const offset of offsets) {
          const pair: Pair = [...seed];
          const flex = pose.keys.map((k, f) =>
            !mixed || offset > -1.5 || !k || !f ? 0 : Number.isInteger(keyCenter(k)) ? -0.38 : 0.27
          );
          pair[h] = { ...pose, drop: 0.46, reachOffset: offset, flex };
          const trial: Plan = [
            replace(plan[0], index[0], t, pair[0], -1),
            replace(plan[1], index[1], t, pair[1], 1)
          ];
          const score = inspect(trial, t, rig, kb);
          if (
            score.blackMiss <= original.blackMiss &&
            score.horizontal <= original.horizontal &&
            score.errors < original.errors &&
            score.loss + 0.12 < best
          ) {
            chosen = trial;
            chosenPair = pair;
            best = score.loss + 0.12;
            if (!score.errors) break;
          }
        }
      }
    }
    if (!chosen || !chosenPair) continue;
    // Avoid fixing a chord at the expense of an adjacent attack.
    const worse = [events[j - 1], events[j + 1]].some((e) => {
      if (!e || Math.abs(e.t - t) > 650) return false;
      const before = inspect(plan, e.t, rig, kb),
        after = inspect(chosen!, e.t, rig, kb);
      return (
        after.blackMiss > before.blackMiss ||
        after.horizontal > before.horizontal ||
        after.errors > before.errors
      );
    });
    if (worse) continue;
    if (chosenPair[0]?.keys.filter(Boolean).length !== old[0]?.keys.filter(Boolean).length)
      redistributed++;
    if (chosenPair.some((p, h) => p?.keys.some((k, f) => k !== old[h]?.keys[f]))) refingered++;
    plan[0] = chosen[0];
    plan[1] = chosen[1];
    changed++;
    progress?.(chosenPair, t);
  }
  return { tested, changed, refingered, redistributed };
}

// Replay accepted edits in order on the display thread. Only the affected
// finger lifetimes are rebuilt, using the same rule as the worker.
export function applyEdit(plan: Plan, pair: Pair, t: number) {
  for (let h = 0; h < 2; h++) {
    const path = plan[h];
    let lo = 0,
      hi = path.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (path[m].t < t) lo = m + 1;
      else hi = m;
    }
    plan[h] = replace(path, lo, t, pair[h], h ? 1 : -1);
  }
}
