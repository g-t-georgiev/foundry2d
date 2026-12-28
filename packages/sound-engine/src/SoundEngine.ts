import {
  parseSoundAsset,
  type HarmonicWaveSpec,
  type SoundAsset,
  type WaveTable,
} from "@gs2d/contracts";
import { render, SAMPLE_RATE, type Rendered } from "./render";
import { durationOf, stretched, tracksOf } from "./timing";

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
  /** How many seconds the whole sound is to take, at rate 1; goes before a frame rate. */
  seconds?: number;
  /** The game's frames a second, for this sound alone; see the engine's own. */
  frameRate?: number;
  /** A name to stop, pause or resume it by, with others of that name. */
  channel?: string;
  /** Ends what else plays on its channel. */
  replace?: boolean;
  /** Seconds in which it grows to its volume. */
  fadeIn?: number;
}

/** What makes a sound faster or slower. */
type Speed = Pick<PlayOptions, "rate" | "seconds" | "frameRate">;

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

/** The frames a second that notes were made for, if they follow the game's. */
const followed = ({ timing }: SoundAsset): number | null =>
  timing && timing.lockToFps !== false ? timing.fpsBasis : null;

/** How fast a sound is to be played. */
function rateOf(sound: SoundAsset | Ready, { rate = 1, seconds, frameRate }: PlayOptions): number {
  const length = isNotes(sound) ? durationOf(sound) : sound.buffer.duration;
  const frames = frameRate !== undefined && isNotes(sound) ? followed(sound) : null;
  const made = rate * (seconds ? length / seconds : frames ? frameRate! / frames : 1);
  if (!(made > 0) || !Number.isFinite(made)) throw new Error("A sound's rate is above 0.");
  return made;
}

/** The waves that notes name and don't bring along. */
function missing(sound: SoundAsset): string[] {
  const names = new Set<string | undefined>(sound.kind === "loop" ? [sound.wave] : []);
  for (const track of tracksOf(sound)) {
    names.add(track.wave);
    for (const { wave } of track.events) names.add(wave);
  }
  const own = { ...sound.customWaves, ...sound.harmonicWaves };
  return [...names].filter(
    (name): name is string => name !== undefined && !Object.hasOwn(own, name)
  );
}

/** Notes that play: how they were asked for, and the rate that comes to. */
interface Timed {
  sound: SoundAsset;
  options: PlayOptions;
  rate: number;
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
  /** Where it should have been then, when its samples are of another speed. */
  private due = 0;
  private part = { start: 0, end: 0 };
  /** How fast its samples are played. */
  private speed = 1;
  /** How many seconds of its samples a second as heard is, at the speed it should have. */
  private scale = 1;
  /** What a source goes through, to hand over to another without a click. */
  private edge: GainNode | null = null;
  /** Paused before it could start. */
  private held = false;
  /** Whether it is played over and over, when that isn't left to the sound. */
  private looped: boolean | undefined;
  /** Whether the browser was told when it ends, which can't be taken back. */
  private limited = false;

  /** @internal */
  constructor(
    private readonly context: AudioContext,
    out: AudioNode,
    private readonly options: PlayOptions,
    private level: number,
    private readonly gone: (playback: Playback) => void
  ) {
    this.looped = options.loop;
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
    return this.ready && this.ready.buffer.duration / this.scale;
  }

  /** Seconds into the sound; `null` before it starts and after it ends. */
  get position(): number | null {
    if (this.now === "paused") return this.from / this.scale;
    return this.now === "playing" ? this.at() / this.scale : null;
  }

  get volume(): number {
    return this.level;
  }

  set volume(level: number) {
    this.level = Math.max(0, level);
    if (this.now !== "ended") this.fade(this.level, CLICK);
  }

  /**
   * Whether it is played over and over. Changed while it plays, it goes on
   * from where it is: to its end, or round again.
   */
  get loop(): boolean {
    return this.looped ?? this.ready?.loops ?? false;
  }

  set loop(loop: boolean) {
    const { source, ready } = this;
    if (this.now !== "playing" || !source || !ready || loop === this.loop) {
      this.looped = loop;
      return;
    }
    this.rebase();
    this.looped = loop;
    if (!this.limited && (loop || this.part.end >= ready.buffer.duration)) {
      source.loop = loop;
      return;
    }
    // The browser is to end it elsewhere than it was told: another takes over.
    this.handOver();
  }

  pause(): void {
    if (this.now === "loading") this.held = true;
    if (this.now !== "playing") return;
    this.rebase();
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

  /**
   * @internal The sound can start: `speed` is how much faster its samples are
   * played, `scale` how much faster than them it should be.
   */
  begin(ready: Ready, speed: number, scale = speed): void {
    if (this.now !== "loading") return;
    this.ready = ready;
    this.speed = speed;
    this.scale = scale;
    const { start = 0, end = Infinity, from = start } = this.options;
    const { duration } = ready.buffer;
    this.part = {
      start: Math.min(duration, Math.max(0, start * scale)),
      end: Math.min(duration, end * scale),
    };
    if (this.part.end <= this.part.start) this.part = { start: 0, end: duration };
    const { start: first, end: last } = this.part;
    const at = from * scale;
    this.from = at >= first && at < last ? at : first;
    if (this.loop && at >= last) this.from = first + ((at - first) % (last - first));
    this.due = this.from;
    if (this.held) this.now = "paused";
    else this.go(this.options.fadeIn ?? 0);
  }

  /** @internal It should be so much faster from here on; `refit` brings the samples for it. */
  retime(factor: number): void {
    if (this.now === "playing") this.rebase();
    this.scale *= factor;
  }

  /**
   * @internal The samples at the speed it should have are there. It goes on
   * where it would be, had it been at that speed since it was asked for.
   */
  refit(ready: Ready): void {
    if (this.now === "loading" || this.now === "ended") return;
    if (ready === this.ready && Math.abs(this.due - this.from) < CLICK) return;
    const { scale, part } = this;
    const whole = part.end >= this.ready!.buffer.duration;
    const { duration } = ready.buffer;
    const playing = this.now === "playing";
    if (playing) this.rebase();
    const start = Math.min(duration, part.start / scale);
    const end = whole ? duration : Math.min(duration, part.end / scale);
    let from = this.due / scale;
    if (from >= end) {
      if (this.loop) from = start + ((from - start) % (end - start));
      else if (playing) return this.stop();
      else from = end;
    }
    this.ready = ready;
    this.scale = 1;
    this.part = { start, end };
    this.from = this.due = from;
    if (playing) this.handOver();
  }

  /** @internal */
  fail(error: unknown): void {
    if (this.now === "ended") return;
    this.now = "ended";
    this.end(0);
    this.gone(this);
    this.settle.reject(error);
  }

  /** Counts from now on, from where it is. */
  private rebase(): void {
    const { start, end } = this.part;
    const now = this.context.currentTime;
    this.due += Math.max(0, now - this.startedAt) * this.scale;
    if (this.loop && this.due > end) this.due = start + ((this.due - start) % (end - start));
    this.from = this.at();
    this.startedAt = now;
  }

  private at(): number {
    const { start, end } = this.part;
    const at = this.from + Math.max(0, this.context.currentTime - this.startedAt) * this.speed;
    return this.loop && at > end ? start + ((at - start) % (end - start)) : Math.min(at, end);
  }

  /** Other samples, or the same told otherwise, take over from what plays. */
  private handOver(): void {
    const { source, edge, context } = this;
    if (source && edge) {
      source.onended = () => edge.disconnect();
      edge.gain.setValueAtTime(1, context.currentTime);
      edge.gain.linearRampToValueAtTime(0, context.currentTime + CLICK);
      source.stop(context.currentTime + CLICK);
    }
    this.begun(CLICK);
  }

  private go(fadeIn: number): void {
    const { gain } = this.gain;
    const now = this.context.currentTime;
    gain.cancelScheduledValues(now);
    if (fadeIn > 0) {
      gain.setValueAtTime(0, now);
      gain.linearRampToValueAtTime(this.level, now + fadeIn);
    } else gain.setValueAtTime(this.level, now);
    this.begun(0);
  }

  /** Starts a source where the sound is, which takes so long to come in. */
  private begun(over: number): void {
    const { context, part } = this;
    const edge = context.createGain();
    edge.connect(this.gain);
    if (over > 0) {
      edge.gain.setValueAtTime(0, context.currentTime);
      edge.gain.linearRampToValueAtTime(1, context.currentTime + over);
    }
    const source = context.createBufferSource();
    source.buffer = this.ready!.buffer;
    source.playbackRate.value = this.speed;
    source.loop = this.loop;
    source.loopStart = part.start;
    source.loopEnd = part.end;
    source.connect(edge);
    source.onended = () => {
      if (this.source === source) this.stop();
    };
    this.limited = !source.loop && part.end < this.ready!.buffer.duration;
    if (this.limited) source.start(0, this.from, part.end - this.from);
    else source.start(0, this.from);
    this.source = source;
    this.edge = edge;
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
    const { source, gain, edge } = this;
    const over = this.now === "ended";
    this.source = null;
    if (!source) {
      if (over) gain.disconnect();
      return;
    }
    if (fadeOut > 0) this.fade(0, fadeOut);
    source.onended = () => {
      edge?.disconnect();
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
  /** The speeds that notes are kept ready at, as they were asked for. */
  private readonly prepared = new WeakMap<SoundAsset, Map<string, Speed>>();
  private frames: number | undefined;
  private rendered = new WeakMap<SoundAsset, Map<number, Ready | Promise<Ready>>>();
  /** Waves for every sound that names one it doesn't bring along. */
  private readonly waves = new Map<string, WaveTable | HarmonicWaveSpec>();
  private readonly active = new Set<Playback>();
  /** The notes that play, and the rate they should have now. */
  private readonly timed = new Map<Playback, Timed>();
  private fitting = false;

  /** `context` is for games that have one already. */
  constructor({
    volume = 1,
    context,
    frameRate,
  }: { volume?: number; context?: AudioContext; frameRate?: number } = {}) {
    this.level = Math.max(0, volume);
    this.frameRate = frameRate;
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
      if (isNotes(sound)) await this.renderedAt(sound, this.usual(sound));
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
      // The frame rate may have changed meanwhile.
      if (isNotes(sound)) await this.renderedAt(sound, this.usual(sound));
    } catch (error) {
      if (this.loading.get(name) === ready && !this.read.has(name)) this.known.delete(name);
      throw error;
    } finally {
      if (this.loading.get(name) === ready) this.loading.delete(name);
    }
  }

  /**
   * Makes a sound ready at another speed. Notes keep their pitch, so each speed
   * is rendered for itself; without this, that happens when it is first played,
   * and it begins at the closest speed there is. It stays ready, at every frame
   * rate, until its name is loaded again or forgotten: then prepare it anew.
   */
  async prepare(sound: SoundSource, { rate, seconds, frameRate }: Speed): Promise<void> {
    const read = await this.at(sound);
    const speed: Speed = {
      ...(rate === undefined ? {} : { rate }),
      ...(seconds === undefined ? {} : { seconds }),
      ...(frameRate === undefined ? {} : { frameRate }),
    };
    const wanted = rateOf(read, { frameRate: this.frames, ...speed });
    if (!isNotes(read)) return;
    let kept = this.prepared.get(read);
    if (!kept) this.prepared.set(read, (kept = new Map<string, Speed>()));
    kept.set(JSON.stringify(speed), speed);
    await this.renderedAt(read, wanted);
  }

  /**
   * Waves that sounds can share: notes that name one they don't bring along
   * play it. A sound's own wave comes first, and a shared one before a
   * built-in one of its name. Best added before the sounds are loaded; sounds
   * that use it are made anew otherwise.
   */
  addWaves(waves: Readonly<Record<string, WaveTable | HarmonicWaveSpec>>): void {
    const checked = structuredClone(waves);
    for (const [name, wave] of Object.entries(checked)) {
      const lists = "real" in wave ? [wave.real, wave.imag] : [wave];
      const right =
        lists.every((list) => list.length >= 2 && list.every(Number.isFinite)) &&
        lists[0].length === lists.at(-1)!.length &&
        ("real" in wave || wave.every((v) => v >= 0 && v <= 15));
      if (!right)
        throw new Error(
          `The wave "${name}" isn't at least two levels from 0 to 15, or harmonics as real and imag.`
        );
    }
    for (const [name, wave] of Object.entries(checked)) this.waves.set(name, wave);
    const { rendered } = this;
    this.rendered = new WeakMap();
    for (const sound of this.read.values()) {
      if (!isNotes(sound)) continue;
      const made = rendered.get(sound);
      if (made && !missing(sound).some((name) => name in checked)) {
        this.rendered.set(sound, made);
        continue;
      }
      for (const rate of this.kept(sound)) {
        const ready = this.renderedAt(sound, rate);
        // Who plays it hears of it.
        if (ready instanceof Promise) ready.catch(() => {});
      }
    }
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
      (gone) => {
        this.active.delete(gone);
        this.timed.delete(gone);
      }
    );
    this.active.add(playback);
    const start = (read: SoundAsset | Ready) => {
      const rate = rateOf(read, { frameRate: this.frames, ...options });
      if (!isNotes(read)) return playback.begin(read, rate);
      if (playback.state === "ended") return;
      const ready = this.renderedAt(read, rate);
      if (!(ready instanceof Promise)) {
        this.timed.set(playback, { sound: read, options, rate });
        return playback.begin(ready, 1);
      }
      // At once at a speed there is, and at its own as soon as that is ready.
      const near = this.nearest(read, rate);
      if (near) {
        this.timed.set(playback, { sound: read, options, rate });
        playback.begin(near.ready, 1, rate / near.rate);
        void this.settle(playback);
      } else
        // The frame rate may be another by then.
        ready.then(() => start(read)).catch((error) => playback.fail(error));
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

  /**
   * How many frames the game runs a second. Notes made in a game's frames
   * (`timing`, unless its `lockToFps` is false) then last as many of these:
   * at the same pitch, only faster or slower. Others, and audio files, play as
   * they are. It can change at any time: what plays goes on at the new speed
   * from where it is.
   */
  get frameRate(): number | undefined {
    return this.frames;
  }

  set frameRate(frameRate: number | undefined) {
    if (frameRate !== undefined && !(frameRate > 0 && Number.isFinite(frameRate)))
      throw new Error("A frame rate is above 0.");
    if (frameRate === this.frames) return;
    this.frames = frameRate;
    for (const [playback, timed] of this.timed) {
      const rate = rateOf(timed.sound, { frameRate, ...timed.options });
      if (rate === timed.rate) continue;
      playback.retime(rate / timed.rate);
      timed.rate = rate;
    }
    void this.fit();
  }

  /**
   * The seconds sound has run, and whether it runs now: a browser holds it
   * until a key or button is pressed. Reading it starts nothing. For a game
   * to see whether a sound keeps up with what it belongs to.
   */
  get clock(): { time: number; running: boolean } {
    const { context } = this;
    return { time: context?.currentTime ?? 0, running: context?.state === "running" };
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

  /** The sound with the shared waves it uses. */
  private withWaves(sound: SoundAsset): SoundAsset {
    const customWaves: Record<string, WaveTable> = {};
    const harmonicWaves: Record<string, HarmonicWaveSpec> = {};
    if (this.waves.size === 0) return sound;
    for (const name of missing(sound)) {
      const wave = this.waves.get(name);
      if (!wave) continue;
      if ("real" in wave) harmonicWaves[name] = wave;
      else customWaves[name] = wave;
    }
    return {
      ...sound,
      customWaves: { ...sound.customWaves, ...customWaves },
      harmonicWaves: { ...sound.harmonicWaves, ...harmonicWaves },
    };
  }

  /** Brings a playback the samples for the rate it should have, once they are ready. */
  private async settle(playback: Playback): Promise<void> {
    const timed = this.timed.get(playback);
    if (!timed) return;
    const { sound, rate } = timed;
    try {
      const ready = await this.renderedAt(sound, rate);
      if (this.timed.get(playback)?.rate === rate) playback.refit(ready);
    } catch {
      // It goes on at the speed it has.
    }
  }

  /**
   * Makes the sounds that follow the frame rate ready for it, those that play
   * first. One after the other and always for the latest rate, as a slider
   * may bring dozens in a second.
   */
  private async fit(): Promise<void> {
    if (this.fitting) return;
    this.fitting = true;
    try {
      while (!(await this.fitted(this.frames)));
    } finally {
      this.fitting = false;
    }
  }

  /** Whether all were made ready before the frame rate changed again. */
  private async fitted(frames: number | undefined): Promise<boolean> {
    for (const playback of this.timed.keys()) {
      await this.settle(playback);
      if (this.frames !== frames) return false;
    }
    for (const sound of this.read.values()) {
      if (!isNotes(sound) || !followed(sound)) continue;
      for (const rate of this.kept(sound)) {
        // Who plays it hears of what goes wrong.
        await Promise.resolve(this.renderedAt(sound, rate)).catch(() => {});
        if (this.frames !== frames) return false;
      }
      this.forget(sound, 1);
    }
    return true;
  }

  /** The samples there are at the rate closest to this one. */
  private nearest(sound: SoundAsset, rate: number): { ready: Ready; rate: number } | null {
    let near: { ready: Ready; rate: number } | null = null;
    const off = (other: number) => Math.abs(Math.log(other / rate));
    for (const [other, ready] of this.rendered.get(sound) ?? []) {
      if (ready instanceof Promise || (near && off(near.rate) <= off(other))) continue;
      near = { ready, rate: other };
    }
    return near;
  }

  /** Keeps so many rates that nobody asked to keep, the latest; and one that can be played. */
  private forget(sound: SoundAsset, keep: number, making?: number): void {
    const rates = this.rendered.get(sound);
    if (!rates) return;
    const kept = this.kept(sound);
    const spare = [...rates.keys()].filter((r) => r !== making && !kept.has(r));
    for (const old of spare.slice(0, Math.max(0, spare.length - keep))) {
      const ready = [...rates.values()].filter((r) => !(r instanceof Promise));
      if (ready.length === 1 && rates.get(old) === ready[0]) continue;
      rates.delete(old);
    }
  }

  /** The rates that notes should be ready at now. */
  private kept(sound: SoundAsset): Set<number> {
    const speeds: Speed[] = [{}, ...(this.prepared.get(sound)?.values() ?? [])];
    return new Set(speeds.map((s) => keyOf(rateOf(sound, { frameRate: this.frames, ...s }))));
  }

  /** The rate of notes that are simply played. */
  private usual(sound: SoundAsset): number {
    return rateOf(sound, { frameRate: this.frames });
  }

  private renderedAt(sound: SoundAsset, rate: number): Ready | Promise<Ready> {
    let rates = this.rendered.get(sound);
    if (!rates) this.rendered.set(sound, (rates = new Map<number, Ready | Promise<Ready>>()));
    const key = keyOf(rate);
    const made = rates.get(key);
    if (made) return made;
    const making = render(stretched(this.withWaves(sound), 1 / rate)).then((samples) => {
      const ready = bufferOf(samples);
      if (rates.get(key) === making) rates.set(key, ready);
      return ready;
    });
    making.catch(() => rates.delete(key));
    rates.set(key, making);
    this.forget(sound, RATES_KEPT, key);
    return making;
  }
}
