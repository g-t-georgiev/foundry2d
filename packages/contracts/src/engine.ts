import type { AnimationAsset } from "./animation";
import { frameOfClip } from "./manifest";
import type { SpriteSheetAsset } from "./spritesheet";

/**
 * What the adapters for game engines share (roadmap 13.5): a sheet's clips
 * ready to play, and the sheet in the shape engines read. No DOM, no engine.
 */

/** A clip as it plays: its frames in order, there and back written out. */
export interface PlayClip {
  frames: { sprite: string; ms: number }[];
  /** Starts again after the last frame; otherwise it stays on it. */
  loop: boolean;
}

/** How long a frame shows when no animation file says so. */
export const DEFAULT_FRAME_MS = 100;

/**
 * Every clip of a sheet, by name: those of its animation file, the
 * numbered sprites that make one ("walk/0", "walk/1"…), and each sprite on
 * its own. The animation file wins over the names.
 */
export function clipsOfSheet(
  sheet: SpriteSheetAsset,
  animation?: AnimationAsset | null,
  frameMs = DEFAULT_FRAME_MS
): Map<string, PlayClip> {
  const clips = new Map<string, PlayClip>();
  const series = new Map<string, { sprite: string; n: number }[]>();
  for (const sprite of Object.keys(sheet.frames)) {
    clips.set(sprite, { frames: [{ sprite, ms: frameMs }], loop: true });
    const frame = frameOfClip(sprite);
    if (!frame) continue;
    const frames = series.get(frame.clip) ?? [];
    frames.push({ sprite, n: frame.number });
    series.set(frame.clip, frames);
  }
  for (const [name, frames] of series) {
    frames.sort((a, b) => a.n - b.n);
    clips.set(name, { frames: frames.map(({ sprite }) => ({ sprite, ms: frameMs })), loop: true });
  }
  const step = 1000 / (animation?.timing?.fpsBasis ?? 60);
  for (const [name, clip] of Object.entries(animation?.clips ?? {})) {
    const frames = clip.frames
      .filter(({ sprite }) => sprite in sheet.frames)
      .map(({ sprite, ms, frames }) => ({
        sprite,
        ms: ms ?? (frames === undefined ? frameMs : frames * step),
      }));
    if (!frames.length) continue;
    // There and back without showing either end twice.
    const back = clip.playback === "pingpong" ? frames.slice(1, -1).reverse() : [];
    clips.set(name, { frames: [...frames, ...back], loop: clip.playback !== "once" });
  }
  return clips;
}

/** The sprite a clip shows `ms` after it started. */
export function spriteAt(clip: PlayClip, ms: number): string {
  const total = clip.frames.reduce((sum, f) => sum + f.ms, 0);
  let left = clip.loop && total > 0 ? Math.max(0, ms) % total : Math.max(0, ms);
  for (const frame of clip.frames) {
    if (left < frame.ms) return frame.sprite;
    left -= frame.ms;
  }
  return clip.frames.at(-1)!.sprite;
}

/** A frame as TexturePacker's JSON (Hash) has it, which PixiJS and Phaser read. */
export interface EngineFrame {
  frame: { x: number; y: number; w: number; h: number };
  /** Stored turned 90° clockwise. */
  rotated: boolean;
  trimmed: boolean;
  spriteSourceSize: { x: number; y: number; w: number; h: number };
  sourceSize: { w: number; h: number };
  /** Phaser and PixiJS place a sprite by it. */
  anchor: { x: number; y: number };
}

export interface EngineSheet {
  frames: Record<string, EngineFrame>;
  meta: { scale: number; size: { w: number; h: number } };
}

export function engineSheet(sheet: SpriteSheetAsset): EngineSheet {
  const frames: Record<string, EngineFrame> = {};
  for (const [name, { x, y, w, h, rotated, source, pivot }] of Object.entries(sheet.frames)) {
    frames[name] = {
      frame: { x, y, w, h },
      rotated: rotated ?? false,
      trimmed: source !== undefined,
      spriteSourceSize: { x: source?.x ?? 0, y: source?.y ?? 0, w, h },
      sourceSize: { w: source?.w ?? w, h: source?.h ?? h },
      anchor: pivot ? { ...pivot } : { x: 0.5, y: 0.5 },
    };
  }
  return { frames, meta: { scale: sheet.scale ?? 1, size: { w: sheet.width, h: sheet.height } } };
}
