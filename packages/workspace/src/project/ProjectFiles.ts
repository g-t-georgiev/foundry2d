import type { ProjectMeta, RecentFileRecord } from "@gs2d/core";
import type { OpenedProject, ProjectSession } from "./ProjectSession";
import type { FileHandleLike } from "./files";
import {
  asksForHandoff,
  handoffUrl,
  listenForHandoffs,
  sendFiles,
  takeHandoff,
  type Handoff,
} from "./handoff";
import { withGame } from "./gameSession";
import type { ToolId } from "./tools";

/** What the start screen shows (structurally the `<project-browser>` data). */
export interface StartScreenData {
  title: string;
  templates: { id: string; label: string; description?: string }[];
  library: ProjectMeta[];
  recent: RecentFileRecord[];
  warning?: string;
  currentId?: string | null;
  /** Storage use shown next to the library, e.g. "1.2 MB used of 2 GB". */
  usage?: string;
}

/** The start screen / Open dialog, e.g. `<project-browser>`. */
export interface StartScreen {
  show(data: StartScreenData): void;
  close(): void;
}

export interface ProjectFilesOptions<Project> {
  session: ProjectSession;
  startScreen: StartScreen;
  /** Words used in messages, e.g. `{ one: "sprite", title: "Sprites" }`. */
  noun: { one: string; title: string };
  /** Builds a project from file, library or recovery JSON. Throws on bad input. */
  parse(opened: OpenedProject): Project;
  /** Makes `project` the open project (replacing the current one). */
  load(project: Project): void;
  /** After a file, or unsaved work on one, was opened: `load` ran and the session has it. */
  fileOpened?(handle: FileHandleLike): void;
  /** The same for any saved project, with or without a file; comes first. */
  projectOpened?(): void;
  /**
   * What a file has that the tool can't keep, from its opened JSON. Such a
   * file is opened as a copy only, and `showLosses` tells the user.
   */
  losses?(opened: OpenedProject): readonly string[];
  showLosses?(fileName: string, losses: readonly string[]): void;
  /** Start-screen templates and what "New" creates from them. */
  templates(): StartScreenData["templates"];
  createFromTemplate(id: string): { project: Project; message: string } | null;
  /** Errors whose message is safe to show as is (format errors). */
  isUserFacingError(error: unknown): boolean;
  /** Status bar messages. */
  notify(message: string, timeout?: number): void;
  /** Confirmation prompts (default `window.confirm`). */
  confirm?(message: string): boolean;
  /**
   * Export on save (roadmap 12.3): after a save to `handle`, writes the
   * game-ready files when it is in the current game's folder. Returns what
   * it did for the status bar, or `null`.
   */
  exportOnSave?(handle: FileHandleLike | null): Promise<string | null>;
  /**
   * Send to (roadmap 12.4): applies files another tool sent to the open
   * project, returning what it did for the status bar. Tools that take
   * nothing leave it out.
   */
  receiveFiles?(handoff: Handoff): Promise<string>;
  /** Extra clean-up after a library project is deleted (e.g. pruning assets). */
  afterDelete?(id: string): Promise<void>;
  /** Renames the open project (used by "Save a copy in the studio"). */
  setName?(name: string): void;
  /** Asks for a name (default `window.prompt`); `null` cancels. */
  promptName?(message: string, initial: string): string | null;
}

/**
 * What the address asks a tool to open, e.g. from the studio's hub:
 * `?project=<library id>`, `?recent=<recent file id>`, `?new=<template id>` or
 * `?aside=<id>`, unsaved work that was set aside.
 */
export interface EntryRequest {
  kind: "project" | "recent" | "new" | "aside";
  id: string;
}

/** The request in a query string, or `null`. */
export function readEntry(search: string): EntryRequest | null {
  const params = new URLSearchParams(search);
  for (const kind of ["project", "recent", "new", "aside"] as const) {
    const id = params.get(kind);
    if (id) return { kind, id };
  }
  return null;
}

/** The address without the request, so a reload doesn't open it again. */
function forgetEntry(): void {
  if (typeof location === "undefined" || typeof history === "undefined") return;
  const params = new URLSearchParams(location.search);
  for (const kind of ["project", "recent", "new", "aside", "handoff"]) params.delete(kind);
  const query = params.toString();
  history.replaceState(
    history.state,
    "",
    `${location.pathname}${query ? `?${query}` : ""}${location.hash}`
  );
}

const entryFromAddress = (): EntryRequest | null =>
  typeof location === "undefined" ? null : readEntry(location.search);

const formatBytes = (bytes: number): string => {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
};

/** "1.2 MB used of 2 GB" from the browser's storage estimate, if available. */
async function storageUsage(): Promise<string | undefined> {
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (estimate?.usage === undefined) return undefined;
    const quota = estimate.quota ? ` of ${formatBytes(estimate.quota)}` : "";
    return `${formatBytes(estimate.usage)} used${quota}`;
  } catch {
    return undefined;
  }
}

/**
 * The file workflow both apps share on top of `ProjectSession`: New from a
 * template, Open (file, recent file, library), Save, Save as, the start
 * screen, and restoring unsaved work at startup. Every action that would
 * replace the open project asks first when it has unsaved changes.
 *
 * Its handler names match `bindProjectBrowser` in `@gs2d/ui`, so the
 * start screen's events can be bound to it directly.
 */
export class ProjectFiles<Project> {
  /** Set once `startup` is done; files launched before that wait for it. */
  private started = false;

  constructor(private readonly options: ProjectFilesOptions<Project>) {}

  private get session(): ProjectSession {
    return this.options.session;
  }

  private confirm(message: string): boolean {
    return (this.options.confirm ?? ((m) => window.confirm(m)))(message);
  }

  /** True when there is nothing to lose, or the user agreed to lose it. */
  confirmDiscard(action: string): boolean {
    return !this.session.state.dirty || this.confirm(`${action}? Unsaved changes will be lost.`);
  }

  // ------------------------------------------------------------------ changed by others

  /** A change that was seen once: it is acted on when it is still the same, so written whole. */
  private change: string | null = null;
  /** The change the user was told about. */
  private toldChange: string | null = null;

  /**
   * Follows the open file while other programs save it (a drawing that is
   * open in Aseprite too). Returns a function that stops.
   */
  followFile(interval = 1500): () => void {
    let looking = false;
    const look = () => {
      if (looking || !this.started) return;
      looking = true;
      void this.takeFileChange().finally(() => (looking = false));
    };
    const timer = setInterval(look, interval);
    return () => clearInterval(timer);
  }

  /** Reads the open file again when it changed; with unsaved work, only says so. */
  async takeFileChange(): Promise<void> {
    const handle = this.session.fileHandle;
    // In a browser, looking must not ask for permission.
    if (handle?.queryPermission && (await handle.queryPermission({ mode: "read" })) !== "granted") {
      return;
    }
    const change = await this.session.fileChange();
    const settled = change !== null && change === this.change;
    this.change = change;
    if (!handle || !settled) return;
    if (this.session.state.dirty) {
      if (this.toldChange === change) return;
      this.toldChange = change;
      this.options.notify(
        `${handle.name} was changed by another program. Your unsaved changes are still here; Save asks first.`,
        10_000
      );
      return;
    }
    try {
      const opened = await this.session.readHandle(handle);
      // Something was drawn or opened meanwhile.
      if (this.session.state.dirty || this.session.fileHandle !== handle) return;
      await this.adopt(opened, handle);
      if (this.session.fileHandle === handle) {
        this.options.notify(`${handle.name} was changed by another program: opened again`, 5000);
      }
    } catch (error) {
      if (this.toldChange === change) return;
      this.toldChange = change;
      this.options.notify(
        `${handle.name} was changed by another program, and can't be read: ${(error as Error).message}`,
        8000
      );
    }
  }

  private get openAction(): string {
    return `Open another ${this.options.noun.one}`;
  }

  // ------------------------------------------------------------------ new / open

  newFromTemplate(id: string): void {
    const created = this.options.createFromTemplate(id);
    if (!created || !this.confirmDiscard(`Start a new ${this.options.noun.one}`)) return;
    this.options.load(created.project);
    this.session.resetIdentity();
    this.options.notify(created.message);
  }

  async openFile(): Promise<void> {
    if (!this.confirmDiscard(this.openAction)) return;
    await this.attempt(async () => {
      const picked = await this.session.pickFile();
      if (!picked) return;
      await this.adopt(picked, picked.handle);
    });
  }

  /** Opens a file the tool found itself, e.g. in the game's folder. */
  async openHandle(handle: FileHandleLike): Promise<void> {
    if (!this.confirmDiscard(this.openAction)) return;
    await this.attempt(async () => this.adopt(await this.session.readHandle(handle), handle));
  }

  /**
   * Starts new work from something else, e.g. a file the tool only imports;
   * says whether it did. `asked`: the user agreed already to leave the open work.
   */
  startFrom(project: Project, message: string, asked = false): boolean {
    if (!asked && !this.confirmDiscard(this.openAction)) return false;
    this.options.load(project);
    this.session.resetIdentity();
    this.options.notify(message);
    return true;
  }

  /** Makes an opened file the open project. */
  private async adopt(opened: OpenedProject, handle: FileHandleLike | null): Promise<void> {
    const losses = this.options.losses?.(opened) ?? [];
    this.options.load(this.options.parse(opened));
    await this.session.adoptFile(opened.name, handle, {
      copyOnly: losses.length > 0,
      stamp: opened.stamp,
    });
    const name = handle?.name ?? opened.name;
    this.options.notify(losses.length ? `Opened a copy of ${name}` : `Opened ${name}`);
    this.options.startScreen.close();
    if (losses.length) this.options.showLosses?.(name, losses);
    this.options.projectOpened?.();
    if (handle) this.options.fileOpened?.(handle);
  }

  async openRecent(id: string): Promise<void> {
    if (!this.confirmDiscard(this.openAction)) return;
    await this.attempt(async () => {
      const opened = await this.session.openRecent(id);
      if (!opened) {
        this.options.notify("That file is no longer available.", 4000);
        return;
      }
      await this.adopt(opened, opened.handle);
    });
  }

  async openLibrary(id: string): Promise<void> {
    if (!this.confirmDiscard(this.openAction)) return;
    await this.attempt(async () => {
      const opened = await this.session.openFromLibrary(id);
      if (!opened) {
        this.options.notify(`That ${this.options.noun.one} is no longer in the studio.`, 4000);
        return;
      }
      this.options.load(this.options.parse(opened));
      this.session.adoptLibrary(id);
      this.options.projectOpened?.();
      this.options.notify(`Opened ${opened.name}`);
    });
  }

  /** Removes a project from the studio library (files on disk are untouched). */
  async deleteLibrary(id: string): Promise<void> {
    const projects = await this.session.listLibrary();
    const name = projects.find((p) => p.id === id)?.name ?? `this ${this.options.noun.one}`;
    if (!this.confirm(`Delete "${name}" from the studio? Files on disk are not affected.`)) {
      return;
    }
    await this.session.deleteFromLibrary(id);
    await this.options.afterDelete?.(id);
    await this.showBrowser();
  }

  /** Copies a library project to a new entry named "... copy". */
  async duplicateLibrary(id: string): Promise<void> {
    const storage = this.session.storage;
    const stored = await storage.projects.get(id);
    if (!stored) return;
    // The copy is its own work, not another copy of the file.
    const { file: _file, ...record } = stored; // `original` stays: neither may write it
    const taken = new Set((await this.session.listLibrary()).map((p) => p.name));
    let name = `${record.name} copy`;
    for (let n = 2; taken.has(name); n++) name = `${record.name} copy ${n}`;
    const now = Date.now();
    const newId =
      globalThis.crypto?.randomUUID?.() ??
      `${now.toString(36)}-${Math.random().toString(36).slice(2)}`;
    await storage.projects.put({ ...record, id: newId, name, createdAt: now, updatedAt: now });
    this.options.notify(`Duplicated as "${name}"`);
    await this.showBrowser();
  }

  async removeRecent(id: string): Promise<void> {
    await this.session.removeRecent(id);
    await this.showBrowser();
  }

  // ------------------------------------------------------------------ save

  /** Ctrl+S: saves to the studio library and, if bound, back to the file. */
  async save(): Promise<void> {
    try {
      const changed = (await this.session.fileChange()) !== null && this.session.state.fileName;
      if (
        changed &&
        !this.confirm(
          `${changed} was changed by another program since you opened it. Replace it with your version?`
        )
      ) {
        this.options.notify(`Not saved. "Save as file" keeps both versions.`, 6000);
        return;
      }
      await this.session.save();
      const { fileName, copyOf } = this.session.state;
      const saved = fileName
        ? `Saved to ${fileName} and the studio library`
        : copyOf
          ? `Saved in the studio; ${copyOf} stays as it was`
          : "Saved in the studio";
      this.options.notify(saved);
      await this.exportToGame(saved);
    } catch (error) {
      this.reportSaveError(error);
    }
  }

  /**
   * "Save as" into the studio library: asks for a name, then saves the open
   * project as a new library entry and continues working on that copy (the
   * original entry or file stays as it was).
   */
  async saveCopyInBrowser(currentName: string): Promise<void> {
    const ask = this.options.promptName ?? ((message, initial) => window.prompt(message, initial));
    const name = ask("Save a copy in the studio as:", `${currentName} copy`)?.trim();
    if (!name) return;
    this.options.setName?.(name);
    this.session.detachForCopy();
    this.session.markDirty();
    try {
      await this.session.save();
      this.options.notify(`Saved a copy as "${name}" in the studio`);
    } catch (error) {
      this.reportSaveError(error);
    }
  }

  /** Ctrl+Shift+S: writes a file (picker where supported, download otherwise). */
  async saveAs(): Promise<void> {
    try {
      if (await this.session.saveAsFile()) {
        const saved = `Saved ${this.session.state.fileName ?? "a copy to Downloads"}`;
        this.options.notify(saved);
        await this.exportToGame(saved);
      }
    } catch (error) {
      this.reportSaveError(error);
    }
  }

  /** Runs export on save after a save, adding what it did to the message. */
  private async exportToGame(saved: string): Promise<void> {
    if (!this.options.exportOnSave) return;
    try {
      const note = await this.options.exportOnSave(this.session.fileHandle);
      if (note) this.options.notify(`${saved} · ${note}`, 6000);
    } catch (error) {
      this.options.notify(
        `${saved} · Export to the game failed: ${(error as Error).message}`,
        8000
      );
    }
  }

  // ------------------------------------------------------------------ start screen

  /** Opens the start screen / Open dialog. */
  async showBrowser(): Promise<void> {
    const [library, recent, usage] = await Promise.all([
      this.session.listLibrary(),
      this.session.listRecent(),
      storageUsage(),
    ]);
    const { noun } = this.options;
    this.options.startScreen.show({
      title: noun.title,
      templates: this.options.templates(),
      library,
      recent,
      currentId: this.session.state.libraryId,
      usage,
      warning:
        this.session.storage.kind === "memory"
          ? `The studio's storage is unavailable. ${noun.title} saved here are lost on reload; use Save as file.`
          : undefined,
    });
  }

  /**
   * Restores unsaved work from the last session; otherwise the tool starts
   * with a new blank project. Work started before storage answered is never
   * replaced. When the address asks for something (`entry`, see `readEntry`),
   * that opens instead and the unsaved work is set aside: the studio's start
   * page lists it under Continue. The start screen never opens by itself (roadmap item 45):
   * saved work is on the studio's hub and in Open (Ctrl+O).
   */
  async startup(entry: EntryRequest | null = entryFromAddress()): Promise<void> {
    const handoff = typeof location !== "undefined" && asksForHandoff(location.search);
    let kept = false;
    try {
      kept = await this.makeRoom(entry);
      await this.restoreUnsaved();
    } finally {
      this.started = true;
      if (entry) await this.openEntry(entry);
      if (kept) {
        this.options.notify("Your unsaved work is kept: see Continue on the start page", 6000);
      }
      if (entry || handoff) forgetEntry();
      if (this.options.receiveFiles) {
        if (handoff) await this.receiveWaiting();
        listenForHandoffs(
          this.session.storage,
          this.session.app as ToolId,
          (h) => this.receive(h),
          this.session.game
        );
      }
    }
  }

  // ------------------------------------------------------------------ send to

  /**
   * Sends files to another tool: an open tab of it takes them, otherwise
   * this tab opens that tool (unsaved work here is kept for when you come
   * back), which takes them when it starts.
   */
  async sendTo(to: ToolId, files: readonly File[], label: string): Promise<void> {
    try {
      const sent = await sendFiles(
        this.session.storage,
        this.session.app as ToolId,
        to,
        files,
        this.session.game
      );
      if (sent === "delivered") {
        this.options.notify(`Sent to ${label}, open in another window`);
        return;
      }
      await this.session.prepareToLeave();
      location.assign(withGame(handoffUrl(to, new URL("../", location.href)), this.session.game));
    } catch (error) {
      this.options.notify(`Could not send to ${label}: ${(error as Error).message}`, 5000);
    }
  }

  /** Takes files sent before this tool started. */
  private async receiveWaiting(): Promise<void> {
    const handoff = await takeHandoff(
      this.session.storage,
      this.session.app as ToolId,
      this.session.game
    );
    if (handoff) await this.receive(handoff);
  }

  private async receive(handoff: Handoff): Promise<void> {
    try {
      const message = await this.options.receiveFiles!(handoff);
      this.session.markDirty();
      this.options.notify(message, 5000);
    } catch (error) {
      this.options.notify(`Could not take what was sent: ${(error as Error).message}`, 6000);
    }
  }

  /** Sets unsaved work aside for what the address asks for; says whether it did. */
  private async makeRoom(entry: EntryRequest | null): Promise<boolean> {
    if (!entry) return false;
    try {
      if (entry.kind !== "aside") return await this.session.setAside();
      if (!(await this.session.bringBack(entry.id))) {
        this.options.notify("That unsaved work is no longer there.", 4000);
      }
    } catch (error) {
      // It is restored then, and opening something else asks first.
      console.warn("Unsaved work could not be set aside", error);
    }
    return false;
  }

  /** Opens what the address asked for; work set aside is restored already. */
  private async openEntry(entry: EntryRequest): Promise<void> {
    if (entry.kind === "new") this.newFromTemplate(entry.id);
    else if (entry.kind === "project") await this.openLibrary(entry.id);
    else if (entry.kind === "recent") await this.openRecent(entry.id);
  }

  /** Unsaved work from the last session comes back, unless work started before storage answered. */
  private async restoreUnsaved(): Promise<void> {
    const recovered = await this.session.loadRecovery();
    if (recovered && !this.session.state.dirty) {
      try {
        this.options.load(this.options.parse(recovered));
        await this.session.adoptRecovered(recovered.snapshot);
        this.options.notify("Restored unsaved work from the last session");
        this.options.projectOpened?.();
        const handle = this.session.fileHandle;
        if (handle) this.options.fileOpened?.(handle);
      } catch (error) {
        console.warn("Ignoring unreadable recovery snapshot", error);
      }
    }
  }

  // ------------------------------------------------------------------ errors

  private async attempt(run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      this.reportOpenError(error);
    }
  }

  private reportOpenError(error: unknown): void {
    const message = this.options.isUserFacingError(error)
      ? (error as Error).message
      : error instanceof SyntaxError
        ? "File is not valid JSON."
        : error instanceof Error
          ? error.message
          : `Could not open the ${this.options.noun.one}.`;
    this.options.notify(message, 5000);
    console.error(error);
  }

  private reportSaveError(error: unknown): void {
    this.options.notify(`Save failed: ${(error as Error).message}`, 5000);
    console.error(error);
  }
}
