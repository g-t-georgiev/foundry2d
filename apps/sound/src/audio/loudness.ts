import { peakOf } from "./wav";

/** What a recording's sounds are brought to: the same loudness, or as loud as they can be. */
export type Loudness = "even" | "full";

/** How loud an evened out sound is, in LUFS: effects can go above music without being cut off. */
const TARGET = -18;
/** The loudest sample, 1 dB below the limit: OGG and MP3 go a little higher than what they were made from. */
const PEAK = 10 ** (-1 / 20);

/** One filter of the ear's (ITU-R BS.1770), at 48 kHz. */
type Filter = readonly [b0: number, b1: number, b2: number, a1: number, a2: number];
const HEAD: Filter = [
  1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585,
];
const LOW: Filter = [1, -2, 1, -1.99004745483398, 0.99007225036621];

function filtered(samples: Float32Array, [b0, b1, b2, a1, a2]: Filter): Float32Array {
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  return samples.map((x) => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  });
}

/** How loud a sound is at its loudest (over 0.4 s), as ears hear it, in LUFS; the samples are at 48 kHz. */
export function loudnessAt(channels: readonly Float32Array[]): number {
  const heard = channels.map((channel) => filtered(filtered(channel, HEAD), LOW));
  const { length } = channels[0];
  const block = Math.min(length, 19_200);
  const power = (from: number) =>
    heard.reduce((sum, channel) => {
      let part = 0;
      for (let i = from; i < from + block; i++) part += channel[i] * channel[i];
      return sum + part / block;
    }, 0);
  let loudest = 0;
  for (let at = 0; at + block <= length; at += 4800) loudest = Math.max(loudest, power(at));
  return -0.691 + 10 * Math.log10(loudest);
}

/** How much louder (or quieter) a sound is made. */
export function gainFor(channels: readonly Float32Array[], loudness: Loudness): number {
  const peak = peakOf(channels);
  if (peak < 1e-5) return 1;
  const full = PEAK / peak;
  return loudness === "full" ? full : Math.min(full, 10 ** ((TARGET - loudnessAt(channels)) / 20));
}
