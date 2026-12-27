import type { LevelRef } from "@gs2d/contracts";
import { el } from "@gs2d/ui";
import { gameWindows, isNative, type RunningGame } from "@gs2d/workspace";

/*
 * The running game in the middle of the workbench (roadmap 13.6), in a frame
 * of its own. It stands outside what is drawn anew when files change, so the
 * game keeps running and its state stays. Taking saved assets is the game's
 * part (its dev server's hot reload).
 */

/** How often a dev server that isn't there yet is tried, in ms. */
const RETRY = 1000;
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
  private readonly choice = el("select", { id: "previewLevel", className: "input", hidden: true });
  private readonly again = el("button", {
    id: "restartLevel",
    className: "btn",
    textContent: "Restart level",
    hidden: true,
  });
  private readonly reload = el("button", {
    id: "reloadPreview",
    className: "btn",
    textContent: "Reload",
    hidden: true,
  });
  private readonly status = el("p", { className: "hint preview-status", hidden: true });
  private readonly place = el("div", { className: "preview-place" });
  /** What its bar holds: the level, and loading the game again. */
  readonly controls: readonly HTMLElement[] = [this.choice, this.again, this.reload];

  constructor(
    private readonly root: HTMLElement,
    /** Asks the game to play a level; says why when it can't. */
    private readonly play: (level: LevelRef) => Promise<string>,
    /** It was opened or closed. */
    private readonly changed: () => void
  ) {
    this.choice.setAttribute("aria-label", "Level");
    this.choice.addEventListener("change", () => void this.playChosen());
    this.again.addEventListener("click", () => void this.playChosen());
    this.reload.addEventListener("click", () => void this.show());
    this.status.setAttribute("role", "status");
    root.replaceChildren(this.status, this.place);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  /** The game this window works for. Another one, or another address, closes the pane. */
  setGame(game: PreviewGame | null): void {
    const moved = game?.url !== this.game?.url;
    this.game = game;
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
    this.reload.hidden = false;
    this.renderLevels();
    this.changed();
    void this.show();
  }

  close(): void {
    this.turn++;
    this.root.hidden = true;
    this.reload.hidden = true;
    this.renderLevels();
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
    this.choice.hidden = !this.isOpen || !players.length || !this.levels.length;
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
    this.again.hidden = this.choice.hidden || at < 0;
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
}

/** Whether something answers at the address; what it says can't be read from here. */
export async function answers(url: string): Promise<boolean> {
  try {
    await fetch(url, { mode: "no-cors", cache: "no-store" });
    return true;
  } catch {
    return false;
  }
}
