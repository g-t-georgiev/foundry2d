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
}

export interface Recording {
  /** The audio file as it was opened, as a data URL. */
  audio: string;
  /** Its length in seconds. */
  seconds: number;
  /** In time order; they never overlap. */
  cuts: readonly Cut[];
}

/** The shortest cut, in seconds. */
export const SHORTEST_CUT = 0.01;

const seconds = (value: number) => Number(value.toFixed(4));
const withCuts = (recording: Recording, cuts: readonly Cut[]): Recording => ({
  ...recording,
  cuts,
});

/** Whether a cut is the whole recording, untouched. */
export const isWhole = ({ seconds }: Recording, { start, end }: Cut) =>
  start <= 0 && end >= seconds - 0.0005;

/** The recording as one sound. */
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
  const second = { ...cut, start: middle, name: freeName(cuts, cut.name) };
  return withCuts(recording, [
    ...cuts.slice(0, index),
    { ...cut, end: middle },
    second,
    ...cuts.slice(index + 1),
  ]);
}

/** Makes one cut of this one and the next. */
export function joinCuts(recording: Recording, index: number): Recording {
  const { cuts } = recording;
  if (!cuts[index + 1]) return recording;
  return withCuts(recording, [
    ...cuts.slice(0, index),
    { ...cuts[index], end: cuts[index + 1].end },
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
      cut.end <= length + 0.001;
    if (!ok) return "a cut that can't be";
    last = cut.end as number;
  }
  return null;
}
