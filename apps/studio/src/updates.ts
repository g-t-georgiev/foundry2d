import { el } from "@gs2d/ui";
import { appUpdates, isNative } from "@gs2d/workspace";

/*
 * New versions of the desktop app: the hub says when there is one, and
 * installs it when asked. Nothing is downloaded before that.
 */

const RELEASES = "https://github.com/g-t-georgiev/game-studio-2d/releases/tag/v";

/**
 * `news` offers a newer version while there is one, and `button`, in the bar
 * of every page, leads there; `about` names this version.
 */
export function setUpUpdates(
  news: HTMLElement,
  about: HTMLElement,
  button: HTMLButtonElement
): void {
  if (!isNative()) return;
  const status = el("p", { className: "hint", id: "updateStatus" });
  status.setAttribute("role", "status");
  const check = el("button", {
    id: "checkUpdate",
    className: "btn",
    textContent: "Check for updates",
  });
  const version = el("p", { className: "hint", id: "appVersion" });
  about.append(version, el("div", { className: "button-row" }, check), status);

  const offer = (newer: string) => {
    const said = el("p", { className: "hint", hidden: true });
    said.setAttribute("role", "status");
    const install = el("button", {
      id: "installUpdate",
      className: "btn btn-primary",
      textContent: "Update and restart",
    });
    install.addEventListener("click", () => {
      install.disabled = true;
      said.hidden = false;
      said.textContent = "Downloading… The studio closes and starts again by itself.";
      appUpdates.install().catch((error: unknown) => {
        install.disabled = false;
        said.textContent = `It couldn't be updated: ${(error as Error).message}`;
      });
    });
    news.replaceChildren(
      el("h2", { id: "updateTitle", textContent: `Version ${newer} is here` }),
      el("p", {
        className: "hint",
        textContent:
          "Unsaved work is kept and is there again after the restart. A dev server started from the studio stops.",
      }),
      el(
        "div",
        { className: "button-row" },
        install,
        el("a", { href: RELEASES + newer, target: "_blank", textContent: "What's new" })
      ),
      said
    );
    news.hidden = false;
    button.textContent = `Update to ${newer}`;
    button.hidden = false;
  };

  const look = async (again: boolean) => {
    check.disabled = true;
    if (again) status.textContent = "Looking…";
    try {
      const { current, enabled, newer } = await appUpdates.check(again);
      version.textContent = `Game Studio 2D ${current}`;
      check.hidden = !enabled;
      if (newer) offer(newer);
      else news.hidden = button.hidden = true;
      if (!enabled) status.textContent = "This build doesn't look for updates.";
      else if (again) {
        status.textContent = newer ? `Version ${newer} is here.` : "This is the newest version.";
      }
    } catch (error) {
      // Without a network the studio works as ever: only a question gets this answer.
      if (again) status.textContent = `It couldn't look: ${(error as Error).message}`;
      else console.warn("Couldn't look for updates", error);
    } finally {
      check.disabled = false;
    }
  };
  check.addEventListener("click", () => void look(true));
  about.hidden = false;
  void look(false);
}
