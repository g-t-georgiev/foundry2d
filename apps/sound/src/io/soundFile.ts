import { isSetName, type SoundAsset } from "@gs2d/contracts";
import { isAssetRef, loadDataUrl, storeDataUrl, type AssetStore } from "@gs2d/core";
import { mixProblem, type Lane, type Mix } from "../model/mix";
import { recordingProblem, type Recording } from "../model/recording";
import { problemsOf, safeId } from "../model/sound";
import { OUTPUTS, type SoundOutput, type SoundWork } from "../model/SoundProject";

export const SOUND_FORMAT = "gs2d.sound";
/**
 * The newest version. A file gets the oldest that can say what is in it, so
 * that older studios open it, or say that they can't.
 */
export const SOUND_VERSION = 4;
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
  /** The sound set it belongs to; the game's own without one. */
  set?: string;
  /** The sound contract's `SoundAsset`; its tracks may still be empty. */
  sound?: SoundAsset;
  /** Version 2: a recording and its cuts, instead of notes. Version 3: its `band` or `detail`. */
  recording?: Recording;
  /** Version 4: sounds in lanes, heard together; or a recording's `wave`. */
  mix?: Mix;
}

/** A sound's name as a file name. */
export const idOf = (name: string) => safeId(name.toLowerCase());

/** A cut's file name: its name as it is where that can be one, so that a game's own names stay. */
export const cutId = (name: string) => (safeId(name) === name ? name : idOf(name));

/** What stands in for a recording's notes. */
const noNotes = (name: string): SoundAsset => ({
  version: 1,
  id: idOf(name),
  name,
  kind: "sequence",
  durationSec: 1,
  tracks: [],
});

export const recordingWork = (
  recording: Recording,
  name: string,
  output: SoundOutput = "game"
): SoundWork => ({ sound: noNotes(name), output, recording });

export const mixWork = (mix: Mix, name: string, output: SoundOutput = "game"): SoundWork => ({
  sound: noNotes(name),
  output,
  mix,
});

export const toSoundFile = ({ sound, output, recording, mix, set }: SoundWork): SoundFile => ({
  format: SOUND_FORMAT,
  version:
    mix || recording?.wave ? 4 : recording ? (recording.band || recording.detail ? 3 : 2) : 1,
  name: sound.name,
  output,
  ...(set === undefined ? {} : { set }),
  ...(mix ? { mix } : recording ? { recording } : { sound }),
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
  const set = typeof json.set === "string" && isSetName(json.set) ? { set: json.set } : {};
  const name = typeof json.name === "string" && json.name.trim() ? json.name : null;
  if (json.mix !== undefined) {
    const problem = mixProblem(json.mix);
    if (problem) throw new SoundFormatError(`The mix can't be read: ${problem}.`);
    return { ...mixWork(json.mix as Mix, name ?? "Mix", output), ...set };
  }
  if (json.recording === undefined) return { sound: checked(json.sound), output, ...set };
  const problem = recordingProblem(json.recording);
  if (problem) throw new SoundFormatError(`The recording can't be read: ${problem}.`);
  return { ...recordingWork(json.recording as Recording, name ?? "Recording", output), ...set };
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

/**
 * Library and recovery copies keep audio in the studio's shared store, so
 * that autosaving doesn't write all of it each time.
 */
export class StoredAudio {
  /** Where the audio of the last work is. */
  private refs = new Map<string, string>();

  constructor(private readonly assets: AssetStore) {}

  readonly toStored = async (json: unknown): Promise<unknown> => {
    const file = json as SoundFile;
    const refs = new Map<string, string>();
    const stored = await withAudio(file, async (audio) => {
      let ref = this.refs.get(audio) ?? refs.get(audio);
      // Asked for again after every change, and the audio stays the same; the store may have been tidied.
      if (!ref || !(await this.assets.has(hashOf(ref))))
        ref = await storeDataUrl(audio, this.assets);
      refs.set(audio, ref);
      return ref;
    });
    this.refs = refs;
    return stored;
  };

  readonly fromStored = (json: unknown): Promise<unknown> =>
    withAudio(json as SoundFile, async (ref) => {
      if (!isAssetRef(ref)) return ref;
      const audio = await loadDataUrl(ref, this.assets);
      if (audio === null)
        throw new SoundFormatError("The recording is missing from the studio's storage.");
      this.refs.set(audio, ref);
      return audio;
    });
}

/** The file with something else in the place of each of its audio. */
async function withAudio(
  file: SoundFile,
  change: (audio: string) => Promise<string>
): Promise<SoundFile> {
  const { recording, mix } = file ?? {};
  if (typeof recording?.audio === "string")
    return { ...file, recording: { ...recording, audio: await change(recording.audio) } };
  if (!Array.isArray(mix?.lanes)) return file;
  const lanes: Lane[] = [];
  for (const lane of mix.lanes as readonly Lane[])
    lanes.push(lane?.audio === undefined ? lane : { ...lane, audio: await change(lane.audio) });
  return { ...file, mix: { ...mix, lanes } };
}

const hashOf = (ref: string) => ref.slice(ref.indexOf(":") + 1);
