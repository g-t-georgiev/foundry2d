import type { Atlas, RgbaImage } from "@gs2d/atlas";
import { pruneUnusedAssets, type Storage } from "@gs2d/core";
import {
  bindProjectBrowser,
  el,
  SplitButtonEvents,
  type ProjectBrowser,
  type SplitButton,
} from "@gs2d/ui";
import {
  downloadBlob,
  gameExportNote,
  ProjectFiles,
  ProjectSession,
  Workspace,
  exportOnSave,
  folderBeside,
  gameWorkFolder,
  type GameFile,
  sendToGame,
  type FileHandleLike,
  type Handoff,
  addressGameId,
  mountGameBadge,
} from "@gs2d/workspace";
import type { GameManifest } from "@gs2d/contracts";
import { toCanvas } from "./canvas";
import { contractAssets, frameName, spriteOfFrame } from "./export";
import { externalizeSprites, internalizeSprites } from "./io/assets";
import { isDrawingPath } from "./io/drawings";
import {
  filesFromDrop,
  filesFromInput,
  ImageStore,
  IMPORT_ACCEPT,
  isImportPath,
  type ImportFile,
} from "./io/images";
import {
  fromPackFile,
  PACK_EXTENSION,
  PACK_MIME,
  PackFormatError,
  toPackFile,
} from "./io/packFile";
import {
  LiveFolder,
  pickLiveFolder,
  supportsLiveFolders,
  type DirectoryLike,
} from "./io/liveFolder";
import { folderAt, keepFolders, keptFolders, placeOf, type KeptFile } from "./io/liveMemory";
import { frameTags, type Animation } from "./model/animations";
import { DEFAULT_NAME, PackProject } from "./model/PackProject";
import { atlasOptions, DEFAULT_SETTINGS, writesPivots } from "./model/settings";
import { bindKeys } from "./keys";
import { TEMPLATES } from "./templates";
import { gameRequest, packerWrites, packInputs, placeFiles } from "./pack/inputs";
import { Packer } from "./pack/Packer";
import { SheetScene } from "./SheetScene";
import { AnimationPreview } from "./ui/AnimationPreview";
import { PivotEditor } from "./ui/PivotEditor";
import { SettingsPanel } from "./ui/SettingsPanel";
import { SpriteList } from "./ui/SpriteList";

const $ = <T extends Element = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;

type PackWork = ReturnType<typeof fromPackFile>;

/** A folder kept in sync, and the sprites each of its files gave. */
interface Watched {
  folder: LiveFolder;
  names: Map<string, string[]>;
  /** Drawings that wait for another one to give up a clip. */
  clashes: Set<string>;
  /** The drawings beside a pack that asks for them: read anew each time, so never unsaved work. */
  beside?: true;
  /** Its files as they were when the pack was last saved. */
  saved?: Record<string, KeptFile>;
}

/** How often live folders are checked, in ms. */
const LIVE_INTERVAL = 1500;

/** Composition root of Packer. */
export default class Application {
  /** Resolves once startup (recovery, the start screen) is done. */
  readonly ready: Promise<void>;
  readonly project = new PackProject();
  readonly workspace: Workspace;
  readonly session: ProjectSession;
  readonly files: ProjectFiles<PackWork>;
  /** The last packing result; `null` with no sprites or when packing failed. */
  atlas: Atlas | null = null;
  /** True from an edit until its packing result is shown. */
  packing = false;

  readonly packer = new Packer();
  private readonly images = new ImageStore();
  private readonly scene: SheetScene;
  private readonly list: SpriteList;
  private readonly settings: SettingsPanel;
  /** The animations found among the sprites at the last packing. */
  animations: Animation[] = [];

  private readonly preview: AnimationPreview;
  private readonly pivots: PivotEditor;
  private watched: Watched[] = [];
  private scanning = false;
  private selected = new Set<string>();
  /** Frame names of the selected sprites, for the sheet's outlines. */
  private selectedFrames = new Set<string>();
  private packTimer: ReturnType<typeof setTimeout> | undefined;
  /** Bumped per packing run, so a run overtaken by a newer edit is dropped. */
  private packRun = 0;
  /** A packing run is on its way; the next one waits for it. */
  private running = false;
  private fitNext = true;
  private loading = false;
  private messageTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(storage: Storage) {
    const { project } = this;
    this.scene = new SheetScene({
      isSelected: (name) => this.selectedFrames.has(name),
      showOutlines: () => $<HTMLInputElement>("#outlinesToggle").checked,
      onPick: (names, additive) => this.pickOnSheet(names, additive),
    });
    this.workspace = new Workspace($("#viewport"), {
      canvas: $<HTMLCanvasElement>("#sheetCanvas"),
      controls: $("#viewControls"),
      theme: { workspaceBackground: "#0e0e11", checkerLight: "#1c1c22", checkerDark: "#18181c" },
    });
    void this.workspace.setScene(this.scene);
    this.list = new SpriteList($("#spriteList"), $<HTMLInputElement>("#spriteSearch"), {
      select: (ids) => this.select(ids),
      remove: (ids) => this.remove(ids),
      rename: (id, name) => {
        const ok = project.rename(id, name);
        if (!ok) this.notify(`There is already a sprite called "${name.trim()}".`, 4000);
        return ok;
      },
    });
    this.settings = new SettingsPanel($("#settings"), (patch) => {
      project.setSettings(patch);
      // A refused value (out of range, emptied) shows the stored one again.
      this.settings.render(project.settings);
    });

    this.preview = new AnimationPreview(
      $<HTMLCanvasElement>("#previewCanvas"),
      $<HTMLSelectElement>("#previewSelect"),
      $<HTMLButtonElement>("#previewToggle")
    );
    this.pivots = new PivotEditor($("#selection"), (pivot) =>
      project.setPivot(this.selected, pivot)
    );

    this.session = new ProjectSession({
      app: "packer",
      game: addressGameId(location.search),
      storage,
      titleSuffix: "Packer",
      fileType: {
        description: "Game Studio 2D sprite pack",
        mimeType: PACK_MIME,
        extensions: [PACK_EXTENSION],
        // The name from before Game Studio 2D.
        legacyExtensions: [".f2dpack"],
      },
      serialize: () => toPackFile(project),
      toStored: (json) => externalizeSprites(json, storage.assets),
      fromStored: (json) => internalizeSprites(json, storage.assets),
      getName: () => project.name,
      thumbnail: () => this.thumbnail(),
      saveStartIn: () => gameWorkFolder(storage),
      onChange: (state) => {
        const where = state.fileName ?? (state.libraryId ? "studio library" : "not saved yet");
        $("#statFile").textContent = `${state.dirty ? "● " : ""}${where}`;
        // A pack that was just saved, maybe for the first time.
        if (!state.dirty && this.watched.length) this.keepWatched(true);
      },
    });
    this.session.installUnloadGuard();
    const browser = $<ProjectBrowser>("#projectBrowser");
    this.files = new ProjectFiles<PackWork>({
      session: this.session,
      startScreen: browser,
      noun: { one: "pack", title: "Sprite packs" },
      parse: (opened) => {
        const work = fromPackFile(opened.json);
        return { ...work, name: work.name || opened.name };
      },
      load: (work) => this.load(work),
      projectOpened: () => void this.watchKept(),
      fileOpened: (handle) => void this.watchDrawingsBeside(handle),
      templates: () => TEMPLATES.map(({ id, label, description }) => ({ id, label, description })),
      createFromTemplate: (id) => {
        const template = TEMPLATES.find((t) => t.id === id) ?? TEMPLATES[0];
        return {
          project: {
            name: DEFAULT_NAME,
            settings: { ...DEFAULT_SETTINGS, ...template.settings },
            images: [],
          },
          message: `New pack (${template.label})`,
        };
      },
      isUserFacingError: (error) => error instanceof PackFormatError,
      notify: (message, timeout) => this.notify(message, timeout),
      setName: (name) => project.setName(name),
      exportOnSave: (handle) =>
        exportOnSave(storage, handle, "packer", (manifest) => this.gameFiles(manifest)),
      receiveFiles: (handoff) => this.receive(handoff),
      afterDelete: async () => {
        // Unsaved work may use images too: refresh its snapshot first.
        if (this.session.state.dirty) await this.session.flushRecovery();
        await pruneUnusedAssets(storage);
      },
    });
    bindProjectBrowser(browser, this.files);

    project.events.on("changed", () => this.onChanged());
    project.events.on("renamed", () => {
      $<HTMLInputElement>("#projectName").value = project.name;
      if (!this.loading) this.session.markDirty();
      this.session.refresh();
    });
    project.history.onChange(({ canUndo, canRedo }) => {
      $<HTMLButtonElement>('[data-command="undo"]').disabled = !canUndo;
      $<HTMLButtonElement>('[data-command="redo"]').disabled = !canRedo;
    });
    this.bindDom();
    this.bindKeys();
    this.bindDrop();
    this.load({ name: DEFAULT_NAME, settings: { ...DEFAULT_SETTINGS }, images: [] });
    this.session.refresh();
    this.ready = this.files.startup();
    this.files.followFile();
    this.mountGame(document.querySelector("#projectName")!, "#exportButton");
  }

  get history() {
    return this.project.history;
  }

  // ------------------------------------------------------------------ sprites

  /** Imports files (other file types are ignored) as one undo step. */
  async importFiles(files: readonly ImportFile[]): Promise<void> {
    const usable = files.filter((f) => isImportPath(f.path));
    if (usable.length === 0) {
      if (files.length) {
        this.notify(
          "No images there (PNG, WebP, JPEG, GIF, BMP, an Aseprite or Piskel drawing or a Game Studio 2D sprite).",
          4000
        );
      }
      return;
    }
    const { text, failed } = await this.addFiles(usable);
    this.notify(text, failed ? 8000 : 4000);
  }

  /** Adds readable files to the pack; says what happened. */
  private async addFiles(files: readonly ImportFile[]): Promise<{ text: string; failed: boolean }> {
    const { images, failed, notes } = await this.images.read(files);
    if (this.project.sprites.length === 0) this.fitNext = true;
    const result = this.project.addImages(images);
    return {
      text: summary(result, failed, notes) || "Nothing new: these sprites are already here.",
      failed: failed.length + notes.length > 0,
    };
  }

  /** Send to (12.4): sprites another tool sent, added like dropped files. */
  private async receive(handoff: Handoff): Promise<string> {
    const files = handoff.files.map((file) => ({ file, path: file.name }));
    const { text } = await this.addFiles(files.filter((f) => isImportPath(f.path)));
    return `From Pixel: ${text}`;
  }

  // ------------------------------------------------------------------ live folders

  /** Keeps a folder's images in the pack until it is stopped; the desktop app also from then on. */
  async watch(handle: DirectoryLike): Promise<void> {
    this.watched.push({ folder: new LiveFolder(handle), names: new Map(), clashes: new Set() });
    this.renderWatched();
    this.keepWatched();
    await this.scanFolders();
  }

  /** What the open pack's folders are kept under; `null` while it isn't saved. */
  private get keptAs(): string | null {
    const { fileHandle, state } = this.session;
    const { path } = (fileHandle ?? {}) as { path?: string };
    return path ?? (state.libraryId && `library:${state.libraryId}`);
  }

  /** Keeps the watched folders for the next time this pack opens. */
  private keepWatched(saved = false): void {
    const pack = this.keptAs;
    if (!pack) return;
    keepFolders(
      pack,
      this.watched.flatMap((entry) => {
        const folder = entry.beside ? null : placeOf(entry.folder.handle);
        if (!folder) return [];
        if (saved) {
          entry.saved = Object.fromEntries(
            [...entry.folder.seen].map(([path, stamp]) => [
              path,
              { stamp, names: entry.names.get(path) ?? [] },
            ])
          );
        }
        return [{ folder, files: entry.saved ?? {} }];
      })
    );
  }

  /** Watches the folders this pack had, and takes over what changed in them since. */
  private async watchKept(): Promise<void> {
    const kept = this.keptAs ? keptFolders(this.keptAs) : [];
    if (!kept.length) return;
    for (const one of kept) {
      const files = Object.entries(one.files);
      this.watched.push({
        folder: new LiveFolder(
          folderAt(one),
          false,
          files.map(([path, { stamp }]) => [path, stamp] as const)
        ),
        names: new Map(files.map(([path, { names }]) => [path, names])),
        clashes: new Set(),
        saved: one.files,
      });
    }
    this.renderWatched();
    await this.scanFolders();
  }

  /** A pack with "Pack the drawings beside this pack" shows them, as its game gets them. */
  private async watchDrawingsBeside(handle: FileHandleLike): Promise<void> {
    if (!this.project.settings.drawings) return;
    let folder: DirectoryLike | null;
    try {
      folder = await folderBeside(this.session.storage, handle);
    } catch {
      folder = null; // the game's folder is gone, or may not be read
    }
    // Another pack opened meanwhile.
    if (this.session.fileHandle !== handle) return;
    if (!folder) {
      if (this.project.sprites.length === 0) {
        this.notify(
          "Open this pack from its game in the studio to see the drawings beside it.",
          8000
        );
      }
      return;
    }
    this.watched.push({
      folder: new LiveFolder(folder, true),
      names: new Map(),
      clashes: new Set(),
      beside: true,
    });
    this.renderWatched();
    await this.scanFolders();
  }

  private stopWatching(entry: Watched): void {
    this.watched = this.watched.filter((w) => w !== entry);
    this.renderWatched();
    this.keepWatched();
  }

  /** Applies what changed in the live folders, one undo step per folder. */
  private async scanFolders(): Promise<void> {
    if (this.scanning) return;
    this.scanning = true;
    try {
      for (const entry of this.watched) {
        try {
          await this.scanFolder(entry);
        } catch (error) {
          // Moved, deleted or no longer allowed: its sprites stay as they are.
          this.stopWatching(entry);
          this.notify(`Stopped watching ${entry.folder.name}: ${(error as Error).message}`, 8000);
        }
      }
    } finally {
      this.scanning = false;
    }
  }

  private async scanFolder(entry: Watched): Promise<void> {
    const { changed, removed } = await entry.folder.scan();
    if (changed.length === 0 && removed.length === 0) return;
    // The drawings and the sprites they give; what a changed one gave is still its own.
    const owners = new Map<string, string>();
    for (const { names } of this.watched) {
      for (const [path, given] of names) {
        if (!isDrawingPath(path) || removed.includes(path)) continue;
        for (const name of given) owners.set(name, path);
      }
    }
    const { images, failed, names, notes, clashes } = await this.images.read(changed, owners);
    // Stopped (or another pack opened) while reading.
    if (!this.watched.includes(entry)) return;
    const gone = removed.flatMap((path) => entry.names.get(path) ?? []);
    for (const path of removed) entry.names.delete(path);
    for (const [path, now] of names) {
      // A sprite saved with fewer frames gives fewer names than before.
      gone.push(...(entry.names.get(path) ?? []).filter((n) => !now.includes(n)));
      entry.names.set(path, now);
    }
    // A name another file still gives stays (e.g. a.png replaced by a.webp).
    const given = new Set(this.watched.flatMap((w) => [...w.names.values()].flat()));
    const lost = gone.filter((name) => !given.has(name));
    if (this.project.sprites.length === 0) this.fitNext = true;
    if (gone.length) {
      // A clip that was in two drawings may be free now: those are read again.
      for (const w of this.watched) {
        for (const path of w.clashes) w.folder.forget(path);
        w.clashes.clear();
      }
    }
    for (const path of names.keys()) entry.clashes.delete(path);
    for (const path of clashes) entry.clashes.add(path);
    const { project } = this;
    if (entry.beside) {
      // Kept in the pack from a drawing that has lost it since.
      lost.push(
        ...project.sprites.filter((s) => s.drawing && !given.has(s.name)).map((s) => s.name)
      );
    }
    const untouched = !project.history.canUndo;
    this.loading = entry.beside === true;
    const text = summary(project.sync(images, lost), failed, notes);
    this.loading = false;
    if (entry.beside && untouched) project.history.clear();
    const slow = failed.length + notes.length > 0;
    if (text) this.notify(`${entry.folder.name}: ${text}`, slow ? 8000 : 4000);
  }

  private renderWatched(): void {
    const list = $("#liveFolders");
    list.hidden = this.watched.length === 0;
    list.replaceChildren(
      ...this.watched.map((entry) => {
        const stop = el("button", {
          className: "btn btn-icon btn-small",
          textContent: "✕",
          title: `Stop watching ${entry.folder.name} (its sprites stay)`,
        });
        stop.setAttribute("aria-label", stop.title);
        stop.addEventListener("click", () => this.stopWatching(entry));
        return el("li", {}, el("span", { textContent: `Watching ${entry.folder.name}` }), stop);
      })
    );
  }

  private remove(ids: string[]): void {
    const count = this.project.remove(ids);
    if (count) this.notify(`Removed ${count} sprite${count === 1 ? "" : "s"} (Ctrl+Z to undo)`);
  }

  private select(ids: string[]): void {
    this.selected = new Set(ids);
    this.renderList();
    this.workspace.requestRender();
  }

  private pickOnSheet(names: string[], additive: boolean): void {
    const ids = this.project.sprites.filter((s) => names.includes(frameName(s.name)));
    const next = new Set(additive ? this.selected : []);
    const remove = additive && ids.length > 0 && ids.every((s) => next.has(s.id));
    for (const { id } of ids) {
      if (remove) next.delete(id);
      else next.add(id);
    }
    this.select([...next]);
    if (ids[0] && !remove) this.list.reveal(ids[0].id);
  }

  private renderList(): void {
    const { sprites } = this.project;
    this.selectedFrames = new Set(
      sprites.filter((s) => this.selected.has(s.id)).map((s) => frameName(s.name))
    );
    this.list.render(sprites, this.selected);
    $("#spriteCount").textContent = String(sprites.length);
    $("#emptyHint").hidden = sprites.length > 0;
    $<HTMLButtonElement>("#removeSprites").disabled = this.selected.size === 0;
    this.pivots.render(
      sprites.filter((s) => this.selected.has(s.id)),
      writesPivots(this.project.settings)
    );
  }

  // ------------------------------------------------------------------ packing

  private onChanged(): void {
    const { project } = this;
    const ids = new Set(project.sprites.map((s) => s.id));
    this.selected = new Set([...this.selected].filter((id) => ids.has(id)));
    this.renderList();
    this.settings.render(project.settings);
    if (!this.loading) this.session.markDirty();
    this.schedulePack();
  }

  /** Packs soon; edits in quick succession pack once. */
  private schedulePack(): void {
    this.packing = true;
    this.packRun++;
    clearTimeout(this.packTimer);
    this.packTimer = setTimeout(() => void this.pack(), 60);
  }

  private async pack(): Promise<void> {
    if (this.running) return; // the run on its way starts the next one
    this.running = true;
    const run = this.packRun;
    try {
      await this.runPack(run);
    } finally {
      this.running = false;
    }
    if (run !== this.packRun) {
      clearTimeout(this.packTimer);
      void this.pack();
    }
  }

  private async runPack(run: number): Promise<void> {
    const { sprites, settings } = this.project;
    let animations: Animation[] = [];
    const byName = new Map(sprites.map((s) => [s.name, s]));
    const pixels = new Map<string, RgbaImage>();
    let atlas: Atlas | null = null;
    let problem: string | null = null;
    try {
      for (const s of sprites) {
        try {
          pixels.set(s.name, await this.images.get(s.dataUrl));
        } catch {
          throw new Error(`The image of "${s.name}" can't be read.`);
        }
      }
      if (run !== this.packRun) return; // overtaken by a newer edit
      const packed = packInputs(
        sprites.map((s) => ({ ...s, image: pixels.get(s.name)! })),
        settings
      );
      const { inputs } = packed;
      animations = packed.animations;
      if (inputs.length) atlas = await this.packer.pack(inputs, atlasOptions(settings));
      if (run !== this.packRun) return;
    } catch (error) {
      if (run !== this.packRun) return;
      problem = (error as Error).message;
    }
    this.animations = animations;
    this.images.keepOnly(sprites.map((s) => s.dataUrl));
    this.atlas = atlas;
    this.packing = false;
    this.scene.setAtlas(atlas);
    this.renderStats(problem);
    // After the panel is shown, so the preview has its size.
    this.preview.setClips(
      animations.map((a) => ({
        name: a.name,
        frames: a.frames.flatMap((name) => {
          const image = pixels.get(name);
          return image ? [{ image, pivot: byName.get(name)?.pivot }] : [];
        }),
      })),
      settings.fps
    );
    if (atlas && this.fitNext) {
      this.fitNext = false;
      void this.workspace.fitToView();
    }
    this.workspace.requestRender();
  }

  private renderStats(problem: string | null): void {
    const { atlas } = this;
    const error = $("#packError");
    error.textContent = problem ?? "";
    error.hidden = problem === null;
    $<SplitButton>("#exportButton").toggleAttribute("disabled", atlas === null);
    $("#statSheets").textContent = atlas
      ? atlas.sheets.map((s) => `${s.image.width}×${s.image.height}`).join(", ")
      : "—";
    $("#statFill").textContent = atlas ? `${Math.round(atlas.fillRate * 100)}%` : "—";
    $("#statShared").textContent = atlas ? String(atlas.aliased) : "—";
    $("#animationPreview").hidden = this.animations.length === 0;
    // Data formats describe an animation within one sheet.
    const tagged = new Set(
      atlas?.sheets.flatMap((s) =>
        frameTags(
          s.frames.map((f) => spriteOfFrame(f.filename)),
          this.animations
        ).map((t) => t.name)
      )
    );
    const split = atlas ? this.animations.filter((a) => !tagged.has(a.name)) : [];
    const warning = $("#animationHint");
    warning.hidden = split.length === 0;
    warning.textContent = `Spread over several sheets, so not exported as animations: ${split
      .map((a) => a.name)
      .join(", ")}.`;
  }

  // ------------------------------------------------------------------ files

  private load(work: PackWork): void {
    this.loading = true;
    this.selected.clear();
    this.watched = [];
    this.renderWatched();
    this.fitNext = true;
    this.project.load(work.name, work.images, work.settings);
    this.loading = false;
  }

  /** Runs the export with the sheets as shown. */
  async export(output: string): Promise<void> {
    if (output === "game") {
      if (!this.atlas) {
        this.notify("Nothing to send yet.");
        return;
      }
      this.notify(
        await sendToGame(this.session.storage, "packer", (manifest) => this.gameFiles(manifest)),
        6000
      );
      return;
    }
    if (!this.atlas || this.packing) {
      this.notify(this.packing ? "Still packing…" : "Nothing to export yet.");
      return;
    }
    try {
      const { name, settings } = this.project;
      this.notify("Exporting…", 60_000);
      const files = await this.packer.export({
        name,
        sheets: this.atlas.sheets,
        settings,
        animations: this.animations,
        output: output === "files" ? "files" : "zip",
      });
      for (const { name, mime, bytes } of files) {
        downloadBlob(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }), name);
      }
      const note =
        settings.dataFormat === "gs2d"
          ? await gameExportNote(
              this.session.storage,
              contractAssets(name, this.atlas.sheets, this.animations),
              "packer"
            )
          : null;
      const exported = `Exported ${files.map((f) => f.name).join(", ")}`;
      this.notify(note ? `${exported}. ${note}` : exported, note ? 8000 : 4000);
    } catch (error) {
      this.notify(`Export failed: ${(error as Error).message}`, 6000);
    }
  }

  private thumbnail(): string | undefined {
    const image = this.atlas?.sheets[0]?.image;
    if (!image) return undefined;
    const scale = Math.min(1, 160 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext("2d")?.drawImage(toCanvas(image), 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  }

  private notify(message: string, timeout = 2500): void {
    const target = $("#statMessage");
    target.textContent = message;
    clearTimeout(this.messageTimer);
    this.messageTimer = setTimeout(() => (target.textContent = ""), timeout);
  }

  // ------------------------------------------------------------------ bindings

  private bindDom(): void {
    const commands: Record<string, () => unknown> = {
      open: () => this.files.showBrowser(),
      save: () => this.files.save(),
      undo: () => this.history.undo(),
      redo: () => this.history.redo(),
      fit: () => this.workspace.fitToView(),
    };
    for (const button of document.querySelectorAll<HTMLElement>("[data-command]")) {
      button.addEventListener("click", () => void commands[button.dataset.command!]?.());
    }
    $<SplitButton>("#saveAsButton").addEventListener(SplitButtonEvents.Action, (ev) => {
      if (ev.detail.value === "browser") void this.files.saveCopyInBrowser(this.project.name);
      else void this.files.saveAs();
    });
    $<SplitButton>("#exportButton").addEventListener(
      SplitButtonEvents.Action,
      (ev) => void this.export(ev.detail.value)
    );
    const name = $<HTMLInputElement>("#projectName");
    name.addEventListener("change", () => {
      this.project.setName(name.value);
      name.value = this.project.name;
    });
    // Enter commits a name or number and gives the keyboard back to the shortcuts.
    for (const field of document.querySelectorAll<HTMLInputElement>(
      '#projectName, #sidePanel input[type="number"]'
    )) {
      field.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") field.blur();
      });
    }
    for (const [button, input] of [
      ["#addImages", "#imageInput"],
      ["#addFolder", "#folderInput"],
    ]) {
      const picker = $<HTMLInputElement>(input);
      if (input === "#imageInput") picker.accept = IMPORT_ACCEPT;
      $(button).addEventListener("click", () => picker.click());
      picker.addEventListener("change", () => {
        const files = filesFromInput(picker.files!);
        picker.value = ""; // the same files can be picked again
        void this.importFiles(files);
      });
    }
    const live = $("#addLive");
    live.hidden = !supportsLiveFolders();
    live.addEventListener("click", () => {
      void pickLiveFolder().then(
        (handle) => handle && this.watch(handle),
        (error: Error) => this.notify(`Could not open the folder: ${error.message}`, 5000)
      );
    });
    setInterval(() => {
      if (this.watched.length && document.visibilityState === "visible") void this.scanFolders();
    }, LIVE_INTERVAL);
    $("#removeSprites").addEventListener("click", () => this.remove([...this.selected]));
    $("#outlinesToggle").addEventListener("change", () => this.workspace.requestRender());
    const zoom = (z: number) => ($("#zoomHud").textContent = `${Math.round(z * 100)}%`);
    this.workspace.events.on("camera:changed", (state) => zoom(state.zoom));
    zoom(this.workspace.zoom);
    this.workspace.events.on("pointer:move", ({ world, inside }) => {
      $("#statSprite").textContent = (inside && this.scene.describe(world)) || "—";
    });
  }

  private bindKeys(): void {
    bindKeys(this.workspace.keymap, {
      undo: () => void this.history.undo(),
      redo: () => void this.history.redo(),
      save: () => void this.files.save(),
      saveAs: () => void this.files.saveAs(),
      open: () => void this.files.showBrowser(),
      export: () => void this.export($<SplitButton>("#exportButton").value),
      fit: () => void this.workspace.fitToView(),
      removeSelected: () => this.remove([...this.selected]),
      deselect: () => this.select([]),
    });
  }

  /** Drop images or folders anywhere on the page. */
  private bindDrop(): void {
    const hasFiles = (ev: DragEvent) => ev.dataTransfer?.types.includes("Files") ?? false;
    window.addEventListener("dragover", (ev) => {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      document.body.classList.add("dropping");
    });
    window.addEventListener("dragleave", (ev) => {
      if (ev.relatedTarget === null) document.body.classList.remove("dropping");
    });
    window.addEventListener("drop", (ev) => {
      document.body.classList.remove("dropping");
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      void filesFromDrop(ev.dataTransfer!).then((files) => this.importFiles(files));
    });
  }

  /** Export on save (12.3): the sheets, their images and animations, where the game says. */
  private async gameFiles(manifest: GameManifest): Promise<GameFile[]> {
    if (!this.atlas || !packerWrites(manifest, "spritesheet")) return [];
    const { name, settings } = this.project;
    const exported = await this.packer.export(
      gameRequest(manifest, {
        name,
        sheets: this.atlas.sheets,
        settings,
        animations: this.animations,
      })
    );
    return placeFiles(manifest, exported);
  }

  /**
   * Game sessions (13.3): the badge in the toolbar, and the "Send to game"
   * option, named after the tab's game and offered only while it is linked.
   */
  private mountGame(after: Element, button: string): void {
    const host = document.createElement("span");
    host.hidden = true;
    after.after(host);
    mountGameBadge(host, {
      storage: this.session.storage,
      prepareToLeave: () => this.session.prepareToLeave(),
      onChange: (tab) => {
        const option = document.querySelector<HTMLOptionElement>(`${button} option[value="game"]`);
        if (!option) return;
        const linked = tab.mode === "linked";
        option.disabled = !linked;
        option.textContent = linked ? `Send to ${tab.game.record.name}` : "Send to game";
        option.dataset.hint = linked
          ? "where its gs2d.json says"
          : "open the tool from a game first";
      },
    });
  }
}

/** "Added 3 sprites, updated 1, could not read x.png"; empty when nothing happened. */
function summary(
  result: { added: number; updated: number; removed?: number },
  failed: readonly string[],
  notes: readonly string[] = []
): string {
  const { added, updated, removed = 0 } = result;
  const parts = [
    added ? `added ${added} sprite${added === 1 ? "" : "s"}` : "",
    updated ? `updated ${updated}` : "",
    removed ? `removed ${removed}` : "",
    failed.length ? `could not read ${failed.join(", ")}` : "",
    ...notes,
  ].filter(Boolean);
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
