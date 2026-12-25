import type { AtlasInput, RgbaImage } from "@gs2d/atlas";
import { assetPath, assetPlace, type GameManifest } from "@gs2d/contracts";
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
 * The settings of an export to a game: its own data format, and one set of
 * sheets at 1×, since sprites are drawn at the game's size.
 */
export const gameRequest = (request: Omit<ExportRequest, "output">): ExportRequest => ({
  ...request,
  settings: { ...request.settings, dataFormat: "gs2d", scales: [1] },
  output: "files",
});

/** An export's files where the game's manifest places them. */
export function placeFiles(
  manifest: GameManifest,
  files: readonly ExportFile[]
): { path: string; data: Uint8Array }[] {
  const idOf = (bytes: Uint8Array) =>
    (JSON.parse(new TextDecoder().decode(bytes)) as { id: string }).id;
  const { dir } = assetPlace(manifest, "spritesheet")!;
  return files.flatMap(({ name, bytes }) => {
    if (name.endsWith(".animation.json")) {
      return packerWrites(manifest, "animation")
        ? [{ path: assetPath(manifest, "animation", idOf(bytes))!, data: bytes }]
        : [];
    }
    if (name.endsWith(".sheet.json")) {
      return [{ path: assetPath(manifest, "spritesheet", idOf(bytes))!, data: bytes }];
    }
    return [{ path: dir ? `${dir}/${name}` : name, data: bytes }];
  });
}
