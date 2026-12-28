import {
  encodePng,
  encodeWebp,
  premultiply,
  scaleSheet,
  sheetData,
  type AtlasSheet,
  type RgbaImage,
} from "@gs2d/atlas";
import { createZip } from "@gs2d/core";
import type { AnimationAsset, SpriteSheetAsset } from "@gs2d/contracts";
import {
  contractAnimation,
  contractSpriteSheet,
  sheetDataFiles,
  sheetFormat,
  type SheetDataFile,
} from "@gs2d/formats";
import { frameTags, type Animation } from "./model/animations";
import { MAX_SHEET_SIDE, type PackSettings } from "./model/settings";

/** The frame key of a sprite in the data files, and back. */
export const frameName = (sprite: string) => `${sprite}.png`;
export const spriteOfFrame = (frame: string) => frame.replace(/\.png$/, "");

/** One sheet's files: the image and its data files (none for "none"). */
export interface SheetFiles {
  image: RgbaImage;
  imageName: string;
  data: SheetDataFile[];
}

/** A file name without characters file systems or engines trip over. */
export const safeName = (name: string) => name.trim().replace(/[^A-Za-z0-9_-]+/g, "_") || "sprites";

/**
 * File names and data for every sheet and scale: `name.png`, `name-0.png`…
 * for several sheets, and `name@2x.png` next to `name.png` for several scales.
 * One at a time, as big scales take a lot of memory. For a game the scales of
 * a sheet are one asset: they share its id and its animations.
 */
export function* sheetFiles(
  name: string,
  sheets: readonly AtlasSheet[],
  settings: PackSettings,
  animations: readonly Animation[] = [],
  forGame = false
): Generator<SheetFiles> {
  const format = settings.dataFormat === "none" ? null : sheetFormat(settings.dataFormat);
  for (const scale of settings.scales) {
    for (const [i, original] of sheets.entries()) {
      const { width, height } = original.image;
      if (Math.max(width, height) * scale > MAX_SHEET_SIDE * 2) {
        throw new Error(`The ${scale}× sheet would be too big; use a smaller maximum size.`);
      }
      const sheet = scaleSheet(original, scale);
      const number = sheets.length > 1 ? `-${i}` : "";
      const suffix = settings.scales.length > 1 && scale > 1 ? `@${scale}x` : "";
      const id = `${safeName(name)}${number}`;
      const base = `${id}${suffix}`;
      const imageName = `${base}.${settings.imageFormat}`;
      const tags = frameTags(
        sheet.frames.map((f) => spriteOfFrame(f.filename)),
        animations
      );
      yield {
        image: sheet.image,
        imageName,
        data: format
          ? sheetDataFiles(format, base, sheetData(sheet), {
              image: imageName,
              scale,
              frameTags: forGame && scale > 1 ? [] : tags,
              ...(forGame && { id }),
            })
          : [],
      };
    }
  }
}

/**
 * The Game Studio 2D contracts an export writes, at scale 1 (the other
 * scales only differ in sizes), to check against the current game.
 */
export function contractAssets(
  name: string,
  sheets: readonly AtlasSheet[],
  animations: readonly Animation[] = []
): (SpriteSheetAsset | AnimationAsset)[] {
  return sheets.flatMap((sheet, i) => {
    const image = `${safeName(name)}${sheets.length > 1 ? `-${i}` : ""}.png`;
    const tags = frameTags(
      sheet.frames.map((f) => spriteOfFrame(f.filename)),
      animations
    );
    const data = sheetData(sheet);
    const options = { image, scale: 1, frameTags: tags };
    const animation = contractAnimation(data, options);
    return animation
      ? [contractSpriteSheet(data, options), animation]
      : [contractSpriteSheet(data, options)];
  });
}

/** One file to download. */
export interface ExportFile {
  name: string;
  mime: string;
  bytes: Uint8Array;
}

/** What an export needs; plain data, so it can be sent to a worker. */
export interface ExportRequest {
  name: string;
  sheets: readonly AtlasSheet[];
  settings: PackSettings;
  animations: readonly Animation[];
  output: "zip" | "files";
  /** For a game: see `sheetFiles`. */
  forGame?: boolean;
}

/** The files of an export: one ZIP, or every sheet and its data. */
export async function exportFiles(request: ExportRequest): Promise<ExportFile[]> {
  const { name, settings } = request;
  const files: ExportFile[] = [];
  const { sheets, animations, forGame } = request;
  for (const f of sheetFiles(name, sheets, settings, animations, forGame)) {
    const image = settings.premultiply ? premultiply(f.image) : f.image;
    const bytes = await (settings.imageFormat === "png" ? encodePng(image) : encodeWebp(image));
    files.push({ name: f.imageName, mime: `image/${settings.imageFormat}`, bytes });
    for (const { name, mime, text } of f.data) {
      files.push({ name, mime, bytes: new TextEncoder().encode(text) });
    }
  }
  if (request.output === "files") return files;
  const entries = files.map((f) => ({ name: f.name, data: f.bytes }));
  return [{ name: `${safeName(name)}.zip`, mime: "application/zip", bytes: createZip(entries) }];
}
