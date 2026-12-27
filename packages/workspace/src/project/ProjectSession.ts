import type { ProjectMeta, ProjectRecord, RecentFileRecord, Storage } from "@gs2d/core";
import {
  downloadBlob,
  ensurePermission,
  isAbortError,
  pickFileToOpen,
  pickFileToSave,
  stripFileExtension,
  writeFileHandle,
  type FileHandleLike,
  type FileTypeSpec,
} from "./files";
import { gameWindows, isNative, type OpenWork } from "./native";
import { asideKey, tellUnsavedChanged } from "./recoveryKeys";

export interface ProjectSessionOptions {
  /** Editor id used to partition the library, e.g. "pixel" or "level". */
  app: string;
  storage: Storage;
  fileType: FileTypeSpec;
  /** Shown after the project name in the window title. */
  titleSuffix: string;
  /** The project as a self-contained file (what Save to file writes). */
  serialize(): unknown;
  /**
   * The bytes or text written to a file for `serialize()`'s result. Defaults
   * to JSON text; Levels can write a packaged ZIP instead, and Pixel an
   * Aseprite drawing. `fileName` tells which when a tool writes several types.
   */
  encodeFile?(json: unknown, fileName: string): Promise<Blob | string>;
  /** Reads a work file (`encodeFile`'s inverse). Defaults to parsing JSON. */
  decodeFile?(file: File): Promise<unknown>;
  /** Converts the file form for the library/recovery (e.g. moves images to the asset store). */
  toStored?(json: unknown): Promise<unknown>;
  /** Inverse of `toStored`. */
  fromStored?(json: unknown): Promise<unknown>;
  getName(): string;
  thumbnail?(): string | undefined;
  onChange?(state: SessionState): void;
  /**
   * The game this window works for (its `?game=`, roadmap 13.3): its crash
   * recovery, recent files and library entries are kept for that game.
   * Unset (detached), they are kept exactly as before game sessions.
   */
  game?: string | null;
  /** Where "Save as file" starts, e.g. the current game's work-file folder. */
  saveStartIn?(): Promise<unknown>;
  /** Debounce for crash-recovery writes, in ms (default 800). */
  recoveryDelay?: number;
}

export interface SessionState {
  /** Id in the local library, once saved there. */
  libraryId: string | null;
  /** Name of the bound file, if the project was opened from or saved to one. */
  fileName: string | null;
  /** Whether Save writes back to that file (File System Access API). */
  hasFileHandle: boolean;
  /** The file it was opened from as a copy only: Save never writes that one. */
  copyOf: string | null;
  dirty: boolean;
  storageKind: Storage["kind"];
}

export interface OpenedProject {
  json: unknown;
  /** File name without extension (for files) or the library name. */
  name: string;
  /** The date of the file it was read from, for `adoptFile`. */
  stamp?: string;
}

export interface RecoverySnapshot {
  libraryId: string | null;
  fileName: string | null;
  recentId: string | null;
  /** See `SessionState.copyOf`. */
  copyOf?: string | null;
  /** The bound file's date when the tool last read or wrote it. */
  fileStamp?: string | null;
  data: unknown;
}

/** A file's date, or `null` when it is gone or may not be read. */
async function stampOf(handle: FileHandleLike): Promise<string | null> {
  try {
    if (handle.stampNow) return await handle.stampNow();
    return String((await handle.getFile()).lastModified);
  } catch {
    return null;
  }
}

/** How much older than its library copy a file may look, in ms: file systems round times. */
const FILE_TIME_SLACK = 3000;

const newId = (): string =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/**
 * Where the open project lives and whether it has unsaved changes.
 *
 * - Save (Ctrl+S) always writes the local library, and also the bound file
 *   when one was opened or chosen with "Save as file".
 * - The library entry remembers that file, so opening the file again saves
 *   into the same entry instead of adding another one.
 * - "Save as file" asks for a location (Chromium) or downloads a copy.
 * - A file the tool can't keep all of is opened as a copy only
 *   (`adoptFile` with `copyOnly`): it is never written, even when the user
 *   picks it in "Save as file".
 * - Unsaved work is snapshotted to the recovery store and restored on reload.
 */
export class ProjectSession {
  private libraryId: string | null = null;
  private handle: FileHandleLike | null = null;
  private fileName: string | null = null;
  /** The file's date when it was last read or written here. */
  private fileStamp: string | null = null;
  private recentId: string | null = null;
  /** The file this is a copy of, never to be written; its name outlives the handle. */
  private original: FileHandleLike | null = null;
  private copyOf: string | null = null;
  /** What `openFromLibrary` read, for `adoptLibrary`. */
  private opened: { id: string; original: FileHandleLike | null } | null = null;
  private dirty = false;
  /** Set by `prepareToLeave`: the page is moving on with its work kept. */
  private leaving = false;
  private recoveryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped per snapshot and on clearing: a slow older snapshot must not land last. */
  private recoveryRun = 0;
  /** Whether the other windows know that there is unsaved work here. */
  private toldUnsaved = false;
  private readonly recoveryKey: string;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();

  constructor(private readonly options: ProjectSessionOptions) {
    // Detached work keeps the key it always had; a game's work has its own.
    this.recoveryKey = options.game
      ? `${options.app}:game:${options.game}`
      : `${options.app}:session`;
  }

  get state(): SessionState {
    return {
      libraryId: this.libraryId,
      fileName: this.fileName,
      hasFileHandle: this.handle !== null,
      copyOf: this.copyOf,
      dirty: this.dirty,
      storageKind: this.options.storage.kind,
    };
  }

  /** The file the project is bound to, if any. */
  get fileHandle(): FileHandleLike | null {
    return this.handle;
  }

  /**
   * The bound file's new date when another program changed it since
   * it was last read or written here; `null` when it is as it was, or gone.
   */
  async fileChange(): Promise<string | null> {
    const { handle } = this;
    if (!handle || this.fileStamp === null) return null;
    const now = await stampOf(handle);
    return this.handle === handle && now !== this.fileStamp ? now : null;
  }

  /** The game this window works for, or `null` when detached. */
  get game(): string | null {
    return this.options.game ?? null;
  }

  /** The tool's id in storage, e.g. "pixel". */
  get app(): string {
    return this.options.app;
  }

  get storage(): Storage {
    return this.options.storage;
  }

  // ------------------------------------------------------------------ identity

  /** Starts a fresh, unsaved project. */
  resetIdentity(): void {
    this.libraryId = null;
    this.handle = null;
    this.fileName = null;
    this.recentId = null;
    this.setOriginal(null);
    this.dirty = false;
    void this.clearRecovery();
    this.changed();
  }

  private setOriginal(handle: FileHandleLike | null, name = handle?.name ?? null): void {
    this.original = handle;
    this.copyOf = name;
  }

  /**
   * Unbinds the open project from its file and library entry, keeping its
   * contents (for "Save a copy": the next save creates a new entry). What was
   * opened as a copy only stays one.
   */
  detachForCopy(): void {
    this.libraryId = null;
    this.handle = null;
    this.fileName = null;
    this.recentId = null;
    this.changed();
  }

  markDirty(): void {
    // In the desktop app the page often stays: what it sent or opened got its own window.
    if (isNative()) this.leaving = false;
    if (!this.dirty) {
      this.dirty = true;
      this.changed();
    }
    this.scheduleRecovery();
  }

  /** Re-renders the title, e.g. after the project was renamed. */
  refresh(): void {
    this.changed();
  }

  // ------------------------------------------------------------------ saving

  /** Saves to the library and, when bound, to the file. */
  async save(): Promise<void> {
    const json = this.options.serialize();
    await this.saveToLibrary(json);
    if (this.handle) {
      if (!(await ensurePermission(this.handle, "readwrite"))) {
        throw new Error("Permission to write the file was denied.");
      }
      await writeFileHandle(this.handle, await this.encode(json, this.handle.name));
      this.fileStamp = await stampOf(this.handle);
      await this.touchRecent(this.handle);
    }
    this.dirty = false;
    await this.clearRecovery();
    this.changed();
  }

  /**
   * Saves to a file the user picks (and binds it), or downloads a copy where
   * the File System Access API is missing. Returns false if cancelled.
   */
  async saveAsFile(): Promise<boolean> {
    const json = this.options.serialize();
    const { original } = this;
    const kept = original && (await this.contentOf(original));
    const suggested = `${this.options.getName()}${this.copyOf === null ? "" : " copy"}${this.options.fileType.extensions[0] ?? ".json"}`;
    let handle: FileHandleLike | null;
    try {
      const startIn = await this.options.saveStartIn?.().catch(() => null);
      handle = await pickFileToSave(suggested, [this.options.fileType], startIn);
    } catch (error) {
      if (isAbortError(error)) return false;
      throw error;
    }
    if (handle && original && (await handle.isSameEntry?.(original))) {
      // The browser empties the file that is picked, so its content is put back.
      if (kept) await writeFileHandle(handle, kept);
      throw new Error(
        `${original.name} is the drawing you opened, so it was left as it was. Save the copy under another name.`
      );
    }
    const content = await this.encode(json, handle?.name ?? suggested);
    if (handle) {
      await writeFileHandle(handle, content);
      this.handle = handle;
      this.fileName = handle.name;
      this.fileStamp = await stampOf(handle);
      await this.touchRecent(handle);
    } else {
      const blob =
        typeof content === "string"
          ? new Blob([content], { type: this.options.fileType.mimeType })
          : content;
      downloadBlob(blob, suggested);
    }
    this.setOriginal(null);
    await this.saveToLibrary(json);
    this.dirty = false;
    await this.clearRecovery();
    this.changed();
    return true;
  }

  /** What a file holds now, read whole; `null` when it is gone. */
  private async contentOf(handle: FileHandleLike): Promise<Blob | null> {
    if (!(await ensurePermission(handle, "read"))) {
      throw new Error(`Allow reading ${handle.name} first, so it is safe while you save the copy.`);
    }
    try {
      return new Blob([await (await handle.getFile()).arrayBuffer()]);
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") return null;
      throw error;
    }
  }

  /** A work file's content (`encodeFile`, or JSON text). */
  private encode(json: unknown, fileName: string): Promise<Blob | string> {
    return this.options.encodeFile?.(json, fileName) ?? Promise.resolve(JSON.stringify(json));
  }

  /** Reads a work file (`decodeFile`, or JSON). */
  private async decode(file: File): Promise<unknown> {
    return this.options.decodeFile
      ? this.options.decodeFile(file)
      : (JSON.parse(await file.text()) as unknown);
  }

  private async saveToLibrary(json: unknown): Promise<void> {
    const { storage, app } = this.options;
    const now = Date.now();
    const id = this.libraryId ?? newId();
    const existing = this.libraryId ? await storage.projects.get(id) : null;
    const data = (await this.options.toStored?.(json)) ?? json;
    const record: ProjectRecord = {
      id,
      app,
      name: this.options.getName(),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      thumbnail: this.options.thumbnail?.(),
      data,
    };
    // Saved in a game's tab, the entry belongs to that game; otherwise it keeps its tag.
    const game = this.game ?? existing?.game;
    if (game) record.game = game;
    // Saved without its file, the entry goes its own way: the link is dropped.
    const links = {
      ...(this.handle ? { file: this.handle } : {}),
      ...(this.original ? { original: this.original } : {}),
    };
    try {
      await storage.projects.put({ ...record, ...links });
    } catch (error) {
      if (!Object.keys(links).length) throw error;
      await storage.projects.put(record); // handles can't be stored everywhere
    }
    this.libraryId = id;
  }

  /**
   * The library entry that is this file's copy. One that is newer than the
   * file holds work the file doesn't (the file couldn't be written, or an
   * older version was put back), so it is left alone.
   */
  private async libraryCopyOf(handle: FileHandleLike): Promise<string | null> {
    try {
      for (const { id, file, updatedAt } of await this.listLibrary()) {
        if (!file || !(await handle.isSameEntry?.(file as FileHandleLike))) continue;
        const { lastModified } = await handle.getFile();
        return updatedAt <= lastModified + FILE_TIME_SLACK ? id : null;
      }
    } catch (error) {
      console.warn("Could not look up the file's copy in the library", error);
    }
    return null;
  }

  // ------------------------------------------------------------------ opening

  /** Lets the user pick a file. Call `adoptFile` once it loaded successfully. */
  async pickFile(): Promise<(OpenedProject & { handle: FileHandleLike | null }) | null> {
    const picked = await pickFileToOpen([this.options.fileType, ANY_JSON]);
    if (!picked) return null;
    const json = await this.decode(picked.file);
    return {
      json,
      name: stripFileExtension(picked.file.name, this.options.fileType),
      handle: picked.handle,
      stamp: String(picked.file.lastModified),
    };
  }

  /** Reads a file the OS handed to the installed app (see `ProjectFiles.bindLaunchQueue`). */
  async readHandle(handle: FileHandleLike): Promise<OpenedProject & { handle: FileHandleLike }> {
    const file = await handle.getFile();
    const json = await this.decode(file);
    const name = stripFileExtension(file.name, this.options.fileType);
    return { json, name, handle, stamp: String(file.lastModified) };
  }

  /**
   * Binds a successfully opened file (its handle, if any) as the save target.
   * With `copyOnly` the file is remembered but never written.
   */
  async adoptFile(
    name: string,
    handle: FileHandleLike | null,
    { copyOnly = false, stamp }: { copyOnly?: boolean; stamp?: string } = {}
  ): Promise<void> {
    this.libraryId = null;
    this.handle = copyOnly ? null : handle;
    this.fileName = copyOnly ? null : (handle?.name ?? name);
    this.fileStamp = null;
    this.setOriginal(copyOnly ? handle : null, copyOnly ? (handle?.name ?? name) : null);
    this.recentId = null;
    this.dirty = false;
    if (handle && copyOnly) await this.touchRecent(handle);
    else if (handle) {
      const read = stamp ?? (await stampOf(handle));
      const id = await this.libraryCopyOf(handle);
      // Unless something else was opened meanwhile.
      if (this.handle === handle) {
        this.libraryId = id;
        this.fileStamp = read;
        await this.touchRecent(handle);
      }
    }
    await this.clearRecovery();
    this.changed();
  }

  async openFromLibrary(id: string): Promise<OpenedProject | null> {
    const record = await this.options.storage.projects.get(id);
    if (!record) return null;
    this.opened = { id, original: (record.original as FileHandleLike | undefined) ?? null };
    const json = (await this.options.fromStored?.(record.data)) ?? record.data;
    return { json, name: record.name };
  }

  /** Call once a library project loaded successfully. */
  adoptLibrary(id: string): void {
    this.libraryId = id;
    this.handle = null;
    this.fileName = null;
    this.recentId = null;
    this.setOriginal(this.opened?.id === id ? this.opened.original : null);
    this.dirty = false;
    void this.clearRecovery();
    this.changed();
  }

  /** Reads a recent file (asking for permission again if needed; needs a user gesture). */
  async openRecent(id: string): Promise<(OpenedProject & { handle: FileHandleLike }) | null> {
    const records = await this.options.storage.recentFiles.list(this.options.app);
    const record = records.find((r) => r.id === id);
    const handle = record?.handle as FileHandleLike | undefined;
    if (!record || !handle?.getFile) return null;
    if (!(await ensurePermission(handle, "read"))) return null;
    const file = await handle.getFile();
    return {
      json: await this.decode(file),
      name: stripFileExtension(file.name, this.options.fileType),
      handle,
      stamp: String(file.lastModified),
    };
  }

  // ------------------------------------------------------------------ listings

  listLibrary(): Promise<ProjectMeta[]> {
    return this.options.storage.projects.list(this.options.app);
  }

  /** Recent files of this tool: the game's in a game's tab, the untagged ones when detached. */
  async listRecent(): Promise<RecentFileRecord[]> {
    const game = this.game;
    return (await this.options.storage.recentFiles.list(this.options.app)).filter((r) =>
      game ? r.game === game : !r.game
    );
  }

  async deleteFromLibrary(id: string): Promise<void> {
    await this.options.storage.projects.delete(id);
    if (this.libraryId === id) {
      this.libraryId = null;
      this.changed();
    }
  }

  removeRecent(id: string): Promise<void> {
    return this.options.storage.recentFiles.delete(id);
  }

  private async touchRecent(handle: FileHandleLike): Promise<void> {
    const game = this.game;
    const id = game
      ? `${this.options.app}:game:${game}:${handle.name}`
      : `${this.options.app}:${handle.name}`;
    this.recentId = id;
    try {
      await this.options.storage.recentFiles.put({
        id,
        app: this.options.app,
        name: handle.name,
        openedAt: Date.now(),
        handle,
        ...(game ? { game } : {}),
      });
    } catch (error) {
      // Handles can't be stored everywhere; recents are a convenience.
      console.warn("Could not remember recent file", error);
    }
  }

  // ------------------------------------------------------------------ recovery

  private scheduleRecovery(): void {
    if (this.recoveryTimer) clearTimeout(this.recoveryTimer);
    this.recoveryTimer = setTimeout(() => {
      this.recoveryTimer = null;
      void this.flushRecovery();
    }, this.options.recoveryDelay ?? 800);
  }

  async flushRecovery(): Promise<void> {
    const run = ++this.recoveryRun;
    try {
      const json = this.options.serialize();
      const snapshot: RecoverySnapshot = {
        libraryId: this.libraryId,
        fileName: this.fileName,
        recentId: this.recentId,
        copyOf: this.copyOf,
        fileStamp: this.fileStamp,
        data: (await this.options.toStored?.(json)) ?? json,
      };
      if (run !== this.recoveryRun) return;
      const bytes = this.encoder.encode(JSON.stringify(snapshot));
      await this.options.storage.recovery.saveRecovery(this.recoveryKey, bytes);
      if (!this.toldUnsaved) tellUnsavedChanged();
      this.toldUnsaved = true;
    } catch (error) {
      console.warn("Recovery snapshot failed", error);
    }
  }

  /**
   * Returns unsaved work from a previous session (still marked dirty after
   * `adoptRecovered`), or `null` when there is none.
   */
  async loadRecovery(): Promise<(OpenedProject & { snapshot: RecoverySnapshot }) | null> {
    try {
      const bytes = await this.options.storage.recovery.loadRecovery(this.recoveryKey);
      if (!bytes) return null;
      const snapshot = JSON.parse(this.decoder.decode(bytes)) as RecoverySnapshot;
      const json = (await this.options.fromStored?.(snapshot.data)) ?? snapshot.data;
      return { json, name: snapshot.fileName ?? "recovered", snapshot };
    } catch (error) {
      console.warn("Ignoring unreadable recovery snapshot", error);
      return null;
    }
  }

  /** Restores the identity (library entry, bound file) of recovered work. */
  async adoptRecovered(snapshot: RecoverySnapshot): Promise<void> {
    this.libraryId = snapshot.libraryId;
    this.fileName = snapshot.fileName;
    this.recentId = snapshot.recentId;
    this.fileStamp = snapshot.fileStamp ?? null;
    this.handle = null;
    this.setOriginal(null);
    if (snapshot.recentId) {
      const recent = (await this.listRecent()).find((r) => r.id === snapshot.recentId);
      this.handle = (recent?.handle as FileHandleLike | undefined) ?? null;
    }
    if (snapshot.copyOf) {
      const saved = snapshot.libraryId
        ? await this.options.storage.projects.get(snapshot.libraryId)
        : null;
      const original = this.handle ?? (saved?.original as FileHandleLike | undefined) ?? null;
      this.handle = null;
      this.setOriginal(original, snapshot.copyOf);
    }
    this.dirty = true;
    this.changed();
  }

  async clearRecovery(): Promise<void> {
    this.recoveryRun++;
    if (this.recoveryTimer) clearTimeout(this.recoveryTimer);
    this.recoveryTimer = null;
    try {
      await this.options.storage.recovery.clearRecovery(this.recoveryKey);
      this.toldUnsaved = false;
      tellUnsavedChanged();
    } catch (error) {
      console.warn("Could not clear recovery snapshot", error);
    }
  }

  /**
   * Sets the last session's unsaved work aside, so that something else can
   * open: it keeps a place of its own, which `bringBack` opens again. Says
   * whether there was any.
   */
  async setAside(): Promise<boolean> {
    const { recovery } = this.options.storage;
    const bytes = await recovery.loadRecovery(this.recoveryKey);
    if (!bytes) return false;
    // Written before the first place is emptied: a failure loses nothing.
    await recovery.saveRecovery(asideKey(this.recoveryKey, newId()), bytes);
    await recovery.clearRecovery(this.recoveryKey);
    tellUnsavedChanged();
    return true;
  }

  /**
   * Makes work that was set aside the unsaved work `loadRecovery` finds,
   * setting aside what was there. Says whether it still exists.
   */
  async bringBack(id: string): Promise<boolean> {
    const { recovery } = this.options.storage;
    const key = asideKey(this.recoveryKey, id);
    const bytes = await recovery.loadRecovery(key);
    if (!bytes) return false;
    await this.setAside();
    await recovery.saveRecovery(this.recoveryKey, bytes);
    await recovery.clearRecovery(key);
    tellUnsavedChanged();
    return true;
  }

  // ------------------------------------------------------------------ window

  /**
   * Before the page moves on by itself (Send to): keeps the
   * unsaved work in the recovery store, and lets the page go without the
   * browser's "leave page?" prompt, since nothing is lost.
   */
  async prepareToLeave(): Promise<void> {
    await this.flushRecovery();
    this.leaving = true;
  }

  /**
   * Warns before closing the page with unsaved changes. Returns a disposer.
   * The desktop app closes windows without asking the page: it calls
   * `gs2dKeepWork` first, and the work is there when the tool opens again.
   */
  installUnloadGuard(): () => void {
    const host = window as { gs2dKeepWork?: () => Promise<void> };
    host.gs2dKeepWork = async () => {
      if (this.dirty) await this.prepareToLeave();
    };
    const handler = (ev: BeforeUnloadEvent) => {
      if (!this.dirty || this.leaving) return;
      ev.preventDefault();
      // Legacy browsers need a returnValue to show the prompt.
      ev.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    // There, a link opens another window. The page would be asked to leave
    // before the app says so: with its work kept, nothing has to be asked.
    const onLink = (ev: MouseEvent) => {
      if (!isNative() || !this.dirty || this.leaving || ev.defaultPrevented) return;
      if (ev.button !== 0 || ev.ctrlKey || ev.shiftKey || ev.metaKey || ev.altKey) return;
      const link = (ev.target as Element | null)?.closest?.("a");
      if (!link?.href || link.target || link.hasAttribute("download")) return;
      if (new URL(link.href).origin !== location.origin) return;
      ev.preventDefault();
      void this.prepareToLeave().then(() => location.assign(link.href));
    };
    window.addEventListener("click", onLink);
    return () => {
      delete host.gs2dKeepWork;
      window.removeEventListener("click", onLink);
      window.removeEventListener("beforeunload", handler);
    };
  }

  private changed(): void {
    if (typeof document !== "undefined") {
      document.title = `${this.dirty ? "• " : ""}${this.options.getName()} — ${this.options.titleSuffix}`;
    }
    this.options.onChange?.(this.state);
    this.tellOpenWork();
  }

  private toldWork: string | null = null;

  /** The desktop app opens a game's tools again with what they had open. */
  private tellOpenWork(): void {
    if (!this.game || !isNative()) return;
    let work: OpenWork | null = null;
    // Unsaved work comes back from the recovery store, with its file.
    if (!this.dirty) {
      if (this.handle && this.recentId) work = { recent: this.recentId };
      else if (this.libraryId) work = { project: this.libraryId };
    }
    const told = JSON.stringify(work);
    if (told === this.toldWork) return;
    this.toldWork = told;
    void gameWindows.toolOpened(work).catch((error: unknown) => {
      console.warn("The app doesn't know what is open", error);
    });
  }
}

const ANY_JSON: FileTypeSpec = {
  description: "JSON",
  mimeType: "application/json",
  extensions: [".json"],
};
