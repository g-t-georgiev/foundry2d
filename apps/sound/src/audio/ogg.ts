import type { Rendered } from "@gs2d/sound-engine";

/*
 * OGG files with Opus inside: the browser compresses the sound, and this
 * puts the packets into the file's pages (RFC 3533 and RFC 7845).
 */

const RATE = 48_000;
/** Samples in a packet: 20 ms. */
const PACKET = 960;
/** What the decoder drops at the start, unless the encoder says otherwise. */
const SKIP = 312;
const SERIAL = 0x67733264;

const CRC = Uint32Array.from({ length: 256 }, (_, i) => {
  let value = i << 24;
  for (let bit = 0; bit < 8; bit++) value = (value << 1) ^ (value < 0 ? 0x04c11db7 : 0);
  return value >>> 0;
});

function checksum(bytes: Uint8Array): number {
  let value = 0;
  for (const byte of bytes) value = ((value << 8) ^ CRC[(value >>> 24) ^ byte]) >>> 0;
  return value;
}

/** One page: `at` is how many samples there are up to its end. */
function page(packets: readonly Uint8Array[], number: number, at: number, flags: number) {
  const sizes = packets.flatMap(({ length }) => [
    ...Array.from({ length: Math.floor(length / 255) }, () => 255),
    length % 255,
  ]);
  const body = packets.reduce((sum, p) => sum + p.length, 0);
  const bytes = new Uint8Array(27 + sizes.length + body);
  const view = new DataView(bytes.buffer);
  bytes.set([0x4f, 0x67, 0x67, 0x53, 0, flags]); // OggS
  view.setBigInt64(6, BigInt(at), true);
  view.setUint32(14, SERIAL, true);
  view.setUint32(18, number, true);
  bytes[26] = sizes.length;
  bytes.set(sizes, 27);
  let to = 27 + sizes.length;
  for (const packet of packets) {
    bytes.set(packet, to);
    to += packet.length;
  }
  view.setUint32(22, checksum(bytes), true);
  return bytes;
}

function head(channels: number, skip: number): Uint8Array {
  const bytes = new Uint8Array(19);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode("OpusHead"));
  bytes.set([1, channels], 8);
  view.setUint16(10, skip, true);
  view.setUint32(12, RATE, true);
  return bytes;
}

function tags(): Uint8Array {
  const vendor = new TextEncoder().encode("Game Studio 2D");
  const bytes = new Uint8Array(8 + 4 + vendor.length + 4);
  bytes.set(new TextEncoder().encode("OpusTags"));
  new DataView(bytes.buffer).setUint32(8, vendor.length, true);
  bytes.set(vendor, 12);
  return bytes;
}

/** Puts 20 ms packets of `length` samples into an OGG file. */
export function oggOf(
  packets: readonly Uint8Array[],
  channels: number,
  length: number,
  skip = SKIP
): Uint8Array<ArrayBuffer> {
  // No packets after the end: the last page may cut its last packet only.
  const needed = packets.slice(0, Math.ceil((length + skip) / PACKET));
  const pages = [page([head(channels, skip)], 0, 0, 2), page([tags()], 1, 0, 0)];
  const each = 50; // a second a page
  for (let i = 0; i < needed.length; i += each) {
    const last = i + each >= needed.length;
    const at = last ? length + skip : (i + each) * PACKET;
    pages.push(page(needed.slice(i, i + each), pages.length, at, last ? 4 : 0));
  }
  const file = new Uint8Array(pages.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of pages) {
    file.set(part, at);
    at += part.length;
  }
  return file;
}

const configOf = (channels: number): AudioEncoderConfig => ({
  codec: "opus",
  sampleRate: RATE,
  numberOfChannels: channels,
  bitrate: channels > 1 ? 160_000 : 96_000,
});

/** Whether this browser can compress sounds; not every system's can. */
export async function canEncodeOgg(channels = 1): Promise<boolean> {
  if (typeof AudioEncoder === "undefined") return false;
  try {
    return (await AudioEncoder.isConfigSupported(configOf(channels))).supported ?? false;
  } catch {
    return false;
  }
}

/** The sound as an OGG file. */
export async function encodeOgg({
  channels,
  sampleRate,
}: Rendered): Promise<Uint8Array<ArrayBuffer>> {
  if (sampleRate !== RATE || !(await canEncodeOgg(channels.length)))
    throw new Error("OGG files can't be written here. Choose WAV instead.");
  const packets: Uint8Array[] = [];
  let skip = SKIP;
  let failed: Error | null = null;
  const encoder = new AudioEncoder({
    output: (chunk, about) => {
      const given = about?.decoderConfig?.description;
      if (given) {
        const start = ArrayBuffer.isView(given)
          ? new DataView(given.buffer, given.byteOffset, given.byteLength)
          : new DataView(given);
        if (start.byteLength >= 12) skip = start.getUint16(10, true);
      }
      const packet = new Uint8Array(chunk.byteLength);
      chunk.copyTo(packet);
      packets.push(packet);
    },
    error: (error) => (failed = error),
  });
  encoder.configure(configOf(channels.length));
  const [{ length }] = channels;
  // Silence follows, so that the encoder gives out the end too.
  const total = Math.ceil((length + 2 * PACKET) / PACKET) * PACKET;
  const step = RATE; // a second at a time
  for (let from = 0; from < total; from += step) {
    const count = Math.min(step, total - from);
    const data = new Float32Array(count * channels.length);
    channels.forEach((channel, i) => {
      data.set(channel.subarray(Math.min(length, from), Math.min(length, from + count)), i * count);
    });
    const block = new AudioData({
      format: "f32-planar",
      sampleRate: RATE,
      numberOfFrames: count,
      numberOfChannels: channels.length,
      timestamp: Math.round((from / RATE) * 1e6),
      data,
    });
    encoder.encode(block);
    block.close();
  }
  await encoder.flush();
  encoder.close();
  if (failed) throw failed as Error;
  return oggOf(packets, channels.length, length, skip);
}
