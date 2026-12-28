import { parseSoundAsset, type SoundAsset } from "@gs2d/contracts";
import { render, SAMPLE_RATE, type Rendered } from "./render";
import { durationOf, stretched } from "./timing";

/** What the engine plays: notes, a file's bytes, samples, or the address of a file. */
export type SoundSource = SoundAsset | Rendered | AudioBuffer | ArrayBuffer | Blob | string | URL;

export interface PlayOptions {
  /** 0 is silent, 1 (the default) as loud as the sound is. */
  volume?: number;
  /** Over and over, until stopped. Notes that are a loop are one anyway. */
  loop?: boolean;
  /** Seconds into the sound to begin at, as it is heard: at twice the rate, half as many. */
  from?: number;
  /** The part that is heard, in seconds; all of it, unless said. */
  start?: number;
  end?: number;
  /** How fast. Notes keep their pitch; samples get higher when faster, as a tape does. */
  rate?: number;
  /** Instead of a rate: how many seconds the whole sound is to take. */
  seconds?: number;
  /** A name to stop, pause or resume it by, with others of that name. */
  channel?: string;
  /** Ends what else plays on its channel. */
  replace?: boolean;
  /** Seconds in which it grows to its volume. */
  fadeIn?: number;
}

export type PlaybackState = "loading" | "playing" | "paused" | "ended";

interface Ready {
  buffer: AudioBuffer;
  loops: boolean;
}

const isNotes = (source: unknown): source is SoundAsset =>
  typeof source === "object" && source !== null && "kind" in source && "version" in source;

/** The samples of notes at some rates: a game asks for the same few again and again. */
const RATES_KEPT = 4;
/** Shorter than this, a fade is only there so that nothing clicks. */
const CLICK = 0.004;

function bufferOf({ channels, sampleRate, loops }: Rendered): Ready {
  const buffer = new AudioBuffer({
    length: channels[0].length,
    numberOfChannels: channels.length,
    sampleRate,
  });
  channels.forEach((samples, i) => buffer.copyToChannel(samples, i));
  return { buffer, loops };
}

/** Rates this close are one. */
const keyOf = (rate: number) => Math.round(rate * 1e4) / 1e4;

/** How fast a sound is to be played. */
function rateOf(sound: SoundAsset | Ready, { rate = 1, seconds }: PlayOptions): number {
  const length = isNotes(sound) ? durationOf(sound) : sound.buffer.duration;
  const made = seconds ? length / seconds : rate;
  if (!(made > 0) || !Number.isFinite(made)) throw new Error("A sound's rate is above 0.");
  return made;
}

/** One sound being played. */
export class Playback {
  /** When it has ended, by itself or stopped. It fails when the sound can't be read. */
  readonly finished: Promise<void>;
  private settle!: { resolve: () => void; reject: (error: unknown) => void };
  private now: PlaybackState = "loading";
  private ready: Ready | null = null;
  private source: AudioBufferSourceNode | null = null;
  private readonly gain: GainNode;
  private startedAt = 0;
  private from = 0;
  private part = { start: 0, end: 0 };
  private rate = 1;
  /** Paused before it could start. */
  private held = false;

  /** @internal */
  constructor(
    private readonly context: AudioContext,
    out: AudioNode,
    private readonly options: PlayOptions,
    private level: number,
    private readonly gone: (playback: Playback) => void
  ) {
    this.gain = context.createGain();
    this.gain.connect(out);
    this.finished = new Promise((resolve, reject) => (this.settle = { resolve, reject }));
    // Who doesn't ask needn't handle it.
    this.finished.catch(() => {});
  }

  get state(): PlaybackState {
    return this.now;
  }

  get channel(): string | undefined {
    return this.options.channel;
  }

  /** How many seconds the sound lasts; `null` until it is read. */
  get duration(): number | null {
    return this.ready && this.ready.buffer.duration / this.rate;
  }

  /** Seconds into the sound; `null` before it starts and after it ends. */
  get position(): number | null {
    if (this.now === "paused") return this.from / this.rate;
    return this.now === "playing" ? this.at() / this.rate : null;
  }

  get volume(): number {
    return this.level;
  }

  set volume(level: number) {
    this.level = Math.max(0, level);
    if (this.now !== "ended") this.fade(this.level, CLICK);
  }

  pause(): void {
    if (this.now === "loading") this.held = true;
    if (this.now !== "playing") return;
    this.from = this.at();
    this.now = "paused";
    this.end(CLICK);
  }

  resume(): void {
    this.held = false;
    if (this.now === "paused") this.go(CLICK);
  }

  /** Ends it, over so many seconds if said. */
  stop(fadeOut = 0): void {
    if (this.now === "ended") return;
    const heard = this.now === "playing";
    this.now = "ended";
    this.end(heard ? Math.max(CLICK, fadeOut) : 0);
    this.gone(this);
    this.settle.resolve();
  }

  /** @internal The sound can start: `rate` is how much faster its samples are played. */
  begin(ready: Ready, rate: number): void {
    if (this.now !== "loading") return;
    this.ready = ready;
    this.rate = rate;
    const { start = 0, end = Infinity, from = start } = this.options;
    const { duration } = ready.buffer;
    this.part = {
      start: Math.min(duration, Math.max(0, start * rate)),
      end: Math.min(duration, end * rate),
    };
    if (this.part.end <= this.part.start) this.part = { start: 0, end: duration };
    const { start: first, end: last } = this.part;
    const at = from * rate;
    this.from = at >= first && at < last ? at : first;
    if (this.loops && at >= last) this.from = first + ((at - first) % (last - first));
    if (this.held) this.now = "paused";
    else this.go(this.options.fadeIn ?? 0);
  }

  /** @internal */
  fail(error: unknown): void {
    if (this.now === "ended") return;
    this.now = "ended";
    this.end(0);
    this.gone(this);
    this.settle.reject(error);
  }

  private get loops(): boolean {
    return this.options.loop ?? this.ready!.loops;
  }

  private at(): number {
    const { start, end } = this.part;
    const at = this.from + Math.max(0, this.context.currentTime - this.startedAt) * this.rate;
    return this.loops && at > end ? start + ((at - start) % (end - start)) : Math.min(at, end);
  }

  private go(fadeIn: number): void {
    const { context, part } = this;
    const source = context.createBufferSource();
    source.buffer = this.ready!.buffer;
    source.playbackRate.value = this.rate;
    source.loop = this.loops;
    source.loopStart = part.start;
    source.loopEnd = part.end;
    source.connect(this.gain);
    source.onended = () => {
      if (this.source === source) this.stop();
    };
    this.gain.gain.cancelScheduledValues(context.currentTime);
    if (fadeIn > 0) {
      this.gain.gain.setValueAtTime(0, context.currentTime);
      this.gain.gain.linearRampToValueAtTime(this.level, context.currentTime + fadeIn);
    } else this.gain.gain.setValueAtTime(this.level, context.currentTime);
    if (source.loop) source.start(0, this.from);
    else source.start(0, this.from, part.end - this.from);
    this.source = source;
    this.startedAt = context.currentTime;
    this.now = "playing";
  }

  private fade(to: number, seconds: number): void {
    const { gain } = this.gain;
    const now = this.context.currentTime;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    gain.linearRampToValueAtTime(to, now + seconds);
  }

  private end(fadeOut: number): void {
    const { source, gain } = this;
    const over = this.now === "ended";
    this.source = null;
    if (!source) {
      if (over) gain.disconnect();
      return;
    }
    if (fadeOut > 0) this.fade(0, fadeOut);
    source.onended = () => {
      source.disconnect();
      if (over) gain.disconnect();
    };
    source.stop(this.context.currentTime + fadeOut);
  }
}

/**
 * Plays sounds in a browser: notes (`.sound.json`) and audio files (WAV,
 * MP3, OGG and what else the browser reads), all in the same way. Notes are
 * rendered once and then played as samples, so a sound is the same in every
 * game and tool, however busy the page is.
 */
export class SoundEngine {
  private context: AudioContext | null = null;
  private out: GainNode | null = null;
  private level: number;
  private silent = false;
  private readonly known = new Map<string, Promise<SoundAsset | Ready>>();
  /** What of it is read already, to start at once. */
  private readonly read = new Map<string, SoundAsset | Ready>();
  /** What is being read under a name; the last one counts. */
  private readonly loading = new Map<string, Promise<SoundAsset | Ready>>();
  /** The rates that notes are kept at because they were asked for. */
  private readonly prepared = new WeakMap<SoundAsset, Set<number>>();
  private readonly rendered = new WeakMap<SoundAsset, Map<number, Ready | Promise<Ready>>>();
  private readonly active = new Set<Playback>();

  /** `context` is for games that have one already. */
  constructor({ volume = 1, context }: { volume?: number; context?: AudioContext } = {}) {
    this.level = Math.max(0, volume);
    if (context) this.use(context);
  }

  /**
   * Reads a sound to play it by its name, at once when it is needed. Under a
   * name that is in use, the sound it had is played until the new one is ready,
   * and stays if that one can't be read; what plays already goes on.
   */
  async load(name: string, source: SoundSource): Promise<void> {
    const reading = this.reading(source);
    const ready = reading.then(async (sound) => {
      if (isNotes(sound)) await this.renderedAt(sound, 1);
      return sound;
    });
    this.loading.set(name, ready);
    if (!this.read.has(name)) this.known.set(name, reading);
    try {
      const sound = await ready;
      // Loaded again or forgotten meanwhile.
      if (this.loading.get(name) !== ready) return;
      this.known.set(name, reading);
      this.read.set(name, sound);
    } catch (error) {
      if (this.loading.get(name) === ready && !this.read.has(name)) this.known.delete(name);
      throw error;
    } finally {
      if (this.loading.get(name) === ready) this.loading.delete(name);
    }
  }

  /**
   * Makes a sound ready to start at once at another speed. Notes keep their
   * pitch, so each speed is rendered for itself; without this, that happens
   * when it is first played. It stays ready until its name is loaded again or
   * forgotten: then prepare it anew.
   */
  async prepare(sound: SoundSource, options: Pick<PlayOptions, "rate" | "seconds">): Promise<void> {
    const read = await this.at(sound);
    const rate = rateOf(read, options);
    if (!isNotes(read)) return;
    let kept = this.prepared.get(read);
    if (!kept) this.prepared.set(read, (kept = new Set<number>()));
    kept.add(keyOf(rate));
    await this.renderedAt(read, rate);
  }

  /** Forgets a sound; what plays of it goes on. */
  unload(name: string): void {
    this.loading.delete(name);
    this.known.delete(name);
    this.read.delete(name);
  }

  has(name: string): boolean {
    return this.known.has(name);
  }

  /**
   * Plays a sound: one loaded by its name, or any other. It starts at once
   * if it is ready, else as soon as it is.
   */
  play(sound: SoundSource, options: PlayOptions = {}): Playback {
    const context = this.wake();
    const { channel, replace } = options;
    if (replace && channel !== undefined) this.stop(channel);
    const playback = new Playback(
      context,
      this.out!,
      options,
      Math.max(0, options.volume ?? 1),
      (gone) => this.active.delete(gone)
    );
    this.active.add(playback);
    const start = (read: SoundAsset | Ready) => {
      const rate = rateOf(read, options);
      if (!isNotes(read)) return playback.begin(read, rate);
      const ready = this.renderedAt(read, rate);
      if (ready instanceof Promise)
        ready.then(
          (made) => playback.begin(made, 1),
          (error) => playback.fail(error)
        );
      else playback.begin(ready, 1);
    };
    try {
      const read = this.at(sound);
      if (read instanceof Promise) read.then(start).catch((error) => playback.fail(error));
      else start(read);
    } catch (error) {
      playback.fail(error);
    }
    return playback;
  }

  /** What plays or is paused; on one channel, if said. */
  playing(channel?: string): Playback[] {
    return [...this.active].filter((p) => channel === undefined || p.channel === channel);
  }

  /** Stops all that plays, or a channel. */
  stop(channel?: string, fadeOut = 0): void {
    for (const playback of this.playing(channel)) playback.stop(fadeOut);
  }

  pause(channel?: string): void {
    for (const playback of this.playing(channel)) playback.pause();
  }

  resume(channel?: string): void {
    for (const playback of this.playing(channel)) playback.resume();
  }

  /** The volume of everything. */
  get volume(): number {
    return this.level;
  }

  set volume(level: number) {
    this.level = Math.max(0, level);
    this.loud();
  }

  /** Muted, sounds go on unheard. */
  get muted(): boolean {
    return this.silent;
  }

  set muted(muted: boolean) {
    this.silent = muted;
    this.loud();
  }

  /**
   * Browsers hold sound back until a key or button is pressed: call it then.
   * Playing a sound does so too.
   */
  unlock(): Promise<void> {
    return this.wake().resume();
  }

  /** Stops everything and lets the browser's audio go. */
  async close(): Promise<void> {
    this.stop();
    const { context } = this;
    this.context = this.out = null;
    await context?.close();
  }

  private use(context: AudioContext): void {
    this.context = context;
    this.out = context.createGain();
    this.out.gain.value = this.silent ? 0 : this.level;
    this.out.connect(context.destination);
  }

  private wake(): AudioContext {
    if (!this.context) this.use(new AudioContext());
    if (this.context!.state === "suspended") this.context!.resume().catch(() => {});
    return this.context!;
  }

  private loud(): void {
    if (this.context)
      this.out!.gain.setTargetAtTime(this.silent ? 0 : this.level, this.context.currentTime, CLICK);
  }

  private at(sound: SoundSource): SoundAsset | Ready | Promise<SoundAsset | Ready> {
    if (typeof sound === "string") {
      const read = this.read.get(sound) ?? this.known.get(sound);
      if (read) return read;
      // An address is kept, to be read only once.
      void this.load(sound, sound).catch(() => {});
      return this.known.get(sound)!;
    }
    return this.ready(sound) ?? this.reading(sound);
  }

  /** Sounds that needn't be read. */
  private ready(source: SoundSource): SoundAsset | Ready | null {
    if (typeof source === "string" || source instanceof URL) return null;
    if (source instanceof ArrayBuffer || source instanceof Blob) return null;
    if (source instanceof AudioBuffer) return { buffer: source, loops: false };
    return "channels" in source ? bufferOf(source) : source;
  }

  private async reading(source: SoundSource): Promise<SoundAsset | Ready> {
    const ready = this.ready(source);
    // A copy: whoever gave the notes may change them and load them again.
    if (ready) return isNotes(ready) ? structuredClone(parseSoundAsset(ready)) : ready;
    let bytes: ArrayBuffer;
    if (source instanceof ArrayBuffer) bytes = source;
    else if (source instanceof Blob) bytes = await source.arrayBuffer();
    else {
      const address = typeof source === "string" ? source : (source as URL).href;
      const answer = await fetch(address);
      if (!answer.ok) throw new Error(`${address} couldn't be read (${answer.status}).`);
      bytes = await answer.arrayBuffer();
    }
    // Notes are JSON; no audio file begins with a brace.
    const text = new TextDecoder().decode(bytes.slice(0, 64)).trimStart();
    if (text.startsWith("{")) return parseSoundAsset(new TextDecoder().decode(bytes));
    // Reading takes the bytes away from their owner: it gets a copy.
    const reader = new OfflineAudioContext(1, 1, SAMPLE_RATE);
    return { buffer: await reader.decodeAudioData(bytes.slice(0)), loops: false };
  }

  private renderedAt(sound: SoundAsset, rate: number): Ready | Promise<Ready> {
    let rates = this.rendered.get(sound);
    if (!rates) this.rendered.set(sound, (rates = new Map<number, Ready | Promise<Ready>>()));
    const key = keyOf(rate);
    const made = rates.get(key);
    if (made) return made;
    const making = render(stretched(sound, 1 / rate)).then((samples) => {
      const ready = bufferOf(samples);
      if (rates.get(key) === making) rates.set(key, ready);
      return ready;
    });
    making.catch(() => rates.delete(key));
    rates.set(key, making);
    const kept = this.prepared.get(sound);
    let spare = [...rates.keys()].filter((r) => r !== 1 && !kept?.has(r)).length - RATES_KEPT;
    for (const old of rates.keys()) {
      if (spare <= 0) break;
      if (old === 1 || kept?.has(old)) continue;
      rates.delete(old);
      spare--;
    }
    return making;
  }
}
