import type { Storage } from "@gs2d/core";
import { GAME_PARAM, addressGameId, announceGameChange, currentGame, type GameInfo } from "./games";

/*
 * Game sessions (roadmap 13.3): a window works for the game its address
 * names (`?game=<id>`), and writes into that one only. A window without
 * `?game=` is detached and keeps its state apart from every game's.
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

/** What a window is to the game sessions. */
export type WindowGame =
  /** No `?game=`: it works on its own. */
  | { mode: "detached" }
  /** It works for this game and may write into it. */
  | { mode: "linked"; game: GameInfo }
  /** Its address names a game the studio doesn't know (any more). */
  | { mode: "unknown"; id: string };

/** The mode of a window with this address. */
export async function windowGame(storage: Storage, search: string): Promise<WindowGame> {
  const id = addressGameId(search);
  if (!id) return { mode: "detached" };
  const game = await currentGame(storage, search);
  return game ? { mode: "linked", game } : { mode: "unknown", id };
}

/** Puts a game opened before at the top of the list again. */
export async function reopenGame(storage: Storage, id: string): Promise<void> {
  const record = (await storage.games.list()).find((g) => g.id === id);
  if (!record) return;
  await storage.games.put({ ...record, openedAt: Date.now() });
  announceGameChange();
}
