import { fftInPlace, hannWindow } from "./fft";

/*
 * How much two sounds are alike to the ear: which pitches are heard, how
 * loud, and when. What ears don't notice, such as the phase, doesn't count.
 */

const FRAME = 2048;
const HOP = 480;
export const BANDS = 48;
const LOWEST = 60;
const HIGHEST = 16_000;
/** Loudness as it is felt grows this much slower than power (Stevens). */
const FELT = 0.3;
/** What is this much weaker than the loudest moment isn't heard next to it. */
const UNHEARD = 1e-6;

/** Pitch as ears space it (mel). */
const mel = (hz: number) => Math.log(1 + hz / 700);

/** Which band a pitch is in; what is between two is a part of both. */
export const bandOf = (hz: number) =>
  ((mel(hz) - mel(LOWEST)) / (mel(HIGHEST) - mel(LOWEST))) * (BANDS - 1);

/** The power in each band over time. */
export function bandsOf(
  samples: Float32Array,
  sampleRate: number,
  steps: number,
  frame = FRAME,
  hop = HOP
): Float32Array[] {
  const window = hannWindow(frame);
  const re = new Float32Array(frame);
  const im = new Float32Array(frame);
  const place = Float32Array.from({ length: frame / 2 }, (_, k) =>
    bandOf((k * sampleRate) / frame)
  );
  return Array.from({ length: steps }, (_, step) => {
    const from = step * hop - frame / 2;
    for (let i = 0; i < frame; i++) re[i] = (samples[from + i] ?? 0) * window[i];
    im.fill(0);
    fftInPlace(re, im);
    const bands = new Float32Array(BANDS);
    for (let k = 1; k < frame / 2; k++) {
      const at = place[k];
      if (at < 0 || at > BANDS - 1) continue;
      const power = re[k] * re[k] + im[k] * im[k];
      const band = Math.floor(at);
      bands[band] += power * (1 - at + band);
      if (band + 1 < BANDS) bands[band + 1] += power * (at - band);
    }
    return bands;
  });
}

/** From 0, nothing in common, to 1, the same to the ear. The samples have the same rate. */
export function closeness(a: Float32Array, b: Float32Array, sampleRate: number): number {
  const steps = Math.ceil(Math.max(a.length, b.length) / HOP) + 1;
  const [one, other] = [bandsOf(a, sampleRate, steps), bandsOf(b, sampleRate, steps)];
  let loudest = 0;
  for (const bands of [...one, ...other]) for (const v of bands) loudest = Math.max(loudest, v);
  if (loudest < 1e-9) return 1;
  const least = (loudest * UNHEARD) ** FELT;
  const felt = (power: number) => Math.max(0, power ** FELT - least);
  let apart = 0;
  let all = 0;
  one.forEach((bands, step) =>
    bands.forEach((power, band) => {
      const [x, y] = [felt(power), felt(other[step][band])];
      apart += Math.abs(x - y);
      all += Math.max(x, y);
    })
  );
  return all ? 1 - apart / all : 1;
}
