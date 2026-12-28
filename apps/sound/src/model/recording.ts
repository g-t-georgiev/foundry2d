import type { Band, Noise } from "../analysis/clean";
import type { Loudness } from "../audio/loudness";

/*
 * A recording and the sounds cut out of it. The recording itself is never
 * changed: a cut only says where a sound starts and ends, so it can be cut
 * again at any time.
 */

export interface Cut {
  /** Its file in the game is named after it. */
  name: string;
  /** In seconds. */
  start: number;
  end: number;
  /** Whether it becomes a sound. */
  on: boolean;
  /** How long it swells at its start and dies away at its end, in seconds. */
  fadeIn?: number;
  fadeOut?: number;
}

export interface Recording {
  /** The audio file as it was opened, as a data URL. */
  audio: string;
  /** Its length in seconds. */
  seconds: number;
  /** In time order; they never overlap. */
  cuts: readonly Cut[];
  /** The noise that is taken out; none, unless said. */
  noise?: Noise;
  /** How closely its notes follow it; found by itself, unless said. */
  detail?: NotesDetail;
  /** The wave its melody is played on; the nearest, unless said. */
  wave?: string;
  /** The only pitches that are heard; all of them, unless said. */
  band?: Band;
  /** What its sounds are brought to; as they were recorded, unless said. */
  loudness?: Loudness;
}

/** The shortest cut, in seconds. */
export const SHORTEST_CUT = 0.01;

const seconds = (value: number) => Number(value.toFixed(4));
const withCuts = (recording: Recording, cuts: readonly Cut[]): Recording => ({
  ...recording,
  cuts,
});

/** Whether a cut is the whole recording. */
export const isWhole = ({ seconds }: Recording, { start, end }: Cut) =>
  start <= 0 && end >= seconds - 0.0005;

/** Whether a cut's sound is the opened file, with nothing done to it. */
export const isUntouched = (recording: Recording, cut: Cut) =>
  isWhole(recording, cut) &&
  !recording.noise &&
  !recording.band &&
  !recording.loudness &&
  !cut.fadeIn &&
  !cut.fadeOut;

/** Whether two recordings are heard the same, apart from their cuts. */
export const soundsLike = (a: Recording, b: Recording) =>
  a.audio === b.audio && JSON.stringify([a.noise, a.band]) === JSON.stringify([b.noise, b.band]);

/** The recording as one sound. */
/** What notes are made of a recording: its melody alone, or everything heard in it. */
export const NOTES_DETAILS = ["melody", "close", "closest"] as const;
export type NotesDetail = (typeof NOTES_DETAILS)[number];

/** The waves a melody can be played on: the recording's own, or those every engine has. */
export const WAVES = ["recorded", "soft", "buzz", "rasp", "pulse"] as const;

export const whole = (audio: string, length: number, name: string): Recording => ({
  audio,
  seconds: seconds(length),
  cuts: [{ name, start: 0, end: seconds(length), on: true }],
});

/** A name no cut has yet, numbered when it is taken. */
function freeName(cuts: readonly Cut[], name: string): string {
  const taken = new Set(cuts.map((c) => c.name.toLowerCase()));
  const [, base] = /^(.*?)(?: \d+)?$/.exec(name)!;
  for (let i = 2; ; i++) {
    if (!taken.has(name.toLowerCase())) return name;
    name = `${base} ${i}`;
  }
}

/** The recording with more audio at its end, and a cut for each sound there; the cut they came from is no longer ticked. */
export function withSounds(
  recording: Recording,
  from: number,
  audio: string,
  length: number,
  sounds: readonly { name: string; start: number; end: number }[]
): Recording {
  const cuts = recording.cuts.map((c, i) => (i === from ? { ...c, on: false } : c));
  for (const { name, start, end } of sounds) {
    const to = seconds(Math.min(end, length));
    cuts.push({ name: freeName(cuts, name), start: seconds(start), end: to, on: true });
  }
  return { ...recording, audio, seconds: seconds(length), cuts };
}

/** The sounds found in the recording, in place of the cuts it had. */
export const cutAt = (
  recording: Recording,
  spans: readonly { start: number; end: number }[],
  name: string
): Recording =>
  withCuts(
    recording,
    spans.map(({ start, end }, i) => ({
      name: spans.length > 1 ? `${name} ${i + 1}` : name,
      start: seconds(start),
      end: seconds(Math.min(end, recording.seconds)),
      on: true,
    }))
  );

export function changeCut(recording: Recording, index: number, change: Partial<Cut>): Recording {
  const others = recording.cuts.filter((_, i) => i !== index);
  const named = change.name === undefined ? {} : { name: freeName(others, change.name) };
  return withCuts(
    recording,
    recording.cuts.map((cut, i) => (i === index ? { ...cut, ...change, ...named } : cut))
  );
}

/** Moves a cut's start or end, up to its neighbours. */
export function moveEdge(
  recording: Recording,
  index: number,
  edge: "start" | "end",
  to: number
): Recording {
  const { cuts } = recording;
  const { start, end } = cuts[index];
  const [low, high] =
    edge === "start"
      ? [cuts[index - 1]?.end ?? 0, end - SHORTEST_CUT]
      : [start + SHORTEST_CUT, cuts[index + 1]?.start ?? recording.seconds];
  return changeCut(recording, index, { [edge]: seconds(Math.min(high, Math.max(low, to))) });
}

/** The cut at a time, or -1. */
export const cutUnder = ({ cuts }: Recording, at: number): number =>
  cuts.findIndex((c) => at >= c.start && at <= c.end);

/** A new cut between two times, as far as its neighbours leave room; `null` when they don't. */
export function addCut(
  recording: Recording,
  from: number,
  to: number,
  name: string
): { recording: Recording; index: number } | null {
  const { cuts } = recording;
  const index = cuts.filter((c) => c.end <= from).length;
  const low = Math.max(cuts[index - 1]?.end ?? 0, Math.min(from, to));
  const high = Math.min(cuts[index]?.start ?? recording.seconds, Math.max(from, to));
  if (high - low < SHORTEST_CUT) return null;
  const cut = {
    name: freeName(cuts, name),
    start: seconds(low),
    end: seconds(high),
    on: true,
  };
  return {
    recording: withCuts(recording, [...cuts.slice(0, index), cut, ...cuts.slice(index)]),
    index,
  };
}

/** Makes two cuts of one; `null` when it is too near its ends. */
export function splitCut(recording: Recording, at: number): Recording | null {
  const index = cutUnder(recording, at);
  const { cuts } = recording;
  const cut = cuts[index];
  if (!cut || at - cut.start < SHORTEST_CUT || cut.end - at < SHORTEST_CUT) return null;
  const middle = seconds(at);
  // Each fade stays with its end.
  const { fadeIn, fadeOut, ...plain } = cut;
  const fades = (part: Partial<Cut>) => JSON.parse(JSON.stringify(part)) as Partial<Cut>;
  const second = {
    ...plain,
    ...fades({ fadeOut }),
    start: middle,
    name: freeName(cuts, cut.name),
  };
  return withCuts(recording, [
    ...cuts.slice(0, index),
    { ...plain, ...fades({ fadeIn }), end: middle },
    second,
    ...cuts.slice(index + 1),
  ]);
}

/** Makes one cut of this one and the next. */
export function joinCuts(recording: Recording, index: number): Recording {
  const { cuts } = recording;
  if (!cuts[index + 1]) return recording;
  const { fadeOut: _, ...first } = cuts[index];
  const { end, fadeOut } = cuts[index + 1];
  return withCuts(recording, [
    ...cuts.slice(0, index),
    { ...first, end, ...(fadeOut ? { fadeOut } : {}) },
    ...cuts.slice(index + 2),
  ]);
}

export const removeCut = (recording: Recording, index: number): Recording =>
  withCuts(
    recording,
    recording.cuts.filter((_, i) => i !== index)
  );

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** What is wrong with a recording read from a file; `null` when nothing is. */
export function recordingProblem(raw: unknown): string | null {
  if (!isRecord(raw)) return "it isn't one";
  if (typeof raw.audio !== "string" || !/^data:[^,]+;base64,/.test(raw.audio)) return "no audio";
  const length = raw.seconds;
  if (typeof length !== "number" || !(length > 0)) return "no length";
  if (!Array.isArray(raw.cuts)) return "no cuts";
  const isTime = (v: unknown) => v === undefined || (typeof v === "number" && v >= 0);
  if (raw.noise !== undefined) {
    const { noise } = raw;
    const ok =
      isRecord(noise) &&
      [noise.strength, noise.from, noise.to].every((v) => typeof v === "number" && v >= 0) &&
      (noise.to as number) > (noise.from as number);
    if (!ok) return "noise that can't be";
  }
  if (raw.detail !== undefined && !NOTES_DETAILS.some((d) => d === raw.detail))
    return "notes that can't be";
  if (raw.wave !== undefined && !WAVES.some((w) => w === raw.wave)) return "a wave that can't be";
  if (raw.band !== undefined) {
    const { band } = raw;
    const isPitch = (v: unknown) => v === undefined || (typeof v === "number" && v > 0);
    if (!isRecord(band) || !isPitch(band.low) || !isPitch(band.high))
      return "pitches that can't be";
  }
  if (raw.loudness !== undefined && raw.loudness !== "even" && raw.loudness !== "full")
    return "a loudness that can't be";
  let last = 0;
  for (const cut of raw.cuts as unknown[]) {
    const ok =
      isRecord(cut) &&
      typeof cut.name === "string" &&
      cut.name.trim() !== "" &&
      typeof cut.on === "boolean" &&
      typeof cut.start === "number" &&
      typeof cut.end === "number" &&
      cut.start >= last &&
      cut.end > cut.start &&
      cut.end <= length + 0.001 &&
      isTime(cut.fadeIn) &&
      isTime(cut.fadeOut);
    if (!ok) return "a cut that can't be";
    last = cut.end as number;
  }
  return null;
}
