import { el } from "./dom";

/**
 * A long list that shows its first entries, and as many again with each click
 * on "Show more". What is shown stays when the list is filled anew.
 */
export class ShowMore {
  private shown: number;

  constructor(private readonly step: number) {
    this.shown = step;
  }

  /** Back to the first entries, e.g. for another search. */
  reset(): void {
    this.shown = this.step;
  }

  /** Draws the entries that show into the list, in place of what is there. */
  fill<T>(list: HTMLElement, items: readonly T[], draw: (item: T) => HTMLElement): void {
    list.replaceChildren(...items.slice(0, this.shown).map(draw));
    if (items.length <= this.shown) return;
    const more = el("button", {
      className: "btn btn-small show-more",
      textContent: "Show more",
      title: `${items.length - this.shown} more`,
    });
    more.addEventListener("click", () => {
      const first = this.shown;
      this.shown += this.step;
      this.fill(list, items, draw);
      // The keyboard goes on with the first of the new ones.
      const next = list.children[first];
      const control = next?.matches("a, button") ? next : next?.querySelector("a, button");
      (control as HTMLElement | null | undefined)?.focus();
    });
    list.append(list instanceof HTMLUListElement ? el("li", {}, more) : more);
  }
}
