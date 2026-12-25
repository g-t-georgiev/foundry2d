import type { DBSchema } from "idb";

/** Crash-recovery snapshots: one opaque byte blob per key. */
export interface RecoveryStore {
  saveRecovery(key: string, data: Uint8Array): Promise<void>;
  loadRecovery(key: string): Promise<Uint8Array | null>;
  clearRecovery(key: string): Promise<void>;
  /** Keys with a snapshot, from every app. */
  listRecovery(): Promise<string[]>;
}

/** @deprecated Use `RecoveryStore`. Kept for existing imports. */
export type StorageDriver = RecoveryStore;

/** Summary of a project saved in the local library (no payload). */
export interface ProjectMeta {
  id: string;
  /** Which editor owns the project, e.g. "pixel" or "level". */
  app: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** Small preview image as a data URL. */
  thumbnail?: string;
  /** The file this is the browser's copy of (a `FileSystemFileHandle`), if any. */
  file?: unknown;
  /** The file this was opened from as a copy only (a `FileSystemFileHandle`); never written. */
  original?: unknown;
  /** The game it was saved for (roadmap 13.3); unset for detached work. */
  game?: string;
}

/** A library project: metadata plus the app's JSON payload. */
export interface ProjectRecord extends ProjectMeta {
  data: unknown;
}

/** The local project library. */
export interface ProjectStore {
  /** Projects of one app (or all), most recently updated first. */
  list(app?: string): Promise<ProjectMeta[]>;
  get(id: string): Promise<ProjectRecord | null>;
  put(record: ProjectRecord): Promise<void>;
  delete(id: string): Promise<void>;
}

export interface AssetRecord {
  /** SHA-256 of the bytes, hex encoded. */
  hash: string;
  /** MIME type, e.g. "image/png". */
  type: string;
  bytes: Uint8Array;
}

/**
 * Content-addressed binary assets (tileset images, …). Identical bytes are
 * stored once, so many projects can share them.
 */
export interface AssetStore {
  /** Stores bytes and returns their hash (a no-op if already present). */
  put(bytes: Uint8Array, type: string): Promise<string>;
  get(hash: string): Promise<AssetRecord | null>;
  has(hash: string): Promise<boolean>;
  delete(hash: string): Promise<void>;
  /** Removes every asset whose hash is not in `keep`. Returns how many were removed. */
  prune(keep: Iterable<string>): Promise<number>;
}

/** A file opened or saved through the File System Access API. */
export interface RecentFileRecord {
  id: string;
  app: string;
  name: string;
  openedAt: number;
  /** A `FileSystemFileHandle`; IndexedDB can store it, memory storage keeps it as-is. */
  handle: unknown;
  /** The game it was used for (roadmap 13.3); unset for detached work. */
  game?: string;
}

export interface RecentFilesStore {
  list(app?: string): Promise<RecentFileRecord[]>;
  put(record: RecentFileRecord): Promise<void>;
  delete(id: string): Promise<void>;
}

/**
 * A game the studio works for (roadmap 12.2): its `gs2d.json`, kept as
 * text so a broken one can still be shown with its errors.
 */
export interface GameRecord {
  id: string;
  /** The game's name from the manifest, or the file's name when it has none. */
  name: string;
  /** The `gs2d.json` text. */
  manifest: string;
  /** Where it came from: a `FileSystemFileHandle` (a folder's handle from 12.3), or null. */
  handle: unknown;
  openedAt: number;
  /** Closed in the hub: kept in the list, but no longer the active game (roadmap 13.3). */
  closed?: boolean;
}

export interface GameStore {
  /** Most recently opened first; the first one not closed is the active game. */
  list(): Promise<GameRecord[]>;
  put(record: GameRecord): Promise<void>;
  delete(id: string): Promise<void>;
}

/** Everything the editors persist in the browser. */
export interface Storage {
  /** "indexeddb" or "memory" (data is lost on reload). */
  readonly kind: "indexeddb" | "memory";
  readonly recovery: RecoveryStore;
  readonly projects: ProjectStore;
  readonly assets: AssetStore;
  readonly recentFiles: RecentFilesStore;
  readonly games: GameStore;
}

export interface Gs2dDBSchema extends DBSchema {
  recovery: { key: string; value: Uint8Array };
  projects: { key: string; value: ProjectRecord; indexes: { app: string } };
  assets: { key: string; value: AssetRecord };
  recentFiles: { key: string; value: RecentFileRecord; indexes: { app: string } };
  games: { key: string; value: GameRecord };
  /** Bookkeeping, e.g. "migrated" once the old database was copied. */
  meta: { key: string; value: { from: string | null; at: number } };
}

/** @deprecated Use `Gs2dDBSchema` (the name before Game Studio 2D). */
export type FoundryDBSchema = Gs2dDBSchema;

/** @deprecated Use `Gs2dDBSchema`. */
export type RecoveryDBSchema = Pick<Gs2dDBSchema, "recovery">;
