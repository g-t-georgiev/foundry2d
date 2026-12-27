/// <reference types="vite/client" />
import {
  pruneUnusedAssets,
  type ProjectMeta,
  type RecentFileRecord,
  type Storage,
} from "@gs2d/core";
import { el, setupAppHelp, type GuidedTour, type HelpButton } from "@gs2d/ui";
import {
  desktopToolFor,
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
import { GameSection } from "./game";
import { TOURS } from "./help";
import { setUpUpdates } from "./updates";
import { toolOf, TOOLS, toolUrl, type Tool } from "./tools";

/*
 * The hub (roadmap 11.3): the studio's start page and the entry point of
 * every tool. It reads the browser storage the tools share (they are on
 * one origin, 11.2) and opens a tool with what to open in its address.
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

const badge = (tool: Tool) =>
  el("span", { className: `badge badge-${tool.id}`, textContent: tool.name });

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
/** The Game section, once it is there; New asks it whether the open game reads LDtk. */
let game: GameSection | null = null;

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

let shownUnsaved = "";

/** Lists the unsaved work there is now; the cards stay as they are when nothing changed. */
async function renderContinue(storage: Storage): Promise<void> {
  const items = await unsavedWork(storage);
  // A window gets the focus as a card in it is clicked: a new card would miss that click.
  const shown = JSON.stringify([activeGameId, items]);
  if (shown === shownUnsaved) return;
  shownUnsaved = shown;
  $("#continueSection").hidden = items.length === 0;
  $("#continueList").replaceChildren(
    ...items.map(({ key, aside, tool, name, where, game }) => {
      const request = aside ? ({ kind: "aside", id: aside } as const) : undefined;
      const remove = el("button", {
        className: "btn btn-icon btn-small remove",
        textContent: "✕",
        title: `Remove the unsaved work in "${name}"`,
      });
      remove.setAttribute("aria-label", remove.title);
      remove.addEventListener("click", () => {
        if (!confirm(`Remove the unsaved work in "${name}"? It can't be brought back.`)) return;
        void storage.recovery.clearRecovery(key).then(() => renderContinue(storage));
      });
      return el(
        "div",
        { className: "card-wrap" },
        el(
          "a",
          { className: "card continue-card", href: toolUrl(tool.id, request, game?.id ?? null) },
          badge(tool),
          el("strong", { className: "card-name", textContent: name }),
          el("span", {
            className: "card-meta",
            textContent: `Unsaved changes · ${where}${game ? ` · for ${game.name}` : ""}`,
          })
        ),
        remove
      );
    })
  );
}

/** New levels: LDtk projects of the open game (roadmap 12b.6), when it reads them. */
function ldtkColumn(section: GameSection | null): HTMLElement {
  if (!section?.readsLdtk) {
    return el(
      "div",
      { className: "tool-column" },
      el("h3", { textContent: "LDtk" }),
      el("p", {
        className: "hint",
        textContent:
          "Levels are made in LDtk. Open a game that reads them, and a level file with its layers and entities starts here.",
      })
    );
  }
  const status = el("p", { className: "hint" });
  status.setAttribute("role", "status");
  const create = el(
    "button",
    { className: "template", id: "newLdtk" },
    el("span", { textContent: "New level file" }),
    el("small", { textContent: "The game's layers, values and entities, and an empty level" })
  );
  create.addEventListener("click", () => {
    create.disabled = true;
    void section
      .newLdtkLevel()
      .catch((error: Error) => error.message)
      .then((message) => {
        status.textContent = message;
        create.disabled = false;
      });
  });
  return el(
    "div",
    { className: "tool-column" },
    el("h3", { textContent: "LDtk" }),
    el("p", { className: "hint", textContent: "Levels the open game reads as they are saved." }),
    create,
    status
  );
}

function renderNew(): void {
  $("#newList").replaceChildren(
    ldtkColumn(game),
    ...TOOLS.filter((tool) => !tool.frozen).map((tool) =>
      el(
        "div",
        { className: "tool-column" },
        el(
          "h3",
          {},
          el("a", { href: toolUrl(tool.id, undefined, activeGameId), textContent: tool.name })
        ),
        el("p", { className: "hint", textContent: tool.blurb }),
        ...tool.templates.map((t) =>
          el(
            "a",
            {
              className: "template",
              href: toolUrl(tool.id, { kind: "new", id: t.id }, activeGameId),
              title: t.description,
            },
            el("span", { textContent: t.label }),
            el("small", { textContent: t.description })
          )
        )
      )
    )
  );
}

/** Saved projects of every tool, filtered by tool and searched by name. */
class Library {
  private projects: ProjectMeta[] = [];
  private filter: Tool["id"] | "all" = "all";

  constructor(private readonly storage: Storage) {
    $("#librarySearch").addEventListener("input", () => this.render());
    $("#libraryFilters").replaceChildren(
      ...[{ id: "all" as const, name: "All" }, ...TOOLS].map(({ id, name }) => {
        const button = el("button", { className: "btn btn-small", textContent: name });
        button.dataset.filter = id;
        button.addEventListener("click", () => {
          this.filter = id;
          this.render();
        });
        return button;
      })
    );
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
    const words = $<HTMLInputElement>("#librarySearch")
      .value.toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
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
    $("#libraryList").replaceChildren(...shown.map((p) => this.card(p)));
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
        el("span", { className: "card-meta" }, badge(tool), ` ${formatDate(project.updatedAt)}`)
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

/** Recent files of every tool; opening one asks for access here, on the click. */
async function renderRecent(storage: Storage): Promise<void> {
  const recent = (await storage.recentFiles.list()).filter(
    (r) => toolOf(r.app) && isListed(r.game)
  );
  $("#recentSection").hidden = recent.length === 0;
  $("#recentList").replaceChildren(
    ...recent.map((record) => {
      const tool = toolOf(record.app)!;
      const open = el(
        "button",
        { className: "recent-open" },
        badge(tool),
        el("span", { className: "recent-name", textContent: record.name }),
        el("time", { textContent: formatDate(record.openedAt) })
      );
      open.addEventListener("click", () => void openRecent(record, tool));
      const remove = el("button", {
        className: "btn btn-icon btn-small",
        textContent: "✕",
        title: `Remove ${record.name} from recent files`,
      });
      remove.setAttribute("aria-label", remove.title);
      remove.addEventListener("click", () => {
        void storage.recentFiles.delete(record.id).then(() => renderRecent(storage));
      });
      // The row opens the tool that had it; Aseprite is a button, as for a game's drawings.
      const program = desktopToolFor(record.name);
      const { handle } = record;
      if (!program || !(handle instanceof NativeFile)) return el("li", {}, open, remove);
      const other = el("button", { className: "btn btn-small", textContent: `Open in ${program}` });
      other.setAttribute("aria-label", `Open ${record.name} in ${program}`);
      other.addEventListener("click", () => {
        const say = (message: string) => ($("#recentMessage").textContent = message);
        say(`Opening ${record.name} in ${program}.`);
        void openDesignFile(handle).catch((error: Error) => say(error.message));
      });
      return el("li", {}, open, other, remove);
    })
  );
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

function bindStorage(storage: Storage): void {
  const message = $("#storageMessage");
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
renderNew();
const library = new Library(storage);
bindStorage(storage);

/** A game changed (here or in another window): every link follows it. */
async function gameChanged(): Promise<void> {
  activeGameId = (await currentGame(storage))?.record.id ?? null;
  renderToolLinks();
  renderNew();
  await Promise.all([renderContinue(storage), library.load(), renderRecent(storage)]);
}

const section = new GameSection(
  storage,
  $("#gameSection"),
  $("#preview"),
  () => void gameChanged()
);
game = section;
onGameChange(() => void section.load().then(gameChanged));
// The tools' windows keep, save and bring back work while this one is open.
onUnsavedChanged(() => void renderContinue(storage));
addEventListener("focus", () => void renderContinue(storage)); // names may have changed
const ready = Promise.all([
  section.load().then(renderNew),
  renderContinue(storage),
  library.load(),
  renderRecent(storage),
  renderStorage(storage),
]);

setUpUpdates($("#updateSection"), $("#aboutSection"));

setupAppHelp({
  app: "studio",
  tours: TOURS,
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
Object.assign(window, { studio: { storage, ready, game: section } });
