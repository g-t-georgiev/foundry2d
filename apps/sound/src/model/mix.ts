import type { SoundAsset } from "@gs2d/contracts";
import { problemsOf } from "./sound";

/*
 * Sounds that are heard together: each has a lane, and is moved, trimmed,
 * made louder or duller there. What it was made from is never changed.
 */

export interface Lane {
  name: string;
  /** Its sound: an audio file as a data URL, or notes. */
  audio?: string;
  notes?: SoundAsset;
  /** How long all of its sound is, in seconds. */
  seconds: number;
  /** When it is heard. */
  at: number;
  /** The part of its sound that is heard. */
  start: number;
  end: number;
  /** 1 is as it is. */
  level: number;
  /** Not heard, and not in what is exported. */
  muted?: boolean;
  /** How often it is played in a row; once, unless said. */
  times?: number;
  /** From the left ear (-1) to the right (1). */
  side?: number;
  /** 2 is twice as fast, and an octave higher. */
  speed?: number;
  /** Louder or quieter low, middle and high pitches, in dB. */
  low?: number;
  middle?: number;
  high?: number;
  /** In seconds. */
  fadeIn?: number;
  fadeOut?: number;
}

export interface Mix {
  lanes: readonly Lane[];
}

export const LOUDEST = 4;
export const SPEEDS = [0.25, 4] as const;
export const TONE = 24;
export const MOST_TIMES = 200;
const SHORTEST = 0.01;

/** To a millionth of a second: less than a sample, so that what was taken apart fits together again. */
const exact = (seconds: number) => Number(seconds.toFixed(6));

export const EMPTY_MIX: Mix = { lanes: [] };

export type Source = Pick<Lane, "name" | "seconds"> & Partial<Lane>;

const freeName = (lanes: readonly Lane[], name: string) => {
  const taken = new Set(lanes.map((l) => l.name.toLowerCase()));
  let next = name;
  for (let i = 2; taken.has(next.toLowerCase()); i++) next = `${name} ${i}`;
  return next;
};

export function addLanes(mix: Mix, sources: readonly Source[]): Mix {
  const lanes = [...mix.lanes];
  for (const source of sources) {
    lanes.push({
      at: 0,
      start: 0,
      end: exact(source.seconds),
      level: 1,
      ...source,
      name: freeName(lanes, source.name),
      seconds: exact(source.seconds),
    });
  }
  return { lanes };
}

/** How long a lane is heard, in seconds. */
export const heardFor = ({ start, end, times = 1, speed = 1 }: Lane) =>
  ((end - start) * times) / speed;

export const laneEnd = (lane: Lane) => lane.at + heardFor(lane);

export const mixSeconds = ({ lanes }: Mix) =>
  Math.max(0, ...lanes.filter((l) => !l.muted).map(laneEnd));

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Changes a lane; what can't be is brought to what can. */
export function changeLane(mix: Mix, index: number, change: Partial<Lane>): Mix {
  const others = mix.lanes.filter((_, i) => i !== index);
  return {
    lanes: mix.lanes.map((lane, i) => {
      if (i !== index) return lane;
      const next = { ...lane, ...change };
      if (change.name !== undefined) next.name = freeName(others, change.name);
      next.at = exact(Math.max(0, next.at));
      next.start = exact(clamp(next.start, 0, next.seconds - SHORTEST));
      next.end = exact(clamp(next.end, next.start + SHORTEST, next.seconds));
      next.level = Number(clamp(next.level, 0, LOUDEST).toFixed(4));
      // Without what it says nothing with, a file stays small and plain.
      const plain = { times: 1, side: 0, speed: 1, low: 0, middle: 0, high: 0 } as const;
      for (const key of Object.keys(plain) as (keyof typeof plain)[])
        if (next[key] === plain[key]) delete next[key];
      if (!next.fadeIn) delete next.fadeIn;
      if (!next.fadeOut) delete next.fadeOut;
      if (!next.muted) delete next.muted;
      return next;
    }),
  };
}

/** Moves a lane's start, and what is heard stays where it is. */
export function trimStart(mix: Mix, index: number, to: number): Mix {
  const lane = mix.lanes[index];
  const { speed = 1 } = lane;
  const by = clamp((to - lane.at) * speed, -lane.start, lane.end - lane.start - SHORTEST);
  // It can't start before the mix does.
  const moved = Math.max(by, -lane.at * speed);
  return changeLane(mix, index, { start: lane.start + moved, at: lane.at + moved / speed });
}

export function trimEnd(mix: Mix, index: number, to: number): Mix {
  const lane = mix.lanes[index];
  const { speed = 1, times = 1 } = lane;
  return changeLane(mix, index, { end: lane.start + ((to - lane.at) * speed) / times });
}

/** Cuts a lane in two at a time; `null` where it isn't heard. */
export function splitLane(mix: Mix, index: number, at: number): Mix | null {
  const lane = mix.lanes[index];
  if (!lane || (lane.times ?? 1) > 1) return null;
  const middle = lane.start + (at - lane.at) * (lane.speed ?? 1);
  if (middle - lane.start < SHORTEST || lane.end - middle < SHORTEST) return null;
  const { fadeIn, fadeOut, ...plain } = lane;
  const first = { ...plain, end: exact(middle), ...(fadeIn ? { fadeIn } : {}) };
  const second = {
    ...plain,
    name: freeName(mix.lanes, lane.name),
    start: exact(middle),
    at: exact(at),
    ...(fadeOut ? { fadeOut } : {}),
  };
  return { lanes: mix.lanes.flatMap((l, i) => (i === index ? [first, second] : [l])) };
}

export function copyLane(mix: Mix, index: number): Mix {
  const lane = mix.lanes[index];
  const copy = { ...lane, name: freeName(mix.lanes, lane.name), at: exact(laneEnd(lane)) };
  return { lanes: mix.lanes.flatMap((l, i) => (i === index ? [l, copy] : [l])) };
}

/** Puts other lanes in the place of one, each as far after its start as it was heard in it. */
export function replaceLane(mix: Mix, index: number, sources: readonly Source[]): Mix {
  const { at } = mix.lanes[index];
  const before = { lanes: mix.lanes.filter((_, i) => i !== index) };
  const { lanes } = addLanes(
    before,
    sources.map((s) => ({ ...s, at: exact(at + (s.at ?? 0)) }))
  );
  const added = lanes.slice(before.lanes.length);
  return { lanes: [...lanes.slice(0, index), ...added, ...before.lanes.slice(index)] };
}

export const removeLane = (mix: Mix, index: number): Mix => ({
  lanes: mix.lanes.filter((_, i) => i !== index),
});

/** Whether a lane's sound is heard as it is, wherever and however loud. */
export const isPlain = ({ start, end, seconds, times, speed, low, middle, high }: Lane) =>
  start <= 0 && end >= seconds - 1e-5 && !times && !speed && !low && !middle && !high;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** What is wrong with a mix read from a file; `null` when nothing is. */
export function mixProblem(raw: unknown): string | null {
  if (!isRecord(raw) || !Array.isArray(raw.lanes)) return "it has no lanes";
  const between = (v: unknown, low: number, high: number) =>
    typeof v === "number" && v >= low && v <= high;
  const maybe = (v: unknown, low: number, high: number) => v === undefined || between(v, low, high);
  for (const lane of raw.lanes as unknown[]) {
    if (!isRecord(lane) || typeof lane.name !== "string" || !lane.name.trim())
      return "a lane without a name";
    const { name, audio, notes } = lane;
    if (notes !== undefined) {
      const [problem] = problemsOf(notes);
      if (problem) return `${name}: ${problem}`;
    } else if (typeof audio !== "string" || !/^data:[^,]+;base64,/.test(audio))
      return `${name} has no sound`;
    const ok =
      between(lane.seconds, 0, Infinity) &&
      between(lane.at, 0, Infinity) &&
      between(lane.start, 0, Infinity) &&
      between(lane.end, 0, (lane.seconds as number) + 0.001) &&
      (lane.end as number) > (lane.start as number) &&
      between(lane.level, 0, LOUDEST) &&
      (lane.muted === undefined || typeof lane.muted === "boolean") &&
      (lane.times === undefined ||
        (Number.isInteger(lane.times) && between(lane.times, 1, MOST_TIMES))) &&
      maybe(lane.side, -1, 1) &&
      maybe(lane.speed, ...SPEEDS) &&
      [lane.low, lane.middle, lane.high].every((v) => maybe(v, -TONE, TONE)) &&
      [lane.fadeIn, lane.fadeOut].every((v) => maybe(v, 0, Infinity));
    if (!ok) return `${name} can't be played as it says`;
  }
  return null;
}
