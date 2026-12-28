import type { AtlasInput, RgbaImage } from "@gs2d/atlas";
import {
  assetPath,
  assetPlace,
  scaledFile,
  sheetScales,
  type GameManifest,
  type SpriteSheetAsset,
} from "@gs2d/contracts";
import { frameName, type ExportFile, type ExportRequest } from "../export";
import { detectAnimations, packOrder, type Animation } from "../model/animations";
import type { Pivot } from "../model/PackProject";
import type { PackSettings } from "../model/settings";

/** What Packer and packing without a window share. No DOM. */

export interface PixelSprite {
  name: string;
  image: RgbaImage;
  pivot?: Pivot;
}

/** The sprites in packing order, and the animations among them. */
export function packInputs(
  sprites: readonly PixelSprite[],
  settings: PackSettings
): { inputs: AtlasInput[]; animations: Animation[] } {
  const names = sprites.map((s) => s.name);
  const animations = settings.animations ? detectAnimations(names) : [];
  const byName = new Map(sprites.map((s) => [s.name, s]));
  const inputs = packOrder(names, animations).map((name) => {
    const { image, pivot } = byName.get(name)!;
    return { name: frameName(name), image, duration: 1000 / settings.fps, pivot };
  });
  return { inputs, animations };
}

export const packerWrites = (manifest: GameManifest, kind: "spritesheet" | "animation") =>
  assetPlace(manifest, kind)?.tools.includes("packer") ?? false;

/**
 * The settings of an export to a game: its own data format, and the sheets in
 * the resolutions its gs2d.json asks for. The pack's own scales are for
 * engine exports: how big sprites are drawn is the game's.
 */
export const gameRequest = (
  manifest: GameManifest,
  request: Omit<ExportRequest, "output" | "forGame">
): ExportRequest => ({
  ...request,
  settings: { ...request.settings, dataFormat: "gs2d", scales: sheetScales(manifest) },
  output: "files",
  forGame: true,
});

/** An export's files where the game's manifest places them. */
export function placeFiles(
  manifest: GameManifest,
  files: readonly ExportFile[]
): { path: string; data: Uint8Array }[] {
  const read = (bytes: Uint8Array) =>
    JSON.parse(new TextDecoder().decode(bytes)) as Pick<SpriteSheetAsset, "id" | "scale">;
  const { dir } = assetPlace(manifest, "spritesheet")!;
  return files.flatMap(({ name, bytes }) => {
    if (name.endsWith(".animation.json")) {
      return packerWrites(manifest, "animation")
        ? [{ path: assetPath(manifest, "animation", read(bytes).id)!, data: bytes }]
        : [];
    }
    if (name.endsWith(".sheet.json")) {
      const { id, scale = 1 } = read(bytes);
      const path = scaledFile(assetPath(manifest, "spritesheet", id)!, scale);
      return [{ path, data: bytes }];
    }
    return [{ path: dir ? `${dir}/${name}` : name, data: bytes }];
  });
}
