import { fftInPlace, ifftInPlace } from "./fft";

/*
 * Cleaning a recording. Noise is taken out pitch by pitch (a spectral
 * gate): what a quiet part sounds like is learned, and wherever a pitch
 * is no louder than that, it is turned down.
 */

/** Where the noise can be heard alone, and how much of it goes. */
export interface Noise {
  /** From 0 to 1. */
  strength: number;
  /** In seconds. */
  from: number;
  to: number;
}

/** The pitches that stay, in Hz; an end that isn't given is open. */
export interface Band {
  low?: number;
  high?: number;
}

/** The two halves of a fourth order Butterworth filter, which is flat up to its edge. */
const HALVES = [0.541196, 1.306563];

/** Takes out what is below and above a band: 24 dB quieter with every octave. */
export function withinBand(
  samples: Float32Array,
  sampleRate: number,
  { low, high }: Band
): Float32Array<ArrayBuffer> {
  const made = new Float32Array(samples);
  const cut = (hz: number, side: 1 | -1) => {
    // Beyond what the samples hold, there is nothing to take out (or nothing left).
    const at = Math.min(hz, sampleRate * 0.49);
    if (side === 1 && at < hz) return;
    const w = (2 * Math.PI * at) / sampleRate;
    const cos = Math.cos(w);
    for (const q of HALVES) {
      const alpha = Math.sin(w) / (2 * q);
      const a0 = 1 + alpha;
      const b1 = (side * (1 - side * cos)) / a0;
      const b0 = Math.abs(b1) / 2;
      const a1 = (-2 * cos) / a0;
      const a2 = (1 - alpha) / a0;
      let [x1, x2, y1, y2] = [0, 0, 0, 0];
      for (let i = 0; i < made.length; i++) {
        const x = made[i];
        const y = b0 * (x + x2) + b1 * x1 - a1 * y1 - a2 * y2;
        [x2, x1, y2, y1] = [x1, x, y1, y];
        made[i] = y;
      }
    }
  };
  if (low) cut(low, -1);
  if (high) cut(high, 1);
  return made;
}

const FRAME = 2048;
const HOP = FRAME / 4;
const BINS = FRAME / 2 + 1;
/** How far above the noise a pitch must be to be left alone: single moments of noise go higher than its average. */
const ABOVE = 3;
/** How many pitches on either side count with each: single ones that come and go would twitter. */
const AROUND = 3;
/** How much of its loudness a pitch keeps from one step (11 ms) to the next, so that sounds ring out. */
const RELEASE = 0.75;

const WINDOW = Float32Array.from(
  { length: FRAME },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME)
);
/** What the overlapping windows add up to. */
const OVERLAP = 1.5;

/** Reads one windowed frame; what lies outside the recording is silence. */
function readFrame(samples: Float32Array, from: number, re: Float32Array, im: Float32Array): void {
  for (let i = 0; i < FRAME; i++) re[i] = (samples[from + i] ?? 0) * WINDOW[i];
  im.fill(0);
  fftInPlace(re, im);
}

/** The average power of every pitch between two samples. */
function powerOf(samples: Float32Array, from: number, to: number): Float32Array {
  const re = new Float32Array(FRAME);
  const im = new Float32Array(FRAME);
  const power = new Float32Array(BINS);
  // A part shorter than a frame is read with what is around it.
  const last = Math.max(from, to - FRAME);
  const first = to - from < FRAME ? Math.max(0, Math.round((from + to - FRAME) / 2)) : from;
  let count = 0;
  for (let at = first; at <= Math.max(first, last); at += HOP / 2) {
    readFrame(samples, at, re, im);
    for (let k = 0; k < BINS; k++) power[k] += re[k] * re[k] + im[k] * im[k];
    count++;
    if (first === last) break;
  }
  return power.map((_, k) => {
    let sum = 0;
    for (let near = k - AROUND; near <= k + AROUND; near++) {
      const mirrored = Math.abs(near);
      sum += power[mirrored < BINS ? mirrored : FRAME - mirrored];
    }
    return sum / (2 * AROUND + 1) / count;
  });
}

/** One windowed step of a recording as pitches, and how loud each is with its neighbours. */
interface Step {
  re: Float32Array;
  im: Float32Array;
  power: Float32Array;
}

function readStep(samples: Float32Array, from: number, { re, im, power }: Step): void {
  readFrame(samples, from, re, im);
  // The mirrored half says the same, so it is there to add up the first and last ones.
  let sum = 0;
  const at = (k: number) => re[k] * re[k] + im[k] * im[k];
  for (let k = -AROUND; k < AROUND; k++) sum += at(k & (FRAME - 1));
  for (let k = 0; k < BINS; k++) {
    sum += at((k + AROUND) & (FRAME - 1));
    power[k] = Math.max(0, sum) / (2 * AROUND + 1);
    sum -= at((k - AROUND) & (FRAME - 1));
  }
}

/** Takes the noise out of a recording; its length stays. */
export function withoutNoise(
  samples: Float32Array,
  sampleRate: number,
  { strength, from, to }: Noise
): Float32Array<ArrayBuffer> {
  const noise = powerOf(samples, Math.round(from * sampleRate), Math.round(to * sampleRate));
  // From 6 to 36 dB quieter.
  const least = 10 ** (-(6 + 30 * Math.min(1, Math.max(0, strength))) / 20);
  const made = new Float32Array(samples.length);
  const kept = new Float32Array(BINS);
  const step = (): Step => ({
    re: new Float32Array(FRAME),
    im: new Float32Array(FRAME),
    power: new Float32Array(BINS),
  });
  // A moment of noise can be loud by chance, but not together with those around it.
  let [before, now, after] = [step(), step(), step()];
  const first = HOP - FRAME;
  readStep(samples, first, now);
  for (let at = first; at < samples.length; at += HOP) {
    readStep(samples, at + HOP, after);
    const { re, im } = now;
    for (let k = 0; k < BINS; k++) {
      const power = (before.power[k] + now.power[k] + after.power[k]) / 3;
      const over = power > 0 ? 1 - (ABOVE * noise[k]) / power : 0;
      kept[k] = Math.max(least, Math.sqrt(Math.max(0, over)), kept[k] * RELEASE);
    }
    for (let k = 0; k < FRAME; k++) {
      const gain = kept[k < BINS ? k : FRAME - k];
      re[k] *= gain;
      im[k] *= gain;
    }
    ifftInPlace(re, im);
    const end = Math.min(FRAME, samples.length - at);
    for (let i = Math.max(0, -at); i < end; i++) made[at + i] += (re[i] * WINDOW[i]) / OVERLAP;
    [before, now, after] = [now, after, before];
  }
  return made;
}

/** The loudness (RMS) of the samples between two places. */
function rmsOf(samples: Float32Array, from: number, to: number): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / Math.max(1, to - from));
}

/**
 * The quietest part, in seconds, to learn the noise from; full silence,
 * which a program put there, tells nothing. `null` when there is no other,
 * or when it is less than 18 dB below the rest: that may be the sound itself.
 */
export function quietest(
  samples: Float32Array,
  sampleRate: number
): { from: number; to: number } | null {
  const length = Math.round(Math.min(0.25 * sampleRate, samples.length / 4));
  if (length < sampleRate * 0.02) return null;
  const step = length >> 2;
  let best: { at: number; rms: number } | null = null;
  let loudest = 0;
  for (let at = 0; at + length <= samples.length; at += step) {
    const quarters = [0, 1, 2, 3].map((i) => rmsOf(samples, at + i * step, at + (i + 1) * step));
    if (Math.min(...quarters) < 1e-5) continue;
    const rms = Math.max(...quarters);
    loudest = Math.max(loudest, rms);
    if (!best || rms < best.rms) best = { at, rms };
  }
  if (!best || best.rms > loudest / 8) return null;
  return { from: best.at / sampleRate, to: (best.at + length) / sampleRate };
}

/** Where the sound starts and ends within a part, in seconds; `null` when it is silent. */
export function soundWithin(
  samples: Float32Array,
  sampleRate: number,
  start: number,
  end: number
): { start: number; end: number } | null {
  const step = Math.round(sampleRate * 0.005);
  const from = Math.round(start * sampleRate);
  const to = Math.min(samples.length, Math.round(end * sampleRate));
  const levels: number[] = [];
  for (let at = from; at < to; at += step) levels.push(rmsOf(samples, at, Math.min(to, at + step)));
  const loudest = levels.reduce((a, b) => Math.max(a, b), 0);
  if (loudest < 1e-4) return null;
  // 40 dB below the loudest is silence; in a noisy recording, twice its quietest moments.
  const quiet = [...levels].sort((a, b) => a - b)[Math.floor(levels.length * 0.05)];
  const limit = Math.max(loudest * 0.01, Math.min(quiet * 2, loudest * 0.1));
  // Something faint and short (under 0.1 s) by itself is left over noise.
  let first = -1;
  let last = -1;
  for (let i = 0; i < levels.length; i++) {
    if (levels[i] <= limit) continue;
    const begin = i;
    let peak = 0;
    for (; levels[i] > limit; i++) peak = Math.max(peak, levels[i]);
    if (peak < limit * 4 && i - begin < 20) continue;
    if (first < 0) first = begin;
    last = i - 1;
  }
  if (first < 0) return null;
  return {
    start: Math.max(start, start + (first * step) / sampleRate - 0.002),
    end: Math.min(end, start + ((last + 1) * step) / sampleRate + 0.005),
  };
}
