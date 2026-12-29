import {
  assetProblems,
  missingClips,
  validateManifest,
  type AnimationAsset,
  type GameManifest,
  type SpriteSheetAsset,
  type ToolName,
} from "@gs2d/contracts";
import type { GameRecord, Storage } from "@gs2d/core";
import { asideKey, readRecoveryKey } from "./recoveryKeys";

/**
 * A game the studio works for (roadmap 12.2): its `gs2d.json`, opened in the
 * hub and shared with every tool through the studio's storage. A
 * tool checks what it writes against it; 12.3 adds the game's folder.
 */
export interface GameInfo {
  record: GameRecord;
  /** The manifest, or `null` when it isn't valid JSON or fails validation. */
  manifest: GameManifest | null;
  /** Everything wrong with it (empty when valid). */
  errors: string[];
}

/** Reads a `gs2d.json` text: the manifest when valid, and every problem. */
export function readManifest(text: string): { manifest: GameManifest | null; errors: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    return { manifest: null, errors: [`It isn't valid JSON: ${(error as Error).message}`] };
  }
  const { valid, errors } = validateManifest(raw);
  return { manifest: valid ? (raw as GameManifest) : null, errors };
}

const info = (record: GameRecord): GameInfo => ({ record, ...readManifest(record.manifest) });

/** The address parameter that links a window to a game (roadmap 13.3). */
export const GAME_PARAM = "game";

/** The game id an address names, or `null` for a detached tab. */
export function addressGameId(search: string | null | undefined): string | null {
  if (!search) return null;
  return new URLSearchParams(search).get(GAME_PARAM)?.trim() || null;
}

/**
 * The game this window works for: the one its address names (`?game=<id>`),
 * or `null`. Several games are open at once, each in windows of its own.
 * Outside a page (tests, scripts) there is no address, and the game opened
 * last is used.
 */
export async function currentGame(
  storage: Storage,
  search: string | null | undefined = globalThis.location?.search
): Promise<GameInfo | null> {
  const games = await storage.games.list();
  const id = addressGameId(search);
  const game = search === undefined ? games[0] : games.find((g) => g.id === id);
  return game ? info(game) : null;
}

const GAME_CHANNEL = "gs2d-game";

/** Tells every open window that a game changed (opened, read again or forgotten). */
export function announceGameChange(): void {
  if (typeof BroadcastChannel === "undefined") return;
  const bus = new BroadcastChannel(GAME_CHANNEL);
  bus.postMessage("changed");
  bus.close();
}

/** Calls `listener` when another window changes a game. Returns a function that stops. */
export function onGameChange(listener: () => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => undefined;
  const bus = new BroadcastChannel(GAME_CHANNEL);
  bus.onmessage = () => listener();
  return () => bus.close();
}

/** Whether two stored handles are the same folder or file on disk. */
async function samePlace(a: unknown, b: unknown): Promise<boolean> {
  type Place = { kind?: string; path?: string; isSameEntry?(other: unknown): Promise<boolean> };
  const [one, other] = [a, b] as (Place | null | undefined)[];
  if (!one || !other || one.kind !== other.kind) return false;
  if (one === other) return true;
  if (one.path !== undefined || other.path !== undefined) return one.path === other.path;
  return (await one.isSameEntry?.(other).catch(() => false)) ?? false;
}

const nameId = (name: string) => name.trim().toLowerCase();

/** An id for a game with this name that no other game has. */
function freeId(name: string, games: readonly GameRecord[]): string {
  const base = nameId(name);
  let id = base;
  for (let n = 2; games.some((g) => g.id === id); n++) id = `${base}-${n}`;
  return id;
}

/** Gives the work of a game that was kept twice, under two names, to the one that stays. */
async function mergeGame(storage: Storage, from: string, to: string): Promise<void> {
  for (const { id, game } of await storage.projects.list()) {
    const project = game === from ? await storage.projects.get(id) : null;
    if (project) await storage.projects.put({ ...project, game: to });
  }
  for (const file of await storage.recentFiles.list()) {
    if (file.game === from) await storage.recentFiles.put({ ...file, game: to });
  }
  // Without its record, only unsaved work in the browser storage is found under its id. What
  // is in the folder is the other's already, and must not be cleared.
  await storage.games.delete(from);
  for (const key of await storage.recovery.listRecovery()) {
    const parts = readRecoveryKey(key);
    const data = parts?.game === from ? await storage.recovery.loadRecovery(key) : null;
    if (!parts || !data) continue;
    // Beside the other's own unsaved work, never over it.
    const aside = asideKey(`${parts.tool}:game:${to}`, crypto.randomUUID());
    await storage.recovery.saveRecovery(aside, data);
    await storage.recovery.clearRecovery(key);
  }
}

/**
 * Keeps a `gs2d.json` as the current game, even a broken one (so its
 * errors can be shown). Opening the same game again replaces it: the one at
 * the same place, whatever it is called now, or else the one with its name.
 * It keeps its id, which its windows and saved work go by.
 */
export async function rememberGame(
  storage: Storage,
  text: string,
  fileName: string,
  handle: unknown = null
): Promise<GameInfo> {
  const { manifest } = readManifest(text);
  const games = await storage.games.list();
  const here: GameRecord[] = [];
  for (const game of games) if (await samePlace(game.handle, handle)) here.push(game);
  const own = addressGameId(globalThis.location?.search);
  const known = here.find((g) => g.id === own) ?? here.at(0);

  let name = manifest?.game;
  if (!name) {
    try {
      const raw = JSON.parse(text) as { game?: unknown };
      if (typeof raw.game === "string" && raw.game.trim()) name = raw.game;
    } catch {
      // Named after the file below.
    }
  }
  name ??= known?.name ?? fileName;
  const same = known ?? games.find((g) => nameId(g.name) === nameId(name));
  const record: GameRecord = {
    id: same?.id ?? freeId(name, games),
    name,
    manifest: text,
    handle,
    openedAt: Date.now(),
  };
  await storage.games.put(record);
  for (const { id } of here) if (id !== record.id) await mergeGame(storage, id, record.id);
  announceGameChange();
  return info(record);
}

/** Forgets a game (nothing on disk changes). */
export async function forgetGame(storage: Storage, id: string): Promise<void> {
  await storage.games.delete(id);
  announceGameChange();
}

/** A starting `gs2d.json` for a game folder, with every kind the studio writes. */
export function starterManifest(game: string): GameManifest {
  return {
    version: 1,
    game,
    contracts: { spritesheet: 1, animation: 1, level: 1, sound: { version: 1, features: [] } },
    assets: {
      spritesheet: "assets/sprites",
      animation: "assets/sprites",
      level: "assets/levels",
      sound: "assets/sounds",
    },
    workFiles: "workFiles",
    requires: { animation: { clips: [] }, level: { grids: {}, entities: [] } },
  };
}

type ContractAsset = Parameters<typeof assetProblems>[1];

/**
 * What the current game says about an export in its contracts, as one
 * line for the status bar, or `null` when there's no (valid) current game
 * or nothing to say: what it won't take, and how many of the clips it
 * asks for the export gives.
 */
export async function gameExportNote(
  storage: Storage,
  assets: readonly ContractAsset[],
  tool: ToolName
): Promise<string | null> {
  const game = await currentGame(storage);
  const manifest = game?.manifest;
  if (!manifest) return null;
  const notes = [...new Set(assets.flatMap((a) => assetProblems(manifest, a, tool)))];
  // Clips come from sprite names or animation files; Levels' tile sheets give none.
  const asked = manifest.requires?.animation?.clips ?? [];
  const art = assets.filter(
    (a): a is AnimationAsset | SpriteSheetAsset =>
      a.kind === "animation" || a.kind === "spritesheet"
  );
  if (asked.length && art.length && tool !== "levels") {
    const given = asked.length - missingClips(manifest, art).length;
    notes.push(`It gives ${given} of the ${asked.length} clips ${manifest.game} asks for.`);
  }
  return notes.length ? notes.join(" ") : null;
}
