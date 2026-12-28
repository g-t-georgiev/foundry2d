/// <reference types="vite/client" />
import {
  pruneUnusedAssets,
  type ProjectMeta,
  type RecentFileRecord,
  type Storage,
} from "@gs2d/core";
import { el, setupAppHelp, ShowMore, type GuidedTour, type HelpButton } from "@gs2d/ui";
import {
  answerAgents,
  ensurePermission,
  installNative,
  NativeFile,
  openDesignFile,
  openStudioStorage,
  readRecoveryKey,
  type FileHandleLike,
  currentGame,
  onGameChange,
  onUnsavedChanged,
} from "@gs2d/workspace";
import { setUpAgents } from "./agents";
import type { UnsavedWork } from "./files";
import { GameView } from "./game";
import { TOURS } from "./help";
import type { MenuEntry } from "./menu";
import { openButton } from "./opening";
import { DefaultPrograms } from "./programs";
import { setUpUpdates } from "./updates";
import { toolOf, TOOLS, toolUrl, type Tool } from "./tools";

/*
 * The hub (roadmap 11.3): the start page, or an open game's workbench, and
 * the entry point of every tool. It reads the browser storage the tools share
 * (they are on one origin, 11.2) and opens a tool with what to open in its
 * address.
 */

const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;

const formatDate = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

const formatBytes = (bytes: number) => {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
};

/**
 * Unsaved work kept for crash recovery: what each tool opens with, detached
 * and for each game, and what was set aside when something else was opened.
 */
interface Unsaved {
  key: string;
  /** Its id when it was set aside. */
  aside: string | null;
  tool: Tool;
  name: string;
  where: string;
  /** The game it was for (roadmap 13.3), or `null` for detached work. */
  game: { id: string; name: string } | null;
}

/** This window's game: links to the tools carry it (`?game=`), so they work for it. */
let activeGameId: string | null = null;

async function unsavedWork(storage: Storage): Promise<Unsaved[]> {
  const found: Unsaved[] = [];
  const games = new Map((await storage.games.list()).map((g) => [g.id, g.name]));
  for (const key of await storage.recovery.listRecovery()) {
    const parts = readRecoveryKey(key);
    if (!parts) continue;
    const tool = toolOf(parts.tool);
    const { aside, game: gameId } = parts;
    const game = gameId ? { id: gameId, name: games.get(gameId) ?? gameId } : null;
    const bytes = tool && (await storage.recovery.loadRecovery(key).catch(() => null));
    if (!tool || !bytes || !isListed(gameId)) continue;
    try {
      const snapshot = JSON.parse(new TextDecoder().decode(bytes)) as {
        fileName?: string | null;
        libraryId?: string | null;
        data?: { name?: unknown };
      };
      const name = typeof snapshot.data?.name === "string" ? snapshot.data.name : "untitled";
      const where =
        snapshot.fileName ?? (snapshot.libraryId ? "saved in the studio" : "never saved");
      found.push({ key, aside, tool, name, where, game });
    } catch {
      // An unreadable snapshot: the tool ignores it too.
    }
  }
  return TOOLS.flatMap((tool) => found.filter((u) => u.tool === tool));
}

function renderToolLinks(): void {
  $("#toolLinks").replaceChildren(
    ...TOOLS.map((tool) =>
      el("a", { href: toolUrl(tool.id, undefined, activeGameId), textContent: tool.name })
    ),
    el("a", { href: "./docs/", textContent: "Manual" })
  );
}

/** Says something for a moment, over whatever page shows. */
let sayTimer: ReturnType<typeof setTimeout> | undefined;
function say(text: string): void {
  const message = $("#message");
  message.textContent = text;
  message.classList.toggle("is-shown", text !== "");
  clearTimeout(sayTimer);
  // Longer texts stay longer; the text itself stays for those who read the page aloud.
  sayTimer = setTimeout(() => message.classList.remove("is-shown"), 4000 + text.length * 60);
}

// ------------------------------------------------------------------ the pages

type PageName = "home" | "library" | "settings";

/** What the address says to show, so a reload, a link and Back come to it. */
const asked = () => new URLSearchParams(location.search);

function askedPage(): PageName {
  const page = asked().get("page");
  return page === "library" || page === "settings" ? page : "home";
}

/** Puts what shows into the address; `""` takes a part out of it. */
function keepInAddress(parts: Record<string, string>, step = false): void {
  const params = asked();
  for (const [name, value] of Object.entries(parts)) {
    if (value) params.set(name, value);
    else params.delete(name);
  }
  const address = `${location.pathname}${params.size ? `?${params}` : ""}`;
  if (step) history.pushState(null, "", address);
  else history.replaceState(history.state, "", address);
}

let shownPage = askedPage();

/** Goes to a page, as a step that Back undoes unless it isn't the user's. */
function openPage(page: PageName, step = page !== shownPage): void {
  const other = page === "home" ? "" : page;
  keepInAddress({ page: other, tool: "", find: "" }, step);
  library.show();
  showPage(page);
}

/** Shows a page: the start page or the game's workbench, saved projects, or settings. */
function showPage(page: PageName = shownPage): void {
  shownPage = page;
  $("#start").hidden = page !== "home" || view.isOpen;
  $("#workbench").hidden = page !== "home" || !view.isOpen;
  $("#library").hidden = page !== "library";
  $("#settings").hidden = page !== "settings";
  if (page === "settings") void programs.load();
  $("#libraryButton").setAttribute("aria-current", page === "library" ? "page" : "false");
  $("#settingsButton").setAttribute("aria-current", page === "settings" ? "page" : "false");
  $(".brand").hidden = view.isOpen;
  // A game's window has its files in the workbench: its recent ones stand with the saved work.
  $(view.isOpen ? "#libraryRecent" : "#startRecent").append($("#recentSection"));
}

function setUpPages(): void {
  const toggle = (page: PageName) => () => openPage(shownPage === page ? "home" : page);
  $("#libraryButton").addEventListener("click", toggle("library"));
  $("#settingsButton").addEventListener("click", toggle("settings"));
  $("#updateButton").addEventListener("click", () => openPage("settings"));
  // Until now a click on them would have been lost.
  for (const id of ["#libraryButton", "#settingsButton"]) {
    $<HTMLButtonElement>(id).disabled = false;
  }
  for (const back of document.querySelectorAll("[data-home]")) {
    back.addEventListener("click", () => openPage("home"));
  }
  addEventListener("popstate", () => {
    library.show();
    showPage(askedPage());
  });
  // In a narrow window the workbench shows its files or the game.
  const workbench = $("#workbench");
  const parts = [...workbench.querySelectorAll<HTMLElement>("[data-show]")];
  for (const part of parts) {
    part.addEventListener("click", () => {
      workbench.dataset.shown = part.dataset.show;
      for (const other of parts) other.setAttribute("aria-pressed", String(other === part));
    });
  }
}

let shownUnsaved = "";

/** Lists the unsaved work there is now; the cards stay as they are when nothing changed. */
async function renderContinue(storage: Storage): Promise<void> {
  const items = await unsavedWork(storage);
  // A window gets the focus as a card in it is clicked: a new card would miss that click.
  const shown = JSON.stringify([activeGameId, items]);
  if (shown === shownUnsaved) return;
  shownUnsaved = shown;
  const works = items.map((item): UnsavedWork & { of: Tool; for: string | null } => {
    const { key, aside, tool, name, where, game } = item;
    const request = aside ? ({ kind: "aside", id: aside } as const) : undefined;
    return {
      key,
      name,
      where,
      tool: tool.name,
      of: tool,
      for: game?.name ?? null,
      href: toolUrl(tool.id, request, game?.id ?? null),
      remove: () => {
        if (!confirm(`Remove the unsaved work in "${name}"? It can't be brought back.`)) return;
        void storage.recovery.clearRecovery(key).then(() => renderContinue(storage));
      },
    };
  });
  view.setUnsaved(works);
  $("#continueSection").hidden = works.length === 0;
  $("#continueList").replaceChildren(
    ...works.map((work) => {
      const { name, where } = work;
      const remove = el("button", {
        className: "btn btn-icon btn-small remove",
        textContent: "✕",
        title: `Remove the unsaved work in "${name}"`,
      });
      remove.setAttribute("aria-label", remove.title);
      remove.addEventListener("click", work.remove);
      return el(
        "div",
        { className: "card-wrap" },
        el(
          "a",
          { className: "card continue-card", href: work.href },
          el("strong", { className: "card-name", textContent: name }),
          el(
            "span",
            { className: "card-meta" },
            el("span", { textContent: work.tool }),
            el("span", { textContent: work.for ? `${where}, for ${work.for}` : where })
          )
        ),
        remove
      );
    })
  );
}

/** What the tools start: sprite sizes, and packs set up for an engine. */
const newWork = (): MenuEntry[] =>
  TOOLS.filter((tool) => !tool.frozen).flatMap((tool) => [
    { heading: tool.name },
    ...tool.templates.map((t) => ({
      label: t.label,
      title: t.description,
      href: toolUrl(tool.id, { kind: "new", id: t.id }, activeGameId),
    })),
  ]);

/** Saved projects of every tool, filtered by tool and searched by name. */
class Library {
  private projects: ProjectMeta[] = [];
  private filter: Tool["id"] | "all" = "all";
  private readonly search = $<HTMLInputElement>("#librarySearch");
  private readonly more = new ShowMore(24);

  constructor(private readonly storage: Storage) {
    this.search.addEventListener("input", () => this.narrow());
    $("#libraryFilters").replaceChildren(
      ...[{ id: "all" as const, name: "All" }, ...TOOLS].map(({ id, name }) => {
        const button = el("button", { className: "btn btn-small", textContent: name });
        button.dataset.filter = id;
        button.addEventListener("click", () => {
          this.filter = id;
          this.narrow();
        });
        return button;
      })
    );
    this.readAddress();
  }

  private readAddress(): void {
    const tool = asked().get("tool");
    this.filter = TOOLS.find((t) => t.id === tool)?.id ?? "all";
    this.search.value = asked().get("find") ?? "";
  }

  /** Shows what the address asks for. */
  show(): void {
    this.readAddress();
    this.more.reset();
    this.render();
  }

  private narrow(): void {
    keepInAddress({ tool: this.filter === "all" ? "" : this.filter, find: this.search.value });
    this.more.reset();
    this.render();
  }

  async load(): Promise<void> {
    this.projects = (await this.storage.projects.list()).filter(
      (p) => toolOf(p.app) && isListed(p.game)
    );
    this.render();
  }

  private render(): void {
    for (const button of document.querySelectorAll<HTMLElement>("#libraryFilters button")) {
      button.setAttribute("aria-pressed", String(button.dataset.filter === this.filter));
    }
    const words = this.search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const shown = this.projects.filter(
      (p) =>
        (this.filter === "all" || p.app === this.filter) &&
        words.every((w) => p.name.toLowerCase().includes(w))
    );
    const empty = $("#libraryEmpty");
    empty.hidden = shown.length > 0;
    empty.textContent = this.projects.length
      ? "Nothing matches."
      : "Nothing saved in the studio yet. Ctrl+S in a tool keeps work here.";
    this.more.fill($("#libraryList"), shown, (p) => this.card(p));
  }

  private card(project: ProjectMeta): HTMLElement {
    const tool = toolOf(project.app)!;
    const thumb = el("span", { className: "thumb" });
    if (project.thumbnail) thumb.append(el("img", { src: project.thumbnail, alt: "" }));
    const remove = el("button", {
      className: "btn btn-icon btn-small remove",
      textContent: "✕",
      title: `Delete "${project.name}" from the studio`,
    });
    remove.setAttribute("aria-label", remove.title);
    remove.addEventListener("click", () => void this.remove(project));
    return el(
      "div",
      { className: "card-wrap" },
      el(
        "a",
        {
          className: "card",
          href: toolUrl(tool.id, { kind: "project", id: project.id }, project.game ?? activeGameId),
        },
        thumb,
        el("strong", { className: "card-name", textContent: project.name }),
        el(
          "span",
          { className: "card-meta" },
          el("span", { textContent: tool.name }),
          el("time", { textContent: formatDate(project.updatedAt) })
        )
      ),
      remove
    );
  }

  private async remove(project: ProjectMeta): Promise<void> {
    if (!confirm(`Delete "${project.name}" from the studio? Files on disk are not affected.`)) {
      return;
    }
    await this.storage.projects.delete(project.id);
    await pruneUnusedAssets(this.storage);
    await this.load();
    await renderStorage(this.storage);
  }
}

const moreRecent = new ShowMore(8);

/** Recent files of every tool; opening one asks for access here, on the click. */
async function renderRecent(storage: Storage): Promise<void> {
  const shown = new Set<string>();
  const recent = (await storage.recentFiles.list()).filter((r) => {
    if (!toolOf(r.app) || !isListed(r.game)) return false;
    // A drawing opened in Pixel and in Piskel is one file.
    const place = r.handle instanceof NativeFile ? r.handle.path : r.id;
    return !shown.has(place) && shown.add(place);
  });
  $("#recentSection").hidden = recent.length === 0;
  moreRecent.fill($("#recentList"), recent, (record) => {
    const tool = toolOf(record.app)!;
    const opensIn = el("span", { className: "recent-tool", textContent: tool.name });
    const open = el(
      "button",
      { className: "recent-open" },
      el("span", { className: "recent-name", textContent: record.name }),
      opensIn,
      el("time", { textContent: formatDate(record.openedAt) })
    );
    const { handle } = record;
    // A drawing opens in its default program, as a game's files do.
    const openers =
      handle instanceof NativeFile
        ? programs.for(record.name, true).map((target) => ({
            name: target.name,
            tool: "tool" in target,
            open: () => {
              if ("tool" in target) return void openRecent(record, tool);
              say(`Opening ${record.name} in ${target.name}.`);
              openDesignFile(handle, target.path).catch((error: Error) => say(error.message));
            },
          }))
        : [];
    const [main] = openers;
    if (main) open.title = `Open ${record.name} in ${main.name}`;
    if (main) opensIn.textContent = main.name;
    open.addEventListener("click", main?.open ?? (() => void openRecent(record, tool)));
    const remove = el("button", {
      className: "btn btn-icon btn-small",
      textContent: "✕",
      title: `Remove ${record.name} from recent files`,
    });
    remove.setAttribute("aria-label", remove.title);
    remove.addEventListener("click", () => {
      void storage.recentFiles.delete(record.id).then(() => renderRecent(storage));
    });
    const choices = openers.length > 1 ? openButton(record.name, openers, "btn-small") : [];
    return el("li", {}, open, ...choices, remove);
  });
}

async function openRecent(record: RecentFileRecord, tool: Tool): Promise<void> {
  const handle = record.handle as FileHandleLike | null;
  // Asked here, where the click happened; the tool then has access without asking again.
  if (handle?.getFile && !(await ensurePermission(handle, "readwrite"))) return;
  location.href = toolUrl(tool.id, { kind: "recent", id: record.id }, record.game ?? activeGameId);
}

async function renderStorage(storage: Storage): Promise<void> {
  let usage = "";
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (estimate?.usage !== undefined) {
      usage = `${formatBytes(estimate.usage)} used${estimate.quota ? ` of ${formatBytes(estimate.quota)}` : ""}.`;
    }
  } catch {
    // Not every browser says.
  }
  $("#storageUsage").textContent =
    storage.kind === "memory"
      ? "The studio's storage is unavailable: work saved here is lost on reload. Save to files."
      : `${usage} Projects, images, recent files and unsaved work are kept by the studio for every tool.`;
}

const MODELS = "gs2d-models";

function bindStorage(storage: Storage): void {
  const message = $("#storageMessage");
  // What Sound downloaded to split music (its musicModel.ts), 166 MB.
  const models = $("#removeModels");
  const showModels = async () => {
    models.hidden = !("caches" in window) || !(await caches.has(MODELS));
  };
  void showModels();
  addEventListener("focus", () => void showModels());
  models.addEventListener("click", () => {
    void caches.delete(MODELS).then(async () => {
      message.textContent = "Removed. Sound asks to download it again when it is needed.";
      await showModels();
      await renderStorage(storage);
    });
  });
  $("#pruneAssets").addEventListener("click", () => {
    void pruneUnusedAssets(storage).then(async (removed) => {
      message.textContent = removed
        ? `Removed ${removed} image${removed === 1 ? "" : "s"} nothing uses any more.`
        : "Every stored image is in use.";
      await renderStorage(storage);
    });
  });
}

/** A game's window lists that game's work; the start window lists everything. */
const isListed = (game: string | null | undefined) => !activeGameId || game === activeGameId;

/** A file the app was started with that no tool opens (see open.ts): said here. */
function sayUnopened(): void {
  const params = new URLSearchParams(location.search);
  const name = params.get("unopened");
  if (!name) return;
  params.delete("unopened");
  history.replaceState(history.state, "", `${location.pathname}${params.size ? `?${params}` : ""}`);
  const message = $("#launchMessage");
  message.textContent = `${name} isn't a Game Studio 2D work file.`;
  message.hidden = false;
}

installNative();

const storage = await openStudioStorage();
activeGameId = (await currentGame(storage))?.record.id ?? null;
sayUnopened();
renderToolLinks();
const library = new Library(storage);
bindStorage(storage);
const programs = new DefaultPrograms($("#programsSection"), say, () => {
  view.refresh();
  void renderRecent(storage);
});

/** A game changed (here or in another window): every link follows it. */
async function gameChanged(): Promise<void> {
  activeGameId = (await currentGame(storage))?.record.id ?? null;
  renderToolLinks();
  openPage("home", false);
  await Promise.all([renderContinue(storage), library.load(), renderRecent(storage)]);
}

const view = new GameView(
  storage,
  {
    menu: $("#gameMenu"),
    games: $("#startGames"),
    files: $("#files"),
    stageBar: $("#stageBar"),
    preview: $("#preview"),
    gallery: $("#gallery"),
    reports: $("#reports"),
    details: $("#details"),
  },
  {
    say,
    changed: () => void gameChanged(),
    newWork,
    programsFor: (name, native) => programs.for(name, native),
  }
);
setUpPages();
const openFile = el("button", { className: "btn", textContent: "Open a file…" });
openFile.addEventListener("click", () => void view.openFile());
$("#startNewButtons").append(view.newMenu(), openFile);

onGameChange(() => void view.load().then(gameChanged));
// The tools' windows keep, save and bring back work while this one is open.
onUnsavedChanged(() => void renderContinue(storage));
addEventListener("focus", () => void renderContinue(storage)); // names may have changed
const ready = Promise.all([
  view.load().then(() => showPage()),
  renderContinue(storage),
  library.load(),
  renderRecent(storage),
  renderStorage(storage),
]);

setUpAgents($("#agentsSection"), say);
answerAgents({
  state: () => view.agentState(),
  open: (args) => view.agentOpen(args),
  game: (args) => view.agentGame(args),
});
setUpUpdates($("#updateSection"), $("#aboutSection"), $<HTMLButtonElement>("#updateButton"));

setupAppHelp({
  app: "studio",
  // The start page's on the first visit, and the workbench's with the first game.
  tours: TOURS.filter((t) => (t.id === "workbench") === (activeGameId !== null)),
  tourElement: document.querySelector<GuidedTour>("guided-tour")!,
  helpButton: document.querySelector<HelpButton>("help-button")!,
  manual: { home: "./docs/", shortcuts: "./docs/#getting-started/canvas" },
  ready,
});

// Coming back with the browser's Back button shows fresh lists.
addEventListener("pageshow", (ev) => {
  if (ev.persisted) location.reload();
});

// Exposed for debugging and tests.
Object.assign(window, { studio: { storage, ready, game: view } });
