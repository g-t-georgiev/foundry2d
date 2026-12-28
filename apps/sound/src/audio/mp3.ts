/// <reference types="vite/client" />
import { createEncoder } from "wasm-media-encoders";
// A file of its own, so that anyone may put another build of LAME in its place (LGPL).
import lame from "wasm-media-encoders/wasm/mp3?url";
import type { Rendered } from "@gs2d/sound-engine";

/*
 * MP3 files, compressed by LAME. It leaves out the frame that says how long
 * the sound is (the "Info" or "Xing" frame, with LAME's own fields), so that
 * is made here: without it, players add a little silence at both ends.
 */

const RATE = 48_000;
/** Samples in a frame. */
const FRAME = 1152;
/** Samples LAME puts before the sound; decoders add 529 of their own. */
const DELAY = 576;
const DECODER = 529;
/** LAME's quality, from 0 (best) to 9: about 190 kbit/s for music in stereo. */
const QUALITY = 2;
const KBITS = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
/** Of the first frame, which holds only text: 384 bytes at 48 kHz. */
const INFO_KBITS = 128;

const ascii = (text: string) => new TextEncoder().encode(text);
const sizeOf = (kbits: number, padded: number) => (144_000 * kbits) / RATE + padded;

/** Where each frame of an MP3 at 48 kHz starts. */
export function framesOf(bytes: Uint8Array): number[] {
  const starts: number[] = [];
  let at = 0;
  while (at + 4 <= bytes.length) {
    const kbits = KBITS[bytes[at + 2] >> 4];
    if (bytes[at] !== 0xff || (bytes[at + 1] & 0xfe) !== 0xfa || !kbits)
      throw new Error("The MP3 encoder wrote something unexpected.");
    starts.push(at);
    at += sizeOf(kbits, (bytes[at + 2] >> 1) & 1);
  }
  return starts;
}

/** Puts a frame before LAME's that says exactly how long the sound is. */
export function withLength(mp3: Uint8Array, length: number): Uint8Array<ArrayBuffer> {
  const starts = framesOf(mp3);
  const info = new Uint8Array(sizeOf(INFO_KBITS, 0));
  const view = new DataView(info.buffer);
  const mono = mp3[3] >> 6 === 3;
  // Its header is the first frame's, without a checksum, padding or joint stereo's mode.
  info.set([0xff, 0xfb, (KBITS.indexOf(INFO_KBITS) << 4) | 0x04, mono ? 0xc4 : 0x04]);
  const at = 4 + (mono ? 17 : 32);
  info.set(ascii("Xing"), at);
  view.setUint32(at + 4, 0b1111); // frames, bytes, places to jump to, quality
  view.setUint32(at + 8, starts.length);
  const total = info.length + mp3.length;
  view.setUint32(at + 12, total);
  for (let i = 0; i < 100; i++) {
    const place = starts[Math.floor((i * starts.length) / 100)] + info.length;
    info[at + 16 + i] = Math.min(255, Math.floor((place * 256) / total));
  }
  view.setUint32(at + 116, 100 - 10 * QUALITY);
  const own = at + 120;
  info.set(ascii("LAME3.100"), own);
  info[own + 9] = 0x04; // a bitrate that varies
  const after = Math.max(0, starts.length * FRAME - DELAY - length);
  const [before, end] = [DELAY, Math.min(4095, after)];
  info.set([before >> 4, ((before & 15) << 4) | (end >> 8), end & 255], own + 21);
  view.setUint32(own + 28, total);
  const file = new Uint8Array(total);
  file.set(info);
  file.set(mp3, info.length);
  return file;
}

/** The sound as an MP3 file. */
export async function encodeMp3({
  channels,
  sampleRate,
}: Rendered): Promise<Uint8Array<ArrayBuffer>> {
  if (sampleRate !== RATE) throw new Error("MP3 files are only written at 48 kHz.");
  const encoder = await createEncoder("audio/mpeg", lame);
  encoder.configure({
    sampleRate: RATE,
    channels: channels.length > 1 ? 2 : 1,
    vbrQuality: QUALITY,
  });
  const { length } = channels[0];
  const parts: Uint8Array[] = [];
  // A second at a time; what the encoder returns is its own memory, so it is copied.
  for (let at = 0; at < length; at += RATE) {
    parts.push(encoder.encode(channels.map((c) => c.subarray(at, at + RATE))).slice());
    // Long sounds take a few seconds: the window stays usable.
    if (at % (RATE * 20) === 0) await new Promise((resolve) => setTimeout(resolve));
  }
  // Enough silence behind it that decoders give back its last samples.
  const silence = new Float32Array(DECODER + FRAME);
  parts.push(encoder.encode(channels.map(() => silence)).slice(), encoder.finalize().slice());
  const mp3 = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    mp3.set(part, at);
    at += part.length;
  }
  return withLength(mp3, length);
}
