import type { Rendered } from "./render";

/** Plays one rendered sound at a time, and knows where it is. */
export class Player {
  private context: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private startedAt = 0;
  private from = 0;
  private length = 0;
  private looping = false;

  /** `ended` is called when a sound stops, by itself or not. */
  constructor(private readonly ended: () => void) {}

  get playing(): boolean {
    return this.source !== null;
  }

  /** Seconds into the sound; `null` while nothing plays. */
  get position(): number | null {
    if (!this.source || !this.context) return null;
    const at = this.from + Math.max(0, this.context.currentTime - this.startedAt);
    return this.looping ? at % this.length : Math.min(at, this.length);
  }

  play({ samples, sampleRate }: Rendered, loop: boolean, from = 0): void {
    this.context ??= new AudioContext();
    void this.context.resume();
    this.silence();
    const buffer = this.context.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    this.length = buffer.duration;
    this.from = from < buffer.duration ? from : 0;
    this.looping = loop;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.connect(this.context.destination);
    source.onended = () => {
      if (this.source === source) this.stop();
    };
    this.startedAt = this.context.currentTime;
    source.start(0, this.from);
    this.source = source;
  }

  stop(): void {
    if (!this.source) return;
    this.silence();
    this.ended();
  }

  private silence(): void {
    const { source } = this;
    this.source = null;
    source?.stop();
    source?.disconnect();
  }
}
