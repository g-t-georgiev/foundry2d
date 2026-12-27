import type { SoundAsset } from "@gs2d/contracts";
import { EventEmitter, HistoryManager } from "@gs2d/core";

/** What a game gets: what it reads, preferably, or always the same kind of file. */
export type SoundOutput = "game" | "json" | "wav";
export const OUTPUTS: readonly SoundOutput[] = ["game", "json", "wav"];

export interface SoundWork {
  sound: SoundAsset;
  output: SoundOutput;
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

  constructor(private work: SoundWork) {}

  get sound(): SoundAsset {
    return this.work.sound;
  }

  get output(): SoundOutput {
    return this.work.output;
  }

  get name(): string {
    return this.sound.name;
  }

  /** Whether a drag goes on. */
  get dragging(): boolean {
    return this.before !== null;
  }

  edit(label: string, sound: SoundAsset): void {
    this.commit(label, { ...this.work, sound });
  }

  setOutput(output: SoundOutput): void {
    this.commit("Change what is exported", { ...this.work, output });
  }

  /** Shows a step of a drag; `endDrag` makes the whole of it one edit. */
  drag(sound: SoundAsset): void {
    this.before ??= this.work;
    this.apply({ ...this.work, sound });
  }

  /** Ends a drag; without a label it is taken back. */
  endDrag(label: string | null): void {
    const { before, work } = this;
    if (!before) return;
    this.before = null;
    this.work = before;
    if (label !== null) this.commit(label, work);
    if (this.work === before) this.events.emit("changed");
  }

  /** Opens another sound in place (clears undo). */
  load(work: SoundWork): void {
    this.before = null;
    this.history.clear();
    this.apply(work);
  }

  private apply(work: SoundWork): void {
    this.work = work;
    this.events.emit("changed");
  }

  private commit(label: string, after: SoundWork): void {
    this.before = null;
    const before = this.work;
    if (JSON.stringify(after) === JSON.stringify(before)) return;
    this.history.execute({
      label,
      execute: () => this.apply(after),
      undo: () => this.apply(before),
    });
  }
}
