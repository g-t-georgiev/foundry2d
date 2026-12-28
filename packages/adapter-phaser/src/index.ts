/**
 * Game Studio 2D's assets in Phaser 4 (roadmap 13.5): a sheet as a texture
 * atlas with its clips as Phaser animations, which follow the files as they
 * change.
 */
import {
  clipsOfSheet,
  engineSheet,
  type AnimationAsset,
  type PlayClip,
  type SpriteSheetAsset,
} from "@gs2d/contracts";
import type { GameObjects, Scene } from "phaser";
import { uprightImage, uprightLayout } from "./upright";

export type SheetSource = HTMLImageElement | HTMLCanvasElement;

export class PhaserSheet {
  private asset!: SpriteSheetAsset;
  private clips = new Map<string, PlayClip>();
  private readonly playing = new Map<GameObjects.Sprite, string>();
  /** The game gives the time itself, with `advance`. */
  private paced = false;

  /** The texture and the animations go under `id`; two sheets need two ids. */
  constructor(
    private readonly scene: Scene,
    readonly id: string,
    asset: SpriteSheetAsset,
    image: SheetSource,
    animation?: AnimationAsset
  ) {
    this.load(asset, image, animation);
  }

  /** A clip's key among the game's animations. */
  key(clip: string): string {
    return `${this.id}:${clip}`;
  }

  /** Adds a sprite to the scene, playing a clip (or showing one sprite). */
  play(clip: string, x = 0, y = 0): GameObjects.Sprite {
    const sprite = this.scene.add.sprite(x, y, this.id, this.clip(clip).frames[0].sprite);
    this.fit(sprite);
    sprite.play(this.key(clip));
    if (this.paced) sprite.anims.timeScale = 0;
    this.playing.set(sprite, clip);
    sprite.once("destroy", () => this.playing.delete(sprite));
    return sprite;
  }

  /** Changes what a sprite of this sheet plays; nothing when it plays that already. */
  change(sprite: GameObjects.Sprite, clip: string): void {
    if (this.playing.get(sprite) === clip) return;
    this.clip(clip);
    this.playing.set(sprite, clip);
    sprite.play(this.key(clip));
  }

  /**
   * Plays the sprites on by `ms`. From the first call on they follow this time
   * alone, not the scene's, for a game that pauses or slows its time.
   */
  advance(ms: number): void {
    this.paced = true;
    for (const { anims } of this.playing.keys()) {
      anims.timeScale = 1;
      if (ms) anims.update(0, ms);
      anims.timeScale = 0; // the scene's own update plays nothing
    }
  }

  /** Takes a new version of the files; sprites on the screen go on from the frame they show. */
  replace(asset: SpriteSheetAsset, image: SheetSource, animation?: AnimationAsset): void {
    const shown = [...this.playing].map(([sprite, clip]) => ({
      sprite,
      clip,
      name: sprite.frame.name,
      // Phaser counts an animation's frames from 1.
      index: (sprite.anims.currentFrame?.index ?? 1) - 1,
      moving: sprite.anims.isPlaying,
    }));
    for (const { sprite } of shown) sprite.stop();
    for (const clip of this.clips.keys()) this.scene.anims.remove(this.key(clip));
    this.scene.textures.remove(this.id);
    this.load(asset, image, animation);
    for (const { sprite, clip, name, index, moving } of shown) {
      const frames = this.clips.get(clip)?.frames;
      const startFrame = frames ? Math.min(index, frames.length - 1) : 0;
      const first = Object.keys(asset.frames)[0];
      sprite.setTexture(
        this.id,
        frames?.[startFrame].sprite ?? (name in asset.frames ? name : first)
      );
      this.fit(sprite);
      if (frames && moving) sprite.play({ key: this.key(clip), startFrame });
    }
  }

  private load(asset: SpriteSheetAsset, image: SheetSource, animation?: AnimationAsset): void {
    this.asset = asset;
    this.clips = clipsOfSheet(asset, animation);
    const upright = uprightLayout(asset);
    // Phaser's types ask for an <img>; it takes a canvas as well.
    const picture = (upright ? uprightImage(image, upright) : image) as HTMLImageElement;
    this.scene.textures.addAtlasJSONHash(this.id, picture, engineSheet(upright?.asset ?? asset));
    for (const [name, { frames, loop }] of this.clips) {
      this.scene.anims.create({
        key: this.key(name),
        frames: frames.map(({ sprite, ms }) => ({ key: this.id, frame: sprite, duration: ms })),
        repeat: loop ? -1 : 0,
      });
    }
  }

  /** Phaser has no texture resolution: an @2x sheet's sprites are shown at half size. */
  private fit(sprite: GameObjects.Sprite): void {
    sprite.setScale(1 / (this.asset.scale ?? 1));
  }

  private clip(name: string): PlayClip {
    const clip = this.clips.get(name);
    if (!clip) throw new Error(`The sheet has no clip or sprite called "${name}".`);
    return clip;
  }
}
