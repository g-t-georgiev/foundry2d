import { crc32 } from "@gs2d/core";
import type { RgbaImage } from "./raster";

/**
 * PNG encoder (8-bit RGBA). Canvas encoders go through premultiplied alpha,
 * which loses colour precision in nearly transparent pixels; this one keeps
 * every byte. Compression is the platform's `CompressionStream`.
 */

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Rows with their filter byte; each row takes whichever of none, sub and up looks smallest. */
function filterRows({ width, height, data }: RgbaImage): Uint8Array {
  const stride = width * 4;
  const out = new Uint8Array((stride + 1) * height);
  const sub = new Uint8Array(stride);
  const up = new Uint8Array(stride);
  /** Distance from zero of a byte seen as signed (the usual PNG heuristic). */
  const size = (b: number) => (b < 128 ? b : 256 - b);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    let noneSum = 0;
    let subSum = 0;
    let upSum = 0;
    for (let i = 0; i < stride; i++) {
      const value = data[row + i];
      sub[i] = value - (i >= 4 ? data[row + i - 4] : 0);
      up[i] = value - (y > 0 ? data[row - stride + i] : 0);
      noneSum += size(value);
      subSum += size(sub[i]);
      upSum += size(up[i]);
    }
    const at = y * (stride + 1);
    if (subSum < noneSum && subSum <= upSum) {
      out[at] = 1;
      out.set(sub, at + 1);
    } else if (upSum < noneSum) {
      out[at] = 2;
      out.set(up, at + 1);
    } else {
      out.set(data.subarray(row, row + stride), at + 1);
    }
  }
  return out;
}

export async function encodePng(image: RgbaImage): Promise<Uint8Array> {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, image.width);
  view.setUint32(4, image.height);
  header.set([8, 6, 0, 0, 0], 8); // 8 bits per channel, RGBA, no interlacing
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", await deflate(filterRows(image))),
    chunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Samples per pixel, by colour type. */
const SAMPLES: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/**
 * PNG decoder for where there is no browser (packing from the command line
 * or a dev server). Every colour type and depth; interlaced images are
 * refused.
 */
export async function decodePng(bytes: Uint8Array): Promise<RgbaImage> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 33 || view.getUint32(0) !== 0x89504e47) throw new Error("Not a PNG image.");
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const depth = bytes[24];
  const type = bytes[25];
  const samples = SAMPLES[type];
  if (!samples || !width || !height) throw new Error("The PNG image is damaged.");
  if (bytes[28] !== 0) throw new Error("Interlaced PNG images can't be read here.");
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let palette = new Uint8Array();
  let alpha = new Uint8Array();
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at);
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const data = bytes.slice(at + 8, at + 8 + length);
    if (name === "IDAT") parts.push(data);
    else if (name === "PLTE") palette = data;
    else if (name === "tRNS") alpha = data;
    at += 12 + length;
  }
  const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream("deflate"));
  const rows = new Uint8Array(await new Response(stream).arrayBuffer());
  const stride = Math.ceil((width * samples * depth) / 8);
  if (rows.length < (stride + 1) * height) throw new Error("The PNG image is damaged.");
  const step = Math.max(1, (samples * depth) >> 3);
  const out = new Uint8ClampedArray(width * height * 4);
  const key = (i: number) => (alpha[i * 2] << 8) | alpha[i * 2 + 1];
  let above = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = rows[y * (stride + 1)];
    const row = rows.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= step ? row[i - step] : 0;
      const b = above[i];
      const c = i >= step ? above[i - step] : 0;
      if (filter === 1) row[i] += a;
      else if (filter === 2) row[i] += b;
      else if (filter === 3) row[i] += (a + b) >> 1;
      else if (filter === 4) {
        const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
        row[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
    }
    above = row;
    /** A sample as stored. */
    const raw = (i: number) => {
      if (depth === 16) return (row[i * 2] << 8) | row[i * 2 + 1];
      if (depth === 8) return row[i];
      const bit = i * depth;
      return (row[bit >> 3] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1);
    };
    const byte = (i: number) => Math.round((raw(i) * 255) / (2 ** depth - 1));
    for (let x = 0; x < width; x++) {
      const to = (y * width + x) * 4;
      const i = x * samples;
      if (type === 3) {
        const index = raw(i);
        out.set(palette.subarray(index * 3, index * 3 + 3), to);
        out[to + 3] = alpha[index] ?? 255;
        continue;
      }
      const gray = samples < 3;
      for (let k = 0; k < 3; k++) out[to + k] = byte(gray ? i : i + k);
      const colours = gray ? 1 : 3;
      if (samples > colours) out[to + 3] = byte(i + colours);
      else {
        const clear =
          alpha.length > 0 &&
          Array.from({ length: colours }, (_, k) => k).every((k) => raw(i + k) === key(k));
        out[to + 3] = clear ? 0 : 255;
      }
    }
  }
  return { width, height, data: out };
}
