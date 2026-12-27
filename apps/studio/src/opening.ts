import { el } from "@gs2d/ui";
import { withMenu } from "./menu";

/*
 * The Open button of a file: it opens the default program, and its arrow
 * offers the others for one time, after a warning. The default itself is
 * chosen in the settings only.
 */

/** A program a file opens in; the first of a file's is its default. */
export interface Opener {
  name: string;
  open: () => void;
}

export function openButton(
  /** What the user knows the file by, e.g. its path in the game. */
  file: string,
  openers: readonly Opener[],
  look = ""
): HTMLElement[] {
  const [main, ...others] = openers;
  if (!main) return [];
  const open = el("button", { className: `btn ${look}`, textContent: `Open (${main.name})` });
  open.title = `Open ${file} in ${main.name}`;
  open.addEventListener("click", main.open);
  if (!others.length) return [open];
  const more = el("button", { className: `btn split-more ${look}`, title: "Open once in…" });
  more.setAttribute("aria-label", `Open ${file} once in another program`);
  const menu = withMenu(more, () => [
    { label: main.name, hint: "Default", disabled: true },
    ...others.map((other) => ({
      label: other.name,
      action: () => warn(file, other, main),
    })),
  ]);
  return [el("div", { className: "split" }, open, menu)];
}

/** Another program than the default: said each time, since a file open in two can lose work. */
function warn(file: string, other: Opener, main: Opener): void {
  const name = file.split("/").pop()!;
  const cancel = el("button", { className: "btn", textContent: "Cancel" });
  const proceed = el("button", { className: "btn", textContent: `Proceed with ${other.name}` });
  const usual = el("button", {
    className: "btn btn-primary",
    textContent: `Open with default (${main.name})`,
  });
  const dialog = el(
    "dialog",
    { className: "dialog", id: "openOnce" },
    el(
      "div",
      { className: "dialog-header" },
      el("h2", { id: "openOnceTitle", textContent: `Open ${name} in ${other.name}?` }),
      cancel
    ),
    el(
      "div",
      { className: "dialog-body" },
      el("p", {
        textContent: `Your default program for this file is ${main.name}. Opening it in another one can lead to unexpected results: a program may not notice that the other one saved the file, and saving there can replace the newer version without asking. It may also not show or keep everything the other one can.`,
      }),
      el("p", {
        textContent: `Close ${name} in ${main.name} first if it is open there.`,
      }),
      el("p", {
        className: "hint",
        textContent: "This is for one time only. You can change the default in Settings.",
      }),
      el("div", { className: "button-row" }, proceed, usual)
    )
  );
  dialog.setAttribute("aria-labelledby", "openOnceTitle");
  const answer = (opener?: Opener) => () => {
    dialog.close();
    opener?.open();
  };
  cancel.addEventListener("click", answer());
  proceed.addEventListener("click", answer(other));
  usual.addEventListener("click", answer(main));
  dialog.addEventListener("close", () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  usual.focus();
}
