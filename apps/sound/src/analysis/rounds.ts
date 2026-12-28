/*
 * What goes on underneath a recording, moment by moment: a siren or a bar of
 * music that comes round again and again. A game changes it as it goes on, so
 * each moment is asked which round explains it, and the likeliest row of
 * rounds is taken.
 */

export interface Round {
  /** In steps. */
  from: number;
  to: number;
  /** How long one round is, in steps; 0 where nothing repeats. */
  round: number;
}

/** Every so many steps is looked at. */
const EVERY = 3;
/** The rounds looked for, in seconds. */
const SHORTEST = 0.1;
const LONGEST = 1.2;
/** The pitches looked at, in Hz. */
const HIGHEST = 6000;
/** How much more than by chance has to repeat, and how much a change has to be worth (natural logarithms). */
const CHANCE = 0.7;
const CHANGE = 25;
const LATER_CHANGE = 10;
/** How many rounds make it a siren, or music underneath. */
const TIMES = 4;
/** Two rounds repeat as well as one: the shorter is likelier. */
const PER_SECOND = 0.15;
const FLOOR = 0.02;
/** How much of what was taken out has to be left for a quieter siren to be told. */
const LEFT = 0.4;

type Rows = readonly Float32Array[];

/** A little of the pitches beside each, as a round isn't a whole number of steps. */
const spread = (row: Float32Array) =>
  row.map((v, k) => Math.max(v, 0.8 * (row[k - 1] ?? 0), 0.8 * (row[k + 1] ?? 0)));

function sharedBy(a: Float32Array, b: Float32Array, c: Float32Array): number {
  let sum = 0;
  for (let k = 0; k < a.length; k++) {
    const least = b[k] < c[k] ? b[k] : c[k];
    sum += a[k] < least ? a[k] : least;
  }
  return sum;
}

/** The two other rounds that a moment is most like, and how much of it (0 to 1) they explain. */
function likest(power: Rows, wide: Rows, i: number, round: number) {
  let best: [number, number] | null = null;
  let most = 0;
  // Before and after it; or both on one side, where a siren begins or ends.
  for (const [a, b] of [
    [i - round, i + round],
    [i + round, i + 2 * round],
    [i - round, i - 2 * round],
  ]) {
    if (Math.min(a, b) < 0 || Math.max(a, b) >= power.length) continue;
    const now = sharedBy(power[i], wide[a], wide[b]);
    if (now > most) [most, best] = [now, [a, b]];
  }
  return { most, best };
}

/** The likeliest row of rounds between two steps, out of `rounds`. */
function follow(
  power: Rows,
  from: number,
  to: number,
  rounds: readonly number[],
  perSecond: number,
  /** What was taken out before, for each step: what is left has to matter beside it. */
  taken?: Float32Array
) {
  const wide = power.map(spread);
  const sums = power.map((row) => row.reduce((sum, v) => sum + v, 0));
  const all = sums.map((sum, i) => sum + (taken?.[i] ?? 0) * LEFT);
  const quiet = sums.reduce((a, b) => Math.max(a, b), 0) * 1e-5;
  // What any round explains by chance: a held note is alike at all of them.
  const chances = Array.from({ length: 41 }, (_, i) =>
    Math.round((SHORTEST + ((LONGEST - SHORTEST) * i) / 40) * perSecond)
  );
  const none = rounds.length;
  let scores = new Float32Array(none + 1);
  const came: Int16Array[] = [];
  for (let i = from; i < to; i += EVERY) {
    const now = new Float32Array(none + 1);
    now[none] = CHANCE;
    if (sums[i] > quiet) {
      const worth = (round: number) =>
        Math.log(likest(power, wide, i, round).most / all[i] + FLOOR);
      const chance = chances.map(worth).sort((a, b) => a - b)[chances.length >> 1];
      rounds.forEach(
        (round, s) => (now[s] = worth(round) - chance - (PER_SECOND * round) / perSecond)
      );
    }
    let best = 0;
    scores.forEach((v, s) => v > scores[best] && (best = s));
    const change = scores[best] - (taken ? LATER_CHANGE : CHANGE);
    came.push(Int16Array.from(scores, (v, s) => (v >= change ? s : best)));
    scores = scores.map((v, s) => Math.max(v, change) - scores[best] + now[s]);
  }
  let state = scores.indexOf(scores.reduce((a, b) => Math.max(a, b), -Infinity));
  const found: Round[] = [];
  for (let t = came.length - 1; t >= 0; t--) {
    const round = rounds[state] ?? 0;
    const [start, end] = [from + t * EVERY, Math.min(to, from + (t + 1) * EVERY)];
    if (found[0]?.round === round) found[0].from = start;
    else found.unshift({ from: start, to: end, round });
    state = came[t][state];
  }
  return found;
}

const joined = (all: readonly Round[]) => {
  const found: Round[] = [];
  for (const next of all) {
    const last = found.at(-1);
    if (last && last.round === next.round) last.to = next.to;
    else found.push({ ...next });
  }
  return found;
};

/** One is a whole number of the other, or the same. */
export const multiples = (a: number, b: number) => {
  const times = Math.max(a, b) / Math.min(a, b);
  return Math.abs(times - Math.round(times)) < 0.03 * times;
};

/** The rounds heard underneath, over the whole recording; `mag` has a row for each step. */
export function roundsIn(mag: Rows, binHz: number, perSecond: number): Round[] {
  const [low, high] = [2, Math.min(mag[0].length, Math.round(HIGHEST / binHz))];
  const power = mag.map((row) => Float32Array.from(row.subarray(low, high), (v) => v * v));
  const [least, most] = [SHORTEST, LONGEST].map((s) => Math.round(s * perSecond));
  const all = Array.from({ length: most - least + 1 }, (_, i) => least + i);
  const first = follow(power, 0, power.length, all, perSecond);
  const known = [...new Set(first.map((r) => r.round).filter(Boolean))];
  // Effects that repeat hide a quieter siren: without them, it shows whether it goes on there.
  const under = first.flatMap((part, n) => {
    const { from, to, round } = part;
    const beside = [first[n - 1]?.round, first[n + 1]?.round].filter((r) => r);
    const others = known.filter((r) => !multiples(r, round));
    if (!round || !beside.length || !others.length) return [part];
    const [start, end] = [Math.max(0, from - 2 * most), Math.min(power.length, to + 2 * most)];
    const wide = power.slice(start, end).map(spread);
    const near = power.slice(start, end);
    const taken = new Float32Array(near.length);
    const rest = near.map((row, i) => {
      if (start + i < from || start + i >= to) return row;
      const { best } = likest(near, wide, i, round);
      if (!best) return row;
      const [a, b] = best.map((at) => wide[at]);
      return row.map((v, k) => {
        const left = Math.max(0, v - 2 * Math.min(a[k], b[k]));
        taken[i] += v - left;
        return left;
      });
    });
    return follow(rest, from - start, to - start, others, perSecond, taken).map((r) => ({
      from: r.from + start,
      to: r.to + start,
      round: r.round || round,
    }));
  });
  return settled(under);
}

/** Rounds heard often enough, each with its shortest length. */
function settled(all: readonly Round[]): Round[] {
  const found = joined(all);
  // Under effects, two rounds may explain a moment better than one: it is the same siren.
  found.forEach((r, i) => {
    for (const other of [found[i - 1], found[i + 1]])
      if (
        r.round &&
        r.to - r.from < 2 * TIMES * r.round &&
        other?.round &&
        other.round < r.round &&
        multiples(r.round, other.round)
      )
        r.round = other.round;
  });
  const same = joined(found);
  // A phrase heard three times is a tune.
  for (const r of same) if (r.to - r.from < TIMES * r.round) r.round = 0;
  return joined(same);
}
