import { BANDS, bandOf, closeness } from "./closeness";
import { computeMagnitudeSpectrum, hannWindow } from "./fft";
import { listen, type Band, type Tone } from "./partials";
import { multiples, roundsIn } from "./rounds";
import { computeStft, reconstructMaskedStft, type StftData } from "./separation";

/*
 * Takes sounds apart that are heard together, the way ears do: tones that
 * start together, or move together, are one note; notes that follow each
 * other and sound alike are one sound. What was meant to be one sound
 * can't be known, only heard: `fineness` moves the line.
 */

/** One sound that was found, by itself. */
export interface Part {
  /** Something that goes on underneath, a tune, or a noise. */
  kind: "loop" | "tune" | "hit";
  /** Where it was heard, in seconds. */
  at: number;
  samples: Float32Array<ArrayBuffer>;
  /** Each ear by itself, when the recording has two; `samples` is then both as one. */
  ears?: Float32Array<ArrayBuffer>[];
}

const FRAME = 2048;
const HOP = 256;
const MOST = 48;
/** What nothing explains goes to what is heard this many steps around it. */
const AROUND = 12;
/** What goes on this long without a rest is heard underneath the rest, in seconds. */
const GOES_ON = 2.5;
/** How long one round of what repeats underneath can be, in seconds. */
const ROUND = [0.1, 4] as const;

/** From one step to another. */
interface Stretch {
  from: number;
  to: number;
}

export interface Note {
  from: number;
  to: number;
  tones: Tone[];
  noise: Stretch[];
  /** How loud it is at its loudest (power). */
  power: number;
  /** Where its loudness lies among the pitches: the middle and the lowest, as bands. */
  middle: number;
  lowest: number;
  /** How much of it is noise, 0 to 1. */
  noisy: number;
  /** It is one long glide, which is an effect by itself. */
  glide: boolean;
}

class Groups {
  private readonly parent: number[];
  constructor(count: number) {
    this.parent = Array.from({ length: count }, (_, i) => i);
  }
  of(i: number): number {
    while (this.parent[i] !== i) i = this.parent[i] = this.parent[this.parent[i]];
    return i;
  }
  join(a: number, b: number): void {
    this.parent[this.of(a)] = this.of(b);
  }
}

const endOf = (tone: Tone) => tone.from + tone.hz.length;
const loudestOf = (tone: Tone) => tone.amp.reduce((a, b) => Math.max(a, b), 0);

/** Whether two tones keep the same distance in pitch while both are heard. */
function moveTogether(a: Tone, b: Tone): boolean {
  // Where a tone starts and ends, its pitch isn't clear yet.
  const from = Math.max(a.from, b.from) + 4;
  const to = Math.min(endOf(a), endOf(b)) - 4;
  if (to - from < 6) return false;
  let sum = 0;
  let squares = 0;
  let moved = 0;
  for (let i = from; i < to; i++) {
    const [x, y] = [Math.log(a.hz[i - a.from]), Math.log(b.hz[i - b.from])];
    sum += x - y;
    squares += (x - y) ** 2;
    moved = Math.max(moved, Math.abs(x - Math.log(a.hz[from - a.from])));
  }
  const count = to - from;
  const spread = Math.sqrt(Math.max(0, squares / count - (sum / count) ** 2));
  // Two tones that stay where they are say nothing.
  return moved > 0.03 && spread < Math.max(0.004, moved * 0.12);
}

/** Whether two pitches are harmonics of one tone. */
function harmonic(a: number, b: number): boolean {
  const [low, high] = a < b ? [a, b] : [b, a];
  const ratio = high / low;
  return Math.abs(ratio - Math.round(ratio)) < 0.006 * ratio && Math.round(ratio) > 1;
}

/** Where noise starts anew, and how long it is heard. */
function burstsOf(bands: readonly Band[], steps: number): { from: number; to: number }[] {
  const power = Float32Array.from({ length: steps }, (_, i) =>
    bands.reduce((sum, { rms }) => sum + rms[i] ** 2, 0)
  );
  const loudest = power.reduce((a, b) => Math.max(a, b), 0);
  const least = loudest * 3e-4;
  const found: { from: number; to: number }[] = [];
  let peak = 0;
  for (let i = 0; i < steps; i++) {
    const last = found[found.length - 1];
    const on = last !== undefined && last.to === i;
    const before = power[Math.max(0, i - 5)];
    const rises = power[i] > least && power[i] > before * 5 && power[i] > peak * 0.1;
    if (rises && !(on && i - last.from < 8)) {
      found.push({ from: Math.max(0, i - 2), to: i + 1 });
      peak = power[i];
    } else if (on && power[i] > Math.max(least, peak * 0.004)) {
      last.to = i + 1;
      peak = Math.max(peak, power[i]);
    }
  }
  return found;
}

/** A glide goes over more than an octave and a half, for so many steps at least. */
const GLIDE = { ratio: 2.8, steps: 47 };

/**
 * Which long glide each tone is a part of, or -1: a line that goes on in one
 * direction, though it was lost for a moment, with its harmonics.
 */
function glidesOf(tones: readonly Tone[]): Int32Array {
  const glides = new Int32Array(tones.length).fill(-1);
  const slope = ({ hz }: Tone) => Math.log(hz[hz.length - 1] / hz[0]) / hz.length;
  const steep = tones
    .map((tone, i) => ({ tone, i, slope: slope(tone) }))
    .filter((t) => t.tone.hz.length >= 12 && Math.abs(t.slope) > 0.006)
    .sort((a, b) => a.tone.from - b.tone.from);
  const lines: (typeof steep)[] = [];
  for (const next of steep) {
    const line = lines.find((l) => {
      const last = l.at(-1)!;
      const gap = next.tone.from - endOf(last.tone);
      if (gap < -6 || gap > 10 || last.slope * next.slope < 0) return false;
      const { hz } = last.tone;
      const at = Math.log(next.tone.hz[0] / hz[hz.length - 1]);
      return Math.abs(at - ((last.slope + next.slope) / 2) * gap) < 0.15;
    });
    if (line) line.push(next);
    else lines.push([next]);
  }
  const loudest = tones.reduce((a, t) => Math.max(a, loudestOf(t)), 0);
  let count = 0;
  for (const line of lines) {
    const [first, last] = [line[0].tone, line.at(-1)!.tone];
    const over = Math.abs(Math.log(last.hz[last.hz.length - 1] / first.hz[0]));
    const loud = Math.max(...line.map((l) => loudestOf(l.tone)));
    if (endOf(last) - first.from < GLIDE.steps || over < Math.log(GLIDE.ratio)) continue;
    // Its harmonics are as steep: they belong to the one that is lowest and loudest.
    if (loud < loudest * 0.1 || line.some((l) => glides[l.i] >= 0)) continue;
    for (const { i } of line) glides[i] = count;
    tones.forEach((tone, i) => {
      if (glides[i] < 0 && line.some((l) => moveTogether(l.tone, tone))) glides[i] = count;
    });
    count++;
  }
  return glides;
}

function notesOf(tones: readonly Tone[], bands: readonly Band[], steps: number): Note[] {
  const groups = new Groups(tones.length);
  const glides = glidesOf(tones);
  /** Tones that only go on with one that was lost for a moment. */
  const goesOn = new Uint8Array(tones.length);
  const order = tones.map((_, i) => i).sort((a, b) => tones[a].from - tones[b].from);
  for (const i of order) {
    const tone = tones[i];
    let best = -1;
    let nearest = 0.035;
    for (const j of order) {
      const other = tones[j];
      if (other.from >= tone.from) break;
      const gap = tone.from - endOf(other);
      if (j === i || gap < -3 || gap > 10 || glides[i] !== glides[j]) continue;
      const { length } = other.hz;
      const last = other.hz[length - 1];
      const bend = length > 4 ? (last - other.hz[length - 5]) / 4 : 0;
      const away = Math.abs(Math.log(tone.hz[0] / Math.max(1, last + bend * gap)));
      // A new start of the same pitch is louder than what went before.
      if (
        away < nearest &&
        tone.amp[Math.min(3, tone.amp.length - 1)] < 2.5 * other.amp[length - 1]
      )
        [best, nearest] = [j, away];
    }
    if (best >= 0) {
      groups.join(i, best);
      goesOn[i] = 1;
    }
  }
  const sharp = (tone: Tone) =>
    tone.amp.slice(0, 6).some((v) => v > loudestOf(tone) * 0.5) ? 1 : 0;
  for (let x = 0; x < order.length; x++) {
    const a = order[x];
    for (let y = x + 1; y < order.length; y++) {
      const b = order[y];
      const later = tones[b].from - tones[a].from;
      if (tones[b].from >= endOf(tones[a])) break;
      if (groups.of(a) === groups.of(b) || glides[a] !== glides[b]) continue;
      const together = later <= 4 && !goesOn[a] && !goesOn[b];
      const under =
        !sharp(tones[b]) &&
        loudestOf(tones[b]) < loudestOf(tones[a]) &&
        harmonic(tones[a].hz[Math.min(later, tones[a].hz.length - 1)], tones[b].hz[0]);
      if (together || under || moveTogether(tones[a], tones[b])) groups.join(b, a);
    }
  }
  const firsts = new Map<number, number>();
  glides.forEach((glide, i) => {
    if (glide < 0) return;
    if (firsts.has(glide)) groups.join(i, firsts.get(glide)!);
    else firsts.set(glide, i);
  });
  const gliding = new Set([...firsts.values()].map((i) => tones[i]));
  const byGroup = new Map<number, Tone[]>();
  tones.forEach((tone, i) => {
    const group = groups.of(i);
    byGroup.set(group, [...(byGroup.get(group) ?? []), tone]);
  });
  const raw = [...byGroup.values()].map((all) => ({
    from: Math.min(...all.map((t) => t.from)),
    to: Math.max(...all.map(endOf)),
    tones: all,
    noise: [] as { from: number; to: number }[],
    glide: all.some((t) => gliding.has(t)),
  }));
  for (const burst of burstsOf(bands, steps)) {
    const with_ = raw
      .filter((n) => Math.abs(n.from - burst.from) <= 6)
      .sort((a, b) => Math.abs(a.from - burst.from) - Math.abs(b.from - burst.from))[0];
    if (with_) {
      with_.noise.push(burst);
      with_.to = Math.max(with_.to, burst.to);
    } else raw.push({ ...burst, tones: [], noise: [burst], glide: false });
  }
  return raw.map((note) => described(note, bands)).sort((a, b) => a.from - b.from);
}

function described(
  note: Pick<Note, "from" | "to" | "tones" | "noise" | "glide">,
  bands: readonly Band[]
): Note {
  const spread = new Float32Array(BANDS);
  const add = (hz: number, power: number) => {
    spread[Math.max(0, Math.min(BANDS - 1, Math.round(bandOf(hz))))] += power;
  };
  let power = 0;
  let toned = 0;
  for (const { hz, amp } of note.tones) {
    amp.forEach((v, i) => add(hz[i], (v * v) / 2));
    toned += amp.reduce((sum, v) => sum + (v * v) / 2, 0);
    power += loudestOf({ from: 0, hz, amp }) ** 2 / 2;
  }
  let noise = 0;
  for (const { from, to } of note.noise) {
    for (const { hz, rms } of bands) {
      let loudest = 0;
      for (let i = from; i < to; i++) {
        add(hz, rms[i] ** 2);
        noise += rms[i] ** 2;
        loudest = Math.max(loudest, rms[i] ** 2);
      }
      power += loudest;
    }
  }
  const all = spread.reduce((a, b) => a + b, 0) || 1;
  const middle = spread.reduce((sum, v, i) => sum + v * i, 0) / all;
  const lowest = Math.max(
    0,
    spread.findIndex((v) => v > all * 0.05)
  );
  return { ...note, power, middle, lowest, noisy: noise / (noise + toned || 1) };
}

/** What is known of how a note sounds. */
export type Voice = Pick<Note, "middle" | "lowest" | "noisy" | "power">;

/** How little two notes sound alike. */
export const unlike = (a: Voice, b: Voice) =>
  Math.abs(a.middle - a.lowest - (b.middle - b.lowest)) / 8 +
  Math.abs(a.lowest - b.lowest) / 24 +
  Math.abs(a.noisy - b.noisy) * 0.9 +
  Math.abs(Math.log2((a.power + 1e-9) / (b.power + 1e-9))) / 12;

interface Sound {
  notes: Note[];
  from: number;
  to: number;
}

/** A sound with less than this of the largest one's energy is a scrap of another. */
const SCRAP = 0.002;

/** Puts notes that follow each other and sound alike together. */
function soundsOf(notes: readonly Note[], stepsPerSecond: number, fineness: number): Sound[] {
  const sounds: Sound[] = [];
  const loudest = notes.reduce((a, b) => Math.max(a, b.power), 0);
  const patience = 0.35 / fineness;
  const glide = new Set<Sound>();
  for (const note of notes) {
    if (note.glide && note.power > loudest * 0.02) {
      const own = { notes: [note], from: note.from, to: note.to };
      sounds.push(own);
      glide.add(own);
      continue;
    }
    let best: Sound | null = null;
    let least = 0.75 / fineness;
    for (const sound of sounds) {
      if (glide.has(sound)) continue;
      const rest = (note.from - sound.to) / stepsPerSecond;
      if (rest > patience) continue;
      const alike = Math.min(...sound.notes.slice(-6).map((n) => unlike(n, note)));
      // What is quieter while it is heard is more likely a part of it: an echo, a drum of its tune.
      const top = Math.max(...sound.notes.map((n) => n.power));
      const faint = Math.max(
        0,
        Math.min(0.4, (Math.log10(top / (note.power + 1e-12)) - 0.5) * 0.3)
      );
      // Two sounds hardly ever start at the same time.
      const start = (note.from - sound.from) / stepsPerSecond < 0.09 ? 0.4 : 0;
      // Something that goes on underneath doesn't start again and again.
      const under = sound.notes.some(
        (n) => n.to >= note.to && (n.to - n.from) / stepsPerSecond > 1.5
      );
      const score = alike + Math.max(0, rest) * 1.2 - faint - start + (under ? 0.6 : 0);
      if (score < least) [best, least] = [sound, score];
    }
    if (best) {
      best.notes.push(note);
      best.to = Math.max(best.to, note.to);
    } else sounds.push({ notes: [note], from: note.from, to: note.to });
  }
  // Scraps go to the sound that is heard at the same time.
  const energy = (s: Sound) => s.notes.reduce((sum, n) => sum + n.power * (n.to - n.from), 0);
  const most = sounds.reduce((a, s) => Math.max(a, energy(s)), 0);
  const isScrap = (s: Sound) =>
    Math.max(...s.notes.map((n) => n.power)) < loudest * 1e-3 || energy(s) < most * SCRAP;
  const whole = sounds.filter((s) => !isScrap(s));
  for (const scrap of sounds.filter(isScrap)) {
    const near = whole
      .filter((s) => scrap.from < s.to + 20 && s.from < scrap.to + 20)
      .sort((a, b) => Math.abs(a.from - scrap.from) - Math.abs(b.from - scrap.from))[0];
    near?.notes.push(...scrap.notes);
  }
  return whole;
}

/** How long one round of what may repeat is, in steps and parts of them; none when nothing does. */
function roundsOf(power: readonly Float32Array[], perSecond: number, known = 0): number[] {
  const steps = power.length;
  // Each step as its shape alone, less what is always there, so that a loud effect counts no more than the rest.
  const shapes = power.map((p) => p.map((v) => v ** 0.15));
  const mean = shapes[0].map((_, b) => shapes.reduce((sum, s) => sum + s[b], 0) / steps);
  for (const s of shapes) {
    s.forEach((v, b) => (s[b] = v - mean[b]));
    const size = Math.sqrt(s.reduce((sum, v) => sum + v * v, 0)) || 1;
    s.forEach((v, b) => (s[b] = v / size));
  }
  const alike = (lag: number) => {
    let sum = 0;
    let count = 0;
    for (let i = 0; i + lag < steps; i += 2, count++)
      for (let b = 0; b < BANDS; b++) sum += shapes[i][b] * shapes[i + lag][b];
    return count ? sum / count : 0;
  };
  if (known) return [exactly(known, steps, alike)];
  const least = Math.round(ROUND[0] * perSecond);
  const most = Math.min(Math.round(ROUND[1] * perSecond), Math.floor(steps / 3));
  const found = Float32Array.from({ length: Math.max(0, most + 2) }, (_, lag) =>
    lag >= least - 1 ? alike(lag) : 0
  );
  const peaks: number[] = [];
  for (let lag = least; lag <= most; lag++)
    if (found[lag] > found[lag - 1] && found[lag] >= found[lag + 1]) peaks.push(lag);
  const best = Math.max(0, ...peaks.map((lag) => found[lag]));
  if (best < 0.12) return [];
  const [first] = peaks.filter((lag) => found[lag] > best * 0.7);
  // A quieter siren may go on under effects that repeat faster.
  const others = peaks
    .filter((lag) => found[lag] > best * 0.3)
    // Several rounds repeat as well as one does.
    .filter((lag) => Math.abs(lag / first - Math.round(lag / first)) > (0.04 * lag) / first)
    .sort((a, b) => found[b] - found[a])
    .slice(0, 7);
  return [first, ...others].map((lag) => exactly(lag, steps, alike));
}

/** Many rounds tell its length more exactly than one. */
function exactly(lag: number, steps: number, alike: (lag: number) => number): number {
  let round = lag;
  for (let times = 2; round * times < steps * 0.7 && times <= 32; times *= 2) {
    let [at, score] = [round * times, -1];
    for (let lag = Math.round(round * times - times / 2); lag <= round * times + times / 2; lag++) {
      const now = alike(lag);
      if (now > score) [at, score] = [lag, now];
    }
    round = at / times;
  }
  return round;
}

/** A stretch with one background: a game changes its siren or music as it goes on. */
interface Scene {
  /** In steps. */
  from: number;
  to: number;
  repeats: ReturnType<typeof underneath>;
  /** Scenes with the same background have the same number; -1 without one. */
  background: number;
}

/** A change of what goes on has to be as large as this, and scenes last so many seconds. */
const CHANGE = 1.2;
const SHORTEST_SCENE = 0.7;
const SHORTEST_BACKGROUND = 2;
/** In its weakest moments, a background is still this much of what is heard. */
const LASTS = 0.1;
/** Less will do for one whose round was followed through the effects. */
const LASTS_KNOWN = 0.02;
/** Below this, in seconds, a buzz in an effect repeats as fast as a siren. */
const BUZZ = 0.12;
/** Backgrounds that sound less apart than this, 0 to 1, are the same one. */
const SAME = 0.045;

/** Where what is heard most of the time changes, in steps. */
function changesOf(mag: readonly Float32Array[], sampleRate: number): number[] {
  const every = 2;
  const window = Math.round(sampleRate / HOP / every);
  const count = 48;
  const edges = Array.from({ length: count + 1 }, (_, i) =>
    Math.max(1, Math.round((100 * 120 ** (i / count) * FRAME) / sampleRate))
  );
  const rows = mag
    .filter((_, i) => i % every === 0)
    .map((row) =>
      Float32Array.from({ length: count }, (_, b) => {
        const to = Math.max(edges[b] + 1, edges[b + 1]);
        let sum = 0;
        for (let k = edges[b]; k < to; k++) sum += row[k] ** 2;
        return Math.sqrt(sum / (to - edges[b]));
      })
    );
  // What is there most of a second: effects that come and go aren't.
  const steady = (from: number) =>
    Float32Array.from({ length: count }, (_, b) => {
      const values = Float32Array.from({ length: window }, (_, i) => rows[from + i][b]).sort();
      return Math.log(0.05 + values[Math.floor(window * 0.2)]);
    });
  const [stride, near] = [4, Math.ceil((window * SHORTEST_SCENE) / 4)];
  const found: number[] = [];
  const profiles: Float32Array[] = [];
  for (let i = 0; i + window <= rows.length; i += stride) profiles.push(steady(i));
  const later = Math.round(window / stride);
  for (let i = 0; i + later < profiles.length; i++) {
    const [a, b] = [profiles[i], profiles[i + later]];
    found.push(Math.sqrt(a.reduce((sum, v, k) => sum + (v - b[k]) ** 2, 0) / count));
  }
  return found.flatMap((v, i) =>
    v > CHANGE &&
    found.slice(Math.max(0, i - near), i).every((o) => o < v) &&
    found.slice(i + 1, i + near + 1).every((o) => o <= v)
      ? [(i + later) * stride * every]
      : []
  );
}

/** The recording's stretches, each with what repeats in it. */
function scenesOf(stft: StftData, sampleRate: number): Scene[] {
  const { mag, frameCount } = stft;
  const perSecond = sampleRate / HOP;
  const rounds = roundsIn(mag, sampleRate / FRAME, perSecond);
  /** The round heard for most of a stretch. */
  const roundAt = (from: number, to: number) => {
    const long = new Map<number, number>();
    for (const r of rounds) {
      const both = Math.min(to, r.to) - Math.max(from, r.from);
      if (both > 0) long.set(r.round, (long.get(r.round) ?? 0) + both);
    }
    return [...long].reduce((a, b) => (b[1] > a[1] ? b : a), [0, 0])[0];
  };
  const scene = (from: number, to: number): Scene => {
    const part = { ...stft, mag: mag.slice(from, to), frameCount: to - from };
    return { from, to, repeats: underneath(part, sampleRate, roundAt(from, to)), background: -1 };
  };
  const same = (a: Scene, b: Scene) => {
    if (!a.repeats || !b.repeats) return a.repeats === b.repeats;
    const other = b.repeats.profile;
    const apart = 1 - a.repeats.profile.reduce((sum, v, i) => sum + v * other[i], 0);
    const equal = Math.abs(Math.log(a.repeats.seconds / b.repeats.seconds)) < 0.04;
    // Two rounds may explain one better than a single one, but it has to sound the same then.
    return equal
      ? apart < SAME
      : apart < SAME / 2 && multiples(a.repeats.seconds, b.repeats.seconds);
  };
  const apart = SHORTEST_SCENE * perSecond;
  const starts = rounds.slice(1).map((r) => r.from);
  // The round may stay the same while the sound changes.
  const others = changesOf(mag, sampleRate).filter((at) =>
    [0, ...starts, frameCount].every((start) => Math.abs(at - start) > apart)
  );
  const changes = [0, ...starts, ...others, frameCount].sort((a, b) => a - b);
  const first = changes.slice(1).map((to, i) => scene(changes[i], to));
  // An effect may repeat by itself for a moment, which makes no background.
  const short = (s: Scene) => (s.to - s.from) * HOP < SHORTEST_BACKGROUND * sampleRate;
  // Too little of a siren to tell whether it is another one.
  const brief = (s: Scene) => s.to - s.from < 1.05 * perSecond;
  // Effects began or ended at some of the changes, and what is underneath went on.
  const joined = (all: readonly Scene[]) => {
    const scenes: Scene[] = [];
    for (const next of all) {
      scenes.push(next);
      for (const count of [3, 2]) {
        const last = scenes.slice(-count);
        const [from, to] = [last[0], last.at(-1)!];
        // The same siren was followed through both: effects hid it in one of them.
        const round = roundAt(from.from, from.to);
        const hidden = !from.repeats || !to.repeats || brief(from) || brief(to);
        if (count === 2 && hidden && round && round === roundAt(to.from, to.to)) {
          scenes.splice(-2, 2, scene(from.from, to.to));
          break;
        }
        if (
          last.length < count ||
          !same(from, to) ||
          (count === 3 && (!from.repeats || last[1].repeats))
        )
          continue;
        const whole = scene(from.from, to.to);
        const lasts = Math.min(from.repeats?.lasts ?? 0, to.repeats?.lasts ?? 0);
        if (from.repeats && !((whole.repeats?.lasts ?? 0) > lasts * 0.6)) continue;
        scenes.splice(-count, count, whole);
        break;
      }
    }
    return scenes;
  };
  const found = joined(first);
  const scenes =
    found.length === 1
      ? found
      : joined(found.map((s) => (s.repeats && short(s) ? { ...s, repeats: null } : s)));
  let backgrounds = 0;
  scenes.forEach((s, i) => {
    if (!s.repeats) return;
    s.background =
      scenes.slice(0, i).find((o) => o.repeats && same(o, s))?.background ?? backgrounds++;
  });
  return scenes;
}

/** What repeats underneath and what is heard over it; `null` when nothing does. */
function underneath(stft: StftData, sampleRate: number, known = 0) {
  const { mag, frameCount: steps, binCount } = stft;
  const perSecond = sampleRate / HOP;
  const places = Array.from({ length: binCount }, (_, k) =>
    Math.round(bandOf((k * sampleRate) / FRAME))
  );
  const power = mag.map((row) => {
    const bands = new Float32Array(BANDS);
    row.forEach((v, k) => {
      if (places[k] >= 0 && places[k] < BANDS) bands[places[k]] += v * v;
    });
    return bands;
  });
  const around = new Float32Array(9);
  const underAt = (i: number, round: number) => {
    const row = mag[i];
    const rounds = Math.floor(steps / round);
    // The same moment of the rounds next to this one: a siren may change over time.
    const at: number[] = [];
    for (let away = 0; at.length < around.length && away <= rounds; away++) {
      for (const n of away ? [i - away * round, i + away * round] : [i]) {
        const step = Math.round(n);
        if (step >= 0 && step < steps && at.length < around.length) at.push(step);
      }
    }
    return row.map((v, k) => {
      const near = around.subarray(0, at.length);
      // A round isn't a whole number of steps: the louder neighbour is taken.
      at.forEach(
        (step, n) => (near[n] = Math.max(mag[step][k], n ? (mag[step + 1]?.[k] ?? 0) * 0.9 : 0))
      );
      near.sort();
      return Math.min(v, near[(at.length - 1) >> 1] * 1.1);
    });
  };
  // What goes on underneath is there in every moment, and most of what is heard in some.
  const lasting = (round: number) => {
    const shares: number[] = [];
    for (let i = 0; i < steps; i += 6) {
      const all = mag[i].reduce((sum, v) => sum + v * v, 0);
      if (all > 1e-9) shares.push(underAt(i, round).reduce((sum, v) => sum + v * v, 0) / all);
    }
    return shares.sort((a, b) => a - b)[Math.floor(shares.length / 10)] ?? 0;
  };
  let round = 0;
  let most = 0;
  for (const candidate of roundsOf(power, perSecond, known)) {
    const now = lasting(candidate);
    // The first is the likeliest: another has to be clearly better.
    if (now > most * 1.25 + (round ? 0.03 : -1)) [round, most] = [candidate, now];
  }
  if (!round || most < (known > BUZZ * perSecond ? LASTS_KNOWN : LASTS)) return null;
  const under = mag.map((_, i) => underAt(i, round));
  const mask = under.map((row, i) =>
    row.map((u, k) => {
      const v = mag[i][k];
      const over = Math.max(0, v - u);
      return v > 0 ? (u * u) / (u * u + over * over + 1e-20) : 0;
    })
  );
  const loud = under.map((row) => row.reduce((sum, v) => sum + v * v, 0));
  const total = mag.map((row) => row.reduce((sum, v) => sum + v * v, 0));
  const top = total.reduce((a, b) => Math.max(a, b), 0);
  // It has to be there nearly all the time: else it is only an effect heard more than once, or a tune.
  if (loud.filter((v) => v > top * 1e-4).length < steps * 0.85) return null;
  // What it sounds like, however loud: to know it again.
  const profile = new Float32Array(BANDS);
  for (const row of under)
    row.forEach((v, k) => {
      if (places[k] >= 0 && places[k] < BANDS) profile[places[k]] += v * v;
    });
  const all = Math.sqrt(profile.reduce((sum, v) => sum + v, 0)) || 1;
  return {
    seconds: round / perSecond,
    lasts: most,
    mask,
    profile: profile.map((v) => Math.sqrt(v) / all),
  };
}

/** The loop as whole rounds, so that its end meets its start. */
function loopOf(
  samples: Float32Array<ArrayBuffer>,
  ears: readonly Float32Array<ArrayBuffer>[],
  sampleRate: number,
  seconds: number
): Part {
  const wanted = Math.max(1, Math.ceil(1.5 / seconds));
  const rounds = Math.min(wanted, Math.max(1, Math.floor(samples.length / sampleRate / seconds)));
  // The quietest place has the least left over from the effects.
  const length = Math.round(rounds * seconds * sampleRate);
  const step = Math.round(seconds * sampleRate);
  let [at, least] = [0, Infinity];
  for (let from = 0; from + length <= samples.length; from += step) {
    const loud = samples.subarray(from, from + length).reduce((sum, v) => sum + v * v, 0);
    if (loud < least) [at, least] = [from, loud];
  }
  const cut = (ear: Float32Array<ArrayBuffer>) => ear.slice(at, at + length);
  return {
    kind: "loop",
    at: at / sampleRate,
    samples: cut(samples),
    ...(ears.length ? { ears: ears.map(cut) } : {}),
  };
}

/** A stretch of time and pitch; times are in seconds. */
export interface Area {
  from: number;
  to: number;
  low: number;
  high: number;
}

/** The smallest thing that can be picked out of a recording: one tone, or one burst of noise. */
export interface Piece {
  /** The note it is a part of; pieces of one note have the same number. */
  note: number;
  /** The sound it most likely belongs to. */
  sound: number;
  /** Seconds. */
  from: number;
  to: number;
  /** Its pitch and loudness at every step; `null` for noise. */
  tone: { hz: Float32Array; amp: Float32Array } | null;
  /** The pitches it covers. */
  low: number;
  high: number;
}

/** A recording as its pieces, to pick sounds out of. */
export interface SoundMap {
  /** Seconds from one step of a tone to the next. */
  step: number;
  seconds: number;
  pieces: Piece[];
  /** How the likely sounds are heard, by their number. */
  kinds: Part["kind"][];
  /** How each note sounds, by its number. */
  notes: Voice[];
  /** How loud every pitch is over time, 0 to 255, the highest pitch first. */
  picture: { width: number; height: number; levels: Uint8Array; low: number; high: number };
}

const PICTURE = { low: 55, high: 16_000, height: 288, widest: 4000 };

/** What is lifted out of a recording. */
export interface Lifted {
  pieces: readonly number[];
  areas: readonly Area[];
  /** Areas that belong to other sounds. */
  others: readonly Area[];
  rounds: boolean;
}

/** The recording that is taken apart, with what was found in it. */
export class Mixture {
  private readonly stft: StftData;
  /** Each ear by itself; none when both hear the same. */
  private readonly ears: StftData[];
  private readonly scenes: readonly Scene[];
  /** How much of each pitch and moment repeats underneath. */
  private readonly repeats: { mask: Float32Array[] } | null;
  private readonly under: Float32Array<ArrayBuffer> | null = null;
  /** What repeats, and what is heard over it (or everything). */
  private readonly layers: { notes: Note[]; bands: readonly Band[] }[];
  private readonly picture: SoundMap["picture"];
  private pieces: { layer: number; tone: Tone | null; noise: Stretch | null }[] = [];

  constructor(
    private readonly samples: Float32Array<ArrayBuffer>,
    private readonly sampleRate: number,
    ears: readonly Float32Array<ArrayBuffer>[] = []
  ) {
    this.stft = computeStft(samples, FRAME, HOP);
    this.scenes = scenesOf(this.stft, sampleRate);
    this.repeats = this.scenes.some((s) => s.repeats)
      ? {
          mask: this.scenes.flatMap(
            ({ repeats, from, to }) =>
              repeats?.mask ??
              Array.from({ length: to - from }, () => new Float32Array(this.stft.binCount))
          ),
        }
      : null;
    const heard = (audio: Float32Array) => {
      const { tones, bands } = listen(audio, sampleRate, FRAME, { over: 6, shortest: 0.03 }, HOP);
      return { bands, notes: notesOf(tones, bands, bands[0].rms.length) };
    };
    this.picture = pictureOf(this.stft, sampleRate);
    if (this.repeats) {
      const { mask } = this.repeats;
      this.under = reconstructMaskedStft(this.stft, mask);
      const over = mask.map((row) => row.map((v) => 1 - v));
      this.layers = [heard(this.under), heard(reconstructMaskedStft(this.stft, over))];
    } else this.layers = [heard(samples)];
    // It is drawn and measured already, and as large as the rest together.
    this.stft.mag = [];
    this.ears = ears.map((ear) => {
      const stft = computeStft(ear, FRAME, HOP);
      stft.mag = [];
      return stft;
    });
  }

  private sceneAt(step: number): Scene {
    return this.scenes.find((s) => step < s.to) ?? this.scenes.at(-1)!;
  }

  /** Above 1, `fineness` tells more sounds apart; below, fewer. */
  map(fineness = 1): SoundMap {
    const perSecond = this.sampleRate / HOP;
    const pieces: Piece[] = [];
    const kinds: Part["kind"][] = [];
    const notes: SoundMap["notes"] = [];
    this.pieces = [];
    this.layers.forEach(({ notes: all, bands }, layer) => {
      const under = this.repeats !== null && layer === 0;
      const middles = new Map(all.map((note) => [note, this.sceneAt((note.from + note.to) / 2)]));
      const sounds = under
        ? [...new Set(this.scenes.map((s) => s.background))]
            .filter((b) => b >= 0)
            .map((b) => ({
              notes: all.filter((n) => middles.get(n)!.background === b),
              from: 0,
              to: 0,
            }))
            .filter((s) => s.notes.length)
        : this.scenes
            .flatMap((scene) =>
              soundsOf(
                all.filter((n) => middles.get(n) === scene),
                perSecond,
                fineness
              )
            )
            .slice(0, MOST);
      const soundOf = new Map<Note, number>();
      for (const sound of sounds) {
        const goesOn =
          under || ((sound.to - sound.from) / perSecond > GOES_ON && sound.notes.length < 4);
        const { noisy } = sound.notes.reduce((a, b) => (b.power > a.power ? b : a));
        for (const note of sound.notes) soundOf.set(note, kinds.length);
        kinds.push(goesOn ? "loop" : noisy > 0.6 ? "hit" : "tune");
      }
      for (const note of all) {
        // Faint scraps that belong to nothing can still be picked.
        const place = { note: notes.length, sound: soundOf.get(note) ?? -1 };
        const { middle, lowest, noisy, power } = note;
        notes.push({ middle, lowest, noisy, power });
        for (const tone of note.tones) {
          const hz = Float32Array.from(tone.hz);
          pieces.push({
            ...place,
            from: tone.from / perSecond,
            to: endOf(tone) / perSecond,
            tone: { hz, amp: Float32Array.from(tone.amp) },
            low: hz.reduce((x, y) => Math.min(x, y), Infinity),
            high: hz.reduce((x, y) => Math.max(x, y), 0),
          });
          this.pieces.push({ layer, tone, noise: null });
        }
        for (const noise of note.noise) {
          pieces.push({
            ...place,
            from: noise.from / perSecond,
            to: noise.to / perSecond,
            tone: null,
            ...reachOf(bands, noise),
          });
          this.pieces.push({ layer, tone: null, noise });
        }
      }
    });
    const { samples, sampleRate, picture } = this;
    return {
      step: HOP / sampleRate,
      seconds: samples.length / sampleRate,
      pieces,
      kinds,
      notes,
      picture,
    };
  }

  /**
   * Lifts pieces out, with everything inside the areas and nothing inside
   * those of others. Where others are heard at the same pitch and moment,
   * each gets as much as it likely made. What repeats underneath is a loop
   * of whole rounds with `rounds`, or else all of it, as it was heard.
   */
  lift({ pieces: chosen, areas, others, rounds }: Lifted): Part {
    const { stft, repeats, sampleRate, samples } = this;
    const { frameCount: steps, binCount } = stft;
    const picked = new Set(chosen);
    const inLayer = this.layers.map((_, layer) =>
      this.pieces.flatMap((p, i) => (p.layer === layer ? [i] : []))
    );
    const whole = inLayer.map((all) => all.length > 0 && all.every((i) => picked.has(i)));
    const under = rounds && !areas.length && !others.length ? this.backgroundOf(picked) : null;
    if (under && repeats && this.under) {
      const [low, high] = [under.from * HOP, under.to * HOP];
      const ears = this.ears.map((ear) =>
        reconstructMaskedStft(ear, repeats.mask).slice(low, high)
      );
      const loop = loopOf(this.under.slice(low, high), ears, sampleRate, under.repeats!.seconds);
      return { ...loop, at: loop.at + low / sampleRate };
    }

    // Only the stretch that is lifted is worked on.
    let [from, to] = [steps, 0];
    let [toned, noisy] = [false, false];
    for (const i of picked) {
      const { tone, noise } = this.pieces[i];
      if (tone) toned = true;
      else noisy = true;
      from = Math.min(from, tone?.from ?? noise!.from);
      to = Math.max(to, tone ? endOf(tone) : noise!.to);
    }
    const stepOf = (seconds: number) => Math.round((seconds * sampleRate) / HOP);
    for (const area of areas) {
      from = Math.min(from, stepOf(area.from));
      to = Math.max(to, stepOf(area.to));
    }
    const first = Math.max(0, from - AROUND);
    const last = Math.min(steps, to + AROUND);
    const rows = () =>
      Array.from({ length: Math.max(0, last - first) }, () => new Float32Array(binCount));
    const mask = rows();
    this.layers.forEach((_, layer) => {
      if (!inLayer[layer].some((i) => picked.has(i))) return;
      const mine = whole[layer] ? null : rows();
      const all = whole[layer] ? null : this.sharesOf(layer, inLayer[layer]);
      if (mine) for (const i of inLayer[layer]) if (picked.has(i)) this.addShare(i, mine, first);
      mask.forEach((row, n) => {
        const i = first + n;
        for (let k = 0; k < binCount; k++) {
          const share = !mine ? 1 : all![i][k] ? mine[n][k] / all![i][k] : 0;
          const repeat = repeats?.mask[i][k] ?? 0;
          row[k] += share * (repeats && layer === 0 ? repeat : 1 - repeat);
        }
      });
    });
    const binHz = sampleRate / FRAME;
    const fill = (area: Area, share: number) => {
      const [low, high] = [area.low, area.high].map((hz) => Math.round(hz / binHz));
      const end = Math.min(last, stepOf(area.to));
      for (let i = Math.max(first, stepOf(area.from)); i < end; i++)
        mask[i - first].fill(share, Math.max(0, low), Math.min(binCount, high + 1));
    };
    for (const area of others) fill(area, 0);
    for (const area of areas) fill(area, 1);

    const start = Math.max(0, Math.round((from - 4) * HOP));
    const end = Math.max(start + 1, Math.min(samples.length, Math.round((to + 6) * HOP)));
    const made = (of: StftData) => {
      // Some silent steps around it, for the windows that reach over its ends.
      const [low, high] = [Math.max(0, first - 8), Math.min(steps, last + 8)];
      const silent = new Float32Array(binCount);
      const part = reconstructMaskedStft(
        {
          ...of,
          real: of.real.slice(low, high),
          imag: of.imag.slice(low, high),
          frameCount: high - low,
          sampleLength: Math.min(samples.length - low * HOP, (high - low) * HOP + FRAME / 2),
        },
        Array.from({ length: high - low }, (_, n) => mask[low + n - first] ?? silent)
      );
      return part.slice(start - low * HOP, end - low * HOP);
    };
    return {
      kind: noisy && !toned ? "hit" : "tune",
      at: start / sampleRate,
      samples: made(stft),
      ...(this.ears.length ? { ears: this.ears.map(made) } : {}),
    };
  }

  /** The longest scene of a background, if these pieces are all of it and nothing else. */
  private backgroundOf(picked: ReadonlySet<number>): Scene | null {
    if (!this.repeats || !picked.size) return null;
    const of = this.pieces.map(({ layer, tone, noise }) => {
      if (layer) return -1;
      const { from, to } = tone ? { from: tone.from, to: endOf(tone) } : noise!;
      return this.sceneAt((from + to) / 2).background;
    });
    const [first] = picked;
    const background = of[first];
    if (background < 0 || of.some((b, i) => (b === background) !== picked.has(i))) return null;
    return this.scenes
      .filter((s) => s.background === background)
      .reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a));
  }

  /** What all pieces of a layer make together, kept: every sound is a share of it. */
  private readonly shares: Float32Array[][] = [];
  private sharesOf(layer: number, pieces: readonly number[]): Float32Array[] {
    let made = this.shares[layer];
    if (!made) {
      const { frameCount, binCount } = this.stft;
      made = Array.from({ length: frameCount }, () => new Float32Array(binCount));
      for (const i of pieces) this.addShare(i, made, 0);
      this.shares[layer] = made;
    }
    return made;
  }

  /** Adds how much a piece makes of every pitch and moment, from a step on. */
  private addShare(index: number, share: readonly Float32Array[], first: number): void {
    const { tone, noise, layer } = this.pieces[index];
    const { frameCount: steps, binCount } = this.stft;
    const binHz = this.sampleRate / FRAME;
    const [from, end] = tone ? [tone.from, endOf(tone)] : [noise!.from, noise!.to];
    for (let i = Math.max(0, from - AROUND); i < Math.min(steps, end + AROUND); i++) {
      const row = share[i - first];
      for (let k = 0; k < binCount; k++) row[k] += 1e-9;
    }
    tone?.hz.forEach((v, n) => {
      const k = Math.round(v / binHz);
      for (let side = -4; side <= 4; side++) {
        const at = k + side;
        if (at < 0 || at >= binCount || from + n >= steps) continue;
        share[from + n - first][at] += tone.amp[n] ** 2 / (1 + side ** 4);
      }
    });
    if (!noise) return;
    for (let i = from; i < Math.min(end, steps); i++) {
      const row = share[i - first];
      for (const { hz, rms } of this.layers[layer].bands) {
        const [low, high] = [hz / 1.118, hz * 1.118].map((v) => Math.round(v / binHz));
        const each = rms[i] ** 2 / Math.max(1, high - low);
        for (let k = low; k < Math.min(high, binCount); k++) row[k] += each;
      }
    }
  }
}

/** Which pitches a burst of noise is loud at. */
function reachOf(bands: readonly Band[], { from, to }: Stretch): { low: number; high: number } {
  const loud = bands.map(({ rms }) => {
    let sum = 0;
    for (let i = from; i < to; i++) sum += rms[i] ** 2;
    return sum;
  });
  const least = loud.reduce((a, b) => Math.max(a, b), 0) * 0.05;
  const heard = bands.filter((_, b) => loud[b] >= least).map(({ hz }) => hz);
  return { low: (heard[0] ?? 100) / 1.118, high: (heard[heard.length - 1] ?? 8000) * 1.118 };
}

/** How loud every pitch is over time, as a picture. */
function pictureOf({ mag, frameCount }: StftData, sampleRate: number): SoundMap["picture"] {
  const { low, high, height, widest } = PICTURE;
  const together = Math.max(1, Math.ceil(frameCount / widest));
  const width = Math.ceil(frameCount / together);
  const binHz = sampleRate / FRAME;
  const rows = Array.from({ length: height }, (_, y) => {
    const edge = (at: number) => (low * (high / low) ** (1 - at / height)) / binHz;
    return [Math.floor(edge(y + 1)), Math.max(Math.floor(edge(y + 1)) + 1, Math.ceil(edge(y)))];
  });
  let loudest = 0;
  for (const row of mag) for (const v of row) loudest = Math.max(loudest, v);
  const levels = new Uint8Array(width * height);
  rows.forEach(([from, to], y) => {
    for (let x = 0; x < width; x++) {
      let peak = 0;
      for (let i = x * together; i < Math.min(frameCount, (x + 1) * together); i++)
        for (let k = from; k < to; k++) peak = Math.max(peak, mag[i][k]);
      // The quietest that is shown is 72 dB below the loudest.
      const db = 20 * Math.log10(peak / (loudest || 1) + 1e-9);
      levels[y * width + x] = Math.round(255 * Math.max(0, 1 + db / 72));
    }
  });
  return { width, height, levels, low, high };
}

/**
 * The sounds in a recording of several at once, in the order they are
 * heard, as they most likely belong together.
 */
export function takeApart(
  samples: Float32Array<ArrayBuffer>,
  sampleRate: number,
  fineness = 1
): Part[] {
  const mixture = new Mixture(samples, sampleRate);
  const { pieces, kinds } = mixture.map(fineness);
  if (kinds.length < 2) return [{ kind: "tune", at: 0, samples }];
  return kinds.map((kind, sound) => {
    const own = pieces.flatMap((p, i) => (p.sound === sound ? [i] : []));
    return { ...mixture.lift({ pieces: own, areas: [], others: [], rounds: true }), kind };
  });
}

interface Span {
  start: number;
  end: number;
}

const WINDOW = 4096;
const TIMBRE_BANDS = 64;

/** How loud each eighth of an octave is from 70 Hz up: a tone at another pitch looks the same, moved. */
function timbreOf(part: Float32Array<ArrayBuffer>, sampleRate: number): Float32Array {
  const window = hannWindow(WINDOW);
  const heard = new Float32Array(TIMBRE_BANDS);
  const hop = Math.max(WINDOW / 4, Math.floor(part.length / 16));
  const frame = new Float32Array(WINDOW);
  for (let at = 0; at === 0 || at + WINDOW / 2 < part.length; at += hop) {
    frame.fill(0);
    frame.set(part.subarray(at, at + WINDOW));
    const mag = computeMagnitudeSpectrum(frame, window, WINDOW);
    for (let k = 1; k < mag.length; k++) {
      const band = Math.round(8 * Math.log2((k * sampleRate) / WINDOW / 70));
      if (band >= 0 && band < TIMBRE_BANDS) heard[band] += mag[k] ** 2;
    }
  }
  return heard;
}

/** A rest within one sound is hardly ever longer, in seconds. */
const LONGEST_REST = 0.25;

/**
 * Joins what silence cut into pieces: notes of one tune sound alike, only
 * at another pitch. The same sound twice stays two.
 */
export function together(
  samples: Float32Array<ArrayBuffer>,
  sampleRate: number,
  spans: readonly Span[]
): Span[] {
  const known = spans.map(({ start, end }) => {
    const part = samples.slice(Math.round(start * sampleRate), Math.round(end * sampleRate));
    const heard = timbreOf(part, sampleRate);
    const power = heard.reduce((a, b) => a + b, 0);
    return { start, end, part, power, shape: heard.map((v) => (v / (power || 1)) ** 0.3) };
  });
  /** How alike two are when one is moved up or down to the other's pitch. */
  const alike = (a: Float32Array, b: Float32Array) => {
    let best = 0;
    const size = (v: Float32Array) => Math.sqrt(v.reduce((sum, x) => sum + x * x, 0)) || 1;
    for (let up = -16; up <= 16; up++) {
      let sum = 0;
      a.forEach((v, i) => (sum += v * (b[i + up] ?? 0)));
      best = Math.max(best, sum);
    }
    return best / size(a) / size(b);
  };
  const made: Span[] = [];
  known.forEach((now, i) => {
    const before = known[i - 1];
    const last = made[made.length - 1];
    if (
      last &&
      now.start - before.end < LONGEST_REST &&
      Math.abs(Math.log10(now.power / before.power)) < 1.4 &&
      alike(before.shape, now.shape) > 0.9 &&
      closeness(before.part, now.part, sampleRate) < 0.7
    )
      last.end = now.end;
    else made.push({ start: now.start, end: now.end });
  });
  return made;
}
