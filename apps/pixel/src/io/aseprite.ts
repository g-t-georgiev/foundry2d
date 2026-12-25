import { PixelUtils } from "@gs2d/core";
import { readAsepriteLayers, writeAseprite, type AsepriteLayers } from "@gs2d/formats";
import { DEFAULT_FPS, DEFAULT_PALETTE, Sprite } from "../model/Sprite";
import {
  LEGACY_EXTENSIONS,
  PROJECT_EXTENSION,
  fromProjectFile,
  toProjectFile,
  type PixelProjectFile,
} from "./project";

/**
 * Pixel's sprites as Aseprite drawings (roadmap 12b.7). The library and
 * crash recovery keep the JSON of `project.ts`; these turn it into the file
 * and back.
 */
export const DRAWING_EXTENSIONS = [".aseprite", ".ase"];
export const DRAWING_MIME = "image/x-aseprite";

/** A work file's JSON; `lost` names what the drawing has that Pixel can't keep. */
export type OpenedSpriteFile = PixelProjectFile & { lost?: string[] };

const hex = ([r, g, b]: readonly number[]) =>
  `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** The FPS that gives exactly this time, if there is one. */
function fpsFor(duration: number): number | null {
  for (let fps = 1; fps <= 60; fps++) if (Math.round(1000 / fps) === duration) return fps;
  return null;
}

export function spriteFromDrawing(drawing: AsepriteLayers): Sprite {
  const { width, height, layers, frames, tags, grid } = drawing;
  // One time for every frame is the sprite's FPS, so new frames get it too.
  const [first] = frames;
  const fps = frames.every((f) => f.duration === first.duration) ? fpsFor(first.duration) : null;
  const sprite = Sprite.fromFrames(
    frames.map(({ duration, cels }) => {
      const doc = Sprite.emptyDocument(width, height);
      for (const [i, layer] of layers.entries()) {
        const cel = cels[i];
        doc.addLayer({
          id: `layer_${i + 1}`,
          name: layer.name,
          visible: layer.visible,
          locked: layer.locked,
          opacity: layer.opacity / 255,
          activate: false,
          data: cel ? new Uint32Array(cel.buffer, cel.byteOffset, width * height) : undefined,
        });
      }
      // The top layer that can be drawn on.
      const drawable = doc.layers.filter((l) => l.visible && !l.locked);
      doc.setActiveLayer((drawable.at(-1) ?? doc.layers.at(-1)!).id);
      return { doc, duration: fps === null ? Math.max(1, duration) : null };
    }),
    fps ?? DEFAULT_FPS
  );
  sprite.tags = tags;
  // A file made by a script may have a palette of nothing but black.
  const colors = [...new Set(drawing.palette.map(hex))];
  sprite.palette = colors.length > 1 ? colors : [...DEFAULT_PALETTE];
  sprite.drawing = {
    grid,
    palette: drawing.palette.map((color) => [...color]),
    shown: [...sprite.palette],
  };
  return sprite;
}

export function drawingFromSprite(sprite: Sprite): AsepriteLayers {
  const { drawing, palette } = sprite;
  // Repeated and see-through colours come back unless the palette was changed.
  const same = drawing && drawing.shown.join() === palette.join();
  return {
    width: sprite.width,
    height: sprite.height,
    layers: sprite.frames[0].doc.layers.map(({ name, visible, locked, opacity }) => ({
      name,
      visible,
      locked,
      opacity: Math.round(opacity * 255),
    })),
    frames: sprite.frames.map(({ doc }, i) => ({
      duration: sprite.frameDuration(i),
      cels: doc.layers.map(
        ({ data }) => new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength)
      ),
    })),
    tags: [...sprite.tags],
    palette: same
      ? drawing.palette
      : palette.map((color) => {
          const value = PixelUtils.hexToUint32(color);
          return [value & 255, (value >> 8) & 255, (value >> 16) & 255, 255];
        }),
    grid: drawing?.grid ?? [0, 0, 16, 16],
  };
}

const nameOf = (fileName: string) => fileName.replace(/\.[^.]+$/, "") || "untitled";

/** Reads a work file of either kind, by its content. */
export async function decodeSpriteFile(file: File): Promise<unknown> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isDrawing =
    (bytes[4] === 0xe0 && bytes[5] === 0xa5) ||
    DRAWING_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext));
  if (!isDrawing) return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  const { drawing, lost } = await readAsepriteLayers(bytes);
  const json = toProjectFile(spriteFromDrawing(drawing), nameOf(file.name));
  return lost.length ? { ...json, lost } : json;
}

/** Pixel's own files stay what they are; everything else becomes a drawing. */
export async function encodeSpriteFile(json: unknown, fileName: string): Promise<Blob | string> {
  const lower = fileName.toLowerCase();
  if ([PROJECT_EXTENSION, ...LEGACY_EXTENSIONS, ".json"].some((ext) => lower.endsWith(ext))) {
    return JSON.stringify(json);
  }
  const bytes = await writeAseprite(drawingFromSprite(fromProjectFile(json).sprite));
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: DRAWING_MIME });
}

export const lossesOf = (json: unknown): readonly string[] =>
  (json as OpenedSpriteFile | null)?.lost ?? [];
