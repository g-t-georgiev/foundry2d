import { openDB, type IDBPDatabase } from "idb";
import { sha256Hex } from "./hash";
import { migrateLegacyDatabase } from "./legacy";
import type {
  GameRecord,
  Gs2dDBSchema,
  ProjectMeta,
  ProjectRecord,
  RecentFileRecord,
  Storage,
} from "./types";

export const GS2D_DB_NAME = "gs2d";
/**
 * v1: `recovery`
 * v2: `projects` (index `app`), `assets`, `recentFiles` (index `app`)
 * v3: `meta` (the database is called "gs2d" since Game Studio 2D; the old
 *     "foundry2d" one is copied into it once, see `legacy.ts`)
 * v4: `games` (the games' `gs2d.json`, roadmap 12.2)
 */
export const GS2D_DB_VERSION = 4;

let revive = (handle: unknown): unknown => handle;

/**
 * IndexedDB keeps the browser's own file handles whole, but only the fields
 * of the desktop app's (roadmap 13.2): `reviver` gives those their functions
 * back as records are read.
 */
export function setHandleReviver(reviver: (handle: unknown) => unknown): void {
  revive = reviver;
}

const withHandle = <T extends { handle: unknown }>(record: T): T => ({
  ...record,
  handle: revive(record.handle),
});

const withFiles = <T extends { file?: unknown; original?: unknown }>(record: T): T => ({
  ...record,
  ...(record.file === undefined ? {} : { file: revive(record.file) }),
  ...(record.original === undefined ? {} : { original: revive(record.original) }),
});

const metaOf = ({ data: _data, ...meta }: ProjectRecord): ProjectMeta => meta;

/** Creates or migrates the object stores, one step per version. */
function upgradeDatabase(db: IDBPDatabase<Gs2dDBSchema>, oldVersion: number): void {
  if (oldVersion < 1) db.createObjectStore("recovery");
  if (oldVersion < 2) {
    db.createObjectStore("projects", { keyPath: "id" }).createIndex("app", "app");
    db.createObjectStore("assets", { keyPath: "hash" });
    db.createObjectStore("recentFiles", { keyPath: "id" }).createIndex("app", "app");
  }
  if (oldVersion < 3) db.createObjectStore("meta");
  if (oldVersion < 4) db.createObjectStore("games", { keyPath: "id" });
}

/** `Storage` backed by one IndexedDB database. */
export class IndexedDBStorage implements Storage {
  readonly kind = "indexeddb" as const;
  private readonly db: Promise<IDBPDatabase<Gs2dDBSchema>>;

  constructor(name = GS2D_DB_NAME) {
    this.db = openDB<Gs2dDBSchema>(name, GS2D_DB_VERSION, { upgrade: upgradeDatabase }).then(
      async (db) => {
        // Brings over the work kept under the old name, once.
        if (name === GS2D_DB_NAME) await migrateLegacyDatabase(db);
        return db;
      }
    );
  }

  /** Resolves `true` if the database can be opened (fails in some private modes). */
  static async isAvailable(name = GS2D_DB_NAME): Promise<boolean> {
    if (typeof indexedDB === "undefined") return false;
    // Open the real database (creating or upgrading it), rather than a probe
    // database that would be left behind.
    try {
      const db = await openDB<Gs2dDBSchema>(name, GS2D_DB_VERSION, {
        upgrade: upgradeDatabase,
      });
      db.close();
      return true;
    } catch {
      return false;
    }
  }

  readonly recovery = {
    saveRecovery: async (key: string, data: Uint8Array) => {
      await (await this.db).put("recovery", data, key);
    },
    loadRecovery: async (key: string) => (await (await this.db).get("recovery", key)) ?? null,
    clearRecovery: async (key: string) => {
      await (await this.db).delete("recovery", key);
    },
    listRecovery: async () => (await this.db).getAllKeys("recovery"),
  };

  readonly projects = {
    list: async (app?: string) => {
      const db = await this.db;
      const records =
        app === undefined
          ? await db.getAll("projects")
          : await db.getAllFromIndex("projects", "app", app);
      return records.map((r) => withFiles(metaOf(r))).sort((a, b) => b.updatedAt - a.updatedAt);
    },
    get: async (id: string) => {
      const record = await (await this.db).get("projects", id);
      return record ? withFiles(record) : null;
    },
    put: async (record: ProjectRecord) => {
      await (await this.db).put("projects", record);
    },
    delete: async (id: string) => {
      await (await this.db).delete("projects", id);
    },
  };

  readonly assets = {
    put: async (bytes: Uint8Array, type: string) => {
      const hash = await sha256Hex(bytes);
      const db = await this.db;
      if ((await db.getKey("assets", hash)) === undefined) {
        await db.put("assets", { hash, type, bytes });
      }
      return hash;
    },
    get: async (hash: string) => (await (await this.db).get("assets", hash)) ?? null,
    has: async (hash: string) => (await (await this.db).getKey("assets", hash)) !== undefined,
    delete: async (hash: string) => {
      await (await this.db).delete("assets", hash);
    },
    prune: async (keep: Iterable<string>) => {
      const keepSet = new Set(keep);
      const db = await this.db;
      let removed = 0;
      for (const hash of await db.getAllKeys("assets")) {
        if (!keepSet.has(hash)) {
          await db.delete("assets", hash);
          removed++;
        }
      }
      return removed;
    },
  };

  readonly recentFiles = {
    list: async (app?: string) => {
      const db = await this.db;
      const records =
        app === undefined
          ? await db.getAll("recentFiles")
          : await db.getAllFromIndex("recentFiles", "app", app);
      return records.map(withHandle).sort((a, b) => b.openedAt - a.openedAt);
    },
    put: async (record: RecentFileRecord) => {
      await (await this.db).put("recentFiles", record);
    },
    delete: async (id: string) => {
      await (await this.db).delete("recentFiles", id);
    },
  };

  readonly games = {
    list: async () =>
      (await (await this.db).getAll("games"))
        .map(withHandle)
        .sort((a, b) => b.openedAt - a.openedAt),
    put: async (record: GameRecord) => {
      await (await this.db).put("games", record);
    },
    delete: async (id: string) => {
      await (await this.db).delete("games", id);
    },
  };
}

/**
 * Opens the editors' storage: IndexedDB when available, otherwise an
 * in-memory fallback (check `storage.kind` to warn the user).
 */
export async function openStorage(): Promise<Storage> {
  if (await IndexedDBStorage.isAvailable()) return new IndexedDBStorage();
  const { MemoryStorage } = await import("./MemoryStorage");
  return new MemoryStorage();
}

/** @deprecated Recovery-only driver; use `IndexedDBStorage#recovery`. */
export class IndexedDBStorageDriver {
  private readonly storage: IndexedDBStorage;

  constructor(name = GS2D_DB_NAME) {
    this.storage = new IndexedDBStorage(name);
  }

  saveRecovery(key: string, data: Uint8Array): Promise<void> {
    return this.storage.recovery.saveRecovery(key, data);
  }

  loadRecovery(key: string): Promise<Uint8Array | null> {
    return this.storage.recovery.loadRecovery(key);
  }

  clearRecovery(key: string): Promise<void> {
    return this.storage.recovery.clearRecovery(key);
  }

  listRecovery(): Promise<string[]> {
    return this.storage.recovery.listRecovery();
  }
}
