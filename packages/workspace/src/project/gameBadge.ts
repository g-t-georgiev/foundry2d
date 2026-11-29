import type { Storage } from "@gs2d/core";
import { onGameChange } from "./games";
import { activateGame, tabGame, withGame, type TabGame } from "./gameSession";

/*
 * The game badge in a tool's toolbar (roadmap 13.3): which game the tab
 * works for, and what to do when that isn't the active game. Plain DOM with
 * the shared `.btn` classes, styled by `.game-badge` in the theme.
 */

export interface GameBadgeOptions {
  storage: Storage;
  /** Keeps the tab's unsaved work before it reloads for another game (flush its recovery). */
  prepareToLeave(): Promise<void>;
  /** Called with the tab's mode whenever it is worked out again. */
  onChange?(tab: TabGame): void;
}

export interface GameBadge {
  /** Works the mode out again (e.g. after the hub changed the active game). */
  refresh(): Promise<TabGame>;
  /** The mode last worked out. */
  readonly tab: TabGame | null;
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

/** Shows the tab's game in `host` and keeps it current. */
export function mountGameBadge(host: HTMLElement, options: GameBadgeOptions): GameBadge {
  host.classList.add("game-badge");
  let current: TabGame | null = null;

  const reloadFor = async (id: string | null) => {
    await options.prepareToLeave();
    location.assign(withGame(location.href, id));
  };

  const render = (tab: TabGame) => {
    host.dataset.mode = tab.mode;
    const parts: HTMLElement[] = [];
    if (tab.mode === "linked") {
      parts.push(
        text(
          "game-badge-name",
          tab.game.record.name,
          `This tab works for ${tab.game.record.name}: Send to game and saves in its folder go into it.`
        )
      );
    } else if (tab.mode === "detached") {
      const active = tab.active;
      if (active) {
        parts.push(
          button(
            `Join ${active.record.name}`,
            `Work for ${active.record.name} in this tab. Unsaved work here stays for when you come back without a game.`,
            () => void reloadFor(active.record.id)
          )
        );
      }
    } else if (tab.mode === "inactive") {
      const { id, name, active } = tab;
      parts.push(text("game-badge-warning", `${name} isn't the open game`));
      parts.push(
        button(`Switch back to ${name}`, `Make ${name} the open game again.`, () => {
          void activateGame(options.storage, id).then(() => refresh());
        })
      );
      if (active) {
        parts.push(
          button(
            `Work for ${active.record.name}`,
            `Reload this tab for ${active.record.name}. Its unsaved work for ${name} is kept.`,
            () => void reloadFor(active.record.id)
          )
        );
      }
    } else {
      parts.push(text("game-badge-warning", "This tab names a game this browser doesn't know"));
      parts.push(
        button("Work without a game", "Reload this tab without a game.", () => void reloadFor(null))
      );
    }
    host.replaceChildren(...parts);
    host.hidden = parts.length === 0;
  };

  const refresh = async () => {
    const tab = await tabGame(options.storage, location.search);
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
