import type {
  SoundAsset,
  SoundLoopAsset,
  SoundSequenceEvent,
  SoundSequenceTrack,
  SoundSweep,
} from "@gs2d/contracts";

/* When the notes of a sound are heard. */

export const tracksOf = (sound: SoundAsset): readonly SoundSequenceTrack[] =>
  sound.kind === "sequence" ? sound.tracks : (sound.pattern?.tracks ?? []);

export const basisOf = (sound: SoundAsset): number => sound.timing?.fpsBasis ?? 60;

export const startOf = (event: SoundSequenceEvent, basis: number): number =>
  event.delaySec ?? (event.delayFrames ?? 0) / basis;
export const lengthOf = ({ sweep }: SoundSequenceEvent): number => sweep[sweep.length - 1][0];
export const endOf = (event: SoundSequenceEvent, basis: number): number =>
  startOf(event, basis) + lengthOf(event);

export function lfoPeriod(sound: SoundLoopAsset): number {
  const { rateHz, periodSec, framesPerCycle } = sound.lfo ?? {};
  if (rateHz) return 1 / rateHz;
  return periodSec ?? (framesPerCycle ? framesPerCycle / basisOf(sound) : 1);
}

export function patternPeriod(sound: SoundLoopAsset): number {
  const { periodSec, framesPerCycle } = sound.pattern ?? {};
  return periodSec ?? (framesPerCycle ? framesPerCycle / basisOf(sound) : 1);
}

/** How long the sound is, or a loop's one round. */
export function durationOf(sound: SoundAsset): number {
  if (sound.kind === "sequence") return sound.durationSec;
  return sound.loopMode === "lfo" ? lfoPeriod(sound) : patternPeriod(sound);
}

/** The sound taking so many times as long, at the same pitches. */
export function stretched(sound: SoundAsset, by: number): SoundAsset {
  if (by === 1) return sound;
  const basis = basisOf(sound);
  const longer = (points: SoundSweep): SoundSweep => points.map(([at, v]) => [at * by, v]);
  const tracks = tracksOf(sound).map((track) => ({
    ...track,
    events: track.events.map(({ delayFrames: _, ...event }, i) => ({
      ...event,
      delaySec: startOf(track.events[i], basis) * by,
      sweep: longer(event.sweep),
      ...(event.envelope ? { envelope: longer(event.envelope) } : {}),
      releaseSec: (event.releaseSec ?? 0.01) * by,
    })),
  }));
  if (sound.kind === "sequence") return { ...sound, durationSec: sound.durationSec * by, tracks };
  if (sound.loopMode === "lfo") {
    const { rateHz: _, framesPerCycle: __, ...lfo } = sound.lfo!;
    return { ...sound, lfo: { ...lfo, periodSec: lfoPeriod(sound) * by } };
  }
  return { ...sound, pattern: { periodSec: patternPeriod(sound) * by, tracks } };
}
