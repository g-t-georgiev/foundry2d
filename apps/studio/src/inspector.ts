import type { ClockState, InspectedThing, InspectedValue, Inspection } from "@gs2d/contracts";
import { el, ShowMore } from "@gs2d/ui";
import type { GameLink } from "@gs2d/workspace";

/*
 * What is in the running game (through the link): its things with their
 * values, any clip on any of them, and the game's time to pause, slow and
 * step. The game says what of it it can do.
 */

/** How often the game is asked while the inspector shows, in ms. */
const EVERY = 200;
const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4];

const nameOf = (thing: InspectedThing) => thing.name ?? thing.id;
const shownValue = (v: InspectedValue) =>
  typeof v === "number" ? String(Math.round(v * 1000) / 1000) : v === null ? "" : String(v);

type Field = HTMLInputElement | HTMLOutputElement;

export class Inspector {
  readonly root = el("div", { className: "inspector" });
  private link: GameLink | null = null;
  private seen: Inspection | null = null;
  private chosen: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private shown = false;
  /** Counts the links and openings, so an older question to the game ends. */
  private turn = 0;

  private readonly pause = el("button", { id: "pauseGame", className: "btn btn-small" });
  private readonly step = el("button", {
    id: "stepGame",
    className: "btn btn-small",
    textContent: "Step",
    title: "Plays one step of the paused game",
  });
  private readonly speed = el(
    "select",
    { id: "gameSpeed", className: "input" },
    ...SPEEDS.map((s) => el("option", { value: String(s), textContent: `${s}×` }))
  );
  private readonly time = el(
    "div",
    { className: "inspector-time" },
    this.pause,
    this.step,
    el("label", {}, "Speed ", this.speed)
  );
  private readonly note = el("p", { className: "hint" });
  private readonly list = el("ul", { className: "inspector-list" });
  private readonly more = new ShowMore(30);
  private readonly details = el("div", { className: "inspector-details" });
  private readonly body = el("div", { className: "inspector-body" }, this.list, this.details);

  /** What the list and the details were drawn for: they are drawn anew only when it changes. */
  private listed = "";
  private detailed = "";
  private clip: HTMLSelectElement | null = null;
  private readonly fields = new Map<string, Field>();

  constructor(
    private readonly say: (message: string) => void,
    /** The game was paused, or goes on. */
    private readonly paused: (paused: boolean) => void
  ) {
    this.root.replaceChildren(this.time, this.note, this.body);
    this.list.setAttribute("aria-label", "In the game");
    this.pause.addEventListener("click", () =>
      this.change({ type: "clock", paused: !this.seen?.clock?.paused })
    );
    this.step.addEventListener("click", () => this.change({ type: "clock", step: true }));
    this.speed.addEventListener("change", () =>
      this.change({ type: "clock", speed: Number(this.speed.value) })
    );
    this.render();
  }

  /** The game to look at. */
  setLink(link: GameLink | null): void {
    if (link === this.link) return;
    this.link = link;
    this.see(null);
    this.again();
  }

  /** The game's pages changed: asks at once. */
  again(): void {
    clearTimeout(this.timer);
    this.turn++;
    if (this.shown) void this.look();
  }

  /** The tab opened or closed; the game is asked only while it shows. */
  setShown(shown: boolean): void {
    if (shown === this.shown) return;
    this.shown = shown;
    this.again();
  }

  private async look(): Promise<void> {
    const { turn } = this;
    if (!document.hidden) {
      const seen = (await this.link?.inspect()) ?? null;
      if (turn !== this.turn) return;
      this.see(seen);
    }
    this.timer = setTimeout(() => void this.look(), EVERY);
  }

  private see(seen: Inspection | null): void {
    const was = this.seen?.clock?.paused ?? false;
    this.seen = seen;
    const is = seen?.clock?.paused ?? false;
    if (is !== was) this.paused(is);
    this.render();
  }

  private change(asked: Parameters<GameLink["change"]>[0], done?: () => void): void {
    void this.link?.change(asked).then((problem) => {
      if (problem) this.say(problem);
      else done?.();
      this.again();
    });
  }

  private render(): void {
    const { seen } = this;
    const things = seen?.things ?? [];
    this.showClock(seen?.clock);
    this.body.hidden = !things.length;
    this.note.hidden = things.length > 0;
    this.note.textContent = seen
      ? "Nothing is in the game now."
      : "A running game that is linked and can be inspected shows here.";
    if (!things.some((t) => t.id === this.chosen)) this.chosen = things[0]?.id ?? null;
    const listed = JSON.stringify(things.map((t) => [t.id, t.name]));
    if (listed !== this.listed) {
      this.listed = listed;
      this.more.fill(this.list, things, (thing) => this.item(thing));
    }
    for (const button of this.list.querySelectorAll<HTMLElement>("[data-id]")) {
      button.setAttribute("aria-current", String(button.dataset.id === this.chosen));
    }
    this.showThing(things.find((t) => t.id === this.chosen));
  }

  private showClock(clock: ClockState | undefined): void {
    this.time.hidden = !clock;
    if (!clock) return;
    this.pause.textContent = clock.paused ? "Continue" : "Pause";
    this.step.disabled = !clock.paused;
    if (document.activeElement !== this.speed) this.speed.value = String(clock.speed);
  }

  private item(thing: InspectedThing): HTMLElement {
    const button = el("button", { className: "inspector-item", textContent: nameOf(thing) });
    button.dataset.id = thing.id;
    button.addEventListener("click", () => {
      this.chosen = thing.id;
      this.render();
    });
    return el("li", {}, button);
  }

  /** The chosen thing: drawn once, then only its values change, so typing isn't disturbed. */
  private showThing(thing: InspectedThing | undefined): void {
    const { clips = [] } = this.seen ?? {};
    const values = Object.entries(thing?.values ?? {});
    const kinds = values.map(([name, v]) => [name, typeof v, thing?.editable?.includes(name)]);
    const detailed = JSON.stringify([thing?.id, kinds, clips]);
    if (detailed !== this.detailed) {
      this.detailed = detailed;
      this.fields.clear();
      this.clip = null;
      this.details.replaceChildren(
        ...(thing ? [...this.clipRow(thing, clips), ...values.map((v) => this.row(thing, v))] : [])
      );
    }
    if (!thing) return;
    // A game that loaded again plays its own clips.
    const tried = this.tried.get(thing.id);
    if (tried && tried !== thing.clip) this.tried.delete(thing.id);
    if (this.clip) {
      const own = tried || !thing.clip ? "" : ` (${thing.clip})`;
      this.clip.options[0].textContent = `The game's own${own}`;
      if (this.clip !== document.activeElement) this.clip.value = this.tried.get(thing.id) ?? "";
    }
    for (const [name, value] of values) {
      const field = this.fields.get(name);
      if (!field || field === document.activeElement) continue;
      if (field instanceof HTMLInputElement && field.type === "checkbox") {
        field.checked = value === true;
      } else field.value = shownValue(value);
    }
  }

  private clipRow(thing: InspectedThing, clips: readonly string[]): HTMLElement[] {
    if (!clips.length) return [];
    const clip = el(
      "select",
      { className: "input", id: "thingClip" },
      el("option", { value: "" }),
      ...clips.map((c) => el("option", { value: c, textContent: c }))
    );
    clip.value = this.tried.get(thing.id) ?? "";
    clip.addEventListener("change", () => {
      const { value } = clip;
      this.change({ type: "clip", thing: thing.id, clip: value || null }, () => {
        if (value) this.tried.set(thing.id, value);
        else this.tried.delete(thing.id);
      });
    });
    this.clip = clip;
    return [el("label", { className: "inspector-row" }, el("span", { textContent: "Clip" }), clip)];
  }

  /** The clips chosen here, by thing. */
  private readonly tried = new Map<string, string>();

  private row(thing: InspectedThing, [name, value]: [string, InspectedValue]): HTMLElement {
    const label = el("span", { textContent: name });
    if (!thing.editable?.includes(name)) {
      const output = el("output", {});
      this.fields.set(name, output);
      return el("div", { className: "inspector-row" }, label, output);
    }
    const kind = typeof value;
    const type = kind === "boolean" ? "checkbox" : kind === "number" ? "number" : "text";
    const input = el("input", { type, className: type === "checkbox" ? "" : "input" });
    if (type === "number") input.step = "any";
    input.addEventListener("change", () => {
      if (type === "number" && !Number.isFinite(input.valueAsNumber)) return;
      const next =
        type === "checkbox" ? input.checked : type === "number" ? input.valueAsNumber : input.value;
      this.change({ type: "value", thing: thing.id, name, value: next });
    });
    this.fields.set(name, input);
    return el("label", { className: "inspector-row" }, label, input);
  }
}
