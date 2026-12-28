/**
 * Game Studio 2D's assets in PixiJS 8 (roadmap 13.5): a sheet's sprites as
 * textures and its clips as animated sprites, which follow the files as
 * they change.
 */
import {
  clipsOfSheet,
  engineSheet,
  type AnimationAsset,
  type PlayClip,
  type SpriteSheetAsset,
} from "@gs2d/contracts";
import { AnimatedSprite, Spritesheet, Texture, Ticker, type TextureSource } from "pixi.js";

export class PixiSheet {
  /** By sprite name. A new version of the files changes these textures, it doesn't replace them. */
  readonly textures = new Map<string, Texture>();
  private clips = new Map<string, PlayClip>();
  private readonly playing = new Map<AnimatedSprite, string>();
  /** The game gives the time itself, with `advance`. */
  private paced = false;

  /** `source` is the sheet's image; its `scaleMode` ("nearest" for pixel art) is the game's choice. */
  constructor(asset: SpriteSheetAsset, source: TextureSource, animation?: AnimationAsset) {
    this.replace(asset, source, animation);
  }

  /** An animated sprite playing a clip (or showing one sprite). */
  play(clip: string): AnimatedSprite {
    const sprite = new AnimatedSprite(this.frames(clip), !this.paced);
    this.playing.set(sprite, clip);
    sprite.once("destroyed", () => this.playing.delete(sprite));
    this.start(sprite, clip);
    return sprite;
  }

  /** Changes what an animated sprite of this sheet plays; nothing when it plays that already. */
  change(sprite: AnimatedSprite, clip: string): void {
    if (this.playing.get(sprite) === clip) return;
    sprite.textures = this.frames(clip);
    this.playing.set(sprite, clip);
    this.start(sprite, clip);
  }

  /**
   * Plays the sprites on by `ms`. From the first call on they follow this time
   * alone, not PixiJS's ticker, for a game that pauses or slows its time.
   */
  advance(ms: number): void {
    if (!this.paced) for (const sprite of this.playing.keys()) sprite.autoUpdate = false;
    this.paced = true;
    if (!ms) return;
    // PixiJS counts in frames of 60 a second.
    const deltaTime = ms * Ticker.targetFPMS;
    for (const sprite of this.playing.keys()) {
      if (sprite.playing) sprite.update({ deltaTime } as Ticker);
    }
  }

  /** Takes a new version of the files; sprites on the screen go on from the frame they show. */
  replace(asset: SpriteSheetAsset, source: TextureSource, animation?: AnimationAsset): void {
    const fresh = parse(asset, source);
    for (const [name, texture] of Object.entries(fresh)) {
      const old = this.textures.get(name);
      if (!old) {
        this.textures.set(name, texture);
        continue;
      }
      old.source = texture.source;
      old.frame.copyFrom(texture.frame);
      Object.assign(old, {
        orig: texture.orig,
        trim: texture.trim,
        rotate: texture.rotate,
        defaultAnchor: texture.defaultAnchor,
      });
      old.update();
      texture.destroy();
    }
    this.clips = clipsOfSheet(asset, animation);
    for (const [sprite, clip] of this.playing) {
      if (!this.clips.has(clip)) continue; // keeps its last look
      const { currentFrame, playing } = sprite;
      sprite.textures = this.frames(clip);
      sprite.loop = this.clips.get(clip)!.loop;
      const frame = Math.min(currentFrame, sprite.totalFrames - 1);
      if (playing) sprite.gotoAndPlay(frame);
      else sprite.gotoAndStop(frame);
    }
  }

  private start(sprite: AnimatedSprite, clip: string): void {
    sprite.loop = this.clips.get(clip)!.loop;
    sprite.updateAnchor = true;
    sprite.gotoAndPlay(0);
  }

  private frames(clip: string) {
    const found = this.clips.get(clip);
    if (!found) throw new Error(`The sheet has no clip or sprite called "${clip}".`);
    return found.frames.map(({ sprite, ms }) => ({
      texture: this.textures.get(sprite)!,
      time: ms,
    }));
  }
}

/** PixiJS's own reader makes the textures; it takes the sheet's scale from `meta.scale`. */
function parse(asset: SpriteSheetAsset, source: TextureSource): Record<string, Texture> {
  const { frames, meta } = engineSheet(asset);
  const texture = new Texture({ source });
  const data = { frames, meta: { ...meta, scale: String(meta.scale) } };
  return new Spritesheet({ texture, data }).parseSync();
}
