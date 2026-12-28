import type { SoundAsset } from "@gs2d/contracts";
import { EventEmitter, HistoryManager } from "@gs2d/core";
import type { Mix } from "./mix";
import type { Recording } from "./recording";

/** What a game gets: what it reads, preferably, or always the same kind of file. */
export type SoundOutput = "game" | "json" | "wav" | "ogg" | "mp3";
export const OUTPUTS: readonly SoundOutput[] = ["game", "json", "wav", "ogg", "mp3"];

export interface SoundWork {
  /** The notes; a recording's are empty and only carry its name. */
  sound: SoundAsset;
  output: SoundOutput;
  /** The recording that is worked on instead of notes. */
  recording?: Recording;
  /** The lanes that are heard together instead of notes. */
  mix?: Mix;
  /** The sound set it belongs to; without one, it is the game's own. */
  set?: string;
}

/** Whether two works are the same; audio, which is long, is only compared. */
function same(a: SoundWork, b: SoundWork): boolean {
  if (a.recording?.audio !== b.recording?.audio) return false;
  const lanes = (work: SoundWork) => work.mix?.lanes ?? [];
  if (!a.mix !== !b.mix || lanes(a).length !== lanes(b).length) return false;
  if (lanes(a).some((lane, i) => lane.audio !== lanes(b)[i].audio)) return false;
  const text = ({ recording, ...work }: SoundWork) =>
    JSON.stringify([
      work.sound,
      work.output,
      work.set,
      { ...recording, audio: "" },
      lanes(work as SoundWork).map(({ audio: _, ...lane }) => lane),
    ]);
  return text(a) === text(b);
}

/**
 * The open sound. Every edit is one undo step; `changed` fires after
 * edits, undo and loading, and for each step of a drag, which becomes one
 * edit when it ends.
 */
export class SoundProject {
  readonly events = new EventEmitter<{ changed: () => void }>();
  readonly history = new HistoryManager();
  /** The work before the drag that goes on. */
  private before: SoundWork | null = null;

  constructor(private current: SoundWork) {}

  get work(): SoundWork {
    return this.current;
  }

  get sound(): SoundAsset {
    return this.current.sound;
  }

  get recording(): Recording | null {
    return this.current.recording ?? null;
  }

  get mix(): Mix | null {
    return this.current.mix ?? null;
  }

  get output(): SoundOutput {
    return this.current.output;
  }

  get set(): string | undefined {
    return this.current.set;
  }

  get name(): string {
    return this.sound.name;
  }

  /** Whether a drag goes on. */
  get dragging(): boolean {
    return this.before !== null;
  }

  edit(label: string, sound: SoundAsset): void {
    this.change(label, { sound });
  }

  editRecording(label: string, recording: Recording): void {
    this.change(label, { recording });
  }

  editMix(label: string, mix: Mix): void {
    this.change(label, { mix });
  }

  setOutput(output: SoundOutput): void {
    this.change("Change what is exported", { output });
  }

  /** Changes several parts of the work in one step. */
  change(label: string, parts: Partial<SoundWork>): void {
    this.commit(label, { ...this.current, ...parts });
  }

  /** Shows a step of a drag; `endDrag` makes the whole of it one edit. */
  drag(sound: SoundAsset): void {
    this.step({ ...this.current, sound });
  }

  dragRecording(recording: Recording): void {
    this.step({ ...this.current, recording });
  }

  dragMix(mix: Mix): void {
    this.step({ ...this.current, mix });
  }

  /** Ends a drag; without a label it is taken back. */
  endDrag(label: string | null): void {
    const { before, current } = this;
    if (!before) return;
    this.before = null;
    this.current = before;
    if (label !== null) this.commit(label, current);
    if (this.current === before) this.events.emit("changed");
  }

  /** Opens another sound in place (clears undo). */
  load(work: SoundWork): void {
    this.before = null;
    this.history.clear();
    this.apply(work);
  }

  private step(work: SoundWork): void {
    this.before ??= this.current;
    this.apply(work);
  }

  private apply(work: SoundWork): void {
    this.current = work;
    this.events.emit("changed");
  }

  private commit(label: string, after: SoundWork): void {
    this.before = null;
    const before = this.current;
    if (same(after, before)) return;
    this.history.execute({
      label,
      execute: () => this.apply(after),
      undo: () => this.apply(before),
    });
  }
}
