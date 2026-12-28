import {
  assetPlace,
  checkGame,
  ldtkText,
  levelsFromLdtk,
  nextLevelName,
  readsLdtk,
  starterLdtk,
  type GameManifest,
  type ManifestKind,
  type Requirements,
  type ToolName,
} from "@gs2d/contracts";
import type { GameRecord, Storage } from "@gs2d/core";
import { el } from "@gs2d/ui";
import {
  createManifest,
  currentGame,
  devServer,
  desktopToolFor,
  ensurePermission,
  folderPermission,
  forgetGame,
  isNativeFolder,
  listWorkFiles,
  openGameFolder,
  openInDesktop,
  readGameFiles,
  rememberGame,
  watchFolder,
  sendFileToTool,
  starterManifest,
  toolForFile,
  writeGameFiles,
  type DirectoryHandleLike,
  type FileHandleLike,
  type OpenTarget,
  type GameInfo,
  type ToolId,
  addressGameId,
  linkToGame,
  reopenGame,
  type GameLink,
  gameWindows,
  isNative,
  NativeFile,
  NativeFolder,
  openDesignFile,
  TOOL_FILES,
  withGame,
} from "@gs2d/workspace";
import { FilesPane, type ListedFile, type UnsavedWork } from "./files";
import type { Opener } from "./opening";
import { recall, remember, type Workbench } from "./memory";
import { withMenu, type MenuEntry } from "./menu";
import { TOOLS, toolUrl } from "./tools";
import { kindOf, levelFacts, Pictures } from "./pictures";
import { answers, PreviewPane } from "./preview";
import { Inspector } from "./inspector";
import { Reports } from "./reports";
import { drawingNames, isDrawingPath } from "../../packer/src/io/drawings";

/*
 * The game the studio works for (roadmap 12.2), from its gs2d.json: its
 * window is the workbench (files, the running game, the chosen file), and
 * the start page opens one. The tools check what they export against it.
 */

const KINDS: { kind: ManifestKind; label: string }[] = [
  { kind: "spritesheet", label: "Sprite sheets" },
  { kind: "animation", label: "Animations" },
  { kind: "level", label: "Levels" },
  { kind: "sound", label: "Sounds" },
];
/** The tools there are; a `gs2d.json` may still name Levels, which LDtk took over from. */
const TOOL_NAMES: Partial<Record<ToolName, string>> = {
  pixel: "Pixel",
  packer: "Packer",
  sound: "Sound",
};

type PickerWindow = typeof globalThis & {
  showOpenFilePicker?: (options: unknown) => Promise<FileHandleLike[]>;
  showDirectoryPicker?: (options: unknown) => Promise<DirectoryHandleLike>;
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function contractText(manifest: GameManifest, kind: ManifestKind): string {
  const use = manifest.contracts[kind];
  if (kind === "level" && readsLdtk(manifest)) return "LDtk projects";
  if (typeof use !== "object") return `version ${use}`;
  const features = use.features?.length ? ` with ${use.features.join(", ")}` : "";
  return `version ${use.version}${features}`;
}

/** What the game asks for, each by its name. */
function requirements(requires: Requirements | undefined): [name: string, value: string][] {
  const asked: [string, string][] = [];
  const clips = requires?.animation?.clips ?? [];
  if (clips.length) asked.push(["Animations", `${plural(clips.length, "clip")} the game asks for`]);
  const grids = Object.entries(requires?.level?.grids ?? {});
  if (grids.length) {
    asked.push([
      "Level grids",
      grids.map(([name, values]) => `${name} (${values.join(", ")})`).join("; "),
    ]);
  }
  const entities = requires?.level?.entities ?? [];
  if (entities.length) asked.push(["Entities", entities.join(", ")]);
  const { size, rules = [] } = requires?.level ?? {};
  const parts = [
    ...(size?.columns ? [plural(size.columns, "column")] : []),
    ...(size?.rows ? [plural(size.rows, "row")] : []),
    ...(size?.tileSize ? [`cells of ${plural(size.tileSize, "pixel")}`] : []),
  ];
  if (parts.length) asked.push(["Level size", parts.join(", ")]);
  if (rules.length)
    asked.push(["Level rules", `${plural(rules.length, "rule")}, checked on every save`]);
  return asked;
}

function placesTable(manifest: GameManifest): HTMLElement {
  const rows = KINDS.flatMap(({ kind, label }) => {
    const place = assetPlace(manifest, kind);
    if (!place) return [];
    const path = place.dir ? `${place.dir}/${place.file}` : place.file;
    return [
      el(
        "tr",
        {},
        el("th", { scope: "row", textContent: label }),
        el("td", { textContent: contractText(manifest, kind) }),
        el(
          "td",
          {},
          el("code", { textContent: path }),
          ...(place.sets === undefined
            ? []
            : [", sets in ", el("code", { textContent: place.sets })])
        ),
        el("td", {
          textContent:
            kind === "level" && readsLdtk(manifest)
              ? "LDtk"
              : place.tools.flatMap((t) => TOOL_NAMES[t] ?? []).join(", "),
        })
      ),
    ];
  });
  return el(
    "table",
    { className: "game-places" },
    el(
      "thead",
      {},
      el(
        "tr",
        {},
        ...["Reads", "Format", "Written to", "Made in"].map((t) =>
          el("th", { scope: "col", textContent: t })
        )
      )
    ),
    el("tbody", {}, ...rows)
  );
}

function download(name: string, text: string): void {
  const link = el("a", {
    href: URL.createObjectURL(new Blob([text], { type: "application/json" })),
    download: name,
  });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** Downloads a starting gs2d.json to put in a game's folder. */
const downloadStarter = () =>
  download("gs2d.json", `${JSON.stringify(starterManifest("My game"), null, 2)}\n`);

/** The levels of a game's LDtk projects: every name in use, and a project to start others from. */
function ldtkLevels(files: ReadonlyMap<string, string>): { names: string[]; like?: unknown } {
  const names: string[] = [];
  let like: unknown;
  for (const [path, text] of files) {
    if (!path.endsWith(".ldtk")) continue;
    names.push(path.slice(path.lastIndexOf("/") + 1, -".ldtk".length));
    try {
      const project: unknown = JSON.parse(text);
      const { levels } = levelsFromLdtk(project);
      names.push(...levels.map((l) => l.id));
      if (levels.length) like ??= project;
    } catch {
      // The check names it.
    }
  }
  return { names, like };
}

/** A game opened as a folder: its handle is a folder's. */
const folderOf = (game: GameInfo | null): DirectoryHandleLike | null => {
  const handle = game?.record.handle as { kind?: string } | null | undefined;
  return handle?.kind === "directory" ? (handle as DirectoryHandleLike) : null;
};

/** The parts of the page the game's window fills. */
export interface GameViews {
  /** In the bar at the top: the game's name, with its menu. */
  menu: HTMLElement;
  /** On the start page: opening a game. */
  games: HTMLElement;
  files: HTMLElement;
  stageBar: HTMLElement;
  preview: HTMLElement;
  gallery: HTMLElement;
  reports: HTMLElement;
  details: HTMLElement;
}

export interface GameHost {
  /** Tells the user what happened. */
  say: (message: string) => void;
  /** The active game changed here, or what shows for it: the rest of the page follows. */
  changed: () => void;
  /** What "New…" offers from the tools. */
  newWork: () => readonly MenuEntry[];
  /** What a file opens in, its main one first. */
  programsFor: (name: string, native: boolean) => OpenTarget[];
}

/** How often the shown output of a running dev server is read again, in ms. */
const OUTPUT_EVERY = 1500;

export class GameView {
  private game: GameInfo | null = null;
  /** A folder picked without a gs2d.json, waiting for "Create gs2d.json here". */
  private bare: DirectoryHandleLike | null = null;

  private readonly preview: PreviewPane;
  private readonly files: FilesPane;
  private readonly reports: Reports;
  private readonly inspector: Inspector;
  private readonly name = el("button", { className: "btn game-button" });
  private readonly nameText = el("strong", { className: "game-name" });

  constructor(
    private readonly storage: Storage,
    private readonly views: GameViews,
    private readonly host: GameHost
  ) {
    this.preview = new PreviewPane(
      views.preview,
      async (level) => (await this.link?.playLevel(level)) ?? "The game isn't running.",
      () => this.showStage()
    );
    this.reports = new Reports(views.reports, (tab) => this.left({ tab }));
    this.inspector = new Inspector(
      (message) => this.say(message),
      (paused) => this.reports.setPaused(paused)
    );
    this.reports.inspector.append(this.inspector.root);
    this.reports.shows = () => this.inspector.setShown(this.reports.isShown("inspector"));
    this.files = new FilesPane(
      views.files,
      views.gallery,
      views.details,
      this.newMenu(),
      (file, level) => void this.play(file.path, level),
      (change) => this.left(change)
    );
    this.name.append(el("span", { className: "game-dot" }), this.nameText);
    views.menu.append(withMenu(this.name, () => this.menuEntries()));
    views.stageBar.append(
      ...this.preview.controls,
      this.runningStatus,
      this.startButton,
      this.showButton,
      this.hideButton,
      this.stopButton
    );
    // A server started in a terminal is there when the user comes back to the studio.
    addEventListener("focus", () => void this.lookForServer());
  }

  /** Keeps how this game's window is left. */
  private left(change: Workbench): void {
    if (this.game) remember(this.game.record.id, change);
  }

  /** The game whose window was put back as it was left. */
  private restored: string | null = null;

  /** Puts the window back as it was left, once for each game it shows. */
  private restore(): void {
    const id = this.game?.record.id;
    if (!id || id === this.restored) return;
    this.restored = id;
    const kept = recall(id);
    this.files.restore(kept);
    this.reports.restore(kept.tab);
    const address = this.game?.manifest?.devServer;
    if (!kept.shown || !address || !folderOf(this.game)) return;
    // Only a game that runs: starting one is up to the user.
    void answers(address).then((there) => {
      if (there && id === this.game?.record.id && !this.preview.isOpen) this.preview.open();
    });
  }

  /** What the window shows: a game's workbench, or the start page. */
  get isOpen(): boolean {
    return this.game !== null && this.bare === null;
  }

  async load(): Promise<void> {
    this.game = await currentGame(this.storage);
    this.others = (await this.storage.games.list()).filter((g) => g.id !== this.game?.record.id);
    this.render();
  }

  /** The unsaved work there is for this window. */
  setUnsaved(unsaved: readonly UnsavedWork[]): void {
    this.files.setUnsaved(unsaved);
  }

  /** "New…": a level for a game that reads LDtk, and what the tools start. */
  newMenu(): HTMLElement {
    const button = el("button", { className: "btn new-button", textContent: "New…" });
    return withMenu(button, () => [
      ...(this.readsLdtk
        ? [
            { heading: "LDtk" },
            {
              label: "Level file",
              hint: "The game's layers and entities",
              id: "newLdtk",
              action: () => {
                void this.newLdtkLevel()
                  .catch((error: Error) => error.message)
                  .then((message) => this.host.say(message));
              },
            },
          ]
        : []),
      ...this.host.newWork(),
    ]);
  }

  /** Asks for a work file and opens it in its program, without a game. */
  async openFile(): Promise<void> {
    const picker = (globalThis as PickerWindow).showOpenFilePicker;
    if (!picker) return;
    try {
      const endings = Object.values(TOOL_FILES)
        .flat()
        .filter((ending) => ending.lastIndexOf(".") === 0);
      const [handle] = await picker({
        id: "gs2d-work",
        types: [
          {
            description: "Work files",
            accept: {
              "application/octet-stream": isNative() ? [...endings, ".ldtk"] : endings,
            },
          },
        ],
      });
      if (!handle?.getFile) return;
      const native = handle instanceof NativeFile;
      const [target] = this.host.programsFor(handle.name, native);
      if (target && "tool" in target) await this.openIn(target.tool, handle);
      else if (target && native) {
        this.host.say(`Opening ${handle.name} in ${target.name}.`);
        await openDesignFile(handle, target.path);
      } else this.host.say(`${handle.name} isn't a Game Studio 2D work file.`);
    } catch (error) {
      if ((error as Error).name !== "AbortError") this.host.say((error as Error).message);
    }
  }

  private async openIn(tool: ToolId, handle: FileHandleLike): Promise<void> {
    location.assign(
      await sendFileToTool(
        this.storage,
        handle,
        tool,
        new URL("./", location.href),
        this.game?.record.id ?? null
      )
    );
  }

  /** Games opened before, to open again (the studio keeps them). */
  private others: GameRecord[] = [];

  /** Ends the session: the game's windows close, and the start window comes back. */
  private async close(): Promise<void> {
    if (isNative()) await gameWindows.close();
    else location.assign("./");
  }

  private async reopen(id: string): Promise<void> {
    await reopenGame(this.storage, id);
    if (this.goTo(id)) return;
    this.bare = null;
    this.render();
    this.host.changed();
  }

  /**
   * A game has a window of its own: the start window turns into it, a
   * game's window opens another. `true` when the game goes there.
   */
  private goTo(id: string): boolean {
    if (addressGameId(location.search) === id) return false;
    location.assign(withGame(location.href.split(/[?#]/)[0], id));
    return true;
  }

  /** Asks for a gs2d.json. */
  private async pick(): Promise<void> {
    const picker = (globalThis as PickerWindow).showOpenFilePicker;
    if (!picker) return;
    try {
      const [handle] = await picker({
        id: "gs2d-game",
        types: [{ description: "Game manifest", accept: { "application/json": [".json"] } }],
      });
      if (handle?.getFile) await this.open(await handle.getFile(), handle);
    } catch (error) {
      if ((error as Error).name !== "AbortError") this.say((error as Error).message);
    }
  }

  /** Asks for the game's folder. */
  private async pickFolder(): Promise<void> {
    const picker = (globalThis as PickerWindow).showDirectoryPicker;
    if (!picker) return;
    try {
      await this.openFolder(await picker({ id: "gs2d-game-folder", mode: "readwrite" }));
    } catch (error) {
      if ((error as Error).name !== "AbortError") this.say((error as Error).message);
    }
  }

  private async openFolder(dir: DirectoryHandleLike, said?: string): Promise<void> {
    const game = await openGameFolder(this.storage, dir);
    if (!game) {
      this.bare = dir;
      this.render();
      this.host.changed();
      this.say(`${dir.name} has no gs2d.json yet.`);
      return;
    }
    this.bare = null;
    if (this.goTo(game.record.id)) return;
    const before = this.game?.record.name;
    if (said && before && before !== game.record.name) {
      said = `The game is called ${game.record.name} now.`;
    }
    this.game = game;
    this.render();
    this.host.changed();
    this.say(
      game.manifest
        ? (said ?? `${game.record.name} is open. Work files saved in its folder export into it.`)
        : "Its gs2d.json has problems; fix them and read it again."
    );
  }

  /** Writes a starter gs2d.json into the picked folder. */
  private async createHere(): Promise<void> {
    const dir = this.bare;
    if (!dir) return;
    const game = await createManifest(this.storage, dir, starterManifest(dir.name));
    this.bare = null;
    if (this.goTo(game.record.id)) return;
    this.game = game;
    this.render();
    this.host.changed();
    this.say(`Wrote gs2d.json into ${dir.name}; edit it for your game, then read it again.`);
  }

  private async open(file: File, handle: FileHandleLike | null): Promise<void> {
    this.bare = null;
    const game = await rememberGame(this.storage, await file.text(), file.name, handle);
    if (this.goTo(game.record.id)) return;
    this.game = game;
    this.render();
    this.host.changed();
    this.say(
      this.game.manifest
        ? `${this.game.record.name} is open. The tools check their exports against it.`
        : `${file.name} has problems; fix them and open it again.`
    );
  }

  /** Reads the game's gs2d.json again from its folder or file. */
  private async reload(): Promise<void> {
    const dir = folderOf(this.game);
    if (dir) {
      if (await folderPermission(dir, "readwrite")) await this.openFolder(dir);
      else await this.pickFolder();
      return;
    }
    const handle = this.game?.record.handle as FileHandleLike | null;
    if (!handle?.getFile || !(await ensurePermission(handle, "read"))) {
      await this.pick();
      return;
    }
    await this.open(await handle.getFile(), handle);
  }

  /** Takes a game off the list; its files stay. */
  private async forget({ id, name }: GameRecord): Promise<void> {
    if (!confirm(`Take ${name} off this list? Its files stay as they are.`)) return;
    await forgetGame(this.storage, id);
    await this.load();
  }

  /** Whether the open game's levels are LDtk projects, so New offers one. */
  get readsLdtk(): boolean {
    return this.game?.manifest ? readsLdtk(this.game.manifest) : false;
  }

  /**
   * Writes a new LDtk project into the game's levels folder, with the game's
   * layers, values and entities, and opens it. Without the game's folder the
   * file is downloaded. Returns what happened.
   */
  async newLdtkLevel(): Promise<string> {
    const { game } = this;
    if (!game?.manifest) return "Open a game first.";
    const { manifest } = game;
    const newId = () => crypto.randomUUID();
    const dir = folderOf(game);
    if (!dir) {
      const level = nextLevelName([]);
      download(`${level}.ldtk`, ldtkText(starterLdtk(manifest, { level, newId })));
      return `Downloaded ${level}.ldtk; put it in the game's levels folder.`;
    }
    if (!(await folderPermission(dir, "readwrite"))) return "The folder can't be written.";
    const { names, like } = ldtkLevels(await readGameFiles({ ...game, dir }));
    const level = nextLevelName(names);
    const place = assetPlace(manifest, "level")!;
    const path = `${place.dir ? `${place.dir}/` : ""}${place.file.replace("{id}", level)}`;
    await writeGameFiles(dir, [
      { path, data: ldtkText(starterLdtk(manifest, { level, newId, like })) },
    ]);
    this.render();
    return `Wrote ${path}. ${await openInDesktop(dir, path, "LDtk")}`;
  }

  // ------------------------------------------------------------------ the check

  /** Checks the game's files against its gs2d.json, as `vp run game:check` does. */
  private async showCheck(): Promise<void> {
    const { game } = this;
    const dir = folderOf(game);
    if (!game || !dir) return;
    const list = this.reports.problems;
    const turn = ++this.checks;
    const folder = { ...game, dir };
    // Checking again after a change keeps the last result until there is a new one.
    if (!list.hasChildNodes()) {
      list.replaceChildren(el("p", { className: "hint", textContent: "Checking…" }));
    }
    let report;
    try {
      const drawings = await Promise.all(
        (await listWorkFiles(folder, isDrawingPath)).map(async ({ path, handle }) => {
          const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
          return [path, await drawingNames(bytes, path)] as const;
        })
      );
      report = checkGame(await readGameFiles(folder), new Map(drawings));
    } catch (error) {
      report = { errors: [`It couldn't be checked: ${(error as Error).message}`], warnings: [] };
    }
    if (turn !== this.checks) return; // a newer one is on its way
    const { errors, warnings } = report;
    const lines = (className: string, texts: readonly string[]) =>
      texts.length
        ? [el("ul", { className }, ...texts.map((textContent) => el("li", { textContent })))]
        : [];
    list.replaceChildren(
      ...lines("game-problems", errors),
      ...lines("game-notes", warnings),
      ...(errors.length ? [] : [el("p", { className: "hint", textContent: "No problems." })]),
      this.button("Check again", () => this.showCheck(), "checkGame")
    );
    this.reports.setProblems(errors.length);
    // Each problem starts with the file it is in.
    this.files.setWrong(new Set(errors.map((e) => e.split(": ")[0])));
  }

  private checks = 0;

  // ------------------------------------------------------------------ the work files

  private pictures: { of: string; made: Pictures } | null = null;
  private listings = 0;

  /** The work files in the game's folder, each with the programs that open it. */
  private async showWorkFiles(ask: boolean): Promise<void> {
    const { game } = this;
    const dir = folderOf(game);
    if (!game || !dir) return;
    const turn = ++this.listings;
    const granted =
      ask || !dir.queryPermission
        ? await folderPermission(dir, "readwrite")
        : (await dir.queryPermission({ mode: "readwrite" })) === "granted";
    if (!granted) {
      this.files.setNote(
        this.button("Show its work files", () => this.showWorkFiles(true), "showWorkFiles")
      );
      return;
    }
    void this.showCheck();
    const found = await listWorkFiles(
      { ...game, dir },
      (name) => toolForFile(name) !== null || desktopToolFor(name) !== null
    );
    const files = await Promise.all(
      found.map(async ({ path, handle }): Promise<ListedFile> => {
        const isLdtk = /\.ldtk$/i.test(path);
        const levels = isLdtk
          ? levelFacts(await (await handle.getFile()).text().catch(() => ""))
          : [];
        return { path, handle, levels, openers: this.openersOf(dir, path, handle) };
      })
    );
    if (turn !== this.listings) return;
    this.preview.setLevels(
      files.flatMap((f) => f.levels.map((l) => ({ file: f.path, level: l.name })))
    );
    if (!files.length) {
      const where = game.manifest?.workFiles ?? "the game's folder";
      this.files.setNote(
        el("p", {
          className: "hint",
          textContent: `No work files yet. Save one in ${where} (a tool's Save as starts there), and it exports into the game on every save.`,
        })
      );
      return;
    }
    // Pictures are kept as long as they are of the same game.
    const of = `${game.record.id} ${game.record.manifest}`;
    if (this.pictures?.of !== of) {
      this.pictures = { of, made: new Pictures(dir, game.manifest) };
    }
    this.files.setFiles(files, this.pictures.made);
  }

  /** The programs a file opens in, its main one first. */
  private openersOf(dir: DirectoryHandleLike, path: string, handle: FileHandleLike): Opener[] {
    return this.host.programsFor(handle.name, isNativeFolder(dir)).map((target) => ({
      name: target.name,
      open: () => {
        if ("tool" in target) return void this.openIn(target.tool, handle);
        this.say(`Opening ${path}…`);
        void openInDesktop(dir, path, target.name, target.path).then((message) =>
          this.say(message)
        );
      },
    }));
  }

  private stopWatching: () => void = () => undefined;
  private watched: string | null = null;

  /** The desktop app says when the folder changes: the lists and the check follow. */
  private async watch(dir: DirectoryHandleLike | null): Promise<void> {
    const path = isNativeFolder(dir) ? dir.path : null;
    if (path === this.watched) return;
    this.stopWatching();
    this.stopWatching = () => undefined;
    this.watched = path;
    this.reports.clear();
    if (!isNativeFolder(dir)) return;
    void gameWindows.opened(dir).catch((error: unknown) => {
      console.warn("The game's tools aren't opened again", error);
    });
    try {
      const stop = await watchFolder(dir, (paths) => {
        if (paths.includes("gs2d.json")) void this.openFolder(dir, "Read gs2d.json again.");
        else this.refresh();
        this.assetsChanged(paths);
      });
      if (this.watched === path) this.stopWatching = stop;
      else stop();
    } catch (error) {
      console.warn("The game's folder isn't watched", error);
    }
  }

  /** Files changed, or what opens them: the lists and the check follow. */
  refresh(): void {
    if (this.game?.manifest) void this.showWorkFiles(false);
  }

  // ------------------------------------------------------------------ the running game

  private link: GameLink | null = null;
  private linkedTo: string | null = null;
  private readonly runningStatus = el("p", { className: "hint", id: "runningGame" });
  private readonly startButton = this.barButton("startServer", "Start the game", () =>
    this.startServer()
  );
  private readonly stopButton = this.barButton("stopServer", "Stop", () => this.stopServer());
  private readonly showButton = this.barButton("showGame", "Show the game", () =>
    this.showGame(true)
  );
  private readonly hideButton = this.barButton("closePreview", "Hide", () => this.showGame(false));

  /** The user shows or hides the game. */
  private showGame(shown: boolean): void {
    if (shown) this.preview.open();
    else this.preview.close();
    this.left({ shown });
  }

  private barButton(id: string, textContent: string, action: () => Promise<void> | void) {
    const button = el("button", { id, className: "btn", textContent, hidden: true });
    button.addEventListener("click", () => void action());
    return button;
  }

  /** The dev server, as the desktop app runs it; `null` where nothing here can start one. */
  private server: { command: string | null; running: boolean; lines: string[] } | null = null;
  /** Something answers at the game's address that the studio didn't start. */
  private elsewhere = false;

  /** Follows the game at its dev server (roadmap 13.4), while this window shows it. */
  private linkTo(address: string | null): void {
    if (address !== this.linkedTo) {
      this.link?.stop();
      this.linkedTo = address;
      this.link = address
        ? linkToGame(address, () => {
            this.showStage();
            this.inspector.again();
          })
        : null;
      this.inspector.setLink(this.link);
    }
    this.showStage();
  }

  /** The bar over the game: what runs, and what can be done about it. */
  private showStage(): void {
    const pages = this.link?.pages ?? [];
    this.preview.setPages(pages);
    this.files.setPlayable(pages.some((p) => p.can.includes("level")));
    const { server } = this;
    const address = this.game?.manifest?.devServer;
    const canShow = Boolean(address && folderOf(this.game));
    const shown = this.preview.isOpen;
    const running = Boolean(server?.running);
    const isThere = running || this.elsewhere || pages.length > 0;
    const canStart = canShow && Boolean(server?.command) && !isThere;
    this.runningStatus.textContent = pages.length
      ? pages
          .map(({ game, level }) =>
            level ? `${game} plays ${level.level} (${level.file}).` : `${game} is running.`
          )
          .join(" ")
      : !address
        ? "Name the game's devServer in its gs2d.json to run it here."
        : isThere
          ? "The game's dev server is running."
          : canStart || shown
            ? "The game isn't running."
            : "The game isn't running. Start its dev server to play it here.";
    this.startButton.hidden = !canStart || shown;
    this.startButton.title = server?.command ?? "";
    this.stopButton.hidden = !running;
    this.showButton.hidden = !canShow || shown || canStart;
    this.hideButton.hidden = !shown || running;
    this.views.gallery.hidden = shown;
    this.name.classList.toggle("is-running", isThere);
    this.name.title = isThere ? "The game is running" : "";
  }

  private async play(file: string, level: string): Promise<void> {
    this.say(`Asking the game to play ${level}…`);
    this.say((await this.link?.playLevel({ file, level })) ?? "");
  }

  /** Lists what changed, and tells the game which files of its asset folders did. */
  private assetsChanged(paths: string[]): void {
    const manifest = this.game?.manifest;
    if (!manifest) return;
    const folders = KINDS.flatMap(({ kind }) => {
      const place = assetPlace(manifest, kind);
      return place ? [place.dir, ...(place.sets ? [place.sets] : [])] : [];
    });
    const isAsset = (p: string) => folders.some((dir) => !dir || p.startsWith(`${dir}/`));
    const told = this.link?.pages.some((p) => p.can.includes("assets")) ?? false;
    this.reports.add(
      paths.filter((p) => isAsset(p) || kindOf(p) !== "other" || p === "gs2d.json"),
      (p) => told && isAsset(p)
    );
    void this.link?.assetsChanged(paths.filter(isAsset));
  }

  private outputTimer: ReturnType<typeof setTimeout> | undefined;

  /** Reads how the game's dev server is, and says it. */
  private async showServer(): Promise<void> {
    clearTimeout(this.outputTimer);
    const dir = folderOf(this.game);
    const url = this.game?.manifest?.devServer;
    const root = this.reports.server;
    const hint = (textContent: string) => el("p", { className: "hint", textContent });
    if (!url || !isNativeFolder(dir)) {
      this.server = null;
      root.replaceChildren(
        hint(
          url
            ? `The game is expected at ${url}. The desktop app can start it; here, start it yourself.`
            : "The game's gs2d.json names no devServer."
        )
      );
      this.showStage();
      return;
    }
    const before = this.server?.running;
    try {
      this.server = await devServer.status(dir);
    } catch (error) {
      this.server = null;
      root.replaceChildren(hint((error as Error).message));
      this.showStage();
      return;
    }
    if (dir !== folderOf(this.game)) return;
    const { command, running, lines } = this.server;
    const atEnd = root.parentElement!.scrollTop + root.parentElement!.clientHeight;
    const follow = atEnd >= root.parentElement!.scrollHeight - 4;
    root.replaceChildren(
      hint(
        !command
          ? `The game's package.json has no "dev" or "start" script to run.`
          : running
            ? `${command} runs at ${url}. It stops when the studio closes.`
            : lines.length
              ? `${command} has stopped. The last it wrote:`
              : `Not started from the studio. Start runs ${command}, for ${url}.`
      ),
      ...(lines.length
        ? [el("pre", { className: "game-output", textContent: lines.join("\n") })]
        : [])
    );
    if (follow) root.parentElement!.scrollTop = root.parentElement!.scrollHeight;
    if (running && !before) this.preview.open();
    if (!running && before) {
      this.preview.close();
      if (!this.stopping) this.reports.select("server"); // it ended by itself: its last words
      this.stopping = false;
    }
    this.showStage();
    if (running) this.outputTimer = setTimeout(() => void this.showServer(), OUTPUT_EVERY);
  }

  private stopping = false;

  private async startServer(): Promise<void> {
    const dir = folderOf(this.game);
    if (!isNativeFolder(dir)) return;
    this.startButton.disabled = true;
    try {
      await devServer.start(dir);
    } catch (error) {
      this.say((error as Error).message);
    } finally {
      this.startButton.disabled = false;
    }
  }

  private async stopServer(): Promise<void> {
    const dir = folderOf(this.game);
    if (!isNativeFolder(dir)) return;
    this.stopping = true;
    try {
      await devServer.stop(dir);
    } catch (error) {
      this.stopping = false;
      this.say((error as Error).message);
    }
  }

  /** Whether a dev server the studio didn't start is there already. */
  private async lookForServer(): Promise<void> {
    const address = this.game?.manifest?.devServer;
    if (!address || this.server?.running) return;
    this.elsewhere = await answers(address);
    this.showStage();
  }

  // ------------------------------------------------------------------ for AI agents

  /** What this window shows, for an agent (roadmap 15.2). */
  async agentState() {
    const { game, server } = this;
    const place = (handle: unknown) => (handle instanceof NativeFolder ? handle.path : null);
    return {
      game: game && { name: game.record.name, folder: place(game.record.handle) },
      games: (await this.storage.games.list()).map((g) => ({
        name: g.name,
        folder: place(g.handle),
      })),
      files: this.files.listed.map(({ path, openers }) => ({
        path,
        programs: openers.map((o) => o.name),
      })),
      problems: this.reports.problems.innerText,
      server: {
        address: game?.manifest?.devServer ?? null,
        command: server?.command ?? null,
        running: Boolean(server?.running) || this.elsewhere,
        startedHere: Boolean(server?.running),
        lines: server?.lines.slice(-20) ?? [],
      },
      shown: this.preview.isOpen,
      playing: this.link?.pages.map(({ game: name, level }) => ({ game: name, level })) ?? [],
    };
  }

  /** Opens a game the studio knows by its folder, a work file in a program, or an empty tool. */
  async agentOpen({ folder, path, program, tool }: Record<string, unknown>): Promise<string> {
    if (typeof folder === "string") {
      const same = (p: string) => p.replaceAll("\\", "/").toLowerCase();
      const record = (await this.storage.games.list()).find(
        ({ handle }) => handle instanceof NativeFolder && same(handle.path) === same(folder)
      );
      if (!record)
        throw new Error(
          "The studio doesn't know this game yet: the user has to open its folder once."
        );
      if (record.id !== this.game?.record.id) await this.reopen(record.id);
      return `Opened ${record.name}.`;
    }
    if (typeof path === "string") {
      const file = this.files.listed.find((f) => f.path === path);
      if (!file) throw new Error(`"${path}" isn't among the game's work files.`);
      const opener = program ? file.openers.find((o) => o.name === program) : file.openers[0];
      if (!opener) {
        throw new Error(
          `It opens in ${file.openers.map((o) => o.name).join(", ") || "nothing here"}.`
        );
      }
      opener.open();
      return `Opening ${path} in ${opener.name}.`;
    }
    const wanted = TOOLS.find((t) => t.id === tool);
    if (!wanted) throw new Error("There is nothing to open.");
    location.assign(toolUrl(wanted.id, undefined, this.game?.record.id ?? null));
    return `Opened ${wanted.name}.`;
  }

  /** Runs, shows or plays the game, as the buttons do; starting it may ask the user. */
  async agentGame({ do: what, file, level }: Record<string, unknown>): Promise<string> {
    const dir = folderOf(this.game);
    if (!isNativeFolder(dir) || !this.game?.manifest?.devServer) {
      throw new Error("The game's gs2d.json names no devServer.");
    }
    if (what === "start") {
      return (await devServer.start(dir)) ? "Started." : "The user didn't want it to start.";
    }
    if (what === "stop") {
      if (!this.server?.running) throw new Error("The studio didn't start the game.");
      await this.stopServer();
      return "Stopped.";
    }
    if (what === "show") {
      this.preview.open();
      return "Shown in the studio's window.";
    }
    if (what === "hide") {
      this.preview.close();
      return "Hidden.";
    }
    if (what === "play" && typeof file === "string" && typeof level === "string") {
      return (await this.link?.playLevel({ file, level })) ?? "The game isn't running.";
    }
    throw new Error("Name the file and the level to play.");
  }

  // ------------------------------------------------------------------ drawing it

  private say(text: string): void {
    this.host.say(text);
  }

  private button(label: string, action: () => Promise<void> | void, id?: string): HTMLElement {
    const button = el("button", { className: "btn", textContent: label });
    if (id) button.id = id;
    button.addEventListener("click", () => void action());
    return button;
  }

  private stopServerNews: () => void = () => undefined;

  private menuEntries(): MenuEntry[] {
    return [
      { label: "Game details", id: "gameDetails", action: () => this.showFacts() },
      {
        label: this.game?.record.handle ? "Read again" : "Open again…",
        hint: "gs2d.json and the files",
        id: "reloadGame",
        action: () => void this.reload(),
      },
      "rule",
      ...(this.others.length
        ? [
            { heading: "Open another game" },
            ...this.others.map(({ id, name }) => ({
              label: name,
              action: () => void this.reopen(id),
            })),
          ]
        : []),
      { label: "Open game folder…", id: "openGameFolder", action: () => void this.pickFolder() },
      { label: "Open just a gs2d.json…", id: "openGame", action: () => void this.pick() },
      "rule",
      { label: "Close game", id: "closeGame", action: () => void this.close() },
    ];
  }

  /** What the game reads and asks for, from its gs2d.json. */
  private showFacts(): void {
    const { game } = this;
    if (!game) return;
    const { record, manifest, errors } = game;
    const dir = folderOf(game);
    const close = el("button", { className: "btn", textContent: "Close" });
    const place = (name: string, path: string | undefined) =>
      path ? [[name, el("code", { textContent: path })] as const] : [];
    const facts = [
      ...(manifest ? requirements(manifest.requires) : []),
      ...place("Work files", manifest?.workFiles),
      ...place("Dev server", manifest?.devServer),
      ...place("Folder", dir ? (isNativeFolder(dir) ? dir.path : dir.name) : undefined),
    ];
    const dialog = el(
      "dialog",
      { className: "dialog", id: "gameFacts" },
      el(
        "div",
        { className: "dialog-header" },
        el("h2", { id: "gameFactsTitle", textContent: record.name }),
        close
      ),
      el(
        "div",
        { className: "dialog-body" },
        manifest ? placesTable(manifest) : this.problemList(errors),
        el(
          "dl",
          { className: "game-facts" },
          ...facts.flatMap(([name, value]) => [
            el("dt", { textContent: name }),
            el("dd", {}, value),
          ])
        )
      )
    );
    dialog.setAttribute("aria-labelledby", "gameFactsTitle");
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  }

  private problemList(errors: readonly string[]): HTMLElement {
    return el(
      "div",
      { className: "game-broken" },
      el("p", { textContent: "This gs2d.json has problems:" }),
      el(
        "ul",
        { className: "game-problems" },
        ...errors.map((textContent) => el("li", { textContent }))
      )
    );
  }

  /** The start page's part: opening a game. */
  private renderGames(): void {
    const { games } = this.views;
    const title = (textContent: string) => el("h1", { id: "gamesTitle", textContent });
    if (this.bare) {
      games.replaceChildren(
        title(this.bare.name),
        el("p", {
          className: "hint",
          textContent: `${this.bare.name} has no gs2d.json. Create one to say what the game reads and where each kind of asset goes.`,
        }),
        el(
          "div",
          { className: "button-row" },
          this.button("Create gs2d.json here", () => this.createHere(), "createManifest"),
          this.button("Not now", () => {
            this.bare = null;
            this.render();
            this.host.changed();
          })
        )
      );
      return;
    }
    const open = this.button("Open game folder…", () => this.pickFolder(), "openGameFolder");
    open.classList.add("btn-primary");
    const listed = this.others.map((record) => {
      const { handle, name, openedAt } = record;
      const place = isNativeFolder(handle)
        ? handle.path
        : ((handle as { name?: string } | null)?.name ?? "gs2d.json");
      const picture = el("span", { className: "picture" });
      picture.dataset.letter = name.slice(0, 1).toUpperCase();
      const button = el(
        "button",
        { className: "game-card", title: `Open ${name}` },
        picture,
        el(
          "span",
          { className: "game-card-text" },
          el("strong", { textContent: name }),
          el("small", { textContent: place }),
          el("small", {
            textContent: `Opened ${new Date(openedAt).toLocaleDateString(undefined, { dateStyle: "medium" })}`,
          })
        )
      );
      button.setAttribute("aria-label", name);
      button.addEventListener("click", () => void this.reopen(record.id));
      const forget = el("button", { className: "bar-button", textContent: "Forget" });
      forget.setAttribute("aria-label", `Forget ${name}`);
      forget.addEventListener("click", () => void this.forget(record));
      return el("li", {}, button, forget);
    });
    games.replaceChildren(
      title("Open a game"),
      el("ul", { className: "game-others" }, ...listed),
      el("p", {
        className: "hint",
        textContent:
          "Open your game's folder to see its files, run it, and have the tools export into it. Its gs2d.json says what the game reads.",
      }),
      el(
        "div",
        { className: "button-row" },
        open,
        this.button("Open just a gs2d.json…", () => this.pick(), "openGame"),
        this.button("Download a starter gs2d.json", downloadStarter)
      )
    );
  }

  private render(): void {
    this.stopServerNews();
    this.stopServerNews = () => undefined;
    void this.watch(folderOf(this.game));
    const { game } = this;
    const address = game?.manifest?.devServer;
    this.nameText.textContent = game?.record.name ?? "";
    this.views.menu.hidden = !this.isOpen;
    // Several games are open at once: the taskbar tells them apart.
    if (game) document.title = `${game.record.name} — Game Studio 2D`;
    this.renderGames();
    this.preview.setGame(
      game && address && folderOf(game) ? { name: game.record.name, url: address } : null
    );
    this.linkTo(address ?? null);
    if (!game) return;
    this.restore();
    this.reports.setWatched(isNativeFolder(folderOf(game)));
    const { manifest, errors } = game;
    if (!manifest) {
      this.reports.problems.replaceChildren(this.problemList(errors));
      this.reports.setProblems(errors.length);
      this.reports.select("problems");
      this.files.setNote(
        el("p", {
          className: "hint",
          textContent: "Its gs2d.json has problems. Fix them, and read it again.",
        }),
        this.button("Read again", () => this.reload())
      );
    } else if (folderOf(game)) this.refresh();
    else {
      this.reports.problems.replaceChildren(
        el("p", { className: "hint", textContent: "Open the game's folder to check its files." })
      );
      this.reports.setProblems(0);
      this.files.setNote(
        el("p", {
          className: "hint",
          textContent: `Open the game's folder to list its work files${manifest.workFiles ? ` (${manifest.workFiles})` : ""} and export on save.`,
        }),
        this.button("Open game folder…", () => this.pickFolder())
      );
    }
    void this.showServer().then(() => this.lookForServer());
    if (isNativeFolder(folderOf(game))) {
      this.stopServerNews = devServer.onChange(() => void this.showServer());
    }
  }
}
