import type { SoundAsset, SoundLoopAsset } from "@gs2d/contracts";
import { heardFor, laneEnd, type Mix } from "../model/mix";
import { cutUnder, type Recording } from "../model/recording";
import { basisOf, durationOf, endOf, kindOf, lfoPeriod, startOf, tracksOf } from "../model/sound";

/*
 * How a sound is drawn: the notes of each track in its colour, over time
 * and pitch. Used by the timeline, the saved work's pictures and the hub.
 */

const COLOURS = ["#3b82f6", "#facc15", "#22c55e", "#f472b6", "#38bdf8", "#fb923c", "#a78bfa"];
/** Many sounds beside each other need more. */
const MORE = [
  ...COLOURS,
  "#f87171",
  "#2dd4bf",
  "#a3e635",
  "#e879f9",
  "#fcd9a8",
  "#94a3b8",
  "#c08457",
];
export const soundColour = (sound: number) => MORE[sound % MORE.length];
export const colourOf = (track: number) => COLOURS[track % COLOURS.length];

/** The pitches a picture of the sound covers, with some room around them. */
export function pitchRange(sound: SoundAsset): { low: number; high: number } {
  const hz =
    kindOf(sound) === "siren"
      ? [(sound as SoundLoopAsset).lfo!.loHz, (sound as SoundLoopAsset).lfo!.hiHz]
      : tracksOf(sound).flatMap((t) => t.events.flatMap((e) => e.sweep.map((p) => p[1])));
  const low = Math.log2(Math.min(...(hz.length ? hz : [130.81])));
  const high = Math.log2(Math.max(...(hz.length ? hz : [523.25])));
  const room = Math.max(0.35, (2 - (high - low)) / 2);
  return { low: low - room, high: high + room };
}

/** Where a siren's tone is at a part (0 to 1) of its round, from -1 to 1. */
export function swingAt(shape: string, part: number): number {
  const at = part - Math.floor(part);
  if (shape === "square") return at < 0.5 ? 1 : -1;
  if (shape === "sine") return Math.sin(at * 2 * Math.PI);
  if (shape === "triangle") return at < 0.25 ? at * 4 : at < 0.75 ? 2 - at * 4 : at * 4 - 4;
  const rising = at < 0.5 ? at * 2 : at * 2 - 2;
  return shape === "sawtooth_down" ? -rising : rising;
}

/** The pitch of a siren over a stretch of time, as points. */
export function sirenLine(sound: SoundLoopAsset, until: number): [at: number, hz: number][] {
  const { shape, loHz, hiHz } = sound.lfo!;
  const period = lfoPeriod(sound);
  const steps = Math.min(2000, Math.ceil((until / period) * 64));
  return Array.from({ length: steps + 1 }, (_, i) => {
    const at = (i / steps) * until;
    return [at, (loHz + hiHz) / 2 + (swingAt(shape, at / period) * (hiHz - loHz)) / 2];
  });
}

/** What was heard in a recording at a time: its tones. */
export interface HeardTones {
  timeSec: number;
  f0s: readonly { hz: number }[];
}

/**
 * Draws the whole sound into a space; with `heard`, the tones of the
 * recording it was made from lie behind it.
 */
export function paintSound(
  context: CanvasRenderingContext2D,
  sound: SoundAsset,
  { width, height, heard = [], seconds }: SoundPicture
): void {
  const { low, high } = pitchRange(sound);
  const siren = kindOf(sound) === "siren";
  const basis = basisOf(sound);
  const until =
    seconds ??
    (siren
      ? lfoPeriod(sound as SoundLoopAsset) * 3
      : Math.max(
          durationOf(sound),
          ...tracksOf(sound).flatMap((t) => t.events.map((e) => endOf(e, basis)))
        ));
  const x = (at: number) => 4 + (at / until) * (width - 8);
  const y = (hz: number) => height - 4 - ((Math.log2(hz) - low) / (high - low)) * (height - 8);
  context.fillStyle = "#55555f";
  for (const { timeSec, f0s } of heard) {
    for (const { hz } of f0s) context.fillRect(x(timeSec) - 2, y(hz) - 4, 5, 8);
  }
  context.lineWidth = Math.min(6, Math.max(2, height / 28));
  context.lineCap = "round";
  const line = (points: readonly (readonly [number, number])[], from = 0) => {
    context.beginPath();
    for (const [at, hz] of points) context.lineTo(x(from + at), y(hz));
    context.stroke();
  };
  if (siren) {
    context.strokeStyle = colourOf(0);
    line(sirenLine(sound as SoundLoopAsset, until));
  }
  tracksOf(sound).forEach((track, i) => {
    context.strokeStyle = colourOf(i);
    for (const event of track.events) line(event.sweep, startOf(event, basis));
  });
}

interface SoundPicture {
  width: number;
  height: number;
  heard?: readonly HeardTones[];
  /** The time the picture covers; the whole sound's, unless said. */
  seconds?: number;
}

const canvasOf = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return { canvas, context: canvas.getContext("2d")! };
};

/** A small picture of the whole sound. */
export function drawPicture(sound: SoundAsset, width: number, height: number): HTMLCanvasElement {
  const { canvas, context } = canvasOf(width, height);
  paintSound(context, sound, { width, height });
  return canvas;
}

/** A small picture of a mix: its lanes, one under the other. */
export function drawMix({ lanes }: Mix, width: number, height: number): HTMLCanvasElement {
  const { canvas, context } = canvasOf(width, height);
  const seconds = Math.max(0.1, ...lanes.map(laneEnd));
  const each = (height - 8) / Math.max(4, lanes.length);
  lanes.forEach((lane, i) => {
    context.fillStyle = lane.muted ? "#55555f" : soundColour(i);
    context.fillRect(
      4 + (lane.at / seconds) * (width - 8),
      4 + i * each,
      Math.max(2, (heardFor(lane) / seconds) * (width - 8)),
      Math.max(1, each - 3)
    );
  });
  return canvas;
}

/** How far a recording swings within each block of samples: drawing reads these, not every sample. */
export class Swings {
  private static readonly BLOCK = 256;
  private readonly highest: Float32Array;

  constructor(private readonly samples: Float32Array) {
    this.highest = new Float32Array(Math.ceil(samples.length / Swings.BLOCK));
    samples.forEach((v, i) => {
      const block = Math.floor(i / Swings.BLOCK);
      this.highest[block] = Math.max(this.highest[block], Math.abs(v));
    });
  }

  /** The loudest between two samples. */
  between(from: number, to: number): number {
    const { BLOCK } = Swings;
    let peak = 0;
    if (to - from < 2 * BLOCK) {
      const end = Math.min(this.samples.length, Math.max(to, from + 1));
      for (let i = Math.max(0, Math.floor(from)); i < end; i++)
        peak = Math.max(peak, Math.abs(this.samples[i]));
      return peak;
    }
    const end = Math.min(this.highest.length, Math.ceil(to / BLOCK));
    for (let i = Math.max(0, Math.floor(from / BLOCK)); i < end; i++)
      peak = Math.max(peak, this.highest[i]);
    return peak;
  }
}

/** A small picture of a recording: what becomes a sound in blue, the rest in grey. */
export function drawRecording(
  recording: Recording,
  samples: Float32Array,
  width: number,
  height: number
): HTMLCanvasElement {
  const { canvas, context } = canvasOf(width, height);
  const swings = new Swings(samples);
  const each = samples.length / width;
  for (let x = 0; x < width; x++) {
    const at = (x / width) * recording.seconds;
    const cut = recording.cuts[cutUnder(recording, at)];
    const tall = Math.max(1, swings.between(x * each, (x + 1) * each) * (height - 8));
    context.fillStyle = cut?.on ? "#7aa8ff" : "#55555f";
    context.fillRect(x, (height - tall) / 2, 1, tall);
  }
  return canvas;
}
