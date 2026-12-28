import {
  isSoundAsset,
  validateSoundAsset,
  type SoundAsset,
  type SoundLoopAsset,
  type SoundSequenceAsset,
  type SoundSequenceEvent,
  type SoundSequenceTrack,
  type SoundSweep,
  type WaveRef,
} from "@gs2d/contracts";
import {
  basisOf,
  durationOf,
  endOf,
  lengthOf,
  lfoPeriod,
  patternPeriod,
  startOf,
  tracksOf,
} from "@gs2d/sound-engine";

export { basisOf, durationOf, endOf, lengthOf, lfoPeriod, patternPeriod, startOf, tracksOf };

/*
 * Reading and changing a sound. A sound is the contract's `SoundAsset`,
 * never changed in place: every function gives a new one. While it is
 * worked on, a track may be empty, which the contract doesn't allow in a
 * game (`forGame` leaves such tracks out).
 */

/** A note by its place: the track's index, and its own in the track. */
export interface NoteRef {
  track: number;
  note: number;
}

export type SoundKind = "once" | "loop" | "siren";

const round = (value: number, digits: number) => Number(value.toFixed(digits));
const seconds = (value: number) => Math.max(0, round(value, 4));
const LOWEST = 20;
const HIGHEST = 20_000;
export const pitch = (hz: number) => round(Math.min(HIGHEST, Math.max(LOWEST, hz)), 2);
export const loudness = (level: number) => round(Math.min(1, Math.max(0, level)), 4);
/** The shortest note, in seconds. */
export const SHORTEST = 0.01;

// ------------------------------------------------------------------ reading

export const kindOf = (sound: SoundAsset): SoundKind =>
  sound.kind === "sequence" ? "once" : sound.loopMode === "lfo" ? "siren" : "loop";

export const noteAt = (sound: SoundAsset, { track, note }: NoteRef) =>
  tracksOf(sound)[track]?.events[note];

const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

/** The semitone nearest to a pitch (69 is the A at 440 Hz), and its name. */
export const semitoneOf = (hz: number) => Math.round(69 + 12 * Math.log2(hz / 440));
export const hzOf = (semitone: number) => pitch(440 * 2 ** ((semitone - 69) / 12));
export const nameOf = (semitone: number) =>
  `${NAMES[((semitone % 12) + 12) % 12]}${Math.floor(semitone / 12) - 1}`;

// ------------------------------------------------------------------ changing

export function withTracks(sound: SoundAsset, tracks: readonly SoundSequenceTrack[]): SoundAsset {
  if (sound.kind === "sequence") return lasting({ ...sound, tracks });
  return sound.pattern ? { ...sound, pattern: { ...sound.pattern, tracks } } : sound;
}

/** Long enough for every note. */
function lasting(sound: SoundSequenceAsset): SoundSequenceAsset {
  const basis = basisOf(sound);
  const end = Math.max(0, ...sound.tracks.flatMap((t) => t.events.map((e) => endOf(e, basis))));
  return end > sound.durationSec + 1e-6 ? withDuration(sound, end) : sound;
}

function withDuration(sound: SoundSequenceAsset, length: number): SoundSequenceAsset {
  const durationSec = Math.max(SHORTEST, seconds(length));
  const { timing } = sound;
  // The same length in frames follows, when the sound says it.
  return timing?.durationFrames === undefined
    ? { ...sound, durationSec }
    : {
        ...sound,
        durationSec,
        timing: { ...timing, durationFrames: Math.round(durationSec * timing.fpsBasis) },
      };
}

/** Sets the length, or a loop's time per round; never shorter than a sequence's notes. */
export function setDuration(sound: SoundAsset, length: number): SoundAsset {
  if (sound.kind === "sequence") return lasting(withDuration(sound, length));
  const periodSec = Math.max(SHORTEST, seconds(length));
  // A loop that says its time in frames alone goes on doing so.
  const cycle = sound.lfo ?? sound.pattern;
  const frames =
    cycle?.framesPerCycle !== undefined &&
    cycle.periodSec === undefined &&
    sound.lfo?.rateHz === undefined
      ? { framesPerCycle: Math.max(1, round(length * basisOf(sound), 3)) }
      : null;
  if (sound.loopMode === "lfo") {
    const { rateHz: _rate, framesPerCycle: _frames, ...lfo } = sound.lfo!;
    return { ...sound, lfo: { ...lfo, ...(frames ?? { periodSec }) } };
  }
  const { framesPerCycle: _frames, ...pattern } = sound.pattern!;
  return { ...sound, pattern: { ...pattern, ...(frames ?? { periodSec }) } };
}

// ------------------------------------------------------------------ frames

/** How many frames a second the sound follows a game's; `null` when it keeps its own time. */
export const framesOf = ({ timing }: SoundAsset): number | null =>
  timing && timing.lockToFps !== false ? timing.fpsBasis : null;

const exactly = (value: number) => round(value, 5);

/** The sound with every time in seconds, at any frame rate. */
function inSeconds(sound: SoundAsset): SoundAsset {
  const basis = basisOf(sound);
  const tracks = tracksOf(sound).map((track) => ({
    ...track,
    events: track.events.map(({ delayFrames: _, ...event }, i) => ({
      ...event,
      delaySec: exactly(startOf(track.events[i], basis)),
    })),
  }));
  const { timing: _, ...plain } = sound;
  if (plain.kind === "sequence") return { ...plain, tracks };
  if (plain.loopMode === "lfo") {
    const { rateHz: _r, framesPerCycle: _f, ...lfo } = plain.lfo!;
    return { ...plain, lfo: { ...lfo, periodSec: exactly(lfoPeriod(sound as SoundLoopAsset)) } };
  }
  const periodSec = exactly(patternPeriod(sound as SoundLoopAsset));
  return { ...plain, pattern: { periodSec, tracks } };
}

/** Lets the sound follow a game's frames, or keep its own time (`null`); it sounds the same. */
export function setFrames(sound: SoundAsset, fps: number | null): SoundAsset {
  const plain = inSeconds(sound);
  if (fps === null) return plain;
  const durationFrames =
    plain.kind === "sequence" ? { durationFrames: Math.round(plain.durationSec * fps) } : {};
  return { ...plain, timing: { fpsBasis: fps, ...durationFrames, lockToFps: true } };
}

/**
 * Moves every start and end to a whole frame. Starts and loops are then
 * written as frames alone: two numbers for one time can only disagree.
 */
export function toWholeFrames(sound: SoundAsset): SoundAsset {
  const fps = framesOf(sound);
  if (fps === null) return sound;
  const plain = inSeconds(sound);
  const whole = (time: number, least = 1) => Math.max(least, Math.round(time * fps));
  const { timing } = sound;
  if (plain.kind === "loop" && plain.loopMode === "lfo") {
    const { periodSec, ...lfo } = plain.lfo!;
    return { ...plain, timing, lfo: { ...lfo, framesPerCycle: whole(periodSec!) } };
  }
  const tracks = tracksOf(plain).map((track) => ({
    ...track,
    events: track.events.map(({ delaySec = 0, ...event }) => {
      const length = exactly(whole(lengthOf(event)) / fps);
      const { sweep, ...rest } = setLength(event, length);
      return {
        delayFrames: whole(delaySec, 0),
        ...rest,
        sweep: sweep.map((p, i) => (i && i === sweep.length - 1 ? ([length, p[1]] as const) : p)),
      };
    }),
  }));
  if (plain.kind === "loop") {
    return {
      ...plain,
      timing,
      pattern: { framesPerCycle: whole(plain.pattern!.periodSec!), tracks },
    };
  }
  const ends = tracks.flatMap((t) => t.events.map((e) => whole(e.delayFrames / fps + lengthOf(e))));
  const durationFrames = Math.max(whole(plain.durationSec), ...ends);
  return {
    ...plain,
    durationSec: exactly(durationFrames / fps),
    timing: { ...timing!, durationFrames },
    tracks,
  };
}

export function changeTrack(
  sound: SoundAsset,
  index: number,
  change: (track: SoundSequenceTrack) => SoundSequenceTrack
): SoundAsset {
  return withTracks(
    sound,
    tracksOf(sound).map((track, i) => (i === index ? change(track) : track))
  );
}

/** Changes some notes, each by the same function. */
export function changeNotes(
  sound: SoundAsset,
  notes: readonly NoteRef[],
  change: (event: SoundSequenceEvent, track: SoundSequenceTrack) => SoundSequenceEvent
): SoundAsset {
  const wanted = new Set(notes.map(({ track, note }) => `${track}:${note}`));
  return withTracks(
    sound,
    tracksOf(sound).map((track, t) => ({
      ...track,
      events: track.events.map((event, n) =>
        wanted.has(`${t}:${n}`) ? change(event, track) : event
      ),
    }))
  );
}

/** The track's loudness; notes with their own follow in step. */
export function setTrackLevel(sound: SoundAsset, index: number, level: number): SoundAsset {
  return changeTrack(sound, index, (track) => {
    const by = track.level > 0 ? level / track.level : 1;
    return {
      ...track,
      level: loudness(level),
      events: track.events.map((e) =>
        e.level === undefined ? e : { ...e, level: loudness(e.level * by) }
      ),
    };
  });
}

/** Starts a note at another time, in the unit it was given in. */
export function setStart(
  event: SoundSequenceEvent,
  start: number,
  basis: number
): SoundSequenceEvent {
  const at = seconds(start);
  return event.delaySec === undefined && event.delayFrames !== undefined
    ? { ...event, delayFrames: round(at * basis, 3) }
    : { ...event, delaySec: at };
}

const stretch = (points: SoundSweep, by: number): SoundSweep =>
  points.map(([at, value]) => [seconds(at * by), value]);

/** Makes a note longer or shorter, its bends and loudness with it. */
export function setLength(event: SoundSequenceEvent, length: number): SoundSequenceEvent {
  const to = Math.max(SHORTEST, seconds(length));
  const { sweep, envelope } = event;
  const now = lengthOf(event);
  // A single pitch has no length yet.
  if (now <= 0) return { ...event, sweep: [sweep[0], [to, sweep[0][1]]] };
  const next: [number, number][] = stretch(sweep, to / now).map(([at, hz]) => [at, hz]);
  next[next.length - 1][0] = to;
  return {
    ...event,
    sweep: next,
    ...(envelope ? { envelope: stretch(envelope, to / now) } : {}),
  };
}

/** Moves a note's pitch, bends included; 2 is an octave up. */
export const transpose = (event: SoundSequenceEvent, by: number): SoundSequenceEvent => ({
  ...event,
  sweep: event.sweep.map(([at, hz]) => [at, pitch(hz * by)]),
});

/** Evens out a note's bends, by ear: each point goes a little towards its neighbours. */
export function smooth(event: SoundSequenceEvent): SoundSequenceEvent {
  const { sweep } = event;
  const at = (i: number) => Math.log2(sweep[i][1]);
  return {
    ...event,
    sweep: sweep.map((point, i) =>
      i && i < sweep.length - 1
        ? [point[0], pitch(2 ** ((at(i - 1) + 2 * at(i) + at(i + 1)) / 4))]
        : point
    ),
  };
}

/** Sets one point of a note's bend; between its neighbours, the first one at the start. */
export function setBend(
  event: SoundSequenceEvent,
  point: number,
  at: number,
  hz: number
): SoundSequenceEvent {
  const { sweep } = event;
  const before = sweep[point - 1]?.[0];
  const after = sweep[point + 1]?.[0];
  let time = 0;
  if (before !== undefined) {
    time = Math.max(before + 0.001, at);
    if (after !== undefined) time = Math.min(after - 0.001, time);
  }
  return {
    ...event,
    sweep: sweep.map((p, i) => (i === point ? [seconds(time), pitch(hz)] : p)),
  };
}

/** Adds a point to a note's bend, and says which it is. */
export function addBend(
  event: SoundSequenceEvent,
  at: number,
  hz: number
): { event: SoundSequenceEvent; point: number } {
  const found = event.sweep.findIndex(([time]) => time > at);
  const point = Math.max(1, found < 0 ? event.sweep.length : found);
  const sweep = [...event.sweep];
  sweep.splice(point, 0, [seconds(at), pitch(hz)]);
  return { event: { ...event, sweep }, point };
}

/** Takes a point out of a bend; the first and the last stay. */
export function removeBend(event: SoundSequenceEvent, point: number): SoundSequenceEvent {
  if (point <= 0 || point >= event.sweep.length - 1) return event;
  return { ...event, sweep: event.sweep.filter((_, i) => i !== point) };
}

/** The pitch of a note at a time after its start. */
export function pitchAt({ sweep }: SoundSequenceEvent, at: number): number {
  const next = sweep.findIndex(([time]) => time >= at);
  if (next < 0) return sweep[sweep.length - 1][1];
  if (next === 0) return sweep[0][1];
  const [t0, h0] = sweep[next - 1];
  const [t1, h1] = sweep[next];
  return t1 === t0 ? h1 : h0 + ((at - t0) / (t1 - t0)) * (h1 - h0);
}

/** Adds notes to their tracks in time order, and says where they went. */
export function addNotes(
  sound: SoundAsset,
  notes: readonly { track: number; event: SoundSequenceEvent }[]
): { sound: SoundAsset; added: NoteRef[] } {
  const basis = basisOf(sound);
  const fresh = new Set(notes.map(({ event }) => event));
  const tracks = tracksOf(sound).map((track, t) => {
    const events = [...track.events];
    for (const { track: to, event } of notes) {
      if (to !== t) continue;
      const after = events.findIndex((e) => startOf(e, basis) > startOf(event, basis));
      events.splice(after < 0 ? events.length : after, 0, event);
    }
    return { ...track, events };
  });
  const added = tracks.flatMap((track, t) =>
    track.events.flatMap((event, note) => (fresh.has(event) ? [{ track: t, note }] : []))
  );
  return { sound: withTracks(sound, tracks), added };
}

export function removeNotes(sound: SoundAsset, notes: readonly NoteRef[]): SoundAsset {
  const gone = new Set(notes.map(({ track, note }) => `${track}:${note}`));
  return withTracks(
    sound,
    tracksOf(sound).map((track, t) => ({
      ...track,
      events: track.events.filter((_, n) => !gone.has(`${t}:${n}`)),
    }))
  );
}

export function addTrack(sound: SoundAsset): SoundAsset {
  const tracks = tracksOf(sound);
  const ids = new Set(tracks.map((t) => t.id));
  let number = tracks.length + 1;
  while (ids.has(`track-${number}`)) number++;
  const track = { id: `track-${number}`, name: `Track ${number}`, level: 0.15 };
  return withTracks(sound, [...tracks, { ...track, wave: "soft", events: [] }]);
}

/** Removes a track; the last one stays. */
export const removeTrack = (sound: SoundAsset, index: number): SoundAsset =>
  tracksOf(sound).length < 2
    ? sound
    : withTracks(
        sound,
        tracksOf(sound).filter((_, i) => i !== index)
      );

/** One track as a sound of its own, at the same times. */
export function onlyTrack(sound: SoundAsset, index: number): SoundAsset {
  const track = tracksOf(sound)[index];
  const name = `${sound.name} ${track.name ?? track.id}`;
  return { ...withTracks(sound, [track]), name, id: safeId(name.toLowerCase()) };
}

/** What a sound says besides its notes, in either kind. */
function common(sound: SoundAsset) {
  const { version, id, name, customWaves, harmonicWaves, timing } = sound;
  return {
    version,
    id,
    name,
    ...(customWaves ? { customWaves } : {}),
    ...(harmonicWaves ? { harmonicWaves } : {}),
    ...(timing ? { timing: { ...timing } } : {}),
  };
}

/** Another kind of the same sound; a siren has no notes, so it takes the first track's wave only. */
export function convert(sound: SoundAsset, to: SoundKind): SoundAsset {
  if (kindOf(sound) === to) return sound;
  const base = common(sound);
  const duration = durationOf(sound);
  const first = tracksOf(sound)[0];
  const wave = first?.wave ?? (sound.kind === "loop" ? sound.wave : "soft");
  const level = first?.level ?? (sound.kind === "loop" ? sound.level : 0.15);
  if (to === "siren") {
    const hz = first?.events[0]?.sweep.map((p) => p[1]) ?? [440];
    const lfo = {
      shape: "triangle" as const,
      loHz: Math.min(...hz),
      hiHz: Math.max(...hz, Math.min(...hz) * 1.5),
      periodSec: seconds(Math.min(duration, 0.5)),
    };
    delete base.timing?.durationFrames;
    return { ...base, kind: "loop", loopMode: "lfo", wave, level, lfo };
  }
  const tracks: readonly SoundSequenceTrack[] = first
    ? tracksOf(sound)
    : [
        {
          id: "track-1",
          name: "Track 1",
          wave,
          level,
          events: [note(0, duration, (sound as SoundLoopAsset).lfo?.loHz ?? 440)],
        },
      ];
  if (to === "once") return lasting({ ...base, kind: "sequence", durationSec: duration, tracks });
  delete base.timing?.durationFrames;
  return {
    ...base,
    kind: "loop",
    loopMode: "pattern",
    wave,
    level,
    pattern: { periodSec: duration, tracks },
  };
}

/** A plain note. */
export const note = (start: number, length: number, from: number, to = from) => ({
  delaySec: seconds(start),
  sweep: [
    [0, pitch(from)],
    [Math.max(SHORTEST, seconds(length)), pitch(to)],
  ] as [number, number][],
});

// ------------------------------------------------------------------ waves

/** The waves the sound uses. */
export function usedWaves(sound: SoundAsset): Set<WaveRef> {
  const used = new Set<WaveRef>();
  if (kindOf(sound) === "siren") used.add((sound as SoundLoopAsset).wave);
  for (const track of tracksOf(sound)) {
    used.add(track.wave);
    for (const { wave } of track.events) if (wave) used.add(wave);
  }
  return used;
}

/** Gives a wave of the sound's own new steps, or adds it. */
export const setCustomWave = (
  sound: SoundAsset,
  name: string,
  steps: readonly number[]
): SoundAsset => ({ ...sound, customWaves: { ...sound.customWaves, [name]: steps } });

// ------------------------------------------------------------------ the contract

/** A file name without characters file systems or engines trip over. */
export const safeId = (id: string): string =>
  id
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "sound";

/**
 * The sound as a game gets it: without empty tracks and unused waves, its
 * parts in the contract's order. `null` when it has no notes.
 */
export function forGame(sound: SoundAsset): SoundAsset | null {
  const used = usedWaves(sound);
  const only = <T>(waves: Record<string, T> | undefined) => {
    const kept = Object.entries(waves ?? {}).filter(([name]) => used.has(name));
    return kept.length ? Object.fromEntries(kept) : undefined;
  };
  const tracks = tracksOf(sound).filter((t) => t.events.length);
  if (!tracks.length && kindOf(sound) !== "siren") return null;
  const { version, id, name, kind, timing } = sound;
  const parts =
    sound.kind === "sequence"
      ? { durationSec: sound.durationSec, scalable: sound.scalable }
      : {
          // A pattern's own wave and level are its first track's.
          wave: sound.loopMode === "lfo" ? sound.wave : tracks[0].wave,
          level: sound.loopMode === "lfo" ? sound.level : tracks[0].level,
          loopMode: sound.loopMode,
        };
  const ordered = {
    version,
    id: safeId(id),
    name,
    kind,
    ...parts,
    timing,
    customWaves: only(sound.customWaves),
    harmonicWaves: only(sound.harmonicWaves),
    ...(sound.kind === "sequence"
      ? { tracks }
      : sound.loopMode === "lfo"
        ? { lfo: sound.lfo }
        : { pattern: { ...sound.pattern, tracks } }),
  };
  return JSON.parse(JSON.stringify(ordered)) as SoundAsset;
}

/** What is wrong with a sound that is being worked on: the contract's words, empty tracks allowed. */
export function problemsOf(raw: unknown): string[] {
  if (isSoundAsset(raw)) return [];
  const filled = structuredClone(raw) as {
    tracks?: { events?: unknown }[];
    pattern?: { tracks?: { events?: unknown }[] };
  } | null;
  const lists = [filled?.tracks, filled?.pattern?.tracks];
  for (const track of lists.flatMap((l) => (Array.isArray(l) ? l : []))) {
    if (Array.isArray(track?.events) && !track.events.length)
      track.events = [{ sweep: [[0, 440]] }];
  }
  return validateSoundAsset(filled).errors;
}
