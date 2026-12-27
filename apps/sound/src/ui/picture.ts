import type { SoundAsset, SoundLoopAsset } from "@gs2d/contracts";
import { basisOf, durationOf, endOf, kindOf, lfoPeriod, startOf, tracksOf } from "../model/sound";

/*
 * How a sound is drawn: the notes of each track in its colour, over time
 * and pitch. Used by the timeline, the saved work's pictures and the hub.
 */

const COLOURS = ["#3b82f6", "#facc15", "#22c55e", "#f472b6", "#38bdf8", "#fb923c", "#a78bfa"];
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

/** A small picture of the whole sound. */
export function drawPicture(sound: SoundAsset, width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  const { low, high } = pitchRange(sound);
  const siren = kindOf(sound) === "siren";
  const basis = basisOf(sound);
  const until = siren
    ? lfoPeriod(sound as SoundLoopAsset) * 3
    : Math.max(
        durationOf(sound),
        ...tracksOf(sound).flatMap((t) => t.events.map((e) => endOf(e, basis)))
      );
  const x = (at: number) => 4 + (at / until) * (width - 8);
  const y = (hz: number) => height - 4 - ((Math.log2(hz) - low) / (high - low)) * (height - 8);
  context.lineWidth = Math.max(2, height / 28);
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
  return canvas;
}
