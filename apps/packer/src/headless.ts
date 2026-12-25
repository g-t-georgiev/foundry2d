import { buildAtlas, decodePng } from "@gs2d/atlas";
import { dataUrlToBytes } from "@gs2d/core";
import type { GameManifest } from "@gs2d/contracts";
import { exportFiles } from "./export";
import { drawingSprites, ownSprites } from "./io/drawings";
import { fromPackFile } from "./io/packFile";
import { cleanName, sortSprites } from "./model/PackProject";
import { atlasOptions } from "./model/settings";
import { gameRequest, packerWrites, packInputs, placeFiles, type PixelSprite } from "./pack/inputs";

/*
 * Packing without a window: from the command line and in a game's dev
 * server. No DOM, no files: the caller reads and writes them.
 */

export interface Drawing {
  /** Under the name of the pack's folder, as a live folder gives it: "art/player.aseprite". */
  path: string;
  bytes: Uint8Array;
}

export interface GamePack {
  /** What to write, relative to the game's folder. */
  files: { path: string; data: Uint8Array }[];
  sprites: number;
  notes: string[];
}

/** Whether a work file asks for the drawings beside it to be packed. */
export const packsDrawings = (json: unknown) => fromPackFile(json).settings.drawings;

/**
 * The sheets of a work file for a game, with the drawings read anew. Throws
 * when anything can't be read, so a half-saved drawing never takes its
 * clips out of the game.
 */
export async function packForGame(
  json: unknown,
  drawings: readonly Drawing[],
  manifest: GameManifest,
  fallbackName = ""
): Promise<GamePack> {
  if (!packerWrites(manifest, "spritesheet")) {
    throw new Error("gs2d.json gives Packer no place for sprite sheets.");
  }
  const { name, settings, images } = fromPackFile(json);
  const notes: string[] = [];
  const owners = new Map<string, string>();
  const sprites = new Map<string, PixelSprite>();
  const pivots = new Map(images.map((i) => [cleanName(i.name), i.pivot]));
  for (const { path, bytes } of drawings) {
    let read;
    try {
      read = await drawingSprites(bytes, path);
    } catch (error) {
      throw new Error(`${path}: ${(error as Error).message}`, { cause: error });
    }
    const own = ownSprites(read, path, owners);
    notes.push(...own.notes);
    for (const sprite of own.sprites) {
      const key = cleanName(sprite.name);
      const pivot = pivots.get(key);
      sprites.set(key, { name: key, image: sprite.image, ...(pivot && { pivot }) });
    }
  }
  for (const { name: raw, dataUrl, drawing, pivot } of images) {
    const key = cleanName(raw);
    // Sprites from drawings are read from the drawings, which may have lost some.
    if (drawing || sprites.has(key)) continue;
    const { type, bytes } = dataUrlToBytes(dataUrl);
    if (type !== "image/png") {
      throw new Error(`"${key}" isn't a PNG image; without Packer's window only PNG can be read.`);
    }
    try {
      sprites.set(key, { name: key, image: await decodePng(bytes), ...(pivot && { pivot }) });
    } catch (error) {
      throw new Error(`"${key}": ${(error as Error).message}`, { cause: error });
    }
  }
  if (sprites.size === 0) throw new Error("There are no drawings beside it and no sprites in it.");
  if (settings.imageFormat !== "png") {
    throw new Error("WebP sheets need Packer's window; choose PNG in the pack.");
  }
  const { inputs, animations } = packInputs(sortSprites([...sprites.values()]), settings);
  const { sheets } = buildAtlas(inputs, atlasOptions(settings));
  const request = gameRequest({ name: name || fallbackName, sheets, settings, animations });
  return {
    files: placeFiles(manifest, await exportFiles(request)),
    sprites: sprites.size,
    notes,
  };
}
