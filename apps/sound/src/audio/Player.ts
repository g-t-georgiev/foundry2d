import type { Rendered } from "./render";

/** How a sound is played: from where, and which part of it (all of it, unless said). */
export interface Playing {
  loop: boolean;
  from?: number;
  start?: number;
  end?: number;
  /** Where the sound lies in something longer: every time given and told is of that. */
  offset?: number;
}

/** Plays one rendered sound at a time, and knows where it is. */
export class Player {
  private context: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private startedAt = 0;
  private from = 0;
  /** The part that plays. */
  private part = { start: 0, end: 0 };
  private offset = 0;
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
    const { start, end } = this.part;
    const now =
      this.looping && at > end ? start + ((at - start) % (end - start)) : Math.min(at, end);
    return this.offset + now;
  }

  play(
    { channels, sampleRate }: Rendered,
    { loop, from = 0, start = 0, end, offset = 0 }: Playing
  ): void {
    this.context ??= new AudioContext();
    void this.context.resume();
    this.silence();
    const buffer = this.context.createBuffer(channels.length, channels[0].length, sampleRate);
    channels.forEach((samples, i) => buffer.copyToChannel(samples, i));
    this.offset = offset;
    this.part = {
      start: Math.max(0, start - offset),
      end: Math.min((end ?? Infinity) - offset, buffer.duration),
    };
    const at = from - offset;
    this.from = at >= this.part.start && at < this.part.end ? at : this.part.start;
    this.looping = loop;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.loopStart = this.part.start;
    source.loopEnd = this.part.end;
    source.connect(this.context.destination);
    source.onended = () => {
      if (this.source === source) this.stop();
    };
    this.startedAt = this.context.currentTime;
    if (loop) source.start(0, this.from);
    else source.start(0, this.from, this.part.end - this.from);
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
