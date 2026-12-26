import type { LevelRef } from "@gs2d/contracts";
import { el } from "@gs2d/ui";
import { gameWindows, isNative, type RunningGame } from "@gs2d/workspace";

/*
 * The preview pane (roadmap 13.6): the running game beside the hub, in a
 * frame of its own. It stands outside the Game section, which is drawn anew
 * when files change, so the game keeps running and its state stays. Taking
 * saved assets is the game's part (its dev server's hot reload).
 */

const WIDTH_KEY = "gs2d.preview.width";
const DEFAULT_WIDTH = 480;
const MIN_WIDTH = 280;
/** What the hub keeps beside the pane. */
const HUB_WIDTH = 380;
/** How often a dev server that isn't there yet is tried, in ms. */
const RETRY = 1000;
/** Pixels an arrow key moves the edge by. */
const STEP = 24;

export interface PreviewGame {
  name: string;
  /** Its dev server's address. */
  url: string;
}

const same = (a: LevelRef, b: LevelRef) => a.file === b.file && a.level === b.level;

export class PreviewPane {
  private game: PreviewGame | null = null;
  private levels: readonly LevelRef[] = [];
  private pages: readonly RunningGame[] = [];
  private frame: HTMLIFrameElement | null = null;
  /** The options the level list shows. */
  private listed = "";
  /** Counts what the pane was asked to show, so an older wait for a server ends. */
  private turn = 0;
  private width = Number(localStorage.getItem(WIDTH_KEY)) || DEFAULT_WIDTH;

  private readonly title = el("h2", { id: "previewTitle" });
  private readonly choice = el("select", { id: "previewLevel", hidden: true });
  private readonly status = el("p", { className: "hint preview-status", hidden: true });
  private readonly place = el("div", { className: "preview-place" });
  private readonly edge = el("div", { className: "preview-edge", tabIndex: 0 });

  constructor(
    private readonly root: HTMLElement,
    /** Asks the game to play a level; says why when it can't. */
    private readonly play: (level: LevelRef) => Promise<string>,
    /** It was opened or closed. */
    private readonly changed: () => void
  ) {
    this.choice.setAttribute("aria-label", "Level");
    this.choice.addEventListener("change", () => void this.playChosen());
    this.status.setAttribute("role", "status");
    const button = (id: string, label: string, action: () => void) => {
      const made = el("button", { id, className: "btn btn-small", textContent: label });
      made.addEventListener("click", action);
      return made;
    };
    root.replaceChildren(
      this.edge,
      el(
        "div",
        { className: "preview-head" },
        this.title,
        this.choice,
        button("reloadPreview", "Reload", () => void this.show()),
        button("closePreview", "Close", () => this.close())
      ),
      this.status,
      this.place
    );
    this.setUpEdge();
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  /** The game this window works for. Another one, or another address, closes the pane. */
  setGame(game: PreviewGame | null): void {
    const moved = game?.url !== this.game?.url;
    this.game = game;
    this.title.textContent = game?.name ?? "";
    if (moved && this.isOpen) this.close();
  }

  /** The levels to choose from: those of the game's LDtk projects. */
  setLevels(levels: readonly LevelRef[]): void {
    this.levels = levels;
    this.renderLevels();
  }

  /** The game's pages that run now, and what they play. */
  setPages(pages: readonly RunningGame[]): void {
    this.pages = pages;
    this.renderLevels();
  }

  open(): void {
    if (!this.game) return;
    this.root.hidden = false;
    this.setWidth(this.width);
    this.changed();
    void this.show();
  }

  close(): void {
    this.turn++;
    this.root.hidden = true;
    this.frame?.remove();
    this.frame = null;
    this.say("");
    this.changed();
  }

  /** Loads the game from the start, once its dev server answers. */
  private async show(): Promise<void> {
    const { game } = this;
    if (!game) return;
    const turn = ++this.turn;
    this.frame?.remove();
    this.frame = null;
    if (new URL(game.url).origin === location.origin) {
      // It would share the studio's storage and could reach into its pages.
      this.say("This address is the studio's own. Give the game another port.");
      return;
    }
    while (!(await answers(game.url))) {
      if (turn !== this.turn) return;
      this.say(`Waiting for the game's dev server at ${game.url}…`);
      await new Promise((done) => setTimeout(done, RETRY));
    }
    // The desktop app lets this window's frames go to the game's address only.
    if (isNative()) await gameWindows.preview(game.url);
    if (turn !== this.turn) return;
    this.say("");
    const frame = el("iframe", { title: `${game.name}, running` });
    frame.allow = "autoplay; fullscreen; gamepad";
    // Everything a game needs, but not leading the studio's window elsewhere.
    frame.setAttribute(
      "sandbox",
      "allow-scripts allow-same-origin allow-forms allow-modals allow-pointer-lock allow-popups allow-downloads"
    );
    frame.src = game.url;
    this.frame = frame;
    this.place.replaceChildren(frame);
    frame.focus();
  }

  private renderLevels(): void {
    const players = this.pages.filter((p) => p.can.includes("level"));
    this.choice.hidden = !players.length || !this.levels.length;
    // Opened last: most likely the pane's own page.
    const playing = players.filter((p) => p.level).at(-1)?.level ?? null;
    const files = new Set(this.levels.map((l) => l.file));
    const names = this.levels.map((l) => (files.size > 1 ? `${l.level} (${l.file})` : l.level));
    const at = playing ? this.levels.findIndex((l) => same(l, playing)) : -1;
    const options = [
      ...(at < 0 ? [{ value: "", textContent: "Choose a level" }] : []),
      ...names.map((textContent, i) => ({ value: String(i), textContent })),
    ];
    // Drawn anew only when it changed: that would close an open list.
    const shown = JSON.stringify(options);
    if (shown !== this.listed) {
      this.choice.replaceChildren(...options.map((o) => el("option", o)));
      this.listed = shown;
    }
    this.choice.value = at < 0 ? "" : String(at);
  }

  private async playChosen(): Promise<void> {
    const level = this.levels[Number(this.choice.value || -1)];
    if (!level) return;
    const { turn } = this;
    // The keys go to the game again, not to the list.
    this.frame?.focus();
    const answer = await this.play(level);
    if (turn !== this.turn) return;
    this.say(answer);
    this.renderLevels();
  }

  private say(text: string): void {
    this.status.textContent = text;
    this.status.hidden = !text;
  }

  // ------------------------------------------------------------------ its width

  private setWidth(width: number): void {
    const most = Math.max(MIN_WIDTH, innerWidth - HUB_WIDTH);
    const shown = Math.round(Math.min(most, Math.max(MIN_WIDTH, width)));
    this.root.style.width = `${shown}px`;
    this.edge.setAttribute("aria-valuemin", String(MIN_WIDTH));
    this.edge.setAttribute("aria-valuemax", String(most));
    this.edge.setAttribute("aria-valuenow", String(shown));
  }

  private keepWidth(width: number): void {
    this.setWidth(width);
    this.width = Number(this.edge.getAttribute("aria-valuenow"));
    localStorage.setItem(WIDTH_KEY, String(this.width));
  }

  private setUpEdge(): void {
    const { edge } = this;
    edge.setAttribute("role", "separator");
    edge.setAttribute("aria-orientation", "vertical");
    edge.setAttribute("aria-label", "Width of the game");
    edge.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      edge.setPointerCapture(e.pointerId);
      // The frame would take the pointer's moves.
      this.root.classList.add("is-resizing");
    });
    edge.addEventListener("pointermove", (e) => {
      if (edge.hasPointerCapture(e.pointerId)) {
        this.keepWidth(this.root.getBoundingClientRect().right - e.clientX);
      }
    });
    edge.addEventListener("lostpointercapture", () => this.root.classList.remove("is-resizing"));
    edge.addEventListener("keydown", (e) => {
      const way = { ArrowLeft: 1, ArrowRight: -1 }[e.key];
      if (!way) return;
      e.preventDefault();
      this.keepWidth(this.root.getBoundingClientRect().width + way * STEP);
    });
    // A smaller window shows less of it; a larger one what was chosen.
    addEventListener("resize", () => {
      if (this.isOpen) this.setWidth(this.width);
    });
  }
}

/** Whether something answers at the address; what it says can't be read from here. */
async function answers(url: string): Promise<boolean> {
  try {
    await fetch(url, { mode: "no-cors", cache: "no-store" });
    return true;
  } catch {
    return false;
  }
}
