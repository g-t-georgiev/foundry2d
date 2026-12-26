import {
  assetPlace,
  checkGame,
  ldtkText,
  levelsFromLdtk,
  nextLevelName,
  readsLdtk,
  starterLdtk,
  type GameManifest,
  type LevelRef,
  type ManifestKind,
  type Requirements,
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
  type GameInfo,
  type NativeFolder,
  type ToolId,
  addressGameId,
  linkToGame,
  reopenGame,
  type GameLink,
  gameWindows,
  isNative,
  withGame,
} from "@gs2d/workspace";
import { PreviewPane } from "./preview";
import { drawingNames, isDrawingPath } from "../../packer/src/io/drawings";

/*
 * The hub's Game section (roadmap 12.2): the game the studio works for,
 * from its gs2d.json. The tools check what they export against it.
 */

const KINDS: { kind: ManifestKind; label: string }[] = [
  { kind: "spritesheet", label: "Sprite sheets" },
  { kind: "animation", label: "Animations" },
  { kind: "level", label: "Levels" },
  { kind: "sound", label: "Sounds" },
];
const TOOL_NAMES = { pixel: "Pixel", packer: "Packer", levels: "Levels", sound: "Sound" };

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

function requirementLines(requires: Requirements | undefined): string[] {
  const lines: string[] = [];
  const clips = requires?.animation?.clips ?? [];
  if (clips.length) lines.push(`Animations: ${plural(clips.length, "clip")} the game asks for.`);
  const grids = Object.entries(requires?.level?.grids ?? {});
  if (grids.length) {
    lines.push(
      `Levels: ${grids.map(([name, values]) => `${name} (${values.join(", ")})`).join("; ")}.`
    );
  }
  const entities = requires?.level?.entities ?? [];
  if (entities.length) lines.push(`Entity types: ${entities.join(", ")}.`);
  return lines;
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
        el("td", {}, el("code", { textContent: path })),
        el("td", {
          textContent:
            kind === "level" && readsLdtk(manifest)
              ? "LDtk"
              : place.tools.map((t) => TOOL_NAMES[t]).join(", "),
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
        ...["Reads", "Contract", "Written to", "By"].map((t) =>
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

export class GameSection {
  private game: GameInfo | null = null;
  /** A folder picked without a gs2d.json, waiting for "Create gs2d.json here". */
  private bare: DirectoryHandleLike | null = null;

  private readonly preview: PreviewPane;

  constructor(
    private readonly storage: Storage,
    private readonly root: HTMLElement,
    preview: HTMLElement,
    /** The active game changed here: the hub's links follow it. */
    private readonly changed: () => void = () => undefined
  ) {
    this.preview = new PreviewPane(
      preview,
      async (level) => (await this.link?.playLevel(level)) ?? "The game isn't running.",
      () => (this.showGame.hidden = this.preview.isOpen)
    );
    this.showGame.addEventListener("click", () => this.preview.open());
  }

  async load(): Promise<void> {
    const before = this.game?.record.id;
    this.game = await currentGame(this.storage);
    this.others = (await this.storage.games.list()).filter((g) => g.id !== this.game?.record.id);
    // The hub hears of its own changes too: what it just said about the game stays.
    const said = this.root.querySelector("[role=status]")?.textContent;
    this.render();
    if (said && before === this.game?.record.id) this.say(said);
  }

  /** Games opened before, to open again (the studio keeps them). */
  private others: GameRecord[] = [];

  /** "Games opened before". */
  private otherGames(): HTMLElement[] {
    if (!this.others.length) return [];
    return [
      el("h3", { className: "game-sub", textContent: "Games opened before" }),
      el(
        "ul",
        { className: "recent game-others" },
        ...this.others.map((g) => {
          const open = el(
            "button",
            { className: "recent-open" },
            el("span", { className: "recent-name", textContent: g.name })
          );
          open.title = `Open ${g.name}`;
          open.addEventListener("click", () => void this.reopen(g.id));
          return el("li", {}, open);
        })
      ),
    ];
  }

  /** Ends the session: the game's windows close, and the start window comes back. */
  private async close(): Promise<void> {
    if (isNative()) await gameWindows.close();
    else location.assign("./");
  }

  private async reopen(id: string): Promise<void> {
    await reopenGame(this.storage, id);
    this.goTo(id);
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
      this.say(`${dir.name} has no gs2d.json yet.`);
      return;
    }
    this.bare = null;
    if (said && game.record.id !== this.game?.record.id) {
      this.say(
        `The game is called ${game.record.name} now. Open its folder again to go on with it.`
      );
      return;
    }
    if (this.goTo(game.record.id)) return;
    this.game = game;
    this.render();
    this.changed();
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
    this.changed();
    this.say(`Wrote gs2d.json into ${dir.name}; edit it for your game, then read it again.`);
  }

  private async open(file: File, handle: FileHandleLike | null): Promise<void> {
    this.bare = null;
    const game = await rememberGame(this.storage, await file.text(), file.name, handle);
    if (this.goTo(game.record.id)) return;
    this.game = game;
    this.render();
    this.changed();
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

  private async forget(): Promise<void> {
    if (!this.game) return;
    await forgetGame(this.storage, this.game.record.id);
    await this.close();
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

  /** Checks the game's files against its gs2d.json, as `vp run game:check` does. */
  private async showCheck(list: HTMLElement): Promise<void> {
    const { game } = this;
    const dir = folderOf(game);
    if (!game || !dir) return;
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
    const { errors, warnings } = report;
    const lines = (className: string, texts: readonly string[]) =>
      texts.length
        ? [el("ul", { className }, ...texts.map((textContent) => el("li", { textContent })))]
        : [];
    list.replaceChildren(
      ...lines("game-problems", errors),
      ...lines("game-notes", warnings),
      ...(errors.length ? [] : [el("p", { className: "hint", textContent: "No problems." })]),
      this.button("Check again", () => this.showCheck(list), "checkGame")
    );
  }

  /** The work files in the game's folder, each opening in its tool. */
  private async showWorkFiles(list: HTMLElement, check: HTMLElement, ask: boolean): Promise<void> {
    const game = this.game;
    const dir = folderOf(game);
    if (!game || !dir) return;
    const granted =
      ask || !dir.queryPermission
        ? await folderPermission(dir, "readwrite")
        : (await dir.queryPermission({ mode: "readwrite" })) === "granted";
    if (!granted) {
      list.replaceChildren(
        this.button(
          "Show its work files",
          () => this.showWorkFiles(list, check, true),
          "showWorkFiles"
        )
      );
      return;
    }
    check.hidden = false;
    void this.showCheck(check.querySelector<HTMLElement>(".game-check-list")!);
    const files = await listWorkFiles(
      { ...game, dir },
      (name) => toolForFile(name) !== null || desktopToolFor(name) !== null
    );
    this.levels.clear();
    if (!files.some(({ path }) => path.endsWith(".ldtk"))) this.preview.setLevels([]);
    if (!files.length) {
      const where = game.manifest?.workFiles ?? "the game's folder";
      list.replaceChildren(
        el("p", {
          className: "hint",
          textContent: `No work files yet. Save one in ${where} (a tool's Save as starts there), and it exports into the game on every save.`,
        })
      );
      return;
    }
    this.plays = [];
    list.replaceChildren(
      el(
        "ul",
        { className: "recent game-files" },
        ...files.map(({ path, handle }) => {
          const own = toolForFile(handle.name);
          const program = desktopToolFor(handle.name);
          // A drawing opens in Aseprite where something can start it, else in Pixel.
          const desktop = own && !isNativeFolder(dir) ? null : program;
          const tool = desktop ? null : own;
          const openIn = (id: ToolId) =>
            void sendFileToTool(
              this.storage,
              handle,
              id,
              new URL("./", location.href),
              game.record.id
            ).then((url) => location.assign(url));
          const open = el(
            "button",
            { className: "recent-open" },
            el("span", {
              className: `badge badge-${tool ?? "desktop"}`,
              textContent: tool ? TOOL_NAMES[tool] : desktop!,
            }),
            el("span", { className: "recent-name", textContent: path })
          );
          const openDesktop = () => {
            this.say(`Opening ${path}…`);
            void openInDesktop(dir, path, desktop!).then((message) => this.say(message));
          };
          open.addEventListener("click", () => (tool ? openIn(tool) : openDesktop()));
          // Every program that opens it has a button that says so; the row itself opens the first.
          const button = (name: string, action: () => void) => {
            const made = this.button(`Open in ${name}`, action);
            made.setAttribute("aria-label", `Open ${path} in ${name}`);
            return made;
          };
          return el(
            "li",
            {},
            open,
            ...(program === "LDtk" ? [this.playControls(path, handle)] : []),
            ...(desktop ? [button(desktop, openDesktop)] : []),
            ...(own ? [button(TOOL_NAMES[own], () => openIn(own))] : [])
          );
        })
      )
    );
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
    if (!isNativeFolder(dir)) return;
    void gameWindows.opened(dir).catch((error: unknown) => {
      console.warn("The game's tools aren't opened again", error);
    });
    try {
      const stop = await watchFolder(dir, (paths) => {
        if (paths.includes("gs2d.json")) void this.openFolder(dir, "Read gs2d.json again.");
        else this.refreshLists();
        this.assetsChanged(paths);
      });
      if (this.watched === path) this.stopWatching = stop;
      else stop();
    } catch (error) {
      console.warn("The game's folder isn't watched", error);
    }
  }

  private refreshLists: () => void = () => undefined;

  // ------------------------------------------------------------------ the running game

  private link: GameLink | null = null;
  private linkedTo: string | null = null;
  private readonly runningStatus = el("p", { className: "hint", id: "runningGame" });
  private readonly showGame = el("button", {
    id: "showGame",
    className: "btn btn-small",
    textContent: "Show the game here",
  });
  /** The levels of the listed LDtk projects, by path. */
  private readonly levels = new Map<string, LevelRef[]>();
  /** The Play controls of the listed levels, shown while a game runs that plays them. */
  private plays: HTMLElement[] = [];

  /** Follows the game at its dev server (roadmap 13.4), while this window shows it. */
  private linkTo(address: string | null): void {
    if (address !== this.linkedTo) {
      this.link?.stop();
      this.linkedTo = address;
      this.link = address ? linkToGame(address, () => this.showRunning()) : null;
    }
    this.showRunning();
  }

  private showRunning(): void {
    const pages = this.link?.pages ?? [];
    this.preview.setPages(pages);
    this.runningStatus.textContent = pages.length
      ? pages
          .map(({ game, level }) =>
            level ? `${game} plays ${level.level} (${level.file}).` : `${game} is running.`
          )
          .join(" ")
      : "The game isn't running. Start its dev server and show the game here, or open it in a browser, to play levels in it.";
    const plays = pages.some((p) => p.can.includes("level"));
    for (const control of this.plays) control.hidden = !plays;
  }

  /** "Play" beside an LDtk project: one of its levels, in the running game. */
  private playControls(path: string, handle: FileHandleLike): HTMLElement {
    const root = el("span", { className: "game-play", hidden: true });
    void (async () => {
      let levels: string[];
      try {
        levels = levelsFromLdtk(JSON.parse(await (await handle.getFile()).text())).levels.map(
          (l) => l.id
        );
      } catch {
        return; // The check says what is wrong with it.
      }
      if (!root.isConnected || !levels.length) return;
      this.levels.set(
        path,
        levels.map((level) => ({ file: path, level }))
      );
      const files = [...this.levels].sort(([a], [b]) => a.localeCompare(b));
      this.preview.setLevels(files.flatMap(([, refs]) => refs));
      const choice = el("select", {}, ...levels.map((l) => el("option", { textContent: l })));
      choice.setAttribute("aria-label", `Level of ${path}`);
      choice.hidden = levels.length === 1;
      const play = this.button("Play", async () => {
        const level = choice.value;
        this.say(`Asking the game to play ${level}…`);
        this.say((await this.link?.playLevel({ file: path, level })) ?? "");
      });
      play.setAttribute("aria-label", `Play ${path} in the game`);
      root.append(choice, play);
      this.plays.push(root);
      this.showRunning();
    })();
    return root;
  }

  /** Tells the game which files of its asset folders changed. */
  private assetsChanged(paths: string[]): void {
    const manifest = this.game?.manifest;
    if (!manifest) return;
    const folders = KINDS.flatMap(({ kind }) => assetPlace(manifest, kind)?.dir ?? []);
    const assets = paths.filter((p) => folders.some((dir) => !dir || p.startsWith(`${dir}/`)));
    void this.link?.assetsChanged(assets);
  }

  /** Starts and stops the game's dev server (desktop app only). */
  private async showServer(root: HTMLElement, dir: NativeFolder, url: string): Promise<void> {
    let status;
    try {
      status = await devServer.status(dir);
    } catch (error) {
      root.replaceChildren(el("p", { className: "hint", textContent: (error as Error).message }));
      return;
    }
    const { command, running, lines } = status;
    if (!command) {
      root.replaceChildren(
        el("p", {
          className: "hint",
          textContent: `The game's package.json has no "dev" or "start" script to run.`,
        })
      );
      return;
    }
    const act = async (action: () => Promise<unknown>) => {
      try {
        await action();
      } catch (error) {
        this.say((error as Error).message);
      }
    };
    root.replaceChildren(
      el(
        "div",
        { className: "button-row" },
        running
          ? this.button("Stop", () => act(() => devServer.stop(dir)), "stopServer")
          : this.button(`Start (${command})`, () => act(() => devServer.start(dir)), "startServer"),
        ...(running
          ? [el("a", { href: url, target: "_blank", textContent: `Open the game at ${url}` })]
          : [])
      ),
      el("p", {
        className: "hint",
        textContent: running
          ? "Running. It stops when the studio closes."
          : lines.length
            ? "It has stopped. The last it wrote:"
            : "Not started from the studio.",
      }),
      ...(!running && lines.length
        ? [el("pre", { className: "game-output", textContent: lines.join("\n") })]
        : [])
    );
  }

  private say(text: string): void {
    this.root.querySelector("[role=status]")!.textContent = text;
  }

  private button(label: string, action: () => Promise<void> | void, id?: string): HTMLElement {
    const button = el("button", { className: "btn btn-small", textContent: label });
    if (id) button.id = id;
    button.addEventListener("click", () => void action());
    return button;
  }

  private stopServerNews: () => void = () => undefined;

  private render(): void {
    this.refreshLists = () => undefined;
    this.stopServerNews();
    this.stopServerNews = () => undefined;
    void this.watch(folderOf(this.game));
    const address = this.game?.manifest?.devServer;
    const shown = this.game && address && folderOf(this.game);
    this.preview.setGame(shown ? { name: this.game!.record.name, url: address } : null);
    this.linkTo(address ?? null);
    // Several games are open at once: the taskbar tells them apart.
    if (this.game) document.title = `${this.game.record.name} — Game Studio 2D`;
    const status = el("p", { className: "hint" });
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const game = this.game;
    const openButtons = [
      this.button("Open game folder…", () => this.pickFolder(), "openGameFolder"),
      this.button(
        game ? "Open another gs2d.json…" : "Open gs2d.json…",
        () => this.pick(),
        "openGame"
      ),
    ];
    if (this.bare) {
      this.root.replaceChildren(
        el("h2", { id: "gameTitle", textContent: "Game" }),
        el("p", {
          className: "hint",
          textContent: `${this.bare.name} has no gs2d.json. Create one to say what the game reads and where each kind of asset goes.`,
        }),
        el(
          "div",
          { className: "button-row" },
          this.button("Create gs2d.json here", () => this.createHere(), "createManifest"),
          ...openButtons
        ),
        status
      );
      return;
    }
    if (!game) {
      this.root.replaceChildren(
        el("h2", { id: "gameTitle", textContent: "Game" }),
        el("p", {
          className: "hint",
          textContent:
            "Open your game's folder (or just its gs2d.json) to say what the game reads and where each kind of asset goes. The tools check their exports against it, and work files saved in the folder export into the game.",
        }),
        el(
          "div",
          { className: "button-row" },
          ...openButtons,
          this.button("Download a starter gs2d.json", downloadStarter)
        ),
        ...this.otherGames(),
        status
      );
      return;
    }
    const { record, manifest, errors } = game;
    const dir = folderOf(game);
    const workList = el("div", { className: "game-work" });
    const check = el(
      "div",
      { className: "game-check", hidden: true },
      el("h3", { className: "game-sub", textContent: "Check" }),
      el("div", { className: "game-check-list" })
    );
    const serverStatus = el("div", { className: "game-server" });
    const server = el(
      "div",
      {},
      el("h3", { className: "game-sub", textContent: "Dev server" }),
      serverStatus
    );
    const workFiles: HTMLElement[] = dir
      ? [
          el("h3", { className: "game-sub", textContent: "Work files" }),
          workList,
          check,
          ...(isNativeFolder(dir) && manifest?.devServer ? [server] : []),
          ...(manifest?.devServer
            ? [
                el("h3", { className: "game-sub", textContent: "Running game" }),
                this.runningStatus,
                el("div", { className: "button-row" }, this.showGame),
              ]
            : []),
        ]
      : manifest?.workFiles
        ? [
            el(
              "p",
              { className: "hint" },
              "Work files: ",
              el("code", { textContent: manifest.workFiles }),
              " (open the game's folder to list them and export on save)"
            ),
          ]
        : [];
    const body: HTMLElement[] = manifest
      ? [
          placesTable(manifest),
          ...requirementLines(manifest.requires).map((line) =>
            el("p", { className: "hint", textContent: line })
          ),
          ...workFiles,
        ]
      : [
          el("p", { className: "hint", textContent: "This gs2d.json has problems:" }),
          el(
            "ul",
            { className: "game-problems" },
            ...errors.map((e) => el("li", { textContent: e }))
          ),
        ];
    this.root.replaceChildren(
      el(
        "div",
        { className: "section-head" },
        el("h2", { id: "gameTitle", textContent: "Game" }),
        el("strong", { className: "game-name", textContent: record.name }),
        ...(dir ? [el("span", { className: "card-meta", textContent: `folder ${dir.name}` })] : [])
      ),
      ...body,
      el(
        "div",
        { className: "button-row" },
        this.button(
          record.handle ? "Read again" : "Open again…",
          () => this.reload(),
          "reloadGame"
        ),
        this.button("Close game", () => this.close(), "closeGame"),
        ...openButtons,
        this.button("Forget", () => this.forget(), "forgetGame")
      ),
      ...this.otherGames(),
      status
    );
    if (!dir || !manifest) return;
    this.refreshLists = () => void this.showWorkFiles(workList, check, false);
    this.refreshLists();
    if (server.isConnected && isNativeFolder(dir)) {
      const show = () => void this.showServer(serverStatus, dir, manifest.devServer!);
      show();
      this.stopServerNews = devServer.onChange(show);
    }
  }
}
