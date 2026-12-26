/**
 * Game Studio 2D's assets on a plain canvas (roadmap 13.5): draws a sheet's
 * sprites by name, and says which sprite a clip shows.
 */
import {
  clipsOfSheet,
  spriteAt,
  type AnimationAsset,
  type PlayClip,
  type SpriteSheetAsset,
} from "@gs2d/contracts";

export interface DrawOptions {
  /** Canvas pixels per pixel of the art. Default 1. */
  scale?: number;
  /** Mirrored left to right around its pivot. */
  flipX?: boolean;
  /** Turned clockwise around its pivot, in radians. */
  rotation?: number;
}

export class CanvasSheet {
  private asset!: SpriteSheetAsset;
  private image!: CanvasImageSource;
  private clips!: Map<string, PlayClip>;

  constructor(asset: SpriteSheetAsset, image: CanvasImageSource, animation?: AnimationAsset) {
    this.replace(asset, image, animation);
  }

  /** Takes a new version of the files; what is drawn next shows it. */
  replace(asset: SpriteSheetAsset, image: CanvasImageSource, animation?: AnimationAsset): void {
    this.asset = asset;
    this.image = image;
    this.clips = clipsOfSheet(asset, animation);
  }

  has(clip: string): boolean {
    return this.clips.has(clip);
  }

  /** The sprite a clip (or a sprite's own name) shows `ms` after it started. */
  spriteAt(clip: string, ms: number): string | null {
    const found = this.clips.get(clip);
    return found ? spriteAt(found, ms) : null;
  }

  /** Draws a sprite with its pivot at (x, y). `false` when the sheet hasn't got it. */
  draw(
    ctx: CanvasRenderingContext2D,
    sprite: string,
    x: number,
    y: number,
    { scale = 1, flipX = false, rotation = 0 }: DrawOptions = {}
  ): boolean {
    const f = this.asset.frames[sprite];
    if (!f) return false;
    const size = scale / (this.asset.scale ?? 1);
    const pivot = f.pivot ?? { x: 0.5, y: 0.5 };
    // Where the stored part is, from the pivot of the untrimmed sprite.
    const left = (f.source?.x ?? 0) - pivot.x * (f.source?.w ?? f.w);
    const top = (f.source?.y ?? 0) - pivot.y * (f.source?.h ?? f.h);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    ctx.scale(flipX ? -size : size, size);
    if (f.rotated) {
      // Stored turned clockwise, h wide and w tall: turned back.
      ctx.translate(left, top + f.h);
      ctx.rotate(-Math.PI / 2);
      ctx.drawImage(this.image, f.x, f.y, f.h, f.w, 0, 0, f.h, f.w);
    } else {
      ctx.drawImage(this.image, f.x, f.y, f.w, f.h, left, top, f.w, f.h);
    }
    ctx.restore();
    return true;
  }
}
