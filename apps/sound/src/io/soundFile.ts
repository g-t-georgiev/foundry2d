import type { SoundAsset } from "@gs2d/contracts";
import { problemsOf } from "../model/sound";
import { OUTPUTS, type SoundOutput, type SoundWork } from "../model/SoundProject";

export const SOUND_FORMAT = "gs2d.sound";
export const SOUND_VERSION = 1;
/** Branded work-file extension; the content is JSON. */
export const SOUND_EXTENSION = ".gs2dsound";
export const SOUND_MIME = "application/vnd.gs2d.sound+json";

/** A sound can't be read; the message is safe to show. */
export class SoundFormatError extends Error {}

export interface SoundFile {
  format: typeof SOUND_FORMAT;
  version: number;
  name: string;
  /** What a game gets. */
  output: SoundOutput;
  /** The sound contract's `SoundAsset`; its tracks may still be empty. */
  sound: SoundAsset;
}

export const toSoundFile = ({ sound, output }: SoundWork): SoundFile => ({
  format: SOUND_FORMAT,
  version: SOUND_VERSION,
  name: sound.name,
  output,
  sound,
});

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

function checked(raw: unknown): SoundAsset {
  const problems = problemsOf(raw);
  if (problems.length) throw new SoundFormatError(`The sound can't be read: ${problems[0]}`);
  return raw as SoundAsset;
}

/** Reads a work file, checking it. */
export function fromSoundFile(json: unknown): SoundWork {
  if (!isRecord(json) || json.format !== SOUND_FORMAT) {
    throw new SoundFormatError("Not a Game Studio 2D sound.");
  }
  if (!Number.isInteger(json.version) || (json.version as number) > SOUND_VERSION) {
    throw new SoundFormatError(`Unsupported sound version: ${String(json.version)}`);
  }
  const output = OUTPUTS.find((o) => o === json.output) ?? "game";
  return { sound: checked(json.sound), output };
}

/** Reads a game's `.sound.json`, to work on it. */
export function fromGameSound(text: string): SoundWork {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new SoundFormatError("The file is not valid JSON.");
  }
  return { sound: checked(json), output: "game" };
}
