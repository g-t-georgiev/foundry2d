import type { Storage } from "@gs2d/core";
import { onGameChange } from "./games";
import { windowGame, withGame, type WindowGame } from "./gameSession";

/*
 * The game badge in a tool's toolbar (roadmap 13.3): which game the
 * window works for. Plain DOM with
 * the shared `.btn` classes, styled by `.game-badge` in the theme.
 */

export interface GameBadgeOptions {
  storage: Storage;
  /** Keeps the window's unsaved work before it reloads (flush its recovery). */
  prepareToLeave(): Promise<void>;
  /** Called with the window's mode whenever it is worked out again. */
  onChange?(tab: WindowGame): void;
}

export interface GameBadge {
  /** Works the mode out again (e.g. after the hub read the game again). */
  refresh(): Promise<WindowGame>;
  /** The mode last worked out. */
  readonly tab: WindowGame | null;
  stop(): void;
}

const button = (label: string, title: string, action: () => void) => {
  const b = document.createElement("button");
  b.className = "btn btn-small";
  b.textContent = label;
  b.title = title;
  b.addEventListener("click", action);
  return b;
};

const text = (className: string, value: string, title = "") => {
  const span = document.createElement("span");
  span.className = className;
  span.textContent = value;
  if (title) span.title = title;
  return span;
};

/** Shows the window's game in `host` and keeps it current. */
export function mountGameBadge(host: HTMLElement, options: GameBadgeOptions): GameBadge {
  host.classList.add("game-badge");
  let current: WindowGame | null = null;

  const reload = async () => {
    await options.prepareToLeave();
    location.assign(withGame(location.href, null));
  };

  const render = (tab: WindowGame) => {
    host.dataset.mode = tab.mode;
    const parts: HTMLElement[] = [];
    if (tab.mode === "linked") {
      parts.push(
        text(
          "game-badge-name",
          tab.game.record.name,
          `This window works for ${tab.game.record.name}: Send to game and saves in its folder go into it.`
        )
      );
    } else if (tab.mode === "unknown") {
      parts.push(text("game-badge-warning", "The studio doesn't know this window's game"));
      parts.push(
        button("Work without a game", "Reload this window without a game.", () => void reload())
      );
    }
    host.replaceChildren(...parts);
    host.hidden = parts.length === 0;
  };

  const refresh = async () => {
    const tab = await windowGame(options.storage, location.search);
    current = tab;
    render(tab);
    options.onChange?.(tab);
    return tab;
  };

  const stopListening = onGameChange(() => void refresh());
  const onVisible = () => {
    if (document.visibilityState === "visible") void refresh();
  };
  document.addEventListener("visibilitychange", onVisible);
  void refresh();

  return {
    refresh,
    get tab() {
      return current;
    },
    stop() {
      stopListening();
      document.removeEventListener("visibilitychange", onVisible);
    },
  };
}
