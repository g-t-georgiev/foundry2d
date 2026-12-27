/*
 * Where unsaved work is kept: `pixel:session` for a tool's detached work,
 * `pixel:game:<id>` for its work for a game. Work that was set aside for
 * something else has its own id after the tool: `pixel+<id>:session`.
 */

export interface RecoveryKey {
  /** The tool and, for work that was set aside, its id: `pixel` or `pixel+<id>`. */
  place: string;
  tool: string;
  /** The id of work that was set aside; `null` for what the tool opens with. */
  aside: string | null;
  /** The game it is for; `null` for detached work. */
  game: string | null;
}

/** The parts of a key, or `null` for one that isn't a tool's unsaved work. */
export function readRecoveryKey(key: string): RecoveryKey | null {
  const [place, kind, ...rest] = key.split(":");
  if (kind !== "session" && kind !== "game") return null;
  const { tool, aside } = readPlace(place);
  return { place, tool, aside, game: kind === "game" ? rest.join(":") : null };
}

export function readPlace(place: string): { tool: string; aside: string | null } {
  const plus = place.indexOf("+");
  return plus < 0
    ? { tool: place, aside: null }
    : { tool: place.slice(0, plus), aside: place.slice(plus + 1) };
}

/** The key of work set aside from `key`. */
export const asideKey = (key: string, id: string): string => key.replace(":", () => `+${id}:`);

const CHANNEL = "gs2d-unsaved";

/** Tells the studio's other windows that unsaved work appeared or went. */
export function tellUnsavedChanged(): void {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(null);
  channel.close();
}

/** Calls back when another window's unsaved work appeared or went. */
export function onUnsavedChanged(heard: () => void): void {
  if (typeof BroadcastChannel === "undefined") return;
  new BroadcastChannel(CHANNEL).addEventListener("message", heard);
}
