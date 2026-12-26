import type { SpriteTag } from "./Sprite";

/** How a tag plays, by Aseprite's numbers. */
export const TAG_DIRECTIONS = [
  { id: 0, label: "Forward" },
  { id: 1, label: "Backward" },
  { id: 2, label: "There and back" },
  { id: 3, label: "There and back, from the end" },
] as const;

/** Colours for new tags, easy to tell apart. */
const COLORS: readonly SpriteTag["color"][] = [
  [59, 130, 246],
  [34, 197, 94],
  [245, 158, 11],
  [239, 68, 68],
  [168, 85, 247],
  [20, 184, 166],
];

/** A tag to start from: the current frame, up to where the next tag begins. */
export function newTag(tags: readonly SpriteTag[], frame: number, frames: number): SpriteTag {
  const tagged = tags.some((t) => frame >= t.from && frame <= t.to);
  const next = Math.min(frames, ...tags.map((t) => t.from).filter((from) => from > frame));
  return {
    name: "",
    from: frame,
    to: tagged ? frame : next - 1,
    direction: 0,
    repeat: 0,
    color: COLORS[tags.length % COLORS.length],
  };
}

/** The smallest tag a frame is in: the clip being worked on. */
export function tagAt(tags: readonly SpriteTag[], frame: number): SpriteTag | null {
  let best: SpriteTag | null = null;
  for (const tag of tags) {
    if (frame < tag.from || frame > tag.to) continue;
    if (!best || tag.to - tag.from < best.to - best.from) best = tag;
  }
  return best;
}

/** The frames of one round of a tag, in the order they play. */
export function tagFrames({ from, to, direction }: SpriteTag): number[] {
  const frames = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  if (direction === 1 || direction === 3) frames.reverse();
  // The two ends show once per round.
  return direction >= 2 ? [...frames, ...frames.slice(1, -1).reverse()] : frames;
}

/** Rows for tags drawn over their frames, so that none covers another. */
export function tagRows(tags: readonly SpriteTag[]): number[] {
  const rows: SpriteTag[][] = [];
  return tags.map((tag) => {
    let row = rows.findIndex((others) => others.every((o) => tag.to < o.from || tag.from > o.to));
    if (row === -1) row = rows.push([]) - 1;
    rows[row].push(tag);
    return row;
  });
}
