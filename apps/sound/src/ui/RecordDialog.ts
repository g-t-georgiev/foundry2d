import {
  canRecordComputer,
  LONGEST_TAKE,
  microphones,
  playingPrograms,
  recordComputer,
  recordMicrophone,
  recordsBySharing,
  type Take,
} from "../audio/recorder";
import type { Rendered } from "@gs2d/sound-engine";
import { peakOf } from "../audio/wav";
import { canShrink, shrink } from "./smallWindow";

const COMPUTER = "computer";
/** Before the id of one program. */
const PROGRAM = "program:";
/** The quietest level the meter shows, in decibels. */
const FLOOR = -60;

/** Records a sound: from where, how loud it is, and when it ends. */
export class RecordDialog {
  private take: Take | null = null;
  private starting = false;
  private paused = false;
  /** Brings everything back from the small window; `null` while there is none. */
  private grow: (() => void) | null = null;
  /** Counts the recordings, so that one that starts late notices it isn't wanted. */
  private run = 0;
  private readonly $: <T extends HTMLElement>(sel: string) => T;

  /** `done` gets what was recorded. */
  constructor(
    private readonly dialog: HTMLDialogElement,
    private readonly done: (heard: Rendered) => void
  ) {
    // The part may be in a window of its own.
    const part = dialog.querySelector<HTMLElement>("#recordPart")!;
    this.$ = <T extends HTMLElement>(sel: string) =>
      sel === "#recordPart" ? (part as T) : part.querySelector<T>(sel)!;
    this.$("#recordSmall").addEventListener("click", () => void this.toggleSmall());
    this.$("#recordSmall").hidden = !canShrink();
    this.$("#recordButton").addEventListener("click", () => {
      if (this.take) void this.stop();
      else void this.start();
    });
    this.$("#pauseRecording").addEventListener("click", () => void this.pause());
    this.$("#recordSource").addEventListener("change", () => this.explain());
    // A program that was started meanwhile is in the list when the user comes back.
    addEventListener("focus", () => {
      if (dialog.open && !this.take && !this.starting) void this.listSources();
    });
    // Closed in any way, nothing goes on listening.
    dialog.addEventListener("close", () => {
      this.end();
      this.large();
    });
  }

  get isOpen(): boolean {
    return this.dialog.open;
  }

  async open(): Promise<void> {
    if (this.dialog.open) return;
    this.show(false);
    this.say("");
    this.dialog.showModal();
    this.$("#recordButton").focus();
    await this.listSources();
    // The source chosen last time is still chosen.
    if (!this.take && !this.starting && !this.$("#recordMessage").textContent) this.explain();
  }

  private async toggleSmall(): Promise<void> {
    if (this.grow) return this.large();
    try {
      // Closed there, a recording still goes on here.
      const grow = await shrink(this.$("#recordPart"), () => {
        this.grow = null;
        this.showSmall();
      });
      if (!this.dialog.open) return grow();
      this.grow = grow;
      this.showSmall();
    } catch (error) {
      this.say((error as Error).message);
    }
  }

  private large(): void {
    const { grow } = this;
    this.grow = null;
    grow?.();
    this.showSmall();
  }

  private showSmall(): void {
    this.$("#recordSmall").setAttribute("aria-pressed", String(this.grow !== null));
    this.$("#recordSmall").textContent = this.grow ? "Large again" : "Small window";
  }

  private async listSources(): Promise<void> {
    const source = this.$<HTMLSelectElement>("#recordSource");
    const [found, computer, programs] = await Promise.all([
      microphones(),
      canRecordComputer(),
      playingPrograms(),
    ]);
    const alone = document.createElement("optgroup");
    alone.label = "One program alone";
    alone.append(...programs.map(({ id, name }) => new Option(name, `${PROGRAM}${id}`)));
    // Read only now: the user may have chosen while they were being listed.
    const before = source.value;
    source.replaceChildren(
      new Option("Microphone", ""),
      ...(found.length > 1 ? found.map(({ id, name }) => new Option(name, id)) : []),
      ...(computer ? [new Option("What this computer plays", COMPUTER)] : []),
      ...(programs.length ? [alone] : [])
    );
    source.value = before;
    if (source.selectedIndex < 0) source.value = "";
  }

  /** In a browser, its own window comes first, and it shares no sound unless told to. */
  private explain(): void {
    const shares =
      this.$<HTMLSelectElement>("#recordSource").value === COMPUTER && recordsBySharing();
    this.say(
      shares
        ? "The browser asks what to share: pick a tab or the whole screen, and turn on its audio. Only the sound is recorded."
        : ""
    );
  }

  private async start(): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    const run = ++this.run;
    const source = this.$<HTMLSelectElement>("#recordSource").value;
    this.say("");
    try {
      const take = await (source === COMPUTER
        ? recordComputer()
        : source.startsWith(PROGRAM)
          ? recordComputer(Number(source.slice(PROGRAM.length)))
          : recordMicrophone(source || undefined));
      if (run !== this.run) return take.cancel();
      this.take = take;
      this.show(true);
      void this.follow(take);
      // Once one was allowed, they have names.
      if (source !== COMPUTER && !source.startsWith(PROGRAM)) void this.listSources();
    } catch (error) {
      if (run === this.run) this.say((error as Error).message);
    } finally {
      if (run === this.run) this.starting = false;
    }
  }

  private async follow(take: Take): Promise<void> {
    while (this.take === take) {
      try {
        const { seconds, peak, lost } = await take.level();
        if (this.take !== take) return;
        const level = Math.max(FLOOR, 20 * Math.log10(peak || 1e-9));
        this.$<HTMLMeterElement>("#recordLevel").value = level - FLOOR;
        this.$("#recordTime").textContent = `${seconds.toFixed(1)} s`;
        if (peak >= 0.999) this.say("Too loud: it is being cut off.");
        if (lost || seconds >= LONGEST_TAKE) return await this.stop();
      } catch (error) {
        this.end();
        return this.say((error as Error).message);
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  }

  private async pause(): Promise<void> {
    const { take } = this;
    if (!take) return;
    this.paused = !this.paused;
    this.$("#pauseRecording").textContent = this.paused ? "Go on" : "Pause";
    try {
      await take.pause(this.paused);
    } catch (error) {
      this.say((error as Error).message);
    }
  }

  private async stop(): Promise<void> {
    const { take } = this;
    if (!take) return;
    const run = this.run;
    this.take = null;
    this.show(false);
    try {
      const heard = await take.stop();
      if (run !== this.run) return;
      if (peakOf(heard.channels) < 1e-4) {
        this.say("Nothing was heard. Is it the right source, and is it switched on?");
        return;
      }
      this.dialog.close();
      this.done(heard);
    } catch (error) {
      this.say((error as Error).message);
    }
  }

  private end(): void {
    this.run++;
    this.starting = false;
    this.take?.cancel();
    this.take = null;
    this.show(false);
  }

  private show(recording: boolean): void {
    this.$("#recordButton").textContent = recording ? "Stop" : "Record";
    this.$("#recordButton").classList.toggle("stops", recording);
    this.$<HTMLSelectElement>("#recordSource").disabled = recording;
    this.paused = false;
    this.$("#pauseRecording").hidden = !recording;
    this.$("#pauseRecording").textContent = "Pause";
    if (recording) return;
    this.$("#recordTime").textContent = "0.0 s";
    this.$<HTMLMeterElement>("#recordLevel").value = 0;
  }

  private say(text: string): void {
    this.$("#recordMessage").textContent = text;
  }
}
