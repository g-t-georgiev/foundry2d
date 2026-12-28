import { el } from "@gs2d/ui";

/*
 * Under the game: what changed on disk, what the check found, and what the
 * dev server says.
 */

const TABS = [
  { id: "changes", title: "Changes" },
  { id: "problems", title: "Problems" },
  { id: "server", title: "Dev server" },
] as const;
type TabId = (typeof TABS)[number]["id"];

/** How many changes are listed. */
const KEPT = 50;
/** A file saved again within this time, in ms, stays one line. */
const SAME = 3000;

interface Change {
  path: string;
  at: number;
  sent: boolean;
}

export class Reports {
  readonly problems = el("div", { className: "game-check" });
  readonly server = el("div", { className: "game-server" });
  private readonly list = el("ul", { id: "changesList" });
  private readonly noChanges = el("p", { className: "hint" });
  private readonly count = el("span", { className: "tab-count", hidden: true });
  private readonly tabs = new Map<TabId, { button: HTMLElement; panel: HTMLElement }>();
  private changes: Change[] = [];

  constructor(
    root: HTMLElement,
    /** The user went to another tab. */
    private readonly left: (tab: string) => void
  ) {
    const content = {
      changes: [this.list, this.noChanges],
      problems: [this.problems],
      server: [this.server],
    };
    for (const { id, title } of TABS) {
      const button = el("button", { id: `tab-${id}` }, title);
      if (id === "problems") button.append(" ", this.count);
      button.setAttribute("role", "tab");
      button.setAttribute("aria-controls", `panel-${id}`);
      button.addEventListener("click", () => {
        this.select(id);
        this.left(id);
      });
      const panel = el("div", { id: `panel-${id}`, className: "report" }, ...content[id]);
      panel.setAttribute("role", "tabpanel");
      panel.setAttribute("aria-labelledby", button.id);
      this.tabs.set(id, { button, panel });
    }
    const all = [...this.tabs.values()];
    const bar = el("div", { className: "tabs" }, ...all.map((t) => t.button));
    bar.setAttribute("role", "tablist");
    bar.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const at = all.findIndex((t) => t.button === document.activeElement);
      const next = all[(at + step + all.length) % all.length].button;
      next.click();
      next.focus();
    });
    root.replaceChildren(bar, ...all.map((t) => t.panel));
    this.select("changes");
  }

  /** Shows the tab that was open the last time. */
  restore(tab: string | undefined): void {
    this.select(TABS.find((t) => t.id === tab)?.id ?? "changes");
  }

  select(id: TabId): void {
    for (const [tab, { button, panel }] of this.tabs) {
      button.setAttribute("aria-selected", String(tab === id));
      button.tabIndex = tab === id ? 0 : -1;
      panel.hidden = tab !== id;
    }
  }

  isShown(id: TabId): boolean {
    return !this.tabs.get(id)!.panel.hidden;
  }

  /** How many problems the check found. */
  setProblems(count: number): void {
    this.count.textContent = String(count);
    this.count.hidden = !count;
  }

  /** What the list says while it is empty. */
  setWatched(watched: boolean): void {
    this.noChanges.textContent = watched
      ? "Work files and assets that change on disk are listed here."
      : "The desktop app lists the files here that other programs change.";
  }

  /** Files that changed on disk; `sent` when the running game was told. */
  add(paths: readonly string[], isSent: (path: string) => boolean): void {
    const at = Date.now();
    for (const path of paths) {
      const sent = isSent(path);
      this.changes = this.changes.filter(
        (c) => c.path !== path || c.sent !== sent || at - c.at > SAME
      );
      this.changes.unshift({ path, at, sent });
    }
    this.changes.length = Math.min(KEPT, this.changes.length);
    this.noChanges.hidden = this.changes.length > 0;
    this.list.replaceChildren(
      ...this.changes.map((c) =>
        el(
          "li",
          {},
          el("time", {
            textContent: new Date(c.at).toLocaleTimeString(undefined, { timeStyle: "short" }),
          }),
          el("span", { className: "tree-name", textContent: c.path }),
          ...(c.sent ? [el("span", { className: "sent", textContent: "Sent to the game" })] : [])
        )
      )
    );
  }

  clear(): void {
    this.changes = [];
    this.list.replaceChildren();
    this.noChanges.hidden = false;
  }
}
