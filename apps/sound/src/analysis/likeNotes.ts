import { SOUND_FEATURES } from "@gs2d/contracts";
import { mixed } from "../audio/audioFile";
import type { Rendered } from "@gs2d/sound-engine";
import type { NotesDetail } from "../model/recording";
import { BUILTIN_WAVES, harmonicsOf, loudnessOf } from "@gs2d/sound-engine";
import { tracksOf, withTracks } from "../model/sound";
import { OWN_WAVE, type Analysis } from "./analyzer";
import type { Analyst } from "./Analyst";

/** Notes made from a recording, and how they turned out. */
export interface HeardNotes extends Analysis {
  detail: NotesDetail;
  /** How much they sound like the recording, 0 to 1. */
  like: number;
}

/** The melody alone is enough when it comes this close: it is small, and easy to change. */
const ENOUGH = 0.9;

/** Every tone of the notes on one wave, as loud as before; `wave` is built in, or the recording's own. */
export function onWave(analysis: Analysis, wave: string): Analysis {
  const { asset, timbre } = analysis;
  if (!timbre) return analysis;
  const { steps, harmonics } = timbre.own;
  const known = {
    ...asset,
    customWaves: { ...asset.customWaves, [OWN_WAVE]: steps },
    ...(harmonics ? { harmonicWaves: { ...asset.harmonicWaves, [OWN_WAVE]: harmonics } } : {}),
  };
  const loudness = (name: string) => {
    const given = known.harmonicWaves?.[name];
    const table = (
      { ...BUILTIN_WAVES, ...known.customWaves } as Record<string, readonly number[] | undefined>
    )[name];
    const { real, imag } = given ?? harmonicsOf(table ?? BUILTIN_WAVES.soft);
    return loudnessOf(real, imag);
  };
  const louder = (from: string, level: number) =>
    Number(Math.min(1, (level * loudness(from)) / loudness(wave)).toFixed(4));
  // Only the own wave is still used, if any.
  const { customWaves: _, harmonicWaves: __, ...plain } = known;
  const waves =
    wave === OWN_WAVE
      ? {
          customWaves: { [OWN_WAVE]: steps },
          ...(harmonics ? { harmonicWaves: { [OWN_WAVE]: harmonics } } : {}),
        }
      : {};
  if (asset.kind === "loop" && asset.loopMode === "lfo") {
    const level = louder(asset.wave, asset.level);
    return { ...analysis, asset: { ...plain, ...waves, wave, level } as Analysis["asset"] };
  }
  const tracks = tracksOf(asset).map((track) =>
    track.kind === "noise"
      ? track
      : {
          ...track,
          wave,
          level: louder(track.wave, track.level),
          events: track.events.map(({ wave: own, ...event }) =>
            event.level === undefined
              ? event
              : { ...event, level: louder(own ?? track.wave, event.level) }
          ),
        }
  );
  return {
    ...analysis,
    asset: withTracks({ ...plain, ...waves }, tracks),
  };
}

/** Whether an engine plays all that close notes are made of. */
export const playsClose = (features: readonly string[]) =>
  SOUND_FEATURES.every((f) => features.includes(f));

/**
 * The notes that sound like a recording. Without a `detail`, the simplest
 * that come close enough; an engine that can't play close ones gets the melody.
 */
export async function notesLike(
  analyst: Analyst,
  play: (sound: Analysis["asset"]) => Promise<Rendered>,
  heard: Rendered,
  named: { id: string; name: string },
  { detail, wave }: { detail?: NotesDetail; wave?: string } = {},
  features: readonly string[] = SOUND_FEATURES
): Promise<HeardNotes> {
  const samples = mixed(heard);
  const { sampleRate } = heard;
  const measured = async (analysis: Analysis, detail: NotesDetail): Promise<HeardNotes> => {
    const made = await play(analysis.asset);
    const round = mixed(made);
    // A loop is as long as one round; the recording may hold many.
    const other = made.loops ? samples.map((_, i) => round[i % round.length]) : round;
    return { ...analysis, detail, like: await analyst.like(samples, other, sampleRate) };
  };
  const found = await analyst.notes(samples, sampleRate, named);
  const melody = wave ? onWave(found, wave) : found;
  if (detail === "melody" || !playsClose(features)) return measured(melody, "melody");
  const simple = detail ? null : await measured(melody, "melody");
  // Silence has no tones to look for.
  if (simple && (simple.like >= ENOUGH || !melody.pitchFrames.length)) return simple;
  const wanted = detail ?? "close";
  const asset = await analyst.partials(samples, sampleRate, named, wanted);
  const close = await measured({ ...melody, kind: "notes", asset }, wanted);
  return simple && simple.like >= close.like ? simple : close;
}
