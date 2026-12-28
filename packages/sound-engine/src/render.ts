import type {
  HarmonicWaveSpec,
  SoundAsset,
  SoundLoopAsset,
  SoundSequenceEvent,
  SoundSequenceTrack,
} from "@gs2d/contracts";
import { endOf, lengthOf, lfoPeriod, patternPeriod, startOf, basisOf } from "./timing";
import { BUILTIN_WAVES, harmonicsOf } from "./waves";

/*
 * A sound as samples, played by the browser's own oscillators the way the
 * games' `SoundEngine` plays it (from Sound DSP Studio). One rendering
 * serves everything: playing it here, its WAV file and its loudness.
 */

export const SAMPLE_RATE = 48_000;
/** Longer sounds are music: they would fill the memory. */
const LONGEST = 10 * 60;
/** A siren's rendering lasts at least this long, so its loop isn't restarted all the time. */
const SIREN = 2;

export interface Rendered {
  /** One for each ear, or a single one for both. */
  channels: readonly Float32Array<ArrayBuffer>[];
  sampleRate: number;
  /** Whether it is played over and over: its end then meets its start. */
  loops: boolean;
}

class Waves {
  private readonly made = new Map<string, PeriodicWave>();

  constructor(
    private readonly context: BaseAudioContext,
    private readonly sound: SoundAsset
  ) {}

  get(name: string): PeriodicWave {
    let wave = this.made.get(name);
    if (!wave) {
      const { real, imag } = this.harmonics(name);
      wave = this.context.createPeriodicWave(real, imag);
      this.made.set(name, wave);
    }
    return wave;
  }

  private harmonics(name: string) {
    const given: HarmonicWaveSpec | undefined = this.sound.harmonicWaves?.[name];
    if (given) return { real: new Float32Array(given.real), imag: new Float32Array(given.imag) };
    const steps =
      this.sound.customWaves?.[name] ??
      (BUILTIN_WAVES as Readonly<Record<string, readonly number[]>>)[name] ??
      BUILTIN_WAVES.soft;
    return harmonicsOf(steps);
  }
}

/** The loudness of a note over time, ending without a click. */
function shape(
  gain: AudioParam,
  level: number,
  start: number,
  end: number,
  { envelope, releaseSec = 0.01 }: SoundSequenceEvent
): void {
  const release = Math.max(0, Math.min(releaseSec, end - start));
  if (envelope && envelope.length >= 2) {
    const fade = Math.max(start, end - Math.min(0.005, release));
    gain.setValueAtTime(level * envelope[0][1], start);
    for (const [at, amount] of envelope.slice(1)) {
      gain.linearRampToValueAtTime(level * amount, Math.min(fade, start + at));
    }
  } else {
    gain.setValueAtTime(level, start);
    gain.setValueAtTime(level, end - release);
  }
  if (release > 0) gain.linearRampToValueAtTime(0, end);
  else gain.setValueAtTime(0, end);
}

/** White noise that is the same every time. */
function noise(context: BaseAudioContext, seconds: number, loudness: number): AudioBuffer {
  const buffer = context.createBuffer(
    1,
    Math.max(64, Math.ceil(seconds * context.sampleRate)),
    context.sampleRate
  );
  const data = buffer.getChannelData(0);
  let seed = 0x517cc1b7;
  for (let i = 0; i < data.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = ((seed / 0xffffffff) * 2 - 1) * loudness;
  }
  return buffer;
}

function playNote(
  context: BaseAudioContext,
  waves: Waves,
  track: SoundSequenceTrack,
  event: SoundSequenceEvent,
  start: number
): void {
  const { sweep } = event;
  const gain = context.createGain();
  const level = Math.max(0, Math.min(1, event.level ?? track.level));
  gain.connect(context.destination);
  if (track.kind === "noise") {
    const length = Math.max(0.015, lengthOf(event));
    const center = Math.max(
      80,
      Math.min(context.sampleRate * 0.42, track.noise?.centerHz ?? sweep[0][1])
    );
    const q = Math.max(0.4, track.noise?.q ?? 1.1);
    // A narrow band is quieter: made up for, as the engines do.
    const quiet = Math.sqrt((Math.PI * center) / (3 * q * context.sampleRate));
    const source = context.createBufferSource();
    source.buffer = noise(
      context,
      length + 0.02,
      Math.min(3.2, Math.max(1, 0.707 / Math.max(0.08, quiet)))
    );
    const band = context.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.setValueAtTime(center, start);
    band.Q.setValueAtTime(q, start);
    shape(gain.gain, level, start, start + length, event);
    source.connect(band).connect(gain);
    source.start(start);
    source.stop(start + length + 0.01);
    return;
  }
  const length = lengthOf(event);
  if (length <= 0) return;
  const tone = context.createOscillator();
  tone.setPeriodicWave(waves.get(event.wave ?? track.wave));
  tone.frequency.setValueAtTime(sweep[0][1], start);
  for (const [at, hz] of sweep.slice(1)) tone.frequency.linearRampToValueAtTime(hz, start + at);
  shape(gain.gain, level, start, start + length, event);
  tone.connect(gain);
  tone.start(start);
  tone.stop(start + length + 0.01);
}

function playSiren(context: BaseAudioContext, sound: SoundLoopAsset, seconds: number): void {
  const { shape: form, loHz, hiHz } = sound.lfo!;
  const middle = (loHz + hiHz) / 2;
  const tone = context.createOscillator();
  tone.setPeriodicWave(new Waves(context, sound).get(sound.wave));
  // Moved by less than half a vibration over the whole loop, so that its end meets its start.
  tone.frequency.value = Math.max(1, Math.round(middle * seconds)) / seconds;
  const swing = context.createOscillator();
  swing.type = form === "sawtooth_up" || form === "sawtooth_down" ? "sawtooth" : form;
  swing.frequency.value = Math.max(1, Math.round(seconds / lfoPeriod(sound))) / seconds;
  const depth = context.createGain();
  depth.gain.value = ((hiHz - loHz) / 2) * (form === "sawtooth_down" ? -1 : 1);
  const gain = context.createGain();
  gain.gain.value = Math.max(0, Math.min(1, sound.level));
  swing.connect(depth).connect(tone.frequency);
  tone.connect(gain).connect(context.destination);
  tone.start(0);
  swing.start(0);
}

/** Renders a sound; `silent` tracks (by their index) are left out. */
export async function render(
  sound: SoundAsset,
  silent: ReadonlySet<number> = new Set()
): Promise<Rendered> {
  const context = (seconds: number) => {
    if (seconds > LONGEST) throw new Error("The sound is longer than ten minutes.");
    return new OfflineAudioContext(1, Math.max(1, Math.round(seconds * SAMPLE_RATE)), SAMPLE_RATE);
  };
  const samplesOf = async (offline: OfflineAudioContext) =>
    (await offline.startRendering()).getChannelData(0);
  const basis = basisOf(sound);

  if (sound.kind === "loop" && sound.loopMode === "lfo") {
    const period = lfoPeriod(sound);
    const offline = context(period * Math.ceil(SIREN / period));
    playSiren(offline, sound, offline.length / SAMPLE_RATE);
    return { channels: [await samplesOf(offline)], sampleRate: SAMPLE_RATE, loops: true };
  }

  const tracks = (sound.kind === "loop" ? sound.pattern!.tracks : sound.tracks).filter(
    (_, i) => !silent.has(i)
  );
  const notes = tracks.flatMap((track) =>
    track.events.map((event) => ({ track, event, at: startOf(event, basis) }))
  );
  const end = Math.max(0, ...notes.map(({ event }) => endOf(event, basis)));

  if (sound.kind === "loop") {
    // Notes that end after the loop's end are still heard in the next round: the last round is kept.
    const period = patternPeriod(sound);
    const frames = Math.max(1, Math.round(period * SAMPLE_RATE));
    const rounds = Math.max(1, Math.ceil(end / period));
    const all = Array.from({ length: rounds }, (_, round) =>
      notes.map((note) => ({ ...note, at: note.at + (frames * round) / SAMPLE_RATE }))
    ).flat();
    const samples = (await renderNotes(sound, all, frames * rounds)).slice(-frames);
    return { channels: [samples], sampleRate: SAMPLE_RATE, loops: true };
  }

  const seconds = Math.max(0.05, sound.durationSec, end + 0.015);
  if (seconds > LONGEST) throw new Error("The sound is longer than ten minutes.");
  const samples = await renderNotes(sound, notes, Math.max(1, Math.round(seconds * SAMPLE_RATE)));
  return { channels: [samples], sampleRate: SAMPLE_RATE, loops: false };
}

interface Note {
  track: SoundSequenceTrack;
  event: SoundSequenceEvent;
  at: number;
}

/** So many notes are rendered at once. */
const GROUP = 150;
/** In seconds; longer notes are rendered on their own, or their group would last as long. */
const LONG = 1;

/**
 * Renders notes a group at a time, and adds the groups. A browser goes
 * through every note for every moment, heard or not: all at once, the
 * thousands of a sound followed closely took minutes and gigabytes.
 */
async function renderNotes(
  sound: SoundAsset,
  notes: readonly Note[],
  length: number
): Promise<Float32Array<ArrayBuffer>> {
  const samples = new Float32Array(length);
  const sorted = [...notes].sort((a, b) => a.at - b.at);
  for (const some of [
    sorted.filter((n) => lengthOf(n.event) <= LONG),
    sorted.filter((n) => lengthOf(n.event) > LONG),
  ]) {
    for (let i = 0; i < some.length; i += GROUP) {
      const group = some.slice(i, i + GROUP);
      const first = Math.min(length, Math.floor(group[0].at * SAMPLE_RATE));
      const from = first / SAMPLE_RATE;
      const end = Math.max(...group.map((n) => n.at + Math.max(0.015, lengthOf(n.event))));
      const frames = Math.min(length - first, Math.ceil((end - from + 0.015) * SAMPLE_RATE));
      if (frames <= 0) continue;
      const context = new OfflineAudioContext(1, frames, SAMPLE_RATE);
      const waves = new Waves(context, sound);
      for (const { track, event, at } of group) playNote(context, waves, track, event, at - from);
      const made = (await context.startRendering()).getChannelData(0);
      for (let k = 0; k < frames; k++) samples[first + k] += made[k];
    }
  }
  return samples;
}
