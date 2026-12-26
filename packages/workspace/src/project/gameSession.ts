import type { Storage } from "@gs2d/core";
import {
  GAME_PARAM,
  addressGameId,
  announceGameChange,
  currentGame,
  readManifest,
  type GameInfo,
} from "./games";

/*
 * Game sessions (roadmap 13.3), in the browser: one game is active at a
 * time (the one opened last in the hub, until it's closed), and a tab works
 * for the game its address names (`?game=<id>`). A tab writes into a game
 * only while its game is the active one. A tab without `?game=` is
 * detached and keeps its state exactly as before sessions existed.
 *
 * In the desktop app every window has its own active game (`currentGame`),
 * so a tab is linked, detached or unknown there, never inactive.
 */

/** `href` with `?game=<id>` set (or removed for `null`), keeping its other parameters. */
export function withGame(href: string, id: string | null): string {
  const url = new URL(href, "http://studio.invalid/");
  if (id) url.searchParams.set(GAME_PARAM, id);
  else url.searchParams.delete(GAME_PARAM);
  // Keep relative addresses relative.
  if (url.origin === "http://studio.invalid") return `${url.pathname}${url.search}${url.hash}`;
  return url.href;
}

/** What a tab is to the game session. */
export type TabGame =
  /** No `?game=`: the tab works on its own; `active` is the game it could join. */
  | { mode: "detached"; active: GameInfo | null }
  /** Its game is the active one: it may write into it. */
  | { mode: "linked"; game: GameInfo }
  /** Its game was opened in this browser but isn't the active one any more. */
  | { mode: "inactive"; id: string; name: string; active: GameInfo | null }
  /** Its address names a game this browser doesn't know. */
  | { mode: "unknown"; id: string; active: GameInfo | null };

/** The mode of a tab with this address. */
export async function tabGame(storage: Storage, search: string | null): Promise<TabGame> {
  const active = await currentGame(storage, search);
  const id = addressGameId(search);
  if (!id) return { mode: "detached", active };
  if (active?.record.id === id) return { mode: "linked", game: active };
  const record = (await storage.games.list()).find((g) => g.id === id);
  if (!record) return { mode: "unknown", id, active };
  return { mode: "inactive", id, name: record.name, active };
}

/** Makes a game opened before the active one again (it must still be in this browser). */
export async function activateGame(storage: Storage, id: string): Promise<GameInfo | null> {
  const record = (await storage.games.list()).find((g) => g.id === id);
  if (!record) return null;
  const next = { ...record, closed: false, openedAt: Date.now() };
  await storage.games.put(next);
  announceGameChange();
  return { record: next, ...readManifest(next.manifest) };
}

/** Ends the session: the game stays in the list, but no tab writes into it until it's opened again. */
export async function closeGame(storage: Storage, id: string): Promise<void> {
  const record = (await storage.games.list()).find((g) => g.id === id);
  if (!record) return;
  await storage.games.put({ ...record, closed: true });
  announceGameChange();
}
