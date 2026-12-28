import {
  assetPlace,
  SOUND_FORMATS,
  soundFormats,
  soundPath,
  soundProblems,
  type GameManifest,
  type SoundAsset,
  type SoundFormat,
} from "@gs2d/contracts";
import { dataUrlToBytes } from "@gs2d/core";
import { finished, formatOf } from "./audio/audioFile";
import type { Rendered } from "@gs2d/sound-engine";
import { encodeWav } from "./audio/wav";
import { tableOf } from "@gs2d/sound-engine";
import { cutId } from "./io/soundFile";
import { soundText } from "./io/soundJson";
import type { Mix } from "./model/mix";
import { isUntouched, type Cut, type Recording } from "./model/recording";
import { forGame, safeId, tracksOf, withTracks } from "./model/sound";
import type { SoundWork } from "./model/SoundProject";

/** The files the tool can write. */
export const FORMATS = ["json", "wav", "ogg", "mp3"] as const;
export type Format = (typeof FORMATS)[number];

export const FORMAT_NAMES: Readonly<Record<SoundFormat, string>> = {
  json: ".sound.json",
  wav: ".wav",
  ogg: ".ogg",
  mp3: ".mp3",
};
const MIMES: Readonly<Record<SoundFormat, string>> = {
  json: "application/json",
  wav: "audio/wav",
  ogg: "audio/ogg",
  mp3: "audio/mpeg",
};

export interface ExportFile {
  name: string;
  mime: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** What only the browser can do; tests bring their own. */
export interface Maker {
  /** The samples of notes. */
  render(sound: SoundAsset): Promise<Rendered>;
  /** The samples of a recording. */
  heard(recording: Recording): Promise<Rendered>;
  /** The samples of a mix. */
  mix(mix: Mix): Promise<Rendered>;
  /** The notes that sound like these samples, as far as an engine with these features plays them. */
  notes(
    heard: Rendered,
    name: { id: string; name: string },
    how?: Pick<Recording, "detail" | "wave">,
    features?: readonly string[]
  ): Promise<SoundAsset>;
  ogg(sound: Rendered): Promise<Uint8Array<ArrayBuffer>>;
  canOgg(): Promise<boolean>;
  mp3(sound: Rendered): Promise<Uint8Array<ArrayBuffer>>;
}

/** Longer parts, in seconds, would be tens of thousands of notes. */
export const LONGEST_NOTES = 60;

const chosenCuts = ({ cuts }: Recording) => cuts.filter((c) => c.on);
/** Whether a cut's file is the opened file itself, byte for byte. */
const asItCame = (recording: Recording, cut: Cut, format: SoundFormat) =>
  isUntouched(recording, cut) && formatOf(recording) === format;

/**
 * Notes made from a recording without what an engine can't play: harmonics
 * become steps, and swells go. The editor's own notes are never changed so.
 */
export function playable(sound: SoundAsset, features: readonly string[]): SoundAsset {
  let made = sound;
  if (!features.includes("harmonicWaves") && made.harmonicWaves) {
    const { harmonicWaves, ...rest } = made;
    const tables = Object.fromEntries(
      Object.entries(harmonicWaves).map(([name, wave]) => [name, tableOf(wave)])
    );
    made = { ...rest, customWaves: { ...tables, ...rest.customWaves } };
  }
  if (!features.includes("envelope")) {
    const tracks = tracksOf(made);
    if (tracks.length) {
      made = withTracks(
        made,
        tracks.map((t) => ({ ...t, events: t.events.map(({ envelope: _, ...e }) => e) }))
      );
    }
  }
  return made;
}

/** What a game's engine plays beyond the plain notes. */
export function featuresOf(manifest: GameManifest): readonly string[] {
  const use = manifest.contracts.sound;
  return typeof use === "object" ? (use.features ?? []) : [];
}

/** The files of a sound, or of every chosen cut of a recording. */
export async function exportFiles(
  { sound, recording, mix }: SoundWork,
  format: SoundFormat | ((cut: Cut) => SoundFormat),
  maker: Maker,
  manifest?: GameManifest,
  progress: (done: number, all: number, name: string) => void = () => {}
): Promise<ExportFile[]> {
  const audio = async (id: string, kind: SoundFormat, sound: Rendered): Promise<ExportFile> => ({
    name: `${id}${FORMAT_NAMES[kind]}`,
    mime: MIMES[kind],
    bytes:
      kind === "ogg" || kind === "mp3"
        ? await maker[kind](sound)
        : encodeWav(sound.channels, sound.sampleRate),
  });
  const notes = (asset: SoundAsset): ExportFile => ({
    name: `${asset.id}.sound.json`,
    mime: MIMES.json,
    bytes: new TextEncoder().encode(soundText(asset)),
  });

  /** Notes that sound like these samples, as far as the game's engine plays them. */
  const notesOf = async (heard: Rendered, id: string, name: string, how?: Recording) => {
    if (heard.channels[0].length > LONGEST_NOTES * heard.sampleRate)
      throw new Error(`${name} is longer than a minute, too long for notes: export it as audio.`);
    const features = manifest && featuresOf(manifest);
    const made = await maker.notes(heard, { id, name }, how, features);
    const ready = forGame(features ? playable(made, features) : made);
    if (!ready) throw new Error(`No notes could be heard in ${name}.`);
    const problems = manifest ? soundProblems(manifest, ready) : [];
    if (problems.length) throw new Error(`${name}: ${problems.join(" ")}`);
    return notes(ready);
  };

  if (mix) {
    if (!mix.lanes.some((l) => !l.muted)) throw new Error("There is nothing to hear in it yet.");
    const heard = await maker.mix(mix);
    const kind = typeof format === "string" ? format : "wav";
    const id = safeId(sound.id);
    return [kind === "json" ? await notesOf(heard, id, sound.name) : await audio(id, kind, heard)];
  }
  if (!recording) {
    const ready = forGame(sound);
    if (!ready) throw new Error("There are no notes yet.");
    const kind = typeof format === "string" ? format : "wav";
    return [
      kind === "json" ? notes(ready) : await audio(ready.id, kind, await maker.render(ready)),
    ];
  }

  const cuts = chosenCuts(recording);
  if (!cuts.length) throw new Error("No part of the recording is ticked.");
  const files: ExportFile[] = [];
  for (const cut of cuts) {
    const id = cutId(cut.name);
    progress(files.length, cuts.length, cut.name);
    const twin = cuts.find((c) => c !== cut && cutId(c.name).toLowerCase() === id.toLowerCase());
    if (twin) throw new Error(`${cut.name} and ${twin.name} would both be the file ${id}.`);
    const kind = typeof format === "string" ? format : format(cut);
    if (asItCame(recording, cut, kind)) {
      const bytes = dataUrlToBytes(recording.audio).bytes as Uint8Array<ArrayBuffer>;
      files.push({ name: `${id}${FORMAT_NAMES[kind]}`, mime: MIMES[kind], bytes });
      continue;
    }
    const heard = finished(await maker.heard(recording), recording, cut);
    if (kind !== "json") {
      files.push(await audio(id, kind, heard));
      continue;
    }
    files.push(await notesOf(heard, id, cut.name, recording));
  }
  return files;
}

/**
 * Which file this game gets: the one asked for, or the first the game reads
 * that can hold the sound. A recording stays audio if the game reads any.
 * Without `canOgg`, the next one is taken. Throws with the reason when there is none.
 */
export function formatFor(
  manifest: GameManifest,
  { sound, output, recording, mix }: SoundWork,
  cut?: Cut,
  canOgg = true
): SoundFormat {
  const { game } = manifest;
  const reads = soundFormats(manifest);
  const read = reads.map((f) => FORMAT_NAMES[f]).join(", ");
  const wanted = SOUND_FORMATS.filter(
    (f) =>
      (output === "game" || output === f) &&
      (f !== "ogg" || canOgg || (recording && cut && asItCame(recording, cut, f)))
  );
  const able = reads.filter((f) => wanted.includes(f));
  if (!able.length) {
    throw new Error(
      `${game} reads its sounds from ${read}, as contracts.sound.formats in its gs2d.json says, not from ${wanted.map((f) => FORMAT_NAMES[f]).join(" or ")}.`
    );
  }
  if (recording && cut) {
    const audio = able.filter((f) => f !== "json");
    return audio.find((f) => asItCame(recording, cut, f)) ?? audio[0] ?? "json";
  }
  // A mix stays audio, too, if the game reads any.
  if (mix) return able.find((f) => f !== "json") ?? "json";
  const problems = soundProblems(manifest, forGame(sound) ?? sound);
  const fits = able.find((f) => f !== "json" || !problems.length);
  if (!fits) throw new Error(problems.join(" "));
  return fits;
}

/** The game's files of a sound, where its gs2d.json places them; none when it takes none from here. */
export async function gameFiles(
  manifest: GameManifest,
  work: SoundWork,
  maker: Maker
): Promise<{ path: string; data: Uint8Array }[]> {
  if (!assetPlace(manifest, "sound")?.tools.includes("sound")) return [];
  const { recording, sound, set } = work;
  if (set !== undefined && soundPath(manifest, "a", "json", set) === null) {
    throw new Error(
      `It belongs to the set ${set}, and ${manifest.game}'s gs2d.json doesn't say where its sets go (assets.sound.sets).`
    );
  }
  const canOgg = await maker.canOgg();
  if (!recording) {
    const format = formatFor(manifest, work, undefined, canOgg);
    const [{ bytes }] = await exportFiles(work, format, maker, manifest);
    return [{ path: soundPath(manifest, safeId(sound.id), format, set)!, data: bytes }];
  }
  const cuts = chosenCuts(recording);
  const formats = cuts.map((cut) => formatFor(manifest, work, cut, canOgg));
  const files = await exportFiles(work, (cut) => formats[cuts.indexOf(cut)], maker, manifest);
  return files.map(({ bytes }, i) => ({
    path: soundPath(manifest, cutId(cuts[i].name), formats[i], set)!,
    data: bytes,
  }));
}
