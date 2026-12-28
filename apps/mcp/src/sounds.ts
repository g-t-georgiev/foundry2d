import { Buffer } from "node:buffer";
import type { RgbaImage } from "@gs2d/atlas";
import type {
  GameManifest,
  SoundAsset,
  SoundLoopAsset,
  SoundSequenceEvent,
  SoundSequenceTrack,
} from "@gs2d/contracts";
import * as z from "zod";
import { BUILTIN_WAVES } from "@gs2d/sound-engine";
import { gameFiles, type Maker } from "../../sound/src/export";
import {
  fromGameSound,
  fromSoundFile,
  SOUND_EXTENSION,
  SoundFormatError,
  toSoundFile,
} from "../../sound/src/io/soundFile";
import { soundText } from "../../sound/src/io/soundJson";
import { laneEnd, mixSeconds } from "../../sound/src/model/mix";
import {
  addNotes,
  addTrack,
  basisOf,
  changeNotes,
  changeTrack,
  convert,
  durationOf,
  forGame,
  kindOf,
  lengthOf,
  lfoPeriod,
  loudness,
  nameOf,
  pitch,
  problemsOf,
  removeNotes,
  semitoneOf,
  setCustomWave,
  setDuration,
  setLength,
  setStart,
  setTrackLevel,
  SHORTEST,
  startOf,
  tracksOf,
  transpose,
  usedWaves,
  withTracks,
} from "../../sound/src/model/sound";
import type { SoundWork } from "../../sound/src/model/SoundProject";
import { colourOf, pitchRange, sirenLine } from "../../sound/src/ui/picture";
import { Refusal } from "./folder";
import { blank, box, rgba } from "./picture";

/** Sounds as an agent reads and writes them: notes as lines of text, changes as steps. */

/** The work files of Sound, and the notes games read. */
export const SOUNDS = [SOUND_EXTENSION, ".json"] as const;
/** Audio is only listed: nobody here can hear it. */
export const AUDIO = [".wav", ".ogg", ".mp3"] as const;

const isWork = (path: string) => path.toLowerCase().endsWith(SOUND_EXTENSION);

export function readSound(path: string, bytes: Buffer): SoundWork {
  const content = bytes.toString("utf8");
  try {
    return isWork(path) ? fromSoundFile(JSON.parse(content)) : fromGameSound(content);
  } catch (error) {
    if (error instanceof SoundFormatError || error instanceof SyntaxError)
      throw new Refusal(`"${path}" isn't a sound: ${error.message}`);
    throw error;
  }
}

/** A sound as the text of a file. */
export function soundFile(path: string, work: SoundWork): string {
  if (isWork(path)) return JSON.stringify(toSoundFile(work));
  const ready = forGame(work.sound);
  if (!ready) throw new Refusal("A game's sound needs at least one note.");
  return soundText(ready);
}

const number = (value: number, digits = 3) => String(Number(value.toFixed(digits)));
const pitchText = (hz: number) =>
  `${nameOf(semitoneOf(hz)).replace("♯", "#")} (${number(hz, 1)} Hz)`;

function noteText(event: SoundSequenceEvent, basis: number): string {
  const { sweep, envelope, level, wave, releaseSec } = event;
  const steady = sweep.every(([, hz]) => hz === sweep[0][1]);
  const tune = steady
    ? pitchText(sweep[0][1])
    : sweep.map(([at, hz]) => `${pitchText(hz)} at ${number(at)}`).join(" to ");
  return [
    `starts ${number(startOf(event, basis))}, lasts ${number(lengthOf(event))}: ${tune}`,
    level === undefined ? "" : `level ${number(level)}`,
    wave ? `wave ${wave}` : "",
    releaseSec === undefined ? "" : `fade ${number(releaseSec)}`,
    envelope
      ? `swell ${envelope.map(([at, v]) => `${number(v)} at ${number(at)}`).join(", ")}`
      : "",
  ]
    .filter(Boolean)
    .join("; ");
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** What an agent is told of a sound, or of one track of it. */
export function describeSound(
  path: string,
  { sound, recording, mix, set }: SoundWork,
  only?: number
) {
  const where = set === undefined ? "" : `, of the set ${set}`;
  if (recording) {
    const { cuts, seconds, noise, loudness: loud } = recording;
    return [
      `${path}: a recording of ${number(seconds)} s with ${plural(cuts.length, "sound")} cut out of it${where}. It is worked on in Sound, by the user.`,
      ...cuts.map(
        (c) => `  ${c.name}: ${number(c.start)} to ${number(c.end)} s${c.on ? "" : ", left out"}`
      ),
      ...(noise ? ["Its noise is taken out."] : []),
      ...(loud
        ? [`Its loudness is ${loud === "even" ? "evened out" : "as high as it goes"}.`]
        : []),
    ].join("\n");
  }
  if (mix) {
    return [
      `${path}: a mix of ${plural(mix.lanes.length, "sound")}, ${number(mixSeconds(mix))} s${where}. It is worked on in Sound, by the user.`,
      ...mix.lanes.map(
        (l) =>
          `  ${l.name}: ${number(l.at)} to ${number(laneEnd(l))} s, level ${number(l.level)}${l.muted ? ", left out" : ""}`
      ),
    ].join("\n");
  }
  const kind = kindOf(sound);
  const own = Object.keys({ ...sound.customWaves, ...sound.harmonicWaves });
  const does = {
    once: `plays once, ${number(durationOf(sound))} s`,
    loop: `repeats every ${number(durationOf(sound))} s`,
    siren: "a siren",
  }[kind];
  const lines = [
    `${path}: "${sound.name}" (id ${sound.id})${where}, ${does}. Times in seconds, levels from 0 to 1.`,
  ];
  if (own.length) lines.push(`Waves of its own: ${own.join(", ")}.`);
  if (kind === "siren") {
    const { lfo, wave, level } = sound as SoundLoopAsset;
    lines.push(
      `Swings (${lfo!.shape}) between ${number(lfo!.loHz)} and ${number(lfo!.hiHz)} Hz, once every ${number(lfoPeriod(sound as SoundLoopAsset))} s; wave ${wave}, level ${number(level)}.`
    );
  }
  const basis = basisOf(sound);
  if (only !== undefined) trackAt(sound, only);
  tracksOf(sound).forEach((track, i) => {
    if (only !== undefined && only !== i + 1) return;
    const { wave, level, name, id, events, noise } = track;
    const plays =
      track.kind === "noise"
        ? `noise${noise?.centerHz ? ` around ${number(noise.centerHz)} Hz` : ""}`
        : `wave ${wave}`;
    lines.push(
      `Track ${i + 1} "${name ?? id}": ${plays}, level ${number(level)}, ${plural(events.length, "note")}`
    );
    lines.push(...events.map((event, n) => `  ${n + 1}. ${noteText(event, basis)}`));
  });
  return lines.join("\n");
}

const PLOT = { width: 960, height: 320 };

/** The notes over time and pitch, each track in its colour, louder notes thicker. */
export function soundPicture(sound: SoundAsset): { image: RgbaImage; caption: string } {
  const { width, height } = PLOT;
  const image = blank(width, height);
  box(image, 0, 0, width, height, [18, 18, 22, 255]);
  const { low, high } = pitchRange(sound);
  const siren = kindOf(sound) === "siren";
  const until = siren ? lfoPeriod(sound as SoundLoopAsset) * 3 : durationOf(sound);
  const x = (at: number) => (at / until) * width;
  const y = (hz: number) => height - ((Math.log2(hz) - low) / (high - low)) * height;
  const step = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60].find((s) => until / s <= 20) ?? 60;
  for (let at = step; at < until; at += step) box(image, x(at), 0, 1, height, [44, 44, 52, 255]);
  // The C of every octave.
  for (let octave = 0; octave < 11; octave++) {
    box(image, 0, y(16.3516 * 2 ** octave), width, 1, [70, 70, 84, 255]);
  }
  const line = (
    points: readonly (readonly [number, number])[],
    from: number,
    thick: number,
    colour: string
  ) => {
    const ink = rgba(colour);
    points.slice(1).forEach(([at, hz], i) => {
      const [x0, y0] = [x(from + points[i][0]), y(points[i][1])];
      const [x1, y1] = [x(from + at), y(hz)];
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
      for (let s = 0; s <= steps; s++) {
        const part = s / steps;
        const top = y0 + (y1 - y0) * part - thick / 2;
        box(image, x0 + (x1 - x0) * part, top, 2, thick, ink);
      }
    });
  };
  const thickness = (level: number) => 2 + 8 * Math.sqrt(Math.min(1, level));
  if (siren) {
    const { level } = sound as SoundLoopAsset;
    line(sirenLine(sound as SoundLoopAsset, until), 0, thickness(level), colourOf(0));
  }
  const basis = basisOf(sound);
  tracksOf(sound).forEach((track, t) => {
    for (const event of track.events) {
      line(event.sweep, startOf(event, basis), thickness(event.level ?? track.level), colourOf(t));
    }
  });
  return {
    image,
    caption: `${number(until)} s from left to right, a line every ${step} s; from ${number(2 ** low, 0)} Hz at the bottom to ${number(2 ** high, 0)} Hz at the top, a line at each C.`,
  };
}

// ------------------------------------------------------------------ changing

const NOTE = /^([A-G])([#♯b♭]?)(-?\d)$/;
const SEMITONES: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Hertz, from hertz or a note's name. */
function hertz(value: number | string): number {
  if (typeof value === "number") return pitch(value);
  const [, letter, sign, octave] = NOTE.exec(value)!;
  const by = sign === "" ? 0 : sign === "#" || sign === "♯" ? 1 : -1;
  const semitone = SEMITONES[letter] + by + 12 * (Number(octave) + 1);
  return pitch(440 * 2 ** ((semitone - 69) / 12));
}

const time = z.number().min(0).max(600);
const level = z.number().min(0).max(1);
const onePitch = z.union([z.number().min(20).max(20_000), z.string().regex(NOTE)]);
const points = <T extends z.ZodType>(value: T) => z.array(z.tuple([time, value])).min(2);
const noteParts = z.strictObject({
  start: time.optional(),
  length: z.number().min(SHORTEST).max(600).optional(),
  pitch: z
    .union([onePitch, points(onePitch)])
    .optional()
    .describe('In Hz or by name, "C#5"; or a bend: [seconds from its start, pitch] points'),
  level: level.nullable().optional().describe("null: the track's"),
  wave: z.string().nullable().optional().describe("null: the track's"),
  fade: time.optional().describe("Seconds its end takes to go silent"),
  swell: points(level).nullable().optional().describe("[seconds from its start, 0 to 1] points"),
});
type NoteParts = z.infer<typeof noteParts>;
const trackNumber = z.number().int().min(1).describe("From 1");
const wave = z.string().min(1);

export const soundChange = z.discriminatedUnion("do", [
  z.strictObject({
    do: z.literal("sound"),
    name: z.string().min(1).optional(),
    id: z
      .string()
      .regex(/^[A-Za-z0-9_-]+$/)
      .optional()
      .describe("Names its files in the game"),
    kind: z.enum(["once", "loop", "siren"]).optional(),
    length: z.number().min(SHORTEST).max(600).optional().describe("Of a loop: one round"),
  }),
  z.strictObject({
    do: z.literal("track"),
    track: trackNumber.optional().describe("Without it, a new track"),
    name: z.string().min(1).optional(),
    wave: wave.optional().describe("soft, buzz, rasp, pulse or one of its own"),
    level: level.optional().describe("0.1 to 0.2 is usual"),
    noise: z
      .strictObject({
        hz: z.number().min(20).max(20_000),
        narrow: z.number().positive().optional(),
      })
      .nullable()
      .optional()
      .describe("Noise around a pitch instead of tones; null: tones"),
  }),
  z.strictObject({ do: z.literal("remove_track"), track: trackNumber }),
  z.strictObject({
    do: z.literal("add_notes"),
    track: trackNumber,
    notes: z.array(noteParts).min(1).describe("Each needs start, length and pitch"),
  }),
  z.strictObject({
    do: z.literal("change_notes"),
    track: trackNumber,
    notes: z.array(z.number().int().min(1)).min(1).optional().describe("Numbers; all without it"),
    to: noteParts.optional(),
    semitones: z.number().min(-120).max(120).optional().describe("Moves the pitch"),
    later: z.number().min(-600).max(600).optional().describe("Moves them in time"),
  }),
  z.strictObject({
    do: z.literal("remove_notes"),
    track: trackNumber,
    notes: z.array(z.number().int().min(1)).min(1).optional().describe("Numbers; all without it"),
  }),
  z.strictObject({
    do: z.literal("wave"),
    name: z.string().regex(/^[A-Za-z0-9_-]+$/),
    steps: z.array(z.number().int().min(0).max(15)).min(2).max(256).describe("Usually 32"),
  }),
  z.strictObject({
    do: z.literal("siren"),
    low: z.number().min(20).max(20_000).optional(),
    high: z.number().min(20).max(20_000).optional(),
    shape: z.enum(["triangle", "sine", "sawtooth_up", "sawtooth_down", "square"]).optional(),
    wave: wave.optional(),
    level: level.optional(),
  }),
]);
export type SoundChange = z.infer<typeof soundChange>;

function trackAt(sound: SoundAsset, track: number): SoundSequenceTrack {
  const tracks = tracksOf(sound);
  const found = tracks[track - 1];
  if (!found) throw new Refusal(`There is no track ${track}; there are ${tracks.length}.`);
  return found;
}

function notesOf(sound: SoundAsset, track: number, notes: number[] | undefined) {
  const { events } = trackAt(sound, track);
  const missing = notes?.find((n) => !events[n - 1]);
  if (missing) {
    throw new Refusal(`Track ${track} has no note ${missing}; it has ${events.length}.`);
  }
  return (notes ?? events.map((_, i) => i + 1)).map((n) => ({ track: track - 1, note: n - 1 }));
}

function rising(what: string, list: readonly (readonly [number, unknown])[]): void {
  if (list[0][0] !== 0 || list.some(([at], i) => i > 0 && at <= list[i - 1][0])) {
    throw new Refusal(
      `The points of a ${what} start at 0 seconds, and each is later than the last.`
    );
  }
}

function without(event: SoundSequenceEvent, part: "level" | "wave" | "envelope") {
  const next = { ...event };
  delete next[part];
  return next;
}

function withParts(event: SoundSequenceEvent, to: NoteParts, basis: number): SoundSequenceEvent {
  let next = event;
  if (to.pitch !== undefined) {
    if (Array.isArray(to.pitch)) {
      rising("bend", to.pitch);
      next = { ...next, sweep: to.pitch.map(([at, p]) => [at, hertz(p)]) };
    } else {
      const hz = hertz(to.pitch);
      next = {
        ...next,
        sweep: [
          [0, hz],
          [lengthOf(next), hz],
        ],
      };
    }
  }
  if (to.length !== undefined) next = setLength(next, to.length);
  if (to.start !== undefined) next = setStart(next, to.start, basis);
  if (to.level === null) next = without(next, "level");
  else if (to.level !== undefined) next = { ...next, level: loudness(to.level) };
  if (to.wave === null) next = without(next, "wave");
  else if (to.wave !== undefined) next = { ...next, wave: to.wave };
  if (to.fade !== undefined) next = { ...next, releaseSec: to.fade };
  if (to.swell === null) next = without(next, "envelope");
  else if (to.swell !== undefined) {
    rising("swell", to.swell);
    next = { ...next, envelope: to.swell };
  }
  return next;
}

function changed(sound: SoundAsset, change: SoundChange): SoundAsset {
  const basis = basisOf(sound);
  switch (change.do) {
    case "sound": {
      let next = change.kind ? convert(sound, change.kind) : sound;
      if (change.length !== undefined) next = setDuration(next, change.length);
      return { ...next, name: change.name ?? next.name, id: change.id ?? next.id };
    }
    case "track": {
      if (kindOf(sound) === "siren") throw new Refusal("A siren has no tracks; use siren.");
      const { do: _do, track, name, wave: plays, level: loud, noise } = change;
      if (track !== undefined) trackAt(sound, track);
      let next = track === undefined ? addTrack(sound) : sound;
      const index = (track ?? tracksOf(next).length) - 1;
      if (loud !== undefined) next = setTrackLevel(next, index, loud);
      return changeTrack(next, index, ({ kind, noise: was, ...rest }) => ({
        ...rest,
        ...(name === undefined ? {} : { name }),
        ...(plays === undefined ? {} : { wave: plays }),
        ...(noise
          ? {
              kind: "noise" as const,
              noise: { centerHz: noise.hz, ...(noise.narrow ? { q: noise.narrow } : {}) },
            }
          : noise === null
            ? {}
            : { ...(kind ? { kind } : {}), ...(was ? { noise: was } : {}) }),
      }));
    }
    case "remove_track":
      trackAt(sound, change.track);
      return withTracks(
        sound,
        tracksOf(sound).filter((_track, i) => i !== change.track - 1)
      );
    case "add_notes": {
      trackAt(sound, change.track);
      const notes = change.notes.map((parts) => {
        if (parts.start === undefined || parts.pitch === undefined)
          throw new Refusal("A new note needs a start and a pitch.");
        if (parts.length === undefined && !Array.isArray(parts.pitch))
          throw new Refusal("A new note needs a length.");
        const empty: SoundSequenceEvent = { delaySec: 0, sweep: [[0, 440]] };
        return { track: change.track - 1, event: withParts(empty, parts, basis) };
      });
      return addNotes(sound, notes).sound;
    }
    case "change_notes": {
      const { track, to = {}, semitones = 0, later = 0 } = change;
      return changeNotes(sound, notesOf(sound, track, change.notes), (event) => {
        let next = withParts(event, to, basis);
        if (semitones) next = transpose(next, 2 ** (semitones / 12));
        if (later) next = setStart(next, startOf(next, basis) + later, basis);
        return next;
      });
    }
    case "remove_notes":
      return removeNotes(sound, notesOf(sound, change.track, change.notes));
    case "wave":
      if (change.name in BUILTIN_WAVES)
        throw new Refusal(`"${change.name}" is a wave every engine has; use another name.`);
      return setCustomWave(sound, change.name, change.steps);
    case "siren": {
      const next = convert(sound, "siren") as SoundLoopAsset;
      const { low = next.lfo!.loHz, high = next.lfo!.hiHz } = change;
      if (low > high) throw new Refusal("A siren's low pitch is above its high one.");
      return {
        ...next,
        wave: change.wave ?? next.wave,
        level: change.level ?? next.level,
        lfo: { ...next.lfo!, loHz: low, hiHz: high, shape: change.shape ?? next.lfo!.shape },
      };
    }
  }
}

/** The work with the changes made, all or none. */
export function changeSound(work: SoundWork, changes: readonly SoundChange[]): SoundWork {
  if (work.recording) throw new Refusal("It is a recording, which the user works on in Sound.");
  if (work.mix) throw new Refusal("It is a mix, which the user works on in Sound.");
  const sound = changes.reduce(changed, work.sound);
  const waves = { ...BUILTIN_WAVES, ...sound.customWaves, ...sound.harmonicWaves };
  const missing = [...usedWaves(sound)].find((name) => !Object.hasOwn(waves, name));
  if (missing !== undefined) {
    throw new Refusal(
      `There is no wave "${missing}"; there are ${Object.keys(waves).join(", ")}. Add it with wave.`
    );
  }
  const [problem] = problemsOf(sound);
  if (problem) throw new Refusal(`The sound would be wrong: ${problem}`);
  return { ...work, sound };
}

/** A sound without notes. */
export const newSound = (id: string, set?: string): SoundWork => ({
  sound: {
    version: 1,
    id,
    name: id,
    kind: "sequence",
    durationSec: SHORTEST,
    tracks: [{ id: "track-1", name: "Track 1", wave: "soft", level: 0.15, events: [] }],
  },
  output: "game",
  ...(set === undefined ? {} : { set }),
});

const inStudio = () =>
  Promise.reject(
    new Refusal(
      "The game reads it as audio, which only the studio can make: open it there (studio_open) and send it (studio_do), or have the user save it in Sound."
    )
  );
/** Audio is made by the studio's own web view, not here. */
const MAKER: Maker = {
  render: inStudio,
  heard: inStudio,
  notes: inStudio,
  ogg: inStudio,
  mp3: inStudio,
  mix: inStudio,
  canOgg: () => Promise.resolve(true),
};

/** The game's files of a sound, as far as they can be made without the studio. */
export async function soundGameFiles(manifest: GameManifest, work: SoundWork) {
  try {
    const files = await gameFiles(manifest, work, MAKER);
    if (!files.length) throw new Refusal(`${manifest.game} takes no sounds from the studio.`);
    return files.map(({ path, data }) => ({ path, data: Buffer.from(data) }));
  } catch (error) {
    throw error instanceof Refusal ? error : new Refusal((error as Error).message);
  }
}
