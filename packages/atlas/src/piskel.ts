import { bytesToDataUrl, dataUrlToBytes } from "@gs2d/core";
import type { AsepriteLayers } from "@gs2d/formats";
import { decodePng, encodePng } from "./png";
import { createImage, type RgbaImage } from "./raster";

/**
 * Piskel's drawings (`.piskel`): JSON with each layer as text of its own,
 * its frames side by side in PNG images. One speed for the whole drawing;
 * no tags.
 */
type Json = Record<string, unknown>;

/** The file isn't one that can be read; the message is for the user. */
export class PiskelError extends Error {
  override name = "PiskelError";
}

/** What the file says besides its pixels. */
export interface PiskelFile {
  piskel: Json;
  /** The frame time its speed was read as. */
  duration: number;
  frames: number;
}

const VERSION = 2;
/** The speeds Piskel's slider has. */
const MAX_FPS = 24;
const PNG = "image/png";
const PNG_URL = `data:${PNG};base64,`;

const empty = (data: Uint8ClampedArray) => !data.some((v, i) => i % 4 === 3 && v !== 0);

function part(image: RgbaImage, x: number, y: number, width: number, height: number) {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const from = ((y + row) * image.width + x) * 4;
    out.set(image.data.subarray(from, from + width * 4), row * width * 4);
  }
  return out;
}

export async function readPiskel(
  text: string
): Promise<{ drawing: AsepriteLayers; file: PiskelFile }> {
  let json: Json;
  try {
    json = JSON.parse(text) as Json;
  } catch (error) {
    throw new PiskelError("This isn't a Piskel drawing.", { cause: error });
  }
  const piskel = json?.piskel as Json | undefined;
  if (json?.modelVersion !== VERSION || !piskel || !Array.isArray(piskel.layers)) {
    throw new PiskelError("This isn't a Piskel drawing of a version known here.");
  }
  const width = Number(piskel.width);
  const height = Number(piskel.height);
  let layers: Json[];
  try {
    layers = (piskel.layers as string[]).map((l) => JSON.parse(l) as Json);
  } catch (error) {
    throw new PiskelError("The Piskel drawing is damaged.", { cause: error });
  }
  const count = Math.max(0, ...layers.map((l) => Number(l.frameCount) || 0));
  if (!(width > 0 && height > 0 && count > 0))
    throw new PiskelError("The Piskel drawing is empty.");
  const fps = Number(piskel.fps) || 0;
  const duration = fps > 0 ? Math.round(1000 / fps) : 100;
  const frames = Array.from({ length: count }, () => ({
    duration,
    cels: layers.map((): Uint8ClampedArray | null => null),
  }));
  for (const [l, layer] of layers.entries()) {
    const chunks = (layer.chunks as Json[] | undefined) ?? [
      { base64PNG: layer.base64PNG, layout: frames.map((_, i) => [i]) },
    ];
    for (const { base64PNG, layout } of chunks) {
      const url = String(base64PNG);
      if (!url.startsWith(PNG_URL))
        throw new PiskelError("The Piskel drawing's images can't be read.");
      const image = await decodePng(dataUrlToBytes(url).bytes);
      for (const [column, rows] of (layout as number[][]).entries()) {
        for (const [row, frame] of rows.entries()) {
          if ((column + 1) * width > image.width || (row + 1) * height > image.height) {
            throw new PiskelError("The Piskel drawing is damaged.");
          }
          const data = part(image, column * width, row * height, width, height);
          if (frames[frame] && !empty(data)) frames[frame].cels[l] = data;
        }
      }
    }
  }
  return {
    drawing: {
      width,
      height,
      layers: layers.map((l) => ({
        name: String(l.name),
        visible: true,
        locked: false,
        opacity: Math.round(Number(l.opacity ?? 1) * 255),
      })),
      frames,
      tags: [],
      palette: [],
      grid: [0, 0, 16, 16],
    },
    file: { piskel, duration, frames: count },
  };
}

/** 0 to 255 as Piskel's 0 to 1, in the fewest digits that give the same back. */
function opacityFor(byte: number): number {
  const short = Math.round((byte / 255) * 100) / 100;
  return Math.round(short * 255) === byte ? short : Math.round((byte / 255) * 1000) / 1000;
}

/** The drawing as a Piskel file, and what Piskel can't hold. */
export async function writePiskel(
  drawing: AsepriteLayers,
  name: string,
  /** The file it was read from, or just what it says about itself. */
  before?: PiskelFile | string
): Promise<{ text: string; lost: string[] }> {
  const { width, height, layers, frames, tags } = drawing;
  const was = typeof before === "object" ? before : undefined;
  const lost: string[] = [];
  if (tags.length) lost.push("Piskel has no tags");
  if (layers.some((l) => !l.visible)) lost.push("Piskel's layers can't be hidden");
  const [{ duration }] = frames;
  let fps = Math.min(MAX_FPS, Math.max(1, Math.round(1000 / duration)));
  if (frames.some((f) => f.duration !== duration)) {
    lost.push("Piskel has one time for all frames");
  } else if (was?.duration === duration) {
    fps = Number(was.piskel.fps) || 0;
  } else if (frames.length > 1 && Math.abs(1000 / fps - duration) > 1) {
    lost.push(
      `The exact time: Piskel shows each frame ${Math.round(1000 / fps)} ms, not ${duration}`
    );
  }
  if (
    (was?.piskel.hiddenFrames as unknown[] | undefined)?.length &&
    was?.frames !== frames.length
  ) {
    lost.push("Which frames Piskel hides, as their numbers changed");
  }
  const written = await Promise.all(
    layers.map(async (layer, l) => {
      const strip = createImage(width * frames.length, height);
      for (const [f, { cels }] of frames.entries()) {
        const cel = cels[l];
        if (!cel) continue;
        for (let y = 0; y < height; y++) {
          strip.data.set(
            cel.subarray(y * width * 4, (y + 1) * width * 4),
            (y * strip.width + f * width) * 4
          );
        }
      }
      return JSON.stringify({
        name: layer.name,
        opacity: opacityFor(layer.opacity),
        frameCount: frames.length,
        chunks: [
          {
            layout: frames.map((_, i) => [i]),
            base64PNG: bytesToDataUrl(await encodePng(strip), PNG),
          },
        ],
      });
    })
  );
  const piskel = {
    name,
    description: typeof before === "string" ? before : "",
    ...was?.piskel,
    fps,
    height,
    width,
    layers: written,
  };
  return { text: JSON.stringify({ modelVersion: VERSION, piskel }), lost };
}
