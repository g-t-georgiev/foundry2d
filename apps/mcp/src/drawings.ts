import {
  decodePng,
  encodePng,
  flattenFrame,
  PiskelError,
  readPiskel,
  writePiskel,
  type PiskelFile,
} from "@gs2d/atlas";
import {
  AsepriteError,
  readAseprite,
  readAsepriteLayers,
  writeAseprite,
  type AsepriteLayers,
} from "@gs2d/formats";
import * as z from "zod";
import { Refusal } from "./folder";
import { rgba, type Rgba } from "./picture";

/** Drawings of Aseprite and Piskel and PNG images, read and changed alike. */

export const DRAWINGS = [".aseprite", ".ase", ".piskel", ".png"] as const;

export interface OpenDrawing {
  drawing: AsepriteLayers;
  /** What the file has that writing it again would lose. */
  lost: string[];
  piskel?: PiskelFile;
}

const kindOf = (path: string) => {
  const lower = path.toLowerCase();
  return lower.endsWith(".piskel") ? "piskel" : lower.endsWith(".png") ? "png" : "aseprite";
};
const nameOf = (path: string) => (path.split("/").pop() ?? path).replace(/\.\w+$/, "");

/** Past this many pixels in all frames and layers, a drawing is too big to work on here. */
const MOST = 1 << 25;

function sized(drawing: AsepriteLayers): AsepriteLayers {
  const { width, height, frames, layers } = drawing;
  if (width * height * frames.length * layers.length > MOST) {
    throw new Refusal("The drawing is too big for this server.");
  }
  return drawing;
}

export async function readDrawing(path: string, bytes: Uint8Array): Promise<OpenDrawing> {
  const kind = kindOf(path);
  try {
    if (kind === "aseprite") {
      const { drawing, lost } = await readAsepriteLayers(bytes);
      return { drawing: sized(drawing), lost };
    }
    if (kind === "piskel") {
      const { drawing, file } = await readPiskel(new TextDecoder().decode(bytes));
      return { drawing: sized(drawing), lost: [], piskel: file };
    }
    const { width, height, data } = await decodePng(bytes);
    return { drawing: sized(newDrawing(width, height, "Layer 1", data)), lost: [] };
  } catch (error) {
    if (error instanceof Refusal) throw error;
    const known = error instanceof AsepriteError || error instanceof PiskelError || kind === "png";
    throw new Refusal(known ? (error as Error).message : "The drawing is damaged.", {
      cause: error,
    });
  }
}

/** Every frame as it looks; an Aseprite file's with its blend modes and groups. */
export async function looks(path: string, bytes: Uint8Array) {
  if (kindOf(path) === "aseprite") {
    const { width, height, frames } = await readAseprite(bytes);
    return frames.map(({ data }) => ({ width, height, data }));
  }
  const { drawing } = await readDrawing(path, bytes);
  return drawing.frames.map((_, i) => flattenFrame(drawing, i));
}

export function newDrawing(
  width: number,
  height: number,
  layer = "Layer 1",
  data: Uint8ClampedArray | null = null
): AsepriteLayers {
  return {
    width,
    height,
    layers: [{ name: layer, visible: true, locked: false, opacity: 255 }],
    frames: [{ duration: 100, cels: [data] }],
    tags: [],
    palette: [],
    grid: [0, 0, 16, 16],
  };
}

/** Colours a palette holds at most. */
const PALETTE = 256;

/** The drawing's palette with the colours it uses added at its end. */
function paletteOf({ palette, frames }: AsepriteLayers): (readonly number[])[] {
  const out = [...palette];
  const known = new Set(palette.map((c) => c.join()));
  for (const cel of frames.flatMap((f) => f.cels)) {
    for (let i = 0; cel && i < cel.length && out.length < PALETTE; i += 4) {
      if (cel[i + 3] === 0) continue;
      const color = [cel[i], cel[i + 1], cel[i + 2], cel[i + 3]];
      if (known.has(color.join())) continue;
      known.add(color.join());
      out.push(color);
    }
  }
  return out;
}

/** The drawing as a file of the path's kind, and what that kind can't hold. */
export async function drawingFile(
  path: string,
  drawing: AsepriteLayers,
  was?: PiskelFile
): Promise<{ data: Uint8Array | string; lost: string[] }> {
  const kind = kindOf(path);
  sized(drawing);
  if (kind === "aseprite") {
    return { data: await writeAseprite({ ...drawing, palette: paletteOf(drawing) }), lost: [] };
  }
  if (kind === "piskel") {
    const { text, lost } = await writePiskel(drawing, nameOf(path), was);
    return { data: text, lost };
  }
  const lost: string[] = [];
  if (drawing.frames.length > 1) lost.push("A PNG has one frame");
  if (drawing.layers.length > 1) lost.push("A PNG has no layers");
  else if (!drawing.layers[0].visible) lost.push("A PNG's drawing can't be hidden");
  if (drawing.tags.length) lost.push("A PNG has no tags");
  return { data: await encodePng(flattenFrame(drawing, 0)), lost };
}

export function describeDrawing(path: string, { drawing, lost }: OpenDrawing): string {
  const { width, height, layers, frames, tags } = drawing;
  const lines = [
    `${path}: ${width}×${height}, ${frames.length} frame${frames.length > 1 ? "s" : ""}`,
  ];
  lines.push("Layers, bottom first:");
  for (const l of layers) {
    const state = [
      ...(l.visible ? [] : ["hidden"]),
      ...(l.locked ? ["locked"] : []),
      ...(l.opacity < 255 ? [`opacity ${l.opacity} of 255`] : []),
    ];
    lines.push(`  ${l.name}${state.length ? ` (${state.join(", ")})` : ""}`);
  }
  const times = [...new Set(frames.map((f) => f.duration))];
  lines.push(
    times.length === 1
      ? `Each frame lasts ${times[0]} ms.`
      : `Frames last, in ms: ${frames.map((f) => f.duration).join(", ")}`
  );
  for (const t of tags) {
    const way = ["forward", "backward", "there and back", "back and there"][t.direction];
    lines.push(`Tag "${t.name}": frames ${t.from + 1} to ${t.to + 1}, ${way}`);
  }
  if (lost.length) {
    lines.push(`Only changed in Aseprite, because of: ${lost.join("; ")}.`);
  }
  return lines.join("\n");
}

const MARKS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@#%&*+=?!$<>^~:;/|-_";

const hex = (color: ArrayLike<number>) => {
  const text = [0, 1, 2, 3].map((i) => color[i].toString(16).padStart(2, "0")).join("");
  return `#${text.endsWith("ff") ? text.slice(0, 6) : text}`;
};

/** Pixels as rows of characters, in the form the "paint" change takes. */
/** Which part of a frame to write out. */
export const pixelsAt = z.object({
  frame: z.number().int().min(1).default(1),
  layer: z.string().optional().describe("All visible layers together without it"),
  x: z.number().int().min(0).default(0),
  y: z.number().int().min(0).default(0),
  width: z.number().int().min(1).optional(),
  height: z.number().int().min(1).optional(),
});

export function pixelText(
  drawing: AsepriteLayers,
  at: { frame: number; layer?: string; x: number; y: number; width?: number; height?: number }
): string {
  const f = frameIndex(drawing, at.frame);
  const data = at.layer
    ? drawing.frames[f].cels[layerIndex(drawing, at.layer)]
    : flattenFrame(drawing, f).data;
  const right = Math.min(drawing.width, at.x + (at.width ?? drawing.width));
  const bottom = Math.min(drawing.height, at.y + (at.height ?? drawing.height));
  if (at.x < 0 || at.y < 0 || at.x >= right || at.y >= bottom) {
    throw new Refusal(`That is outside the drawing (${drawing.width}×${drawing.height}).`);
  }
  const marks = new Map<string, string>();
  const rows: string[] = [];
  for (let y = at.y; y < bottom; y++) {
    let row = "";
    for (let x = at.x; x < right; x++) {
      const i = (y * drawing.width + x) * 4;
      if (!data?.[i + 3]) {
        row += ".";
        continue;
      }
      const color = hex(data.subarray(i, i + 4));
      const mark = marks.get(color) ?? MARKS[marks.size];
      if (!mark)
        throw new Refusal("Too many colours for text; look at a smaller part or a picture.");
      marks.set(color, mark);
      row += mark;
    }
    rows.push(row);
  }
  const colors = JSON.stringify(Object.fromEntries([...marks].map(([c, m]) => [m, c])));
  return `x ${at.x}, y ${at.y}; . is empty\ncolors: ${colors}\n${rows.join("\n")}`;
}

const color = z.string().describe('"#rrggbb" or "#rrggbbaa"; "" clears');
const whole = z.number().int();
const on = {
  frame: whole.min(1).default(1).describe("Counted from 1, as Aseprite shows them"),
  layer: z.string().optional().describe("Needed when there are several"),
};

export const drawingChange = z.discriminatedUnion("do", [
  z
    .object({
      do: z.literal("paint"),
      ...on,
      x: whole.default(0),
      y: whole.default(0),
      rows: z
        .array(z.string())
        .describe('A character per pixel: "." clears it, a space leaves it alone'),
      colors: z.record(z.string().length(1), color).describe('Such as {"a":"#ffcc00"}'),
    })
    .describe("Draws pixels from rows of text; the best way to draw"),
  z
    .object({
      do: z.literal("rect"),
      ...on,
      x: whole,
      y: whole,
      width: whole.min(1),
      height: whole.min(1),
      color,
    })
    .describe("Fills a rectangle"),
  z.object({ do: z.literal("line"), ...on, x: whole, y: whole, to_x: whole, to_y: whole, color }),
  z
    .object({
      do: z.literal("replace_color"),
      from: color,
      to: color,
      layer: z.string().optional().describe("Only in this layer"),
    })
    .describe("In all frames"),
  z.object({ do: z.literal("shift"), ...on, dx: whole, dy: whole }).describe("Moves the pixels"),
  z
    .object({ do: z.literal("add_frame"), after: whole.min(0), copy: z.boolean().default(true) })
    .describe("Adds a frame after another (0: at the start), as its copy or empty; tags follow"),
  z.object({ do: z.literal("remove_frame"), frame: whole.min(1) }),
  z.object({
    do: z.literal("duration"),
    frame: whole.min(1).optional().describe("All frames without it"),
    ms: whole.min(1).max(65535),
  }),
  z.object({ do: z.literal("add_layer"), name: z.string().min(1) }).describe("On top"),
  z.object({ do: z.literal("remove_layer"), layer: z.string() }),
  z.object({
    do: z.literal("layer"),
    layer: z.string(),
    name: z.string().min(1).optional(),
    visible: z.boolean().optional(),
    locked: z.boolean().optional(),
    opacity: whole.min(0).max(255).optional(),
  }),
  z
    .object({
      do: z.literal("tag"),
      name: z.string().min(1),
      from: whole.min(1),
      to: whole.min(1),
      direction: z.enum(["forward", "backward", "there and back", "back and there"]).optional(),
    })
    .describe("Adds a tag, or changes the one with this name; games use tags as clips"),
  z.object({ do: z.literal("remove_tag"), name: z.string() }),
]);
export type DrawingChange = z.infer<typeof drawingChange>;

const WAYS = ["forward", "backward", "there and back", "back and there"];

function frameIndex({ frames }: AsepriteLayers, frame: number): number {
  if (frame < 1 || frame > frames.length) {
    throw new Refusal(`There is no frame ${frame}; there are ${frames.length}.`);
  }
  return frame - 1;
}

function layerIndex({ layers }: AsepriteLayers, name?: string): number {
  if (name === undefined && layers.length === 1) return 0;
  const found = layers.flatMap((l, i) => (l.name === name ? [i] : []));
  if (found.length === 1) return found[0];
  const all = layers.map((l) => l.name).join(", ");
  if (found.length > 1) throw new Refusal(`Several layers are called "${name}"; rename one.`);
  throw new Refusal(
    name === undefined
      ? `Say which layer: ${all}.`
      : `There is no layer "${name}"; there are: ${all}.`
  );
}

/** The pixels of a layer in a frame, for changing. */
function pixels(drawing: AsepriteLayers, frame: number, layer?: string) {
  const f = frameIndex(drawing, frame);
  const l = layerIndex(drawing, layer);
  if (drawing.layers[l].locked)
    throw new Refusal(`The layer "${drawing.layers[l].name}" is locked.`);
  const { width, height } = drawing;
  const { cels } = drawing.frames[f];
  const data = cels[l]?.slice() ?? new Uint8ClampedArray(width * height * 4);
  cels[l] = data;
  const set = (x: number, y: number, to: Rgba) => {
    if (x >= 0 && y >= 0 && x < width && y < height) data.set(to, (y * width + x) * 4);
  };
  return { data, set };
}

const CLEAR: Rgba = [0, 0, 0, 0];
const colorOf = (text: string) => (text === "" ? CLEAR : rgba(text));

function applyOne(drawing: AsepriteLayers, change: DrawingChange): void {
  const { width, height, layers, frames, tags } = drawing;
  switch (change.do) {
    case "paint": {
      const { set } = pixels(drawing, change.frame, change.layer);
      const colors = new Map(Object.entries(change.colors).map(([m, c]) => [m, colorOf(c)]));
      for (const [dy, row] of change.rows.entries()) {
        for (const [dx, mark] of Array.from(row).entries()) {
          const to = colors.get(mark) ?? (mark === "." ? CLEAR : undefined);
          if (!to && mark !== " ") throw new Refusal(`"colors" doesn't say what "${mark}" is.`);
          const [x, y] = [change.x + dx, change.y + dy];
          if (to && (x < 0 || y < 0 || x >= width || y >= height)) {
            throw new Refusal(`Pixel ${x},${y} is outside the drawing (${width}×${height}).`);
          }
          if (to) set(x, y, to);
        }
      }
      return;
    }
    case "rect": {
      const { set } = pixels(drawing, change.frame, change.layer);
      const to = colorOf(change.color);
      const right = Math.min(width, change.x + change.width);
      const bottom = Math.min(height, change.y + change.height);
      for (let y = Math.max(0, change.y); y < bottom; y++) {
        for (let x = Math.max(0, change.x); x < right; x++) set(x, y, to);
      }
      return;
    }
    case "line": {
      const { x, y, to_x, to_y } = change;
      const { set } = pixels(drawing, change.frame, change.layer);
      const to = colorOf(change.color);
      const steps = Math.max(Math.abs(to_x - x), Math.abs(to_y - y));
      if (steps > 65535) throw new Refusal("The line is far outside the drawing.");
      for (let i = 0; i <= steps; i++) {
        const part = steps ? i / steps : 0;
        set(Math.round(x + (to_x - x) * part), Math.round(y + (to_y - y) * part), to);
      }
      return;
    }
    case "replace_color": {
      const [from, to] = [colorOf(change.from), colorOf(change.to)];
      if (from[3] === 0) throw new Refusal("Say which colour to replace.");
      const wanted = change.layer === undefined ? null : layerIndex(drawing, change.layer);
      for (const [f] of frames.entries()) {
        for (const [l, layer] of layers.entries()) {
          if ((wanted !== null && l !== wanted) || !frames[f].cels[l]) continue;
          if (layer.locked) throw new Refusal(`The layer "${layer.name}" is locked.`);
          const data = frames[f].cels[l].slice();
          for (let i = 0; i < data.length; i += 4) {
            if (from.every((v, k) => data[i + k] === v)) data.set(to, i);
          }
          frames[f].cels[l] = data;
        }
      }
      return;
    }
    case "shift": {
      const { data } = pixels(drawing, change.frame, change.layer);
      const old = data.slice();
      data.fill(0);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const [fx, fy] = [x - change.dx, y - change.dy];
          if (fx < 0 || fy < 0 || fx >= width || fy >= height) continue;
          const at = (fy * width + fx) * 4;
          data.set(old.subarray(at, at + 4), (y * width + x) * 4);
        }
      }
      return;
    }
    case "add_frame": {
      const { after } = change;
      if (after > 0) frameIndex(drawing, after);
      const from = frames[Math.max(0, after - 1)];
      frames.splice(after, 0, {
        duration: from.duration,
        cels: from.cels.map((c) => (change.copy ? c : null)),
      });
      for (const tag of tags) {
        if (tag.from >= after) tag.from++;
        // A frame added behind a tag's last one belongs to the tag.
        if (tag.to >= after - 1) tag.to++;
      }
      return;
    }
    case "remove_frame": {
      const f = frameIndex(drawing, change.frame);
      if (frames.length === 1) throw new Refusal("The last frame has to stay.");
      frames.splice(f, 1);
      for (const tag of tags) {
        if (tag.from > f) tag.from--;
        if (tag.to >= f) tag.to--;
      }
      drawing.tags = tags.filter((t) => t.to >= t.from);
      return;
    }
    case "duration": {
      const which =
        change.frame === undefined ? frames : [frames[frameIndex(drawing, change.frame)]];
      for (const frame of which) frame.duration = change.ms;
      return;
    }
    case "add_layer":
      if (layers.some((l) => l.name === change.name)) {
        throw new Refusal(`There is a layer "${change.name}" already.`);
      }
      layers.push({ name: change.name, visible: true, locked: false, opacity: 255 });
      for (const frame of frames) frame.cels.push(null);
      return;
    case "remove_layer": {
      const l = layerIndex(drawing, change.layer);
      if (layers[l].locked) throw new Refusal(`The layer "${change.layer}" is locked.`);
      if (layers.length === 1) throw new Refusal("The last layer has to stay.");
      layers.splice(l, 1);
      for (const frame of frames) frame.cels.splice(l, 1);
      return;
    }
    case "layer": {
      const layer = layers[layerIndex(drawing, change.layer)];
      layer.name = change.name ?? layer.name;
      layer.visible = change.visible ?? layer.visible;
      layer.locked = change.locked ?? layer.locked;
      layer.opacity = change.opacity ?? layer.opacity;
      return;
    }
    case "tag": {
      const [from, to] = [frameIndex(drawing, change.from), frameIndex(drawing, change.to)];
      if (to < from) throw new Refusal("A tag ends after it begins.");
      const old = tags.find((t) => t.name === change.name);
      const direction = change.direction ? WAYS.indexOf(change.direction) : (old?.direction ?? 0);
      if (old) Object.assign(old, { from, to, direction });
      else tags.push({ name: change.name, from, to, direction, repeat: 0, color: [0, 0, 0] });
      return;
    }
    case "remove_tag":
      if (!tags.some((t) => t.name === change.name)) {
        throw new Refusal(`There is no tag "${change.name}".`);
      }
      drawing.tags = tags.filter((t) => t.name !== change.name);
  }
}

/** Makes all the changes in place; a refusal names the one that can't be made. */
export function changeDrawing(drawing: AsepriteLayers, changes: DrawingChange[]): void {
  for (const [i, change] of changes.entries()) {
    try {
      applyOne(drawing, change);
      sized(drawing);
    } catch (error) {
      if (!(error instanceof Refusal) || changes.length === 1) throw error;
      throw new Refusal(`Change ${i + 1} (${change.do}): ${error.message} Nothing was changed.`);
    }
  }
}

/** One frame flattened, as a drawing of its own. */
export function oneFrame(drawing: AsepriteLayers, frame: number): AsepriteLayers {
  const { width, height, data } = flattenFrame(drawing, frameIndex(drawing, frame));
  return newDrawing(width, height, "Layer 1", data);
}
