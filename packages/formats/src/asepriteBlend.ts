/**
 * Aseprite's blend modes with its own integer rounding, so a flattened
 * drawing has the exact colours Aseprite shows. Colours are RGBA bytes; the
 * arithmetic follows its blend functions (MIT-licensed part of its source).
 */

/** a * b / 255, rounded as Aseprite does (also for negative `a`). */
export const mul = (a: number, b: number) => {
  const t = a * b + 0x80;
  return ((t >> 8) + t) >> 8;
};
/** a * 255 / b, rounded. */
const div = (a: number, b: number) => Math.trunc((a * 255 + (b >> 1)) / b);

type Channel = (back: number, front: number) => number;

const screen: Channel = (b, s) => b + s - mul(b, s);
const hardLight: Channel = (b, s) => (s < 128 ? mul(b, s << 1) : screen(b, (s << 1) - 255));

/** The modes that treat each channel alone, by their number in the file. */
const CHANNEL: Record<number, Channel> = {
  1: mul,
  2: screen,
  3: (b, s) => hardLight(s, b),
  4: Math.min,
  5: Math.max,
  6: (b, s) => (b === 0 ? 0 : b >= 255 - s ? 255 : div(b, 255 - s)),
  7: (b, s) => (b === 255 ? 255 : 255 - b >= s ? 0 : 255 - div(255 - b, s)),
  8: hardLight,
  9: (back, front) => {
    const b = back / 255;
    const s = front / 255;
    const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
    const r = s <= 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * (d - b);
    return Math.trunc(r * 255 + 0.5);
  },
  10: (b, s) => Math.abs(b - s),
  11: (b, s) => b + s - 2 * mul(b, s),
  16: (b, s) => Math.min(255, b + s),
  17: (b, s) => Math.max(0, b - s),
  18: (b, s) => (b === 0 ? 0 : b >= s ? 255 : div(b, s)),
};

type Rgb = [number, number, number];

const lum = ([r, g, b]: Rgb) => 0.3 * r + 0.59 * g + 0.11 * b;
const sat = (c: Rgb) => Math.max(...c) - Math.min(...c);

function withSat(c: Rgb, s: number): Rgb {
  const min = Math.min(...c);
  const range = Math.max(...c) - min;
  return range > 0 ? (c.map((v) => ((v - min) * s) / range) as Rgb) : [0, 0, 0];
}

function withLum(c: Rgb, l: number): Rgb {
  const d = l - lum(c);
  let out = c.map((v) => v + d) as Rgb;
  const middle = lum(out);
  const min = Math.min(...out);
  const max = Math.max(...out);
  if (min < 0) out = out.map((v) => middle + ((v - middle) * middle) / (middle - min)) as Rgb;
  if (max > 1) {
    out = out.map((v) => middle + ((v - middle) * (1 - middle)) / (max - middle)) as Rgb;
  }
  return out;
}

/** Hue, saturation, colour and luminosity, which look at the whole colour. */
const WHOLE: Record<number, (back: Rgb, front: Rgb) => Rgb> = {
  12: (b, s) => withLum(withSat(s, sat(b)), lum(b)),
  13: (b, s) => withLum(withSat(b, sat(s)), lum(b)),
  14: (b, s) => withLum(s, lum(b)),
  15: (b, s) => withLum(b, lum(s)),
};

export const isBlendMode = (mode: number) => mode === 0 || mode in CHANNEL || mode in WHOLE;

/** From `from` towards `to` by `amount` (0–255), alpha included. */
function merge(from: readonly number[], to: readonly number[], amount: number): number[] {
  const alpha = from[3] + mul(to[3] - from[3], amount);
  if (alpha === 0) return [0, 0, 0, 0];
  const mix = (i: number) =>
    from[3] === 0 ? to[i] : to[3] === 0 ? from[i] : from[i] + mul(to[i] - from[i], amount);
  return [mix(0), mix(1), mix(2), alpha];
}

/** `front` over `back`, its alpha already multiplied by the layer's opacity. */
function over(back: readonly number[], front: readonly number[]): number[] {
  const [, , , ba] = back;
  const [, , , sa] = front;
  if (ba === 0) return [...front];
  if (sa === 0) return [...back];
  const alpha = sa + ba - mul(ba, sa);
  const mix = (i: number) => back[i] + Math.trunc(((front[i] - back[i]) * sa) / alpha);
  return [mix(0), mix(1), mix(2), alpha];
}

/**
 * Draws one pixel over `out[at…at+3]`. `whole` is false in grayscale
 * drawings, where the hue-like modes draw normally.
 */
export function blendPixel(
  out: Uint8ClampedArray,
  at: number,
  front: readonly number[],
  opacity: number,
  mode: number,
  whole = true
): void {
  const back = [out[at], out[at + 1], out[at + 2], out[at + 3]];
  const source = [front[0], front[1], front[2], mul(front[3], opacity)];
  let result = over(back, source);
  const channel = CHANNEL[mode];
  const all = whole ? WHOLE[mode] : undefined;
  if (back[3] !== 0 && (channel || all)) {
    const unit = (c: readonly number[]) => [c[0] / 255, c[1] / 255, c[2] / 255] as Rgb;
    const colour = channel
      ? [0, 1, 2].map((i) => channel(back[i], source[i]))
      : all!(unit(back), unit(source)).map((v) => Math.trunc(255 * v));
    const blended = over(back, [colour[0], colour[1], colour[2], source[3]]);
    result = merge(merge(result, blended, back[3]), blended, mul(back[3], source[3]));
  }
  for (let i = 0; i < 4; i++) out[at + i] = result[i];
}
