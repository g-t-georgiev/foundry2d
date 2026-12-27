import {
  assetPlace,
  readsLdtk,
  type GameManifest,
  type ManifestKind,
  type ToolName,
} from "@gs2d/contracts";
import type { Storage } from "@gs2d/core";
import type { FileHandleLike } from "./files";
import { currentGame, readManifest, rememberGame, type GameInfo } from "./games";

/*
 * A game's folder (roadmap 12.3): opened in the hub (File System Access
 * now, the desktop core from Phase 13), with its gs2d.json at the root.
 * Work files kept inside it export on save: the tool writes the
 * game-ready files where the manifest says.
 */

/** The subset of `FileSystemDirectoryHandle` we rely on. */
export interface DirectoryHandleLike {
  readonly kind: "directory";
  readonly name: string;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandleLike>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>;
  /** The path from this folder to `handle`, or `null` when it isn't inside. */
  resolve(handle: FileHandleLike | DirectoryHandleLike): Promise<string[] | null>;
  values(): AsyncIterable<FileHandleLike | DirectoryHandleLike>;
  queryPermission?(options: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(options: { mode: "read" | "readwrite" }): Promise<PermissionState>;
}

/** The current game, when it was opened as a folder. */
export interface GameFolder extends GameInfo {
  dir: DirectoryHandleLike;
}

/** A game-ready file to write, at a path relative to the game's folder. */
export interface GameFile {
  path: string;
  data: Blob | string | Uint8Array;
}

export const MANIFEST_NAME = "gs2d.json";

const TOOL_LABELS: Record<ToolName, string> = {
  pixel: "Pixel",
  packer: "Packer",
  levels: "Levels",
  sound: "Sound",
};

const isDirectory = (handle: unknown): handle is DirectoryHandleLike =>
  typeof handle === "object" &&
  handle !== null &&
  (handle as { kind?: unknown }).kind === "directory";

/** Asks for access when needed (needs a click or a key press for the prompt). */
export async function folderPermission(
  dir: DirectoryHandleLike,
  mode: "read" | "readwrite"
): Promise<boolean> {
  if (!dir.queryPermission || !dir.requestPermission) return true;
  if ((await dir.queryPermission({ mode })) === "granted") return true;
  return (await dir.requestPermission({ mode })) === "granted";
}

/** The folder of the game this window works for (see `currentGame`), or `null`. */
export async function currentGameFolder(storage: Storage): Promise<GameFolder | null> {
  const game = await currentGame(storage);
  return game && isDirectory(game.record.handle) ? { ...game, dir: game.record.handle } : null;
}

/**
 * Makes `dir` the current game, reading its gs2d.json. Returns `null` when
 * the folder has none (see `createManifest`).
 */
export async function openGameFolder(
  storage: Storage,
  dir: DirectoryHandleLike
): Promise<GameFolder | null> {
  let text: string;
  try {
    text = await (await (await dir.getFileHandle(MANIFEST_NAME)).getFile()).text();
  } catch (error) {
    if ((error as Error).name === "NotFoundError") return null;
    throw error;
  }
  const game = await rememberGame(storage, text, dir.name, dir);
  return { ...game, dir };
}

/** Writes a starter gs2d.json into a folder that has none, and opens it. */
export async function createManifest(
  storage: Storage,
  dir: DirectoryHandleLike,
  manifest: GameManifest
): Promise<GameFolder> {
  await writeGameFiles(dir, [
    { path: MANIFEST_NAME, data: `${JSON.stringify(manifest, null, 2)}\n` },
  ]);
  return (await openGameFolder(storage, dir))!;
}

/** The folder at a relative path ("a/b"), created when `create`. */
async function folderAt(
  dir: DirectoryHandleLike,
  path: string,
  create: boolean
): Promise<DirectoryHandleLike> {
  let folder = dir;
  for (const part of path.split(/[\\/]/).filter(Boolean)) {
    folder = await folder.getDirectoryHandle(part, { create });
  }
  return folder;
}

/** Writes files into the game's folder, creating folders on the way. */
export async function writeGameFiles(dir: DirectoryHandleLike, files: readonly GameFile[]) {
  for (const { path, data } of files) {
    const parts = path.split(/[\\/]/).filter(Boolean);
    const name = parts.pop();
    if (!name || parts.includes("..")) throw new Error(`${path} isn't a path inside the game.`);
    const folder = await folderAt(dir, parts.join("/"), true);
    const writable = await (await folder.getFileHandle(name, { create: true })).createWritable();
    await writable.write(
      data instanceof Uint8Array ? new Blob([data as Uint8Array<ArrayBuffer>]) : data
    );
    await writable.close();
  }
}

/** The game's work-file folder (created), to start "Save as" in; `null` without a game folder. */
export async function gameWorkFolder(storage: Storage): Promise<DirectoryHandleLike | null> {
  const game = await currentGameFolder(storage);
  if (!game?.manifest) return null;
  try {
    if (!(await folderPermission(game.dir, "readwrite"))) return null;
    return await folderAt(game.dir, game.manifest.workFiles ?? "", true);
  } catch {
    return null;
  }
}

/** The folder `handle` is in, when that is inside the current game's folder. */
export async function folderBeside(
  storage: Storage,
  handle: FileHandleLike
): Promise<DirectoryHandleLike | null> {
  const game = await currentGameFolder(storage);
  const path = await game?.dir.resolve(handle);
  return game && path?.length ? folderAt(game.dir, path.slice(0, -1).join("/"), false) : null;
}

/** A work file found in the game's folder, with its path there. */
export interface WorkFile {
  path: string;
  handle: FileHandleLike;
}

/**
 * The work files under the game's `workFiles` folder (the whole game when
 * it names none), a few folders deep, in path order. LDtk projects a game
 * reads directly are work files too, in its levels folder.
 */
export async function listWorkFiles(
  game: GameFolder,
  isWorkFile: (name: string) => boolean,
  depth = 3
): Promise<WorkFile[]> {
  const found = new Map<string, WorkFile>();
  const walk = async (folder: DirectoryHandleLike, prefix: string, level: number) => {
    for await (const entry of folder.values()) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === "file" && isWorkFile(entry.name)) found.set(path, { path, handle: entry });
      else if (entry.kind === "directory" && level < depth && !entry.name.startsWith(".")) {
        if (entry.name !== "node_modules") await walk(entry, path, level + 1);
      }
    }
  };
  const { manifest } = game;
  const bases = [manifest?.workFiles ?? ""];
  if (manifest && readsLdtk(manifest)) bases.push(assetPlace(manifest, "level")?.dir ?? "");
  for (const base of bases) {
    let start: DirectoryHandleLike;
    try {
      start = await folderAt(game.dir, base, false);
    } catch {
      continue; // not made yet
    }
    await walk(start, base.replace(/[\\/]+$/, ""), 0);
  }
  return [...found.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** The names of the folders in one of the game's; none when it isn't there yet. */
export async function foldersIn(dir: DirectoryHandleLike, path: string): Promise<string[]> {
  const names: string[] = [];
  try {
    for await (const entry of (await folderAt(dir, path, false)).values()) {
      if (entry.kind === "directory") names.push(entry.name);
    }
  } catch {
    return [];
  }
  return names.sort();
}

/**
 * The files of the game's asset folders, for checking it (`checkGame`): the
 * text of the JSON and LDtk ones, an empty text for the others.
 */
export async function readGameFiles({ dir, manifest }: GameFolder): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  files.set(MANIFEST_NAME, await (await (await dir.getFileHandle(MANIFEST_NAME)).getFile()).text());
  if (!manifest) return files;
  const kinds = Object.keys(manifest.assets) as ManifestKind[];
  const folders = new Set(kinds.map((kind) => assetPlace(manifest, kind)?.dir ?? ""));
  const sets = assetPlace(manifest, "sound")?.sets;
  if (sets !== undefined) {
    for (const set of await foldersIn(dir, sets)) folders.add(sets ? `${sets}/${set}` : set);
  }
  for (const base of folders) {
    let folder: DirectoryHandleLike;
    try {
      folder = await folderAt(dir, base, false);
    } catch {
      continue; // not made yet
    }
    for await (const entry of folder.values()) {
      if (entry.kind !== "file") continue;
      const read = /\.(json|ldtk)$/.test(entry.name);
      files.set(
        base ? `${base}/${entry.name}` : entry.name,
        read ? await (await entry.getFile()).text() : ""
      );
    }
  }
  return files;
}

/** A path for a kind's asset, joined from its place in the manifest. */
export function placePath(manifest: GameManifest, kind: ManifestKind, name: string): string | null {
  const place = assetPlace(manifest, kind);
  if (!place) return null;
  return place.dir ? `${place.dir}/${name}` : name;
}

/**
 * Export on save: when the saved work file is inside the current game's
 * folder, writes the game-ready files `build` gives for its manifest, and
 * says what it wrote. `null` when the file isn't part of a game.
 */
export async function exportOnSave(
  storage: Storage,
  handle: FileHandleLike | null,
  tool: ToolName,
  build: (manifest: GameManifest) => Promise<GameFile[]> | GameFile[]
): Promise<string | null> {
  if (!handle) return null;
  const game = await currentGameFolder(storage);
  if (!game || !(await game.dir.resolve(handle))) return null;
  return writeToGame(storage, game, tool, build);
}

/**
 * Send to game (roadmap 12.4): writes the open work's game-ready files into
 * the current game's folder now, wherever the work file is.
 */
export async function sendToGame(
  storage: Storage,
  tool: ToolName,
  build: (manifest: GameManifest) => Promise<GameFile[]> | GameFile[]
): Promise<string> {
  const game = await currentGameFolder(storage);
  if (!game) return "Open the tool from your game's window in the studio first.";
  return writeToGame(storage, game, tool, build);
}

async function writeToGame(
  storage: Storage,
  game: GameFolder,
  tool: ToolName,
  build: (manifest: GameManifest) => Promise<GameFile[]> | GameFile[]
): Promise<string> {
  // Read again: the manifest may have changed since the hub opened it.
  const fresh = await openGameFolder(storage, game.dir).catch(() => null);
  const { manifest, errors } = fresh ?? readManifest(game.record.manifest);
  if (!manifest)
    return `Not exported to ${game.record.name}: its gs2d.json has problems (${errors[0]})`;
  if (!(await folderPermission(game.dir, "readwrite"))) {
    return `Not exported to ${game.record.name}: no permission to write its folder`;
  }
  const files = await build(manifest);
  if (!files.length) return `${manifest.game} takes nothing from ${TOOL_LABELS[tool]}`;
  await writeGameFiles(game.dir, files);
  const shown = files.filter((f) => f.path.endsWith(".json")).map((f) => f.path);
  return `Exported to ${manifest.game}: ${(shown.length ? shown : files.map((f) => f.path)).join(", ")}`;
}
