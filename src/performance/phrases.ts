// A hint for each hand, indexed by finger (thumb = 0). The two-hand
// planner may override either hint to accommodate the other voice.
export type Hit = {
  key: number;
  x: number;
  black: boolean;
  vel: number;
  end: number;
  hint?: number[];
};
export type Attack = { t: number; group: Hit[]; complex?: boolean };

// Find a low-effort path over a whole run. Work from the thumb side
// towards the little finger, reversing descending passages as needed.
function scoreRun(line: Hit[], side: number, dir: number) {
  const seq = dir * (side ? 1 : -1) > 0 ? line : [...line].reverse();
  const last = seq.length - 1;
  const history: number[][] = [];
  let cost = [0, 1, 1.5, 2, 3].map((v, f) =>
    seq[0].black ? (f === 0 ? 3 : f === 1 ? 0 : 0.6) : v
  );
  for (let i = 1; i <= last; i++) {
    const steps = Math.abs(seq[i].x - seq[i - 1].x);
    const pred: number[] = [];
    const next = Array(5).fill(Infinity);
    for (let f = 0; f < 5; f++) {
      if (f === 4 && i < last) continue;
      for (let prior = 0; prior < 5; prior++) {
        if (f <= prior && !(f === 0 && prior > 0 && prior < 4)) continue;
        // A third-finger pivot is usually easier than a fourth-finger
        // pivot. Long skips and black keys change that preference.
        const pivot = [0, 2, 0.45, 0.74, 4][prior];
        const distance = steps <= 1.5 ? 1 : prior === 0 ? steps * 0.49 : steps * 0.83;
        const effort =
          f === 0 ? pivot + Math.max(0, steps - 1.5) : (distance - (f - prior)) ** 2 * 0.7;
        const black = seq[i].black ? (f === 0 ? 2.8 : f === 4 ? 0.65 : 0) : 0;
        const end = i === last && !seq[i].black && f !== 4 ? 0.9 : 0;
        const score = cost[prior] + effort + black + end;
        if (score < next[f]) {
          next[f] = score;
          pred[f] = prior;
        }
      }
    }
    history.push(pred);
    cost = next;
  }
  let f = cost.indexOf(Math.min(...cost));
  for (let i = last; i >= 0; i--) {
    const hints = (seq[i].hint ??= [-1, -1]);
    if (hints[side] === -1) hints[side] = f;
    if (i) f = history[i - 1][f];
  }
}

export function markPhrases(events: Attack[]) {
  // Track the outer lines only when pitches can be followed unambiguously.
  // Stop at rests, direction reversals, chords and changes of texture.
  for (let side = 0; side < 2; side++) {
    let start = 0;
    const voice = (e: Attack) => e.group[side ? e.group.length - 1 : 0];
    while (start < events.length - 1) {
      const a = events[start],
        n = a.group.length;
      if (n > 2 || (n === 2 && a.group[1].x - a.group[0].x < 6)) {
        start++;
        continue;
      }
      let end = start,
        dir = 0;
      while (end + 1 < events.length) {
        const b = events[end + 1],
          prev = events[end];
        if (b.group.length !== n || b.t - prev.t > 620 || voice(prev).end < b.t - 130) break;
        const diff = voice(b).key - voice(prev).key;
        if (!diff || Math.abs(diff) > 5 || (dir && Math.sign(diff) !== dir)) break;
        dir = Math.sign(diff);
        end++;
      }
      if (end - start >= 3) {
        const run = events.slice(start, end + 1);
        scoreRun(run.map(voice), side, dir);
        for (const e of run) e.complex = true;
      }
      start = Math.max(start + 1, end);
    }
  }
}
