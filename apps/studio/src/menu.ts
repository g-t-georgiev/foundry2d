import { el } from "@gs2d/ui";

/** A line of a menu: a heading, a rule, a link or something to do. */
export type MenuEntry =
  | "rule"
  | { heading: string }
  /** `title` is a tooltip: what there is no room to say in the menu. */
  | { label: string; hint?: string; title?: string; id?: string; href: string }
  /** Only said, not to be chosen. */
  | { label: string; hint?: string; id?: string; disabled: true }
  | { label: string; hint?: string; id?: string; action: () => void };

/** Said when a menu closes: what is around it may be drawn anew again. */
export const MENU_CLOSED = "menuclosed";

/**
 * Gives a button a menu under it; `entries` is asked each time it opens.
 * Returns the two together, to put on the page.
 */
export function withMenu(
  button: HTMLButtonElement,
  entries: () => readonly MenuEntry[]
): HTMLElement {
  const menu = el("div", { className: "menu", hidden: true });
  menu.setAttribute("role", "menu");
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  const root = el("div", { className: "with-menu" }, button, menu);

  /** Listens to the rest of the page while the menu is open. */
  let outside: AbortController | undefined;
  const items = () => [...menu.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled)")];
  const close = (focus: boolean) => {
    if (menu.hidden) return;
    outside?.abort();
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
    if (focus) button.focus();
    root.dispatchEvent(new Event(MENU_CLOSED, { bubbles: true }));
  };
  const open = () => {
    menu.replaceChildren(
      ...entries().map((entry) => {
        if (entry === "rule") return el("hr");
        if ("heading" in entry) return el("p", { textContent: entry.heading });
        const { label, hint, id } = entry;
        const parts = [
          el("span", { textContent: label }),
          ...(hint ? [el("small", { textContent: hint })] : []),
        ];
        const item =
          "href" in entry
            ? el("a", { href: entry.href }, ...parts)
            : el("button", { type: "button", disabled: "disabled" in entry }, ...parts);
        if (id) item.id = id;
        if ("title" in entry && entry.title) item.title = entry.title;
        item.setAttribute("role", "menuitem");
        item.setAttribute("aria-label", label);
        item.addEventListener("click", () => {
          close(true);
          if ("action" in entry) entry.action();
        });
        return item;
      })
    );
    outside = new AbortController();
    const { signal } = outside;
    const away = (e: Event) => {
      if (!root.contains(e.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", away, { signal });
    // A click into the game's frame doesn't reach this page.
    addEventListener("blur", () => close(false), { signal });
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
    items()[0]?.focus();
  };

  button.addEventListener("click", () => (menu.hidden ? open() : close(true)));
  root.addEventListener("keydown", (e) => {
    if (menu.hidden) return;
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = {
      ArrowDown: (at + 1) % all.length,
      ArrowUp: (at - 1 + all.length) % all.length,
      Home: 0,
      End: all.length - 1,
    }[e.key];
    if (e.key === "Escape") close(true);
    else if (to !== undefined) all[to]?.focus();
    else return;
    e.preventDefault();
  });
  root.addEventListener("focusout", (e) => {
    if (e.relatedTarget && !root.contains(e.relatedTarget as Node)) close(false);
  });
  return root;
}
