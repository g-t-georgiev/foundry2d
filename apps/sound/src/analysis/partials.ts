import type { SoundSequenceAsset, SoundSequenceEvent, SweepPoint } from "@gs2d/contracts";
import { BANDS, bandOf, bandsOf, closeness } from "./closeness";
import { fftInPlace, hannWindow } from "./fft";

/*
 * Notes that sound like a recording rather than like its melody: every tone
 * that can be heard in it, however faint, with its own bends and swells,
 * and noise for what is no tone. What they sound like is compared with the
 * recording, and corrected.
 */

const HOP = 128;
/** Noise is made of bands this far apart, each about as wide. */
const NOISE_STEP = 1.25;
const NOISE_Q = 1 / (Math.sqrt(NOISE_STEP) - 1 / Math.sqrt(NOISE_STEP));
const NOISE_FROM = 90;
const NOISE_TO = 15_500;

/** How much is written down: the closer it comes, the more notes it takes. */
export type Detail = "close" | "closest";
interface Fineness {
  /** How far a tone must stand out of what is around it, in power. */
  over: number;
  /** Tones shorter than this (in seconds) are taken for noise. */
  shortest: number;
  /** How far a written curve may be from the real one: loudness and pitch, both as logarithms. */
  loudness: number;
  pitch: number;
  /** What is this much quieter than the loudest tone is left out. */
  faint: number;
}
const DETAILS: Readonly<Record<Detail, Fineness>> = {
  close: { over: 3, shortest: 0.02, loudness: 0.3, pitch: 0.007, faint: 0.005 },
  closest: { over: 1, shortest: 0.012, loudness: 0.2, pitch: 0.005, faint: 0.0025 },
};
const ROUNDS = 4;
/** Longer recordings are corrected no more: it would take too long. */
const LONGEST_FIT = 20;

/** One tone: its pitch and loudness at every step since its first. */
export interface Tone {
  from: number;
  hz: number[];
  amp: number[];
}
export interface Band {
  hz: number;
  /** Its loudness (RMS) at every step. */
  rms: Float32Array;
}
export interface Model {
  tones: Tone[];
  bands: Band[];
}

const middleOf = (values: Float32Array) => values.slice().sort()[values.length >> 1];

/** Finds the tones and what is left without them. */
export function listen(
  samples: Float32Array,
  sampleRate: number,
  frame: number,
  { over, shortest }: Pick<Fineness, "over" | "shortest">,
  hop = HOP
): Model {
  const steps = Math.ceil(samples.length / hop) + 1;
  const window = hannWindow(frame);
  const energy = window.reduce((sum, v) => sum + v * v, 0) * frame;
  const bins = frame / 2;
  const binHz = sampleRate / frame;
  const re = new Float32Array(frame);
  const im = new Float32Array(frame);
  const power = Array.from({ length: steps }, (_, step) => {
    const from = step * hop - bins;
    for (let i = 0; i < frame; i++) re[i] = (samples[from + i] ?? 0) * window[i];
    im.fill(0);
    fftInPlace(re, im);
    return Float32Array.from({ length: bins }, (_, k) => (2 * (re[k] ** 2 + im[k] ** 2)) / energy);
  });
  let loudest = 0;
  for (const p of power) for (const v of p) loudest = Math.max(loudest, v);
  const least = Math.max(loudest * 1e-6, 1e-10);

  const done: Tone[] = [];
  let going: Tone[] = [];
  const around = 12;
  const near = new Float32Array(2 * around + 1);
  power.forEach((p, step) => {
    const peaks: { hz: number; amp: number }[] = [];
    for (let k = 2; k < bins - 2; k++) {
      if (p[k] < least || p[k] < p[k - 1] || p[k] <= p[k + 1]) continue;
      for (let i = -around; i <= around; i++) near[i + around] = p[Math.abs(k + i)] ?? 0;
      if (p[k] < middleOf(near) * over) continue;
      // Its pitch lies between the bins; its loudness is spread over those around.
      const [a, b, c] = [p[k - 1], p[k], p[k + 1]].map((v) => Math.log(v + 1e-20));
      const off = (a - c) / (2 * (a - 2 * b + c) || 1);
      let sum = b ? p[k] : 0;
      for (const side of [-1, 1]) {
        for (let i = 1; i <= 3 && k + side * i > 0 && k + side * i < bins; i++) {
          const at = k + side * i;
          if (i > 1 && p[at] > p[at - side]) break;
          sum += p[at];
        }
      }
      peaks.push({ hz: (k + Math.max(-0.5, Math.min(0.5, off))) * binHz, amp: Math.sqrt(2 * sum) });
    }
    peaks.sort((a, b) => b.amp - a.amp);
    const free = new Set(going);
    const next: Tone[] = [];
    for (const { hz, amp } of peaks) {
      let best: Tone | null = null;
      let least = Math.max(binHz * 1.2, hz * 0.03);
      for (const tone of free) {
        const { length } = tone.hz;
        const last = tone.hz[length - 1];
        // A bend goes on as it was.
        const bend = length > 2 ? (last - tone.hz[length - 3]) / 2 : 0;
        const away = Math.min(Math.abs(hz - last), Math.abs(hz - last - bend));
        if (away < least) [best, least] = [tone, away];
      }
      if (best) {
        free.delete(best);
        best.hz.push(hz);
        best.amp.push(amp);
        next.push(best);
      } else next.push({ from: step, hz: [hz], amp: [amp] });
    }
    done.push(...free);
    going = next;
  });
  done.push(...going);
  const tones = done.filter((t) => (t.hz.length * hop) / sampleRate >= shortest);

  // What no tone explains is noise.
  const taken = power.map(() => new Uint8Array(bins));
  for (const { from, hz } of tones) {
    hz.forEach((v, i) => {
      const k = Math.round(v / binHz);
      taken[from + i].fill(1, Math.max(0, k - 3), k + 4);
    });
  }
  const bands: Band[] = [];
  for (let hz = NOISE_FROM; hz < NOISE_TO; hz *= NOISE_STEP) {
    const low = Math.max(1, Math.round(hz / Math.sqrt(NOISE_STEP) / binHz));
    const high = Math.max(low + 1, Math.round((hz * Math.sqrt(NOISE_STEP)) / binHz));
    const rms = Float32Array.from(power, (p, step) => {
      let sum = 0;
      let count = 0;
      for (let k = low; k < Math.min(bins, high); k++) {
        if (taken[step][k]) continue;
        sum += p[k];
        count++;
      }
      // Under a tone, it is as loud as beside it.
      return count ? Math.sqrt((sum / count) * (high - low)) : 0;
    });
    bands.push({ hz, rms });
  }
  return { tones, bands };
}

/** How loud a noise track is at level 1 (RMS), as the engines make it (`render.ts`). */
function noiseAtFull(hz: number, sampleRate: number): number {
  const quiet = Math.sqrt((Math.PI * hz) / (3 * NOISE_Q * sampleRate));
  return quiet * Math.min(3.2, Math.max(1, 0.707 / Math.max(0.08, quiet)));
}

/** What a model sounds like. */
function play({ tones, bands }: Model, length: number, sampleRate: number): Float32Array {
  const made = new Float32Array(length);
  for (const { from, hz, amp } of tones) {
    let phase = 0;
    for (let i = 0; i + 1 < hz.length; i++) {
      const start = (from + i) * HOP;
      for (let n = 0; n < HOP && start + n < length; n++) {
        const at = n / HOP;
        phase += (2 * Math.PI * (hz[i] + (hz[i + 1] - hz[i]) * at)) / sampleRate;
        made[start + n] += Math.sin(phase) * (amp[i] + (amp[i + 1] - amp[i]) * at);
      }
    }
  }
  const white = new Float32Array(length);
  let seed = 0x517cc1b7;
  for (let i = 0; i < length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    white[i] = ((seed / 0xffffffff) * 2 - 1) * Math.sqrt(3);
  }
  for (const { hz, rms } of bands) {
    if (!rms.some((v) => v > 0)) continue;
    const w = (2 * Math.PI * hz) / sampleRate;
    const alpha = Math.sin(w) / (2 * NOISE_Q);
    const a0 = 1 + alpha;
    const [b, a1, a2] = [alpha / a0, (-2 * Math.cos(w)) / a0, (1 - alpha) / a0];
    const full = Math.sqrt((Math.PI * hz) / (NOISE_Q * sampleRate));
    let [x1, x2, y1, y2] = [0, 0, 0, 0];
    for (let i = 0; i < length; i++) {
      const y = b * (white[i] - x2) - a1 * y1 - a2 * y2;
      [x2, x1, y2, y1] = [x1, white[i], y1, y];
      const at = Math.floor(i / HOP);
      const part = i / HOP - at;
      made[i] += (y / full) * (rms[at] * (1 - part) + (rms[at + 1] ?? 0) * part);
    }
  }
  return made;
}

/** Makes louder what is too quiet next to the recording, and the other way around. */
function corrected(model: Model, wanted: Float32Array[], got: Float32Array[]): Model {
  const by = (step: number, hz: number) => {
    const at = Math.max(0, Math.min(BANDS - 1, bandOf(hz)));
    const band = Math.floor(at);
    const part = at - band;
    const of = (all: Float32Array[]) => {
      const row = all[Math.min(all.length - 1, step)];
      return row[band] * (1 - part) + (row[band + 1] ?? 0) * part;
    };
    return Math.max(0.4, Math.min(2.5, Math.sqrt((of(wanted) + 1e-12) / (of(got) + 1e-12))));
  };
  return {
    tones: model.tones.map((t) => ({
      ...t,
      amp: t.amp.map((v, i) => v * by(t.from + i, t.hz[i])),
    })),
    bands: model.bands.map(({ hz, rms }) => ({ hz, rms: rms.map((v, i) => v * by(i, hz)) })),
  };
}

/** The fewest points whose lines stay within `apart` of all; `felt` is how a value is compared. */
function fewer(
  points: readonly SweepPoint[],
  apart: number,
  felt: (value: number) => number
): SweepPoint[] {
  const kept = new Uint8Array(points.length);
  kept[0] = kept[points.length - 1] = 1;
  const open = [[0, points.length - 1]];
  while (open.length) {
    const [from, to] = open.pop()!;
    const [t0, v0] = points[from];
    const [t1, v1] = points[to];
    let worst = apart;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const line = v0 + ((v1 - v0) * (points[i][0] - t0)) / (t1 - t0);
      const off = Math.abs(felt(points[i][1]) - felt(line));
      if (off > worst) [worst, at] = [off, i];
    }
    if (at < 0) continue;
    kept[at] = 1;
    open.push([from, at], [at, to]);
  }
  return points.filter((_, i) => kept[i]);
}

const round = (value: number, digits: number) => Number(value.toFixed(digits));
const PURE = "pure";

/** A loudness curve as a note's level and envelope. */
function swell(
  amps: ArrayLike<number>,
  sampleRate: number,
  full: number,
  floor: number,
  apart: number
) {
  const peak = Array.from(amps).reduce((a, b) => Math.max(a, b), 0);
  const points = Array.from(amps, (v, i): SweepPoint => [(i * HOP) / sampleRate, v / peak]);
  // As ears tell loudness apart: in steps, down to what isn't heard any more.
  const faint = Math.max(0.01, floor / peak);
  return {
    level: round(Math.min(1, peak / full), 4),
    envelope: fewer(points, apart, (v) => Math.log(Math.max(0, v) + faint)).map(
      ([at, v]): SweepPoint => [round(at, 4), round(v, 3)]
    ),
  };
}

/** A tone's pitch, held where it is too faint to be told: as it starts, and as it ends. */
function settled({ hz, amp }: Tone): number[] {
  const least = amp.reduce((a, b) => Math.max(a, b), 0) * 0.15;
  const first = amp.findIndex((v) => v >= least);
  const last = amp.reduce((found, v, i) => (v >= least ? i : found), first);
  // The window still hears the edge there, so a little further in is surer.
  const [from, to] = last - first > 12 ? [first + 4, last - 4] : [first, last];
  return hz.map((_, i) => hz[Math.min(to, Math.max(from, i))]);
}

/** Writes a model down as notes. */
function written(
  { tones, bands }: Model,
  sampleRate: number,
  seconds: number,
  { id, name }: { id: string; name: string },
  { loudness, pitch, faint }: Fineness
): SoundSequenceAsset {
  const loudest = tones.reduce((most, t) => Math.max(most, ...t.amp), 1e-9);
  const loudestNoise = bands.reduce(
    (most, b) =>
      Math.max(
        most,
        b.rms.reduce((x, y) => Math.max(x, y), 0)
      ),
    0
  );
  const floor = Math.max(loudest, loudestNoise) * faint;
  const events = tones
    .filter((t) => Math.max(...t.amp) > floor)
    .sort((a, b) => a.from - b.from || a.hz[0] - b.hz[0])
    .map((t): SoundSequenceEvent => {
      const { level, envelope } = swell(t.amp, sampleRate, 1, floor, loudness);
      const sweep = fewer(
        settled(t).map((hz, i): SweepPoint => [(i * HOP) / sampleRate, hz]),
        pitch,
        Math.log
      ).map(([at, hz]): SweepPoint => [round(at, 4), round(hz, 1)]);
      return {
        delaySec: round((t.from * HOP) / sampleRate, 4),
        level,
        releaseSec: 0.005,
        sweep,
        envelope,
      };
    });
  const noises = bands.flatMap(({ hz, rms }) => {
    if (!rms.some((v) => v > floor)) return [];
    const { level, envelope } = swell(
      rms,
      sampleRate,
      noiseAtFull(hz, sampleRate),
      floor,
      loudness
    );
    const centerHz = Math.round(hz);
    const end = envelope[envelope.length - 1][0];
    return {
      id: `noise-${centerHz}`,
      name: `Noise ${centerHz} Hz`,
      kind: "noise" as const,
      wave: "soft",
      level,
      noise: { centerHz, q: round(NOISE_Q, 2) },
      events: [
        {
          delaySec: 0,
          releaseSec: 0.005,
          sweep: [
            [0, centerHz],
            [end, centerHz],
          ] as SweepPoint[],
          envelope,
        },
      ],
    };
  });
  return {
    version: 1,
    id,
    name,
    kind: "sequence",
    durationSec: round(seconds, 4),
    scalable: true,
    harmonicWaves: { [PURE]: { real: [0, 0], imag: [0, 1] } },
    tracks: [{ id: "tones", name: "Tones", wave: PURE, level: 0.5, events }, ...noises],
  };
}

/** The tones and the noise that sound like a recording. */
export function partialsOf(
  samples: Float32Array,
  sampleRate: number,
  named: { id: string; name: string },
  detail: Detail = "close"
): SoundSequenceAsset {
  const fineness = DETAILS[detail];
  const seconds = samples.length / sampleRate;
  const fits = seconds <= LONGEST_FIT;
  const steps = Math.ceil(samples.length / HOP) + 1;
  if (!fits)
    return written(
      listen(samples, sampleRate, 2048, fineness),
      sampleRate,
      seconds,
      named,
      fineness
    );
  const heard = (model: Model) => {
    const made = play(model, samples.length, sampleRate);
    return { model, made, close: closeness(samples, made, sampleRate) };
  };
  // Long windows tell pitches apart, short ones moments: what suits the recording is tried out.
  let best = [512, 1024, 2048, 4096]
    .map((frame) => heard(listen(samples, sampleRate, frame, fineness)))
    .reduce((a, b) => (b.close > a.close ? b : a));
  const wanted = bandsOf(samples, sampleRate, steps, 1024, HOP);
  for (let i = 0, now = best; i < ROUNDS; i++) {
    now = heard(corrected(now.model, wanted, bandsOf(now.made, sampleRate, steps, 1024, HOP)));
    if (now.close > best.close) best = now;
  }
  return written(best.model, sampleRate, seconds, named, fineness);
}
