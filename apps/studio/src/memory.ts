/*
 * How a game's window was left: the chosen file and its clip, the search, the
 * tab under the game, and whether the game showed. Kept for each game in this
 * studio; its tools and their work come back by themselves (roadmap 13.3).
 */

export interface Workbench {
  file?: string;
  clip?: string;
  search?: string;
  tab?: string;
  shown?: boolean;
}

type Place = Pick<globalThis.Storage, "getItem" | "setItem">;

const keyOf = (game: string) => `gs2d.workbench:${game}`;
const isText = (value: unknown): value is string => typeof value === "string";

/** How the game's window was left; what can't be read is left out. */
export function recall(game: string, place: Place = localStorage): Workbench {
  let kept: Record<string, unknown>;
  try {
    kept = (JSON.parse(place.getItem(keyOf(game)) ?? "null") ?? {}) as Record<string, unknown>;
  } catch {
    return {};
  }
  const { file, clip, search, tab, shown } = kept;
  return {
    ...(isText(file) ? { file } : {}),
    ...(isText(clip) ? { clip } : {}),
    ...(isText(search) ? { search } : {}),
    ...(isText(tab) ? { tab } : {}),
    ...(shown === true ? { shown } : {}),
  };
}

/** Keeps what changed in the game's window. */
export function remember(game: string, change: Workbench, place: Place = localStorage): void {
  try {
    place.setItem(keyOf(game), JSON.stringify({ ...recall(game, place), ...change }));
  } catch {
    // Without room for it the window opens as new.
  }
}
