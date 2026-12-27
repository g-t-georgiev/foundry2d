import type { SpriteTag } from "../../pixel/src/model/Sprite";

/*
 * What a drawing has that Piskel has no place for: tags, each frame's time,
 * hidden and locked layers, exact half-transparent colours. The studio keeps
 * it, and follows what Piskel does with the frames.
 */

export interface KeptFrame {
  /** The frame of the opened drawing it was, or `null` for one made since. */
  source: number | null;
  /** Its own time in ms; `null` is the sprite's. */
  duration: number | null;
}

export interface Kept {
  frames: readonly KeptFrame[];
  tags: readonly SpriteTag[];
}

/** A frame's picture on each layer has an id in Piskel, which moves with it. */
export type FrameIds = readonly (readonly number[])[];

/** The kept things after a step in Piskel, from the ids of its frames before and after. */
export function followFrames(kept: Kept, before: FrameIds, after: FrameIds): Kept {
  const was = new Map(before.flatMap((ids, i) => ids.map((id) => [id, i] as const)));
  const origins: (number | null)[] = after.map((ids) => {
    const known = ids.find((id) => was.has(id));
    return known === undefined ? null : was.get(known)!;
  });
  if (!origins.some((o) => o !== null)) {
    // Every picture is new (resized, or another sprite was imported): by position.
    if (after.length === before.length) return kept;
    for (const i of origins.keys()) origins[i] = i < before.length ? i : null;
  }

  let { tags } = kept;
  const staying = new Set(origins);
  for (let i = before.length - 1; i >= 0; i--) {
    if (!staying.has(i)) tags = withoutFrame(tags, i);
  }
  const frames: KeptFrame[] = [];
  for (const [i, origin] of origins.entries()) {
    if (origin === null) tags = withFrame(tags, i);
    // As in Aseprite, a new frame lasts as long as the one before it.
    const like = origin === null ? (frames.at(-1) ?? kept.frames[0]) : kept.frames[origin];
    frames.push(origin === null ? { source: null, duration: like?.duration ?? null } : like);
  }
  return { frames, tags };
}

/** Tags stay in place as frames come and go, as in Pixel and Aseprite. */
const withoutFrame = (tags: readonly SpriteTag[], index: number) =>
  tags
    .map((tag) => ({
      ...tag,
      from: tag.from > index ? tag.from - 1 : tag.from,
      to: tag.to >= index ? tag.to - 1 : tag.to,
    }))
    .filter((tag) => tag.to >= tag.from);

const withFrame = (tags: readonly SpriteTag[], index: number) =>
  tags.map((tag) => ({
    ...tag,
    from: tag.from >= index ? tag.from + 1 : tag.from,
    to: tag.to + 1 >= index ? tag.to + 1 : tag.to,
  }));

/**
 * Piskel's undo goes through images, which round the colours of
 * half-transparent pixels. Where that is all that differs, the drawing's own
 * pixel stays.
 */
export function exactPixels(now: Uint32Array, was: Uint32Array | undefined): Uint32Array {
  if (was?.length !== now.length) return now;
  return now.map((pixel, i) => (isRounded(pixel, was[i]) ? was[i] : pixel));
}

function isRounded(a: number, b: number): boolean {
  const alpha = a >>> 24;
  if (a === b || alpha !== b >>> 24 || alpha === 255) return false;
  return [0, 8, 16].every(
    (shift) => (Math.abs(((a >>> shift) & 255) - ((b >>> shift) & 255)) * alpha) / 255 <= 1
  );
}

/** The speed Piskel plays a drawing at: it has one for all frames, from 1 to 24. */
export function speedFor(durations: readonly number[]): number {
  const mean = durations.reduce((sum, d) => sum + d, 0) / durations.length;
  return Math.max(1, Math.min(24, Math.round(1000 / mean)));
}
