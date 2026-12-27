import { reviveHandle } from "@gs2d/workspace";
import type { DirectoryLike } from "./liveFolder";

/*
 * The folders a pack watches, kept in the app with the state its files had
 * when the pack was saved. Not in the pack's file: they are places on this
 * computer. Desktop app only, as a browser asks for its folders each time.
 */

const KEY = "gs2d.packer.live";
/** Packs whose folders are kept, the last used ones. */
const MOST = 50;

/** A file as it was last read: its date and size, and the sprites it gave. */
export interface KeptFile {
  stamp: string;
  names: string[];
}

export interface KeptFolder {
  folder: { native: true; kind: "directory"; name: string; path: string };
  files: Record<string, KeptFile>;
}

type Packs = [pack: string, folders: KeptFolder[]][];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isFolder = (value: unknown): value is KeptFolder =>
  isRecord(value) &&
  isRecord(value.folder) &&
  typeof value.folder.path === "string" &&
  isRecord(value.files) &&
  Object.values(value.files).every(
    (f) => isRecord(f) && typeof f.stamp === "string" && Array.isArray(f.names)
  );

function read(): Packs {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(kept) ? (kept as Packs).filter((p) => Array.isArray(p?.[1])) : [];
  } catch {
    return [];
  }
}

export const keptFolders = (pack: string): KeptFolder[] =>
  (read().find(([p]) => p === pack)?.[1] ?? []).filter(isFolder);

export function keepFolders(pack: string, folders: readonly KeptFolder[]): void {
  const packs = read();
  const others = packs.filter(([p]) => p !== pack);
  if (!folders.length && others.length === packs.length) return;
  const next: Packs = folders.length ? [[pack, [...folders]], ...others] : others;
  try {
    localStorage.setItem(KEY, JSON.stringify(next.slice(0, MOST)));
  } catch (error) {
    console.warn("The live folders could not be kept", error);
  }
}

/** What is kept of a folder's place; `null` for a browser's. */
export function placeOf(handle: DirectoryLike): KeptFolder["folder"] | null {
  const { native, path, name } = handle as Partial<KeptFolder["folder"]>;
  return native && path && name ? { native, kind: "directory", name, path } : null;
}

export const folderAt = (kept: KeptFolder) => reviveHandle(kept.folder) as DirectoryLike;
