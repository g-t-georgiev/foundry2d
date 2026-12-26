import type { SpriteSheetAsset } from "@gs2d/contracts";

/** Pixels between the sprites laid out again. */
const GAP = 2;

/** A sprite to turn back: where it is on the sheet, and where it goes. */
export interface Turned {
  from: { x: number; y: number };
  to: { x: number; y: number };
  w: number;
  h: number;
}

/**
 * The sheet without turned sprites: they get places of their own, in rows
 * under the rest. `null` when it has none.
 *
 * Phaser reads `rotated` but doesn't turn the sprite back when it draws it
 * with WebGL (seen in 4.3.0).
 */
export function uprightLayout(
  asset: SpriteSheetAsset
): { asset: SpriteSheetAsset; turned: Turned[] } | null {
  const turned: Turned[] = [];
  const frames = { ...asset.frames };
  const places = new Map<string, Turned["to"]>();
  const width = Math.max(asset.width, ...Object.values(frames).map((f) => (f.rotated ? f.w : 0)));
  let x = 0;
  let y = asset.height + GAP;
  let rowHeight = 0;
  for (const [name, { rotated, ...f }] of Object.entries(asset.frames)) {
    if (!rotated) continue;
    // Identical sprites share one picture.
    const key = [f.x, f.y, f.w, f.h].join();
    let to = places.get(key);
    if (!to) {
      if (x > 0 && x + f.w > width) {
        x = 0;
        y += rowHeight + GAP;
        rowHeight = 0;
      }
      to = { x, y };
      places.set(key, to);
      turned.push({ from: { x: f.x, y: f.y }, to, w: f.w, h: f.h });
      x += f.w + GAP;
      rowHeight = Math.max(rowHeight, f.h);
    }
    frames[name] = { ...f, ...to };
  }
  if (!turned.length) return null;
  return { asset: { ...asset, width, height: y + rowHeight, frames }, turned };
}

/** The picture that goes with the layout. */
export function uprightImage(
  image: CanvasImageSource,
  { asset, turned }: { asset: SpriteSheetAsset; turned: Turned[] }
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = asset.width;
  canvas.height = asset.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  for (const { from, to, w, h } of turned) {
    ctx.save();
    ctx.translate(to.x, to.y + h);
    ctx.rotate(-Math.PI / 2);
    ctx.drawImage(image, from.x, from.y, h, w, 0, 0, h, w);
    ctx.restore();
  }
  return canvas;
}
