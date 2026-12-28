import { dataUrlToBytes } from "@gs2d/core";
import type { SoundAsset } from "@gs2d/contracts";
import { heardFor, laneEnd, type Lane, type Mix } from "../model/mix";
import { decodeAudio } from "./audioFile";
import { render, SAMPLE_RATE, type Rendered } from "@gs2d/sound-engine";

/** Longer mixes would fill the memory. */
const LONGEST = 10 * 60;
/** Where a sound is trimmed, it fades this long, so that it doesn't click. */
const FADE = 0.003;

/** The samples of the lanes' sounds, kept while a mix has them. */
export class LaneSounds {
  private audio = new Map<string, Promise<Rendered>>();
  private notes = new WeakMap<SoundAsset, Promise<Rendered>>();

  of({ audio, notes }: Lane): Promise<Rendered> {
    const [kept, key, make] = notes
      ? ([this.notes, notes, () => render(notes)] as const)
      : ([this.audio, audio!, () => decodeAudio(dataUrlToBytes(audio!).bytes)] as const);
    const known = (kept as Map<unknown, Promise<Rendered>>).get(key);
    if (known) return known;
    const made = make();
    (kept as Map<unknown, Promise<Rendered>>).set(key, made);
    return made;
  }

  know(audio: string, heard: Rendered): void {
    this.audio.set(audio, Promise.resolve(heard));
  }

  /** Forgets the audio no lane has any more. */
  keepOnly(mix: Mix | null): void {
    const used = new Set(mix?.lanes.map((l) => l.audio));
    for (const audio of this.audio.keys()) if (!used.has(audio)) this.audio.delete(audio);
  }
}

/** The lanes together; `heard` says which are, by their index: those that aren't muted, unless said. */
export async function renderMix(
  mix: Mix,
  sounds: LaneSounds,
  heard: (index: number) => boolean = (i) => !mix.lanes[i].muted
): Promise<Rendered> {
  const lanes = mix.lanes.filter((_, i) => heard(i));
  // As long as the mix is, whatever is left out while listening.
  const seconds = Math.max(0.05, ...mix.lanes.filter((l) => !l.muted).map(laneEnd));
  const length = Math.max(seconds, ...lanes.map(laneEnd));
  if (length > LONGEST) throw new Error("The mix is longer than ten minutes.");
  const made = await Promise.all(lanes.map((lane) => sounds.of(lane)));
  const ears = lanes.some((l, i) => l.side || made[i].channels.length > 1) ? 2 : 1;
  const context = new OfflineAudioContext(ears, Math.ceil(length * SAMPLE_RATE), SAMPLE_RATE);
  lanes.forEach((lane, i) => playLane(context, lane, made[i]));
  const done = await context.startRendering();
  return {
    channels: Array.from({ length: ears }, (_, ear) => done.getChannelData(ear)),
    sampleRate: SAMPLE_RATE,
    loops: false,
  };
}

function playLane(context: OfflineAudioContext, lane: Lane, { channels, sampleRate }: Rendered) {
  const { start, end, level, speed = 1, times = 1, side = 0 } = lane;
  const buffer = context.createBuffer(channels.length, channels[0].length, sampleRate);
  channels.forEach((samples, i) => buffer.copyToChannel(samples, i));
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = speed;
  source.loop = times > 1;
  source.loopStart = start;
  source.loopEnd = Math.min(end, buffer.duration);

  let last: AudioNode = source;
  const through = (node: AudioNode) => (last = last.connect(node));
  for (const [type, hz, db] of [
    ["lowshelf", 220, lane.low],
    ["peaking", 1000, lane.middle],
    ["highshelf", 3500, lane.high],
  ] as const) {
    if (!db) continue;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = hz;
    filter.Q.value = 0.6;
    filter.gain.value = db;
    through(filter);
  }
  // On a sample: between two, the browser would blur it.
  const at = Math.round(lane.at * SAMPLE_RATE) / SAMPLE_RATE;
  const heard = heardFor(lane);
  const fadeIn = Math.min(heard, Math.max(lane.fadeIn ?? 0, start > 0 ? FADE : 0));
  const fadeOut = Math.min(
    heard - fadeIn,
    Math.max(lane.fadeOut ?? 0, end < lane.seconds - 1e-4 ? FADE : 0)
  );
  const gain = context.createGain();
  gain.gain.setValueAtTime(fadeIn ? 0 : level, at);
  if (fadeIn) gain.gain.linearRampToValueAtTime(level, at + fadeIn);
  if (fadeOut) {
    gain.gain.setValueAtTime(level, at + heard - fadeOut);
    gain.gain.linearRampToValueAtTime(0, at + heard);
  }
  through(gain);
  if (side) {
    const panner = context.createStereoPanner();
    panner.pan.value = side;
    through(panner);
  }
  last.connect(context.destination);
  source.start(at, start);
  source.stop(at + heard);
}
