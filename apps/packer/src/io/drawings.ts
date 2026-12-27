import { flattenFrame, readPiskel, type RgbaImage } from "@gs2d/atlas";
import { readAseprite, type AsepriteDrawing, type AsepriteFrame } from "@gs2d/formats";

/** Drawings of Aseprite and Piskel as sprites; no DOM, so packing without a window reads them alike. */

const DRAWING = /\.(aseprite|ase|piskel)$/i;

export const isDrawingPath = (path: string) => DRAWING.test(path);

/** A drawing's frames as they look; `path` says whose it is. */
export async function readDrawing(bytes: Uint8Array, path: string): Promise<AsepriteDrawing> {
  if (!/\.piskel$/i.test(path)) return readAseprite(bytes);
  const { drawing } = await readPiskel(new TextDecoder().decode(bytes));
  const { width, height, tags } = drawing;
  const frames = drawing.frames.map(({ duration }, i) => ({
    duration,
    data: flattenFrame(drawing, i).data,
  }));
  return { width, height, frames, tags };
}

export interface DrawingSprites {
  sprites: { name: string; image: RgbaImage }[];
  /** What was left out, as text for a message. */
  notes: string[];
}

/**
 * A drawing's frames as sprites. Tags are clips: their frames are
 * `<tag>/0`, `<tag>/1`…, whatever the file is called. Without tags they are
 * named after the file's path, numbered when there are several. Times and
 * directions aren't kept: how a clip plays is the game's.
 */
export async function drawingSprites(bytes: Uint8Array, path: string): Promise<DrawingSprites> {
  const { width, height, frames, tags } = await readDrawing(bytes, path);
  const image = ({ data }: AsepriteFrame): RgbaImage => ({ width, height, data });
  if (tags.length === 0) {
    const base = path.replace(DRAWING, "");
    const name = (i: number) => (frames.length > 1 ? `${base}_${i}` : base);
    return { sprites: frames.map((f, i) => ({ name: name(i), image: image(f) })), notes: [] };
  }
  const notes: string[] = [];
  const clips = new Map<string, DrawingSprites["sprites"]>();
  const tagged = new Set<number>();
  for (const { name, from, to } of tags) {
    for (let i = from; i <= to; i++) tagged.add(i);
    if (clips.has(name)) notes.push(`${path} has two tags called "${name}"; the first is used`);
    else {
      const range = frames.slice(from, to + 1);
      clips.set(
        name,
        range.map((f, i) => ({ name: `${name}/${i}`, image: image(f) }))
      );
    }
  }
  const outside = frames.flatMap((_, i) => (tagged.has(i) ? [] : [i + 1]));
  if (outside.length) {
    const which = `frame${outside.length === 1 ? "" : "s"} ${outside.join(", ")}`;
    notes.push(`left out ${which} of ${path}, outside every tag`);
  }
  return { sprites: [...clips.values()].flat(), notes };
}

const clipOf = (sprite: string) => sprite.replace(/\/\d+$/, "");

/**
 * Leaves out the clips another drawing already gives, so two files never
 * overwrite each other in turns. `owners` (sprite name → drawing) is
 * extended with what this drawing gives.
 */
export function ownSprites(
  { sprites, notes }: DrawingSprites,
  path: string,
  owners: Map<string, string>
): DrawingSprites & { clash: boolean } {
  const taken = new Map<string, string>();
  for (const { name } of sprites) {
    const owner = owners.get(name);
    if (owner !== undefined && owner !== path) taken.set(clipOf(name), owner);
  }
  const own = sprites.filter(({ name }) => !taken.has(clipOf(name)));
  for (const { name } of own) owners.set(name, path);
  return {
    sprites: own,
    notes: [
      ...notes,
      ...[...taken].map(
        ([clip, owner]) => `"${clip}" is in ${owner} and ${path}; ${owner} is used`
      ),
    ],
    clash: taken.size > 0,
  };
}

/** What a drawing gives, for checking a game (`checkGame`): its sprite names, or why it can't be read. */
export async function drawingNames(
  bytes: Uint8Array,
  path: string
): Promise<{ sprites: string[] } | { error: string }> {
  try {
    return { sprites: (await drawingSprites(bytes, path)).sprites.map((s) => s.name) };
  } catch (error) {
    return { error: (error as Error).message };
  }
}
