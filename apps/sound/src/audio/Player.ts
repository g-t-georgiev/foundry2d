import { SoundEngine, type Playback, type Rendered } from "@gs2d/sound-engine";

/** How a sound is played: from where, and which part of it (all of it, unless said). */
export interface Playing {
  loop: boolean;
  from?: number;
  start?: number;
  end?: number;
  /** Where the sound lies in something longer: every time given and told is of that. */
  offset?: number;
}

/** Plays one rendered sound at a time on the games' engine, and knows where it is. */
export class Player {
  private readonly engine = new SoundEngine();
  private playback: Playback | null = null;
  private offset = 0;
  /** Whether what plays is made to be played over and over. */
  private loops = false;

  /** `ended` is called when a sound stops, by itself or not. */
  constructor(private readonly ended: () => void) {}

  get playing(): boolean {
    return this.playback !== null;
  }

  /** Seconds into the sound; `null` while nothing plays. */
  get position(): number | null {
    const at = this.playback?.position ?? null;
    return at === null ? null : this.offset + at;
  }

  /** What plays goes on, to its end or round again. Sounds made as a loop always do. */
  set loop(loop: boolean) {
    if (this.playback) this.playback.loop = loop || this.loops;
  }

  play(sound: Rendered, { loop, from = 0, start = 0, end = Infinity, offset = 0 }: Playing): void {
    this.silence();
    this.offset = offset;
    this.loops = sound.loops;
    const playback = this.engine.play(sound, {
      loop,
      from: from - offset,
      start: Math.max(0, start - offset),
      end: end - offset,
    });
    this.playback = playback;
    void playback.finished.then(() => {
      if (this.playback === playback) this.stop();
    });
  }

  stop(): void {
    if (!this.playback) return;
    this.silence();
    this.ended();
  }

  private silence(): void {
    const { playback } = this;
    this.playback = null;
    playback?.stop();
  }
}
