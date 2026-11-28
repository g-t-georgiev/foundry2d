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

/**
 * The game the studio works for (roadmap 12.2): the last `gs2d.json`
 * opened in the hub, shared by every tool through the browser storage. A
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

/** The current game: the one opened last, or `null`. */
export async function currentGame(storage: Storage): Promise<GameInfo | null> {
  const [latest] = await storage.games.list();
  return latest ? info(latest) : null;
}

/**
 * Keeps a `gs2d.json` as the current game, even a broken one (so its
 * errors can be shown). Opening the same game again replaces it.
 */
export async function rememberGame(
  storage: Storage,
  text: string,
  fileName: string,
  handle: unknown = null
): Promise<GameInfo> {
  const { manifest } = readManifest(text);
  let name = manifest?.game;
  if (!name) {
    try {
      const raw = JSON.parse(text) as { game?: unknown };
      if (typeof raw.game === "string" && raw.game.trim()) name = raw.game;
    } catch {
      // Named after the file below.
    }
  }
  name ??= fileName;
  const record: GameRecord = {
    id: name.trim().toLowerCase(),
    name,
    manifest: text,
    handle,
    openedAt: Date.now(),
  };
  await storage.games.put(record);
  return info(record);
}

/** Forgets a game; the one opened before it becomes current. */
export async function forgetGame(storage: Storage, id: string): Promise<void> {
  await storage.games.delete(id);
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
    workFiles: "art",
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
