import type { RgbaImage } from "./raster";

/**
 * Lossless WebP encoder (VP8L, RFC 9649), without a browser: every byte is
 * kept, also the colours of nearly transparent pixels, and every program
 * that packs writes the same file. Pixels are ARGB numbers in here.
 */

/** The format stores sizes in 14 bits. */
export const MAX_WEBP_SIDE = 16383;

class BitWriter {
  private bytes = new Uint8Array(1 << 16);
  private length = 0;
  private buffer = 0;
  private used = 0;

  /** Writes the lowest `count` (up to 24) bits, lowest first. */
  put(value: number, count: number): void {
    this.buffer |= value << this.used;
    this.used += count;
    while (this.used >= 8) {
      if (this.length === this.bytes.length) {
        const bigger = new Uint8Array(this.length * 2);
        bigger.set(this.bytes);
        this.bytes = bigger;
      }
      this.bytes[this.length++] = this.buffer & 255;
      this.buffer >>>= 8;
      this.used -= 8;
    }
  }

  finish(): Uint8Array {
    if (this.used > 0) this.put(0, 8 - this.used);
    return this.bytes.subarray(0, this.length);
  }
}

// ------------------------------------------------------------------ prefix codes

/** Code lengths for how often each symbol occurs, none over `limit`. */
function codeLengths(counts: ArrayLike<number>, limit: number): Uint8Array {
  const lengths = new Uint8Array(counts.length);
  const used = Array.from({ length: counts.length }, (_, i) => i).filter((i) => counts[i] > 0);
  if (used.length === 0) return lengths;
  if (used.length === 1) {
    lengths[used[0]] = 1;
    return lengths;
  }
  // Rare symbols are counted as less rare until the tree is shallow enough.
  for (let least = 1; ; least *= 2) {
    interface Node {
      weight: number;
      symbol: number;
      children?: [Node, Node];
    }
    const leaves: Node[] = used
      .map((symbol) => ({ weight: Math.max(counts[symbol], least), symbol }))
      .sort((a, b) => a.weight - b.weight || a.symbol - b.symbol);
    const joined: Node[] = [];
    let leaf = 0;
    let join = 0;
    const next = (): Node =>
      join >= joined.length || (leaf < leaves.length && leaves[leaf].weight <= joined[join].weight)
        ? leaves[leaf++]
        : joined[join++];
    for (let i = 1; i < leaves.length; i++) {
      const a = next();
      const b = next();
      joined.push({ weight: a.weight + b.weight, symbol: -1, children: [a, b] });
    }
    let deepest = 0;
    const stack: [Node, number][] = [[joined[joined.length - 1], 0]];
    for (let top = stack.pop(); top; top = stack.pop()) {
      const [node, depth] = top;
      if (node.children) stack.push([node.children[0], depth + 1], [node.children[1], depth + 1]);
      else {
        lengths[node.symbol] = depth;
        deepest = Math.max(deepest, depth);
      }
    }
    if (deepest <= limit) return lengths;
  }
}

interface Code {
  lengths: Uint8Array;
  /** Bit-reversed, as they are written lowest bit first. */
  codes: Uint16Array;
  /** How many bits a symbol takes: none when it is the only one. */
  bits: Uint8Array;
}

function codeOf(counts: ArrayLike<number>, limit: number): Code {
  const lengths = codeLengths(counts, limit);
  const codes = new Uint16Array(lengths.length);
  const used = lengths.reduce((n, l) => n + (l > 0 ? 1 : 0), 0);
  if (used < 2) return { lengths, codes, bits: new Uint8Array(lengths.length) };
  let code = 0;
  for (let length = 1; length <= limit; length++) {
    for (let symbol = 0; symbol < lengths.length; symbol++) {
      if (lengths[symbol] !== length) continue;
      let reversed = 0;
      for (let i = 0; i < length; i++) reversed |= ((code >> i) & 1) << (length - 1 - i);
      codes[symbol] = reversed;
      code++;
    }
    code <<= 1;
  }
  return { lengths, codes, bits: lengths };
}

/** The order the lengths of the length code are written in. */
const LENGTH_ORDER = [17, 18, 0, 1, 2, 3, 4, 5, 16, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];

function writeCode(out: BitWriter, { lengths }: Code): void {
  const used = [...lengths.keys()].filter((i) => lengths[i] > 0);
  if (used.length <= 2 && used.every((s) => s < 256)) {
    const [first = 0, second] = used;
    out.put(1, 1); // a simple code: its symbols, as they are
    out.put(second === undefined ? 0 : 1, 1);
    out.put(first > 1 ? 1 : 0, 1);
    out.put(first, first > 1 ? 8 : 1);
    if (second !== undefined) out.put(second, 8);
    return;
  }
  // The lengths themselves, with runs shortened, under a code of their own.
  const tokens: [symbol: number, extra: number, bits: number][] = [];
  let before = 8;
  for (let i = 0; i < lengths.length;) {
    const value = lengths[i];
    let run = 1;
    while (i + run < lengths.length && lengths[i + run] === value) run++;
    i += run;
    if (value === 0) {
      while (run >= 11) {
        const n = Math.min(run, 138);
        tokens.push([18, n - 11, 7]);
        run -= n;
      }
      if (run >= 3) {
        tokens.push([17, run - 3, 3]);
        run = 0;
      }
    } else {
      if (value !== before) {
        tokens.push([value, 0, 0]);
        before = value;
        run--;
      }
      while (run >= 3) {
        const n = Math.min(run, 6);
        tokens.push([16, n - 3, 2]);
        run -= n;
      }
    }
    for (; run > 0; run--) tokens.push([value, 0, 0]);
  }
  const counts = new Uint32Array(19);
  for (const [symbol] of tokens) counts[symbol]++;
  const lengthCode = codeOf(counts, 7);
  let size = 19;
  while (size > 4 && lengthCode.lengths[LENGTH_ORDER[size - 1]] === 0) size--;
  out.put(0, 1);
  out.put(size - 4, 4);
  for (let i = 0; i < size; i++) out.put(lengthCode.lengths[LENGTH_ORDER[i]], 3);
  out.put(0, 1); // every length is written
  for (const [symbol, extra, bits] of tokens) {
    out.put(lengthCode.codes[symbol], lengthCode.bits[symbol]);
    if (bits) out.put(extra, bits);
  }
}

// ------------------------------------------------------------------ pixels

const MIN_MATCH = 3;
const MAX_MATCH = 4096;
const MAX_DISTANCE = (1 << 20) - 120;
/** How many earlier places are tried per pixel. */
const TRIES = 24;

/** A length or a distance: its symbol, and the bits that follow it. */
function prefix(value: number): [symbol: number, extra: number, bits: number] {
  if (value <= 4) return [value - 1, 0, 0];
  const d = value - 1;
  const high = 31 - Math.clz32(d);
  const bits = high - 1;
  return [2 * high + ((d >> bits) & 1), d & ((1 << bits) - 1), bits];
}

/** Distances to pixels right beside or above have short codes of their own. */
function distanceCode(distance: number, width: number): number {
  if (distance === width) return 1;
  if (distance === 1) return 2;
  if (distance === width + 1) return 3;
  if (distance === width - 1) return 4;
  return distance + 120;
}

/** Writes pixels as literals and copies. `main`: the picture itself, not a transform's data. */
function writePixels(out: BitWriter, pixels: Uint32Array, width: number, main: boolean): void {
  const total = pixels.length;
  // Pairs: [pixel, 0] is a literal; [length, distance code] a copy.
  const tokens: number[] = [];
  const HASH = 1 << 15;
  const heads = new Int32Array(HASH).fill(-1);
  const chain = new Int32Array(total);
  const hash = (i: number) =>
    (Math.imul(pixels[i], 0x9e3779b1) ^
      Math.imul(pixels[i + 1], 0x85ebca6b) ^
      Math.imul(pixels[i + 2], 0xc2b2ae35)) >>>
    17;
  const remember = (i: number) => {
    if (i + MIN_MATCH > total) return;
    const h = hash(i);
    chain[i] = heads[h];
    heads[h] = i;
  };
  const matchAt = (i: number, from: number, limit: number) => {
    let n = 0;
    while (n < limit && pixels[from + n] === pixels[i + n]) n++;
    return n;
  };
  const green = new Uint32Array(280);
  const red = new Uint32Array(256);
  const blue = new Uint32Array(256);
  const alpha = new Uint32Array(256);
  const distances = new Uint32Array(40);
  for (let i = 0; i < total;) {
    let best = 0;
    let distance = 0;
    if (i + MIN_MATCH <= total) {
      const limit = Math.min(MAX_MATCH, total - i);
      const consider = (from: number) => {
        if (from < 0) return;
        const n = matchAt(i, from, limit);
        if (n > best) {
          best = n;
          distance = i - from;
        }
      };
      consider(i - width);
      consider(i - 1);
      let from = heads[hash(i)];
      for (let t = 0; t < TRIES && from >= 0 && i - from <= MAX_DISTANCE; t++) {
        if (best >= limit) break;
        consider(from);
        from = chain[from];
      }
    }
    if (best >= MIN_MATCH) {
      const code = distanceCode(distance, width);
      tokens.push(best, code);
      green[256 + prefix(best)[0]]++;
      distances[prefix(code)[0]]++;
      // Inside long runs the first places are enough to find them again.
      const last = Math.min(best, 64);
      for (let k = 0; k < last; k++) remember(i + k);
      i += best;
    } else {
      const p = pixels[i];
      tokens.push(p, 0);
      alpha[p >>> 24]++;
      red[(p >>> 16) & 255]++;
      green[(p >>> 8) & 255]++;
      blue[p & 255]++;
      remember(i);
      i++;
    }
  }
  const [g, r, b, a, d] = [green, red, blue, alpha, distances].map((c) => codeOf(c, 15));
  out.put(0, 1); // no colour cache
  if (main) out.put(0, 1); // one set of codes for the whole picture
  for (const code of [g, r, b, a, d]) writeCode(out, code);
  const put = (code: Code, symbol: number) => out.put(code.codes[symbol], code.bits[symbol]);
  for (let t = 0; t < tokens.length; t += 2) {
    const value = tokens[t];
    if (tokens[t + 1] === 0) {
      put(g, (value >>> 8) & 255);
      put(r, (value >>> 16) & 255);
      put(b, value & 255);
      put(a, value >>> 24);
      continue;
    }
    const [length, lengthExtra, lengthBits] = prefix(value);
    put(g, 256 + length);
    if (lengthBits) out.put(lengthExtra, lengthBits);
    const [far, farExtra, farBits] = prefix(tokens[t + 1]);
    put(d, far);
    if (farBits) out.put(farExtra, farBits);
  }
}

/** a - b, channel by channel, wrapping around. */
const subtract = (a: number, b: number) =>
  ((((a | 0x00ff00ff) - (b & 0xff00ff00)) & 0xff00ff00) |
    (((a | 0xff00ff00) - (b & 0x00ff00ff)) & 0x00ff00ff)) >>>
  0;

// ------------------------------------------------------------------ the picture, two ways

/** Up to 256 colours: a palette and, with 16 or fewer, several pixels in one. */
function writeIndexed(
  out: BitWriter,
  pixels: Uint32Array,
  width: number,
  height: number,
  palette: Uint32Array
): void {
  out.put(1, 1);
  out.put(3, 2); // colour indexing
  out.put(palette.length - 1, 8);
  writePixels(
    out,
    palette.map((c, i) => (i ? subtract(c, palette[i - 1]) : c)),
    palette.length,
    false
  );
  out.put(0, 1); // no more transforms
  const n = palette.length;
  const shift = n <= 2 ? 3 : n <= 4 ? 2 : n <= 16 ? 1 : 0;
  const bits = 8 >> shift;
  const packedWidth = Math.ceil(width / (1 << shift));
  const packed = new Uint32Array(packedWidth * height).fill(0xff000000);
  const index = new Map([...palette].map((c, i) => [c, i]));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * packedWidth + (x >> shift);
      const place = 8 + (x & ((1 << shift) - 1)) * bits;
      packed[at] = (packed[at] | (index.get(pixels[y * width + x])! << place)) >>> 0;
    }
  }
  writePixels(out, packed, packedWidth, true);
}

/** Up to this many pixels, every way of writing the picture is tried. */
const TRY_ALL = 1 << 20;

const average = (a: number, b: number) => (((a ^ b) & 0xfefefefe) >>> 1) + (a & b);
/** Whichever of left and top is nearer to left + top - topLeft. */
function select(left: number, top: number, topLeft: number): number {
  let toLeft = 0;
  let toTop = 0;
  for (let s = 0; s < 32; s += 8) {
    const corner = (topLeft >>> s) & 255;
    toLeft += Math.abs(((top >>> s) & 255) - corner);
    toTop += Math.abs(((left >>> s) & 255) - corner);
  }
  return toLeft < toTop ? left : top;
}
function gradient(left: number, top: number, topLeft: number): number {
  let out = 0;
  for (let s = 0; s < 32; s += 8) {
    const v = ((left >>> s) & 255) + ((top >>> s) & 255) - ((topLeft >>> s) & 255);
    out |= Math.min(255, Math.max(0, v)) << s;
  }
  return out >>> 0;
}

/** The predictions tried, by their number in the format. */
const PREDICTIONS: [mode: number, guess: (l: number, t: number, tl: number) => number][] = [
  [1, (l) => l],
  [2, (_, t) => t],
  [7, (l, t) => average(l, t) >>> 0],
  [11, select],
  [12, gradient],
];

/** Many colours: each pixel as the difference from a guess, chosen block by block. */
function writePredicted(out: BitWriter, argb: Uint32Array, width: number, height: number): void {
  const pixels = argb.map((p) => {
    const g = (p >>> 8) & 255;
    return subtract(p, (g << 16) | g);
  });
  out.put(1, 1);
  out.put(2, 2); // green taken from red and blue
  const size = 4;
  const columns = Math.ceil(width / (1 << size));
  const modes = new Uint32Array(columns * Math.ceil(height / (1 << size)));
  const left = new Uint32Array(pixels.length);
  const cost = (p: number) => {
    let sum = 0;
    for (let s = 0; s < 32; s += 8) {
      const v = (p >>> s) & 255;
      sum += v < 128 ? v : 256 - v;
    }
    return sum;
  };
  for (let block = 0; block < modes.length; block++) {
    const x0 = (block % columns) << size;
    const y0 = Math.floor(block / columns) << size;
    const x1 = Math.min(width, x0 + (1 << size));
    const y1 = Math.min(height, y0 + (1 << size));
    const residual = (guess: (l: number, t: number, tl: number) => number, i: number) =>
      subtract(pixels[i], guess(pixels[i - 1], pixels[i - width], pixels[i - width - 1]));
    let best = PREDICTIONS[0];
    let least = Infinity;
    for (const prediction of PREDICTIONS) {
      let sum = 0;
      for (let y = Math.max(1, y0); y < y1 && sum < least; y++) {
        for (let x = Math.max(1, x0); x < x1; x++)
          sum += cost(residual(prediction[1], y * width + x));
      }
      if (sum < least) [best, least] = [prediction, sum];
    }
    modes[block] = (0xff000000 | (best[0] << 8)) >>> 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = y * width + x;
        // The edges always use what is beside them.
        left[i] =
          i === 0
            ? subtract(pixels[0], 0xff000000)
            : y === 0
              ? subtract(pixels[i], pixels[i - 1])
              : x === 0
                ? subtract(pixels[i], pixels[i - width])
                : residual(best[1], i);
      }
    }
  }
  out.put(1, 1);
  out.put(0, 2); // prediction
  out.put(size - 2, 3);
  writePixels(out, modes, columns, false);
  out.put(0, 1); // no more transforms
  writePixels(out, left, width, true);
}

export function encodeWebp({ width, height, data }: RgbaImage): Uint8Array {
  if (Math.max(width, height) > MAX_WEBP_SIDE) {
    throw new Error(
      `WebP images end at ${MAX_WEBP_SIDE} pixels a side; use PNG or a smaller scale.`
    );
  }
  const pixels = new Uint32Array(width * height);
  const colors = new Set<number>();
  let opaque = true;
  for (let i = 0; i < pixels.length; i++) {
    const at = i * 4;
    const p = ((data[at + 3] << 24) | (data[at] << 16) | (data[at + 1] << 8) | data[at + 2]) >>> 0;
    pixels[i] = p;
    if (data[at + 3] !== 255) opaque = false;
    if (colors.size <= 256) colors.add(p);
  }
  const write = (content: (out: BitWriter) => void): Uint8Array => {
    const out = new BitWriter();
    out.put(0x2f, 8);
    out.put(width - 1, 14);
    out.put(height - 1, 14);
    out.put(opaque ? 0 : 1, 1);
    out.put(0, 3); // the format's version
    content(out);
    return out.finish();
  };
  const plain = (out: BitWriter) => {
    out.put(0, 1); // no transforms
    writePixels(out, pixels, width, true);
  };
  const predicted = (out: BitWriter) => writePredicted(out, pixels, width, height);
  const palette = Uint32Array.from(colors).sort();
  const indexed = (out: BitWriter) => writeIndexed(out, pixels, width, height, palette);
  const few = palette.length <= 256;
  // What is smallest can't be told beforehand; big pictures get the likely one only.
  const ways =
    pixels.length <= TRY_ALL
      ? [...(few ? [indexed] : []), plain, predicted]
      : [few ? indexed : predicted];
  const body = ways.map(write).reduce((a, b) => (b.length < a.length ? b : a));
  const padded = body.length + (body.length & 1);
  const file = new Uint8Array(20 + padded);
  const view = new DataView(file.buffer);
  const name = (at: number, text: string) => {
    for (let i = 0; i < 4; i++) file[at + i] = text.charCodeAt(i);
  };
  name(0, "RIFF");
  view.setUint32(4, 12 + padded, true);
  name(8, "WEBP");
  name(12, "VP8L");
  view.setUint32(16, body.length, true);
  file.set(body, 20);
  return file;
}
