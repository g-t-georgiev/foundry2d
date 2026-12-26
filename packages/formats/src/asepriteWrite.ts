import { AsepriteError, type AsepriteLayers } from "./aseprite";

/** Little-endian bytes, growing as they are written. */
class Writer {
  private bytes = new Uint8Array(1024);
  private view = new DataView(this.bytes.buffer);
  length = 0;

  private room(size: number): number {
    const at = this.length;
    this.length += size;
    if (this.length > this.bytes.length) {
      const bigger = new Uint8Array(Math.max(this.length, this.bytes.length * 2));
      bigger.set(this.bytes);
      this.bytes = bigger;
      this.view = new DataView(bigger.buffer);
    }
    return at;
  }

  private each(size: number, values: number[], set: (at: number, value: number) => void): void {
    for (const value of values) set(this.room(size), value);
  }

  byte = (...v: number[]) => this.each(1, v, (at, n) => this.view.setUint8(at, n));
  word = (...v: number[]) => this.each(2, v, (at, n) => this.view.setUint16(at, n, true));
  short = (...v: number[]) => this.each(2, v, (at, n) => this.view.setInt16(at, n, true));
  dword = (...v: number[]) => this.each(4, v, (at, n) => this.view.setUint32(at, n, true));
  zeros = (size: number) => void this.room(size);

  put(bytes: Uint8Array): void {
    const at = this.room(bytes.length);
    this.bytes.set(bytes, at);
  }

  text(value: string): void {
    const bytes = new TextEncoder().encode(value);
    if (bytes.length > 0xffff) throw new AsepriteError("A name is too long.");
    this.word(bytes.length);
    this.put(bytes);
  }

  take = () => this.bytes.slice(0, this.length);
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The smallest part of a canvas with everything on it, or `null` when it is empty. */
function crop(data: Uint8ClampedArray, width: number, height: number) {
  const words = new Uint32Array(data.buffer, data.byteOffset, width * height);
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let i = 0; i < words.length; i++) {
    if (words[i] === 0) continue;
    const x = i % width;
    const y = (i - x) / width;
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = y;
  }
  if (right < 0) return null;
  const w = right - left + 1;
  const h = bottom - top + 1;
  const pixels = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const from = ((top + y) * width + left) * 4;
    pixels.set(data.subarray(from, from + w * 4), y * w * 4);
  }
  return { x: left, y: top, width: w, height: h, pixels };
}

/** Writes a drawing as an `.aseprite` file (RGB, version 1.3's format). */
export async function writeAseprite(drawing: AsepriteLayers): Promise<Uint8Array> {
  const { width, height, layers, frames, tags, palette, grid } = drawing;
  if (Math.max(width, height, frames.length, layers.length) > 0xffff) {
    throw new AsepriteError("The drawing is too big for an Aseprite file.");
  }
  const out: Uint8Array[] = [];
  for (const [f, frame] of frames.entries()) {
    const chunks: Uint8Array[] = [];
    const chunk = (type: number, write: (body: Writer) => void) => {
      const body = new Writer();
      write(body);
      const whole = new Writer();
      whole.dword(body.length + 6);
      whole.word(type);
      whole.put(body.take());
      chunks.push(whole.take());
    };
    if (f === 0) {
      chunk(0x2007, (c) => {
        c.word(1); // sRGB
        c.zeros(14);
      });
      if (palette.length) {
        chunk(0x2019, (c) => {
          c.dword(palette.length, 0, palette.length - 1);
          c.zeros(8);
          for (const [r, g, b, a] of palette) {
            c.word(0);
            c.byte(r, g, b, a);
          }
        });
      }
      for (const layer of layers) {
        chunk(0x2004, (c) => {
          c.word((layer.visible ? 1 : 0) | (layer.locked ? 0 : 2));
          c.word(0, 0, 0, 0, 0); // a plain layer, in no group, default size, Normal
          c.byte(layer.opacity);
          c.zeros(3);
          c.text(layer.name);
        });
      }
      if (tags.length) {
        chunk(0x2018, (c) => {
          c.word(tags.length);
          c.zeros(8);
          for (const tag of tags) {
            c.word(tag.from, tag.to);
            c.byte(tag.direction);
            c.word(tag.repeat);
            c.zeros(6);
            c.byte(...tag.color, 0);
            c.text(tag.name);
          }
        });
        // Since 1.3 a tag's colour is in its user data; the one above is for older versions.
        for (const { color } of tags) {
          chunk(0x2020, (c) => {
            c.dword(2);
            c.byte(...color, 255);
          });
        }
      }
    }
    for (const [l, data] of frame.cels.entries()) {
      const cel = data && crop(data, width, height);
      if (!cel) continue;
      const packed = await deflate(cel.pixels);
      chunk(0x2005, (c) => {
        c.word(l);
        c.short(cel.x, cel.y);
        c.byte(255);
        c.word(2); // compressed
        c.short(0);
        c.zeros(5);
        c.word(cel.width, cel.height);
        c.put(packed);
      });
    }
    const head = new Writer();
    head.dword(16 + chunks.reduce((sum, c) => sum + c.length, 0));
    head.word(0xf1fa, Math.min(chunks.length, 0xffff));
    head.word(Math.min(Math.max(1, Math.round(frame.duration)), 0xffff));
    head.zeros(2);
    head.dword(chunks.length);
    out.push(head.take(), ...chunks);
  }

  const file = new Writer();
  file.dword(128 + out.reduce((sum, part) => sum + part.length, 0));
  file.word(0xa5e0, frames.length, width, height, 32);
  file.dword(1); // layers have an opacity
  file.word(100);
  file.zeros(12);
  file.word(Math.min(palette.length, 0xffff));
  file.byte(1, 1);
  file.short(grid[0], grid[1]);
  file.word(grid[2], grid[3]);
  file.zeros(84);
  for (const part of out) file.put(part);
  return file.take();
}
