import type { RgbaImage } from "@gs2d/atlas";
import type { AsepriteLayers } from "@gs2d/formats";
import { Refusal } from "./folder";

/** Pictures for an agent to look at. */

export type Rgba = readonly [number, number, number, number];

export function rgba(text: string): Rgba {
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(text);
  if (!hex) throw new Refusal(`"${text}" isn't a colour; write "#rrggbb" or "#rrggbbaa".`);
  const n = parseInt(hex[1], 16);
  return [n >> 16, (n >> 8) & 255, n & 255, hex[2] ? parseInt(hex[2], 16) : 255];
}

export const blank = (width: number, height: number): RgbaImage => ({
  width,
  height,
  data: new Uint8ClampedArray(width * height * 4),
});

/** Fills a rectangle, as far as it is on the image. */
export function box(
  { width, height, data }: RgbaImage,
  x: number,
  y: number,
  w: number,
  h: number,
  color: Rgba
): void {
  const [left, top] = [Math.max(0, Math.round(x)), Math.max(0, Math.round(y))];
  const right = Math.min(width, Math.round(x + w));
  const bottom = Math.min(height, Math.round(y + h));
  for (let py = top; py < bottom; py++) {
    for (let px = left; px < right; px++) data.set(color, (py * width + px) * 4);
  }
}

/** Puts one pixel over another. */
function over(to: Uint8ClampedArray, at: number, [r, g, b, a]: Rgba): void {
  if (a === 0) return;
  const top = a / 255;
  const under = (to[at + 3] / 255) * (1 - top);
  const alpha = top + under;
  for (const [i, c] of [r, g, b].entries()) to[at + i] = (c * top + to[at + i] * under) / alpha;
  to[at + 3] = alpha * 255;
}

/** A frame as it looks: its visible layers over each other. */
export function flatten(
  { width, height, layers, frames }: AsepriteLayers,
  frame: number
): RgbaImage {
  const out = blank(width, height);
  for (const [l, { visible, opacity }] of layers.entries()) {
    const cel = frames[frame].cels[l];
    if (!visible || !cel) continue;
    for (let i = 0; i < cel.length; i += 4) {
      const alpha = Math.round((cel[i + 3] * opacity) / 255);
      over(out.data, i, [cel[i], cel[i + 1], cel[i + 2], alpha]);
    }
  }
  return out;
}

/** Longest side of a picture; larger ones only cost the agent more. */
const LONGEST = 1024;
const GAP = 1;

/** Images side by side, enlarged in whole steps, over a checkerboard where there is nothing. */
export function contactSheet(
  images: RgbaImage[],
  wanted?: number
): { image: RgbaImage; scale: number } {
  const { width, height } = images[0];
  // As many columns as make it about square.
  const columns = Math.min(
    images.length,
    Math.max(1, Math.round(Math.sqrt((images.length * height) / width)))
  );
  const rows = Math.ceil(images.length / columns);
  const most = Math.floor(
    LONGEST / Math.max(columns * (width + GAP) - GAP, rows * (height + GAP) - GAP)
  );
  const scale = Math.max(1, Math.min(wanted ?? 16, most));
  const sheet = blank(
    (columns * (width + GAP) - GAP) * scale,
    (rows * (height + GAP) - GAP) * scale
  );
  box(sheet, 0, 0, sheet.width, sheet.height, [255, 0, 255, 255]); // the lines between frames
  for (const [i, { data }] of images.entries()) {
    const left = (i % columns) * (width + GAP);
    const top = Math.floor(i / columns) * (height + GAP);
    for (let y = 0; y < height * scale; y++) {
      for (let x = 0; x < width * scale; x++) {
        const at = ((top * scale + y) * sheet.width + left * scale + x) * 4;
        const shade = ((x >> 2) + (y >> 2)) % 2 ? 90 : 70;
        sheet.data.set([shade, shade, shade, 255], at);
        const from = (Math.floor(y / scale) * width + Math.floor(x / scale)) * 4;
        over(sheet.data, at, [data[from], data[from + 1], data[from + 2], data[from + 3]]);
      }
    }
  }
  return { image: sheet, scale };
}
