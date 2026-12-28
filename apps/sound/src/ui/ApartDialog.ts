import { el } from "@gs2d/ui";
import type { Ears } from "../analysis/Analyst";
import type { Lifted, Part, SoundMap } from "../analysis/apart";
import { Picking, type PickedSound } from "../model/picking";
import { button } from "./fields";
import { soundColour } from "./picture";
import { SoundMapView, type MapTool } from "./SoundMapView";

/** Sounds that were taken out of a recording, by their names. */
export interface TakenOut {
  name: string;
  /** Whether the user gave it its name, which is then all of it. */
  named?: boolean;
  part: Part;
}

export interface ApartHost {
  readonly name: string;
  /** What is taken apart. */
  samples(): Promise<Ears>;
  map(fineness: number): Promise<SoundMap>;
  lift(what: Lifted): Promise<Part>;
  /** Drums, bass, voice and the rest, by a trained model; `null` when the user doesn't want it. */
  splitMusic(say: (message: string) => void, signal: AbortSignal): Promise<TakenOut[] | null>;
  play(sound: Partial<Ears> & Pick<Ears, "samples">, from?: number): void;
  stop(): void;
  /** Seconds into what plays; `null` when nothing does. */
  position(): number | null;
  closed(): void;
  /** Puts the sounds behind the recording, or in the lanes of a mix. */
  use(sounds: TakenOut[], where: "after" | "mix"): void;
}

/** What to do with the sounds; a lane of a mix has only one answer. */
export type ApartUses = "both" | "mix";

/**
 * Takes a recording apart on a map of it: the studio guesses what belongs
 * together, and the user's ear has the last word.
 */
export class ApartDialog {
  picking: Picking | null = null;
  tool: MapTool = "pick";
  private host: ApartHost | null = null;
  private run = 0;
  /** Counts what was asked to play: only the last one does. */
  private asked = 0;
  private samples: Ears | null = null;
  /** Where what plays lies in the recording. */
  private playsAt = 0;
  private cue = 0;
  private busy = false;
  private readonly view: SoundMapView;
  private readonly $: <T extends HTMLElement>(sel: string) => T;

  constructor(
    private readonly dialog: HTMLDialogElement,
    private readonly sampleRate: number
  ) {
    this.$ = <T extends HTMLElement>(sel: string) => dialog.querySelector<T>(sel)!;
    this.view = new SoundMapView(this.$<HTMLCanvasElement>("#apartMap"), this);
    this.$("#apartFineness").addEventListener("change", () => void this.regroup());
    const click = (id: string, action: () => unknown) =>
      this.$(id).addEventListener("click", () => void action());
    click("#apartPlay", () => this.toggle());
    click("#apartAlike", () => this.act((p) => p.chooseAlike()));
    click("#apartNew", () => this.act((p) => p.give("new")));
    click("#apartNone", () => this.act((p) => p.give("none")));
    click("#apartUndo", () => this.act((p) => p.undo()));
    click("#apartRedo", () => this.act((p) => p.redo()));
    click("#apartFit", () => this.view.fit());
    click("#apartUse", () => this.use("after"));
    click("#apartMix", () => this.use("mix"));
    click("#apartMusic", () => this.splitMusic());
    for (const made of dialog.querySelectorAll<HTMLElement>("[data-map-tool]"))
      made.addEventListener("click", () => this.setTool(made.dataset.mapTool as MapTool));
    // Not the dialog's own: a button that was just disabled has lost the focus to the page.
    window.addEventListener("keydown", (ev) => {
      if (dialog.open) this.key(ev);
    });
    dialog.addEventListener("cancel", (ev) => {
      // Escape first lets go of what is chosen.
      const { picking } = this;
      if (!this.view.cancel() && !picking?.chosen.size && !picking?.area) return;
      ev.preventDefault();
      this.act((p) => p.choose([]));
    });
    dialog.addEventListener("close", () => {
      this.run++;
      this.asked++;
      this.splitting?.abort();
      this.splitting = null;
      this.host?.stop();
      this.host?.closed();
      this.picking = this.samples = null;
    });
  }

  get isOpen(): boolean {
    return this.dialog.open;
  }

  open(host: ApartHost, uses: ApartUses = "both"): void {
    this.host = host;
    this.picking = null;
    this.cue = 0;
    this.busy = false;
    this.$("#apartTitle").textContent = `Take ${host.name} apart`;
    this.$("#apartUse").hidden = uses === "mix";
    this.$("#apartMix").textContent = uses === "mix" ? "Put in its lanes" : "Mix…";
    this.$<HTMLSelectElement>("#apartFineness").value = "1";
    this.setTool("pick");
    this.dialog.showModal();
    this.view.show();
    void this.start();
  }

  private get fineness(): number {
    return Number(this.$<HTMLSelectElement>("#apartFineness").value);
  }

  /** `said`: what the user should still read afterwards. */
  private async start(said = ""): Promise<void> {
    const run = ++this.run;
    const { host } = this;
    this.show("Listening for the sounds in it…");
    try {
      const [samples, map] = await Promise.all([host!.samples(), host!.map(this.fineness)]);
      if (run !== this.run) return;
      this.samples = samples;
      this.picking = new Picking(map);
      this.view.show();
      this.view.setHead(0);
      this.show(
        said ||
          "Play each sound. Click what doesn't belong in it, or drag over it, and move it to another sound or a new one."
      );
    } catch (error) {
      if (run === this.run) this.show((error as Error).message);
    }
  }

  private async regroup(): Promise<void> {
    const run = ++this.run;
    if (!this.picking) return void this.start();
    try {
      const map = await this.host!.map(this.fineness);
      if (run !== this.run) return;
      this.act((p) => p.regroup(map));
    } catch (error) {
      if (run === this.run) this.show((error as Error).message);
    }
  }

  /** Does something with the pieces, and shows it. */
  private act(change: (picking: Picking) => unknown): void {
    if (!this.picking || this.busy) return;
    change(this.picking);
    this.show();
  }

  // For the map.

  choseIt(): void {
    this.show();
  }

  seek(seconds: number): void {
    this.cue = seconds;
    this.view.setHead(seconds);
    if (this.host?.position() !== null) void this.play();
  }

  describe(text: string): void {
    this.$("#apartPointer").textContent = text;
  }

  private setTool(tool: MapTool): void {
    this.tool = tool;
    for (const made of this.dialog.querySelectorAll<HTMLElement>("[data-map-tool]"))
      made.setAttribute("aria-pressed", String(made.dataset.mapTool === tool));
  }

  // ------------------------------------------------------------------ listening

  private lifted(sound: PickedSound, rounds: boolean): Lifted {
    const { picking } = this;
    return {
      pieces: picking!.piecesOf(sound.id),
      areas: sound.areas,
      others: picking!.sounds.flatMap((s) => (s.id === sound.id ? [] : s.areas)),
      rounds,
    };
  }

  private toggle(): void {
    if (this.host?.position() !== null) {
      this.asked++;
      this.host?.stop();
    } else void this.play();
  }

  /** What is chosen, or everything from the red line on. */
  private async play(): Promise<void> {
    const { picking, samples } = this;
    if (!picking || !samples) return;
    if (!picking.chosen.size && !picking.area) {
      this.asked++;
      this.playsAt = 0;
      const from = this.cue < picking.map.seconds - 0.02 ? this.cue : 0;
      this.host!.play(samples, from);
      return this.follow();
    }
    const area = picking.area ? [picking.area] : [];
    await this.playLifted({ pieces: [...picking.chosen], areas: area, others: [], rounds: false });
  }

  private async playLifted(what: Lifted): Promise<void> {
    const asked = ++this.asked;
    try {
      const part = await this.host!.lift(what);
      if (asked !== this.asked) return;
      this.playsAt = part.at;
      this.host!.play(part);
      this.follow();
    } catch (error) {
      if (asked === this.asked) this.show((error as Error).message);
    }
  }

  private follow(): void {
    const { asked } = this;
    const step = () => {
      if (asked !== this.asked && this.host?.position() !== null) return;
      const at = this.host?.position() ?? null;
      this.$("#apartPlay").textContent = at === null ? "Play" : "Stop";
      this.view.setHead(at === null ? this.cue : this.playsAt + at);
      if (at !== null) requestAnimationFrame(step);
    };
    step();
  }

  // ------------------------------------------------------------------ using them

  private async use(where: "after" | "mix"): Promise<void> {
    const { picking, host, samples } = this;
    const kept = picking?.sounds.filter((s) => s.keep) ?? [];
    if (!host || !samples || !kept.length || this.busy) return;
    const run = ++this.run;
    this.busy = true;
    this.show("Taking the sounds out…");
    try {
      const sounds: TakenOut[] = [];
      for (const sound of kept) {
        const part = await host.lift(this.lifted(sound, where === "after"));
        if (run !== this.run) return;
        sounds.push({ name: sound.name, named: sound.named, part });
      }
      if (where === "mix") sounds.push(...this.rest(samples, sounds));
      this.busy = false;
      this.dialog.close();
      host.use(sounds, where);
    } catch (error) {
      this.busy = false;
      if (run === this.run) this.show((error as Error).message);
    }
  }

  /** Set while a model takes the music apart. */
  private splitting: AbortController | null = null;

  private async splitMusic(): Promise<void> {
    if (this.splitting) return this.splitting.abort();
    const { host } = this;
    if (!host || this.busy) return;
    const run = ++this.run;
    const stop = (this.splitting = new AbortController());
    this.busy = true;
    this.show();
    let said = "";
    try {
      const stems = await host.splitMusic((message) => {
        if (run === this.run) this.show(message);
      }, stop.signal);
      if (run !== this.run) return;
      if (stems) {
        this.busy = false;
        this.dialog.close();
        return host.use(stems, "mix");
      }
    } catch (error) {
      if (!stop.signal.aborted) said = (error as Error).message;
    } finally {
      if (this.splitting === stop) this.splitting = null;
      if (run === this.run) {
        this.busy = false;
        this.show(said);
        // It was stopped before the sounds were found.
        if (!this.picking) void this.start(said);
      }
    }
  }

  /** What no sound took: with it, the lanes together are the recording again. */
  private rest({ samples, ears }: Ears, sounds: readonly TakenOut[]): TakenOut[] {
    const without = (all: Float32Array<ArrayBuffer>, of: (part: Part) => Float32Array) => {
      const left = all.slice();
      for (const { part } of sounds) {
        const from = Math.round(part.at * this.sampleRate);
        of(part).forEach((v, i) => (left[from + i] -= v));
      }
      return left;
    };
    const part: Part = {
      kind: "tune",
      at: 0,
      samples: without(samples, (p) => p.samples),
      ...(ears.length ? { ears: ears.map((ear, i) => without(ear, (p) => p.ears![i])) } : {}),
    };
    const loud = [part.samples, ...(part.ears ?? [])].some((ear) =>
      ear.some((v) => Math.abs(v) > 1e-3)
    );
    return loud ? [{ name: "The rest", part }] : [];
  }

  // ------------------------------------------------------------------ showing

  private key(ev: KeyboardEvent): void {
    const target = ev.target as Element;
    if (target.closest("input[type=text], select")) return;
    const pressed = target.closest("button, a, input[type=checkbox]");
    const mod = ev.ctrlKey || ev.metaKey;
    const keys: Record<string, () => void> = mod
      ? {
          z: () => this.act((p) => (ev.shiftKey ? p.redo() : p.undo())),
          y: () => this.act((p) => p.redo()),
          a: () => this.act((p) => p.choose(p.map.pieces.keys())),
        }
      : {
          " ": () => this.toggle(),
          n: () => this.act((p) => p.give("new")),
          delete: () => this.act((p) => p.give("none")),
          backspace: () => this.act((p) => p.give("none")),
          l: () => this.act((p) => p.chooseAlike()),
          v: () => this.setTool("pick"),
          a: () => this.setTool("area"),
          f: () => this.view.fit(),
          "+": () => this.view.zoom(1.25),
          "=": () => this.view.zoom(1.25),
          "-": () => this.view.zoom(0.8),
        };
    const number = Number(ev.key);
    const sound = !mod && number > 0 ? this.picking?.sounds[number - 1] : undefined;
    const action = sound ? () => this.act((p) => p.give(sound.id)) : keys[ev.key.toLowerCase()];
    if (!action || (ev.key === " " && pressed)) return;
    ev.preventDefault();
    action();
  }

  private show(message?: string): void {
    if (message !== undefined) this.$("#apartMessage").textContent = message;
    const { picking } = this;
    const sounds = picking?.sounds ?? [];
    const some = !this.busy && picking !== null && (picking.chosen.size > 0 || !!picking.area);
    const set = (id: string, disabled: boolean) =>
      (this.$<HTMLButtonElement>(id).disabled = disabled);
    set("#apartPlay", !picking);
    set("#apartAlike", !picking?.chosen.size || this.busy);
    set("#apartNew", !some);
    set("#apartNone", !some);
    set("#apartUndo", !picking?.canUndo || this.busy);
    set("#apartRedo", !picking?.canRedo || this.busy);
    const kept = sounds.filter((s) => s.keep).length;
    set("#apartUse", !kept || this.busy);
    set("#apartMix", !kept || this.busy);
    set("#apartMusic", this.busy && !this.splitting);
    this.$("#apartMusic").textContent = this.splitting ? "Stop" : "Split music…";
    this.$("#apartUse").textContent = `Add ${kept} sound${kept === 1 ? "" : "s"}`;
    this.$("#apartCount").textContent = sounds.length ? String(sounds.length) : "";

    const list = this.$("#apartParts");
    const active = list.contains(document.activeElement)
      ? document.activeElement!.getAttribute("aria-label")
      : null;
    list.replaceChildren(...sounds.map((sound, i) => this.row(sound, i, some)));
    if (active)
      [...list.querySelectorAll<HTMLElement>("[aria-label]")]
        .find((e) => e.getAttribute("aria-label") === active)
        ?.focus();
    this.view.draw();
  }

  private row(sound: PickedSound, index: number, some: boolean): HTMLElement {
    const { name, id } = sound;
    const picking = this.picking!;
    const keep = el("input", { type: "checkbox", checked: sound.keep, title: "Use it" });
    keep.setAttribute("aria-label", `Use ${name}`);
    keep.addEventListener("change", () => this.act((p) => p.change(id, { keep: keep.checked })));
    const play = button(
      "▶",
      "Play it alone",
      () => void this.playLifted(this.lifted(sound, false)),
      "sound-play"
    );
    play.setAttribute("aria-label", `Play ${name}`);
    const colour = el("i", { className: "track-colour" });
    colour.style.background = soundColour(index);
    const field = el("input", { className: "input", type: "text", value: name, spellcheck: false });
    field.setAttribute("aria-label", `Name of sound ${index + 1}`);
    field.addEventListener("change", () => {
      const next = field.value.trim();
      if (next && next !== name) this.act((p) => p.change(id, { name: next }));
      else field.value = name;
    });
    const all = button("Choose", "Choose all its pieces, to see them or to move them", () =>
      this.act((p) => p.choose(p.piecesOf(id)))
    );
    all.setAttribute("aria-label", `Choose ${name}`);
    const give = button(
      "Move here",
      `Move what is chosen into this sound${index < 9 ? ` (${index + 1})` : ""}`,
      () => this.act((p) => p.give(id))
    );
    give.setAttribute("aria-label", `Move what is chosen to ${name}`);
    const own = picking.piecesOf(id);
    give.disabled = !some || (!picking.area && [...picking.chosen].every((i) => own.includes(i)));
    return el("li", {}, keep, play, colour, field, all, give);
  }
}
