import { openStorage, type RecoveryStore, type Storage } from "@gs2d/core";
import { isNative, isNativeFolder, type NativeFolder } from "./native";
import { TOOL_FILES, type ToolId } from "./tools";

/*
 * On the desktop a game's unsaved work is kept in the game (roadmap 13.3),
 * in its hidden `.gs2d/recovery/`, one file per tool. Everything else, and
 * everything in a browser, stays in browser storage.
 */

export const STUDIO_FOLDER = ".gs2d";

/** The studio's storage: what every app opens. */
export async function openStudioStorage(): Promise<Storage> {
  const storage = await openStorage();
  return isNative() ? withGameFolders(storage) : storage;
}

const isGone = (error: unknown) => (error as Error | null)?.name === "NotFoundError";

/** `pixel:game:<id>`: a tool's unsaved work for a game. Other keys aren't a game's. */
function gameKey(key: string): { tool: ToolId; game: string } | null {
  const [tool, kind, ...id] = key.split(":");
  if (kind !== "game" || !Object.hasOwn(TOOL_FILES, tool)) return null;
  return { tool: tool as ToolId, game: id.join(":") };
}

async function recoveryFolder(game: NativeFolder, create: boolean): Promise<NativeFolder> {
  const studio = await game.getDirectoryHandle(STUDIO_FOLDER, { create });
  if (create) {
    // Its own ignore file, so the game's stays as it is.
    try {
      await studio.getFileHandle(".gitignore");
    } catch (error) {
      if (!isGone(error)) throw error;
      await write(studio, ".gitignore", "*\n");
    }
  }
  return studio.getDirectoryHandle("recovery", { create });
}

async function write(folder: NativeFolder, name: string, data: Blob | string): Promise<void> {
  const writable = await (await folder.getFileHandle(name, { create: true })).createWritable();
  await writable.write(data);
  await writable.close();
}

/** `storage`, with the unsaved work of games opened as folders kept in those folders. */
export function withGameFolders(storage: Storage): Storage {
  const inBrowser = storage.recovery;

  const folderOf = async (game: string): Promise<NativeFolder | null> => {
    const handle = (await storage.games.list()).find((g) => g.id === game)?.handle;
    return isNativeFolder(handle) ? handle : null;
  };

  const place = async (key: string) => {
    const parts = gameKey(key);
    const folder = parts && (await folderOf(parts.game));
    return folder && { folder, file: `${parts.tool}.json` };
  };

  /** The tools with work in a game's folder; throws when the folder can't be read. */
  const inFolder = async (game: NativeFolder): Promise<string[]> => {
    const tools: string[] = [];
    try {
      for await (const entry of (await recoveryFolder(game, false)).values()) {
        if (entry.kind === "file" && entry.name.endsWith(".json")) {
          tools.push(entry.name.slice(0, -".json".length));
        }
      }
    } catch (error) {
      if (!isGone(error)) throw error;
      // No work yet; but a game's folder that is gone may have some.
      for await (const _ of game.values()) break;
    }
    return tools.filter((tool) => Object.hasOwn(TOOL_FILES, tool));
  };

  const recovery: RecoveryStore = {
    async saveRecovery(key, data) {
      const at = await place(key);
      if (!at) return inBrowser.saveRecovery(key, data);
      try {
        const folder = await recoveryFolder(at.folder, true);
        await write(folder, at.file, new Blob([data as Uint8Array<ArrayBuffer>]));
      } catch (error) {
        // A folder that can't be written: the work is still kept.
        console.warn("Unsaved work is kept in the app instead of the game's folder", error);
        return inBrowser.saveRecovery(key, data);
      }
      await inBrowser.clearRecovery(key);
    },
    async loadRecovery(key) {
      // Work in the browser storage is newer: writing the folder failed then,
      // or it is from before there was one.
      const kept = await inBrowser.loadRecovery(key);
      const at = kept ? null : await place(key);
      if (!at) return kept;
      try {
        const folder = await recoveryFolder(at.folder, false);
        const file = await (await folder.getFileHandle(at.file)).getFile();
        return new Uint8Array(await file.arrayBuffer());
      } catch (error) {
        if (isGone(error)) return null;
        throw error;
      }
    },
    async clearRecovery(key) {
      await inBrowser.clearRecovery(key);
      const at = await place(key);
      if (!at) return;
      try {
        await (await recoveryFolder(at.folder, false)).removeEntry(at.file);
      } catch (error) {
        if (!isGone(error)) throw error;
      }
    },
    async listRecovery() {
      const keys = new Set(await inBrowser.listRecovery());
      for (const { id, handle } of await storage.games.list()) {
        if (!isNativeFolder(handle)) continue;
        // A game that isn't there any more has nothing to show.
        const tools = await inFolder(handle).catch(() => []);
        for (const tool of tools) keys.add(`${tool}:game:${id}`);
      }
      return [...keys];
    },
  };

  return {
    kind: storage.kind,
    projects: storage.projects,
    recentFiles: storage.recentFiles,
    games: storage.games,
    recovery,
    assets: {
      put: (bytes, type) => storage.assets.put(bytes, type),
      get: (hash) => storage.assets.get(hash),
      has: (hash) => storage.assets.has(hash),
      delete: (hash) => storage.assets.delete(hash),
      /** Removes nothing while a game's folder can't be read: its work may use any image. */
      async prune(keep) {
        for (const { handle } of await storage.games.list()) {
          if (!isNativeFolder(handle)) continue;
          try {
            await inFolder(handle);
          } catch {
            return 0;
          }
        }
        return storage.assets.prune(keep);
      },
    },
  };
}
