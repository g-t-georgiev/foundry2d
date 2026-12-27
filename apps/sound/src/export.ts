import {
  assetPlace,
  soundFormats,
  soundPath,
  soundProblems,
  type GameManifest,
  type SoundAsset,
} from "@gs2d/contracts";
import { encodeWav } from "./audio/wav";
import type { Rendered } from "./audio/render";
import { soundText } from "./io/soundJson";
import { forGame, safeId } from "./model/sound";
import type { SoundWork } from "./model/SoundProject";

/** The files the tool can write. */
export const FORMATS = ["json", "wav"] as const;
export type Format = (typeof FORMATS)[number];

export const FORMAT_NAMES: Readonly<Record<string, string>> = {
  json: ".sound.json",
  wav: ".wav",
  ogg: ".ogg",
  mp3: ".mp3",
};

export interface ExportFile {
  name: string;
  mime: string;
  bytes: Uint8Array<ArrayBuffer>;
}

/** Makes the samples of a sound (the browser does; tests bring their own). */
export type Renderer = (sound: SoundAsset) => Promise<Rendered>;

/** One file of the sound. */
export async function exportFile(
  sound: SoundAsset,
  format: Format,
  render: Renderer
): Promise<ExportFile> {
  const ready = forGame(sound);
  if (!ready) throw new Error("There are no notes yet.");
  if (format === "json") {
    const bytes = new TextEncoder().encode(soundText(ready));
    return { name: `${ready.id}.sound.json`, mime: "application/json", bytes };
  }
  const { samples, sampleRate } = await render(ready);
  return { name: `${ready.id}.wav`, mime: "audio/wav", bytes: encodeWav(samples, sampleRate) };
}

/**
 * Which file this game gets: the one asked for, or the first the game reads
 * that can hold the sound. Throws with the reason when there is none.
 */
export function formatFor(manifest: GameManifest, { sound, output }: SoundWork): Format {
  const { game } = manifest;
  const reads = soundFormats(manifest);
  const read = reads.map((f) => FORMAT_NAMES[f]).join(", ");
  const wanted = FORMATS.filter((f) => output === "game" || output === f);
  const able = reads.flatMap((f) => wanted.filter((w) => w === f));
  if (!able.length) {
    throw new Error(
      `${game} reads its sounds from ${read}, as contracts.sound.formats in its gs2d.json says, not from ${wanted.map((f) => FORMAT_NAMES[f]).join(" or ")}.`
    );
  }
  const problems = soundProblems(manifest, forGame(sound) ?? sound);
  const fits = able.find((f) => f !== "json" || !problems.length);
  if (!fits) throw new Error(problems.join(" "));
  return fits;
}

/** The game's files of a sound, where its gs2d.json places them; none when it takes none from here. */
export async function gameFiles(
  manifest: GameManifest,
  work: SoundWork,
  render: Renderer
): Promise<{ path: string; data: Uint8Array }[]> {
  if (!assetPlace(manifest, "sound")?.tools.includes("sound")) return [];
  const format = formatFor(manifest, work);
  const { bytes } = await exportFile(work.sound, format, render);
  return [{ path: soundPath(manifest, safeId(work.sound.id), format)!, data: bytes }];
}
