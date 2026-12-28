/**
 * The sound engine of Game Studio 2D: plays notes (`.sound.json`) and audio
 * files, in games and in the Sound tool alike. It runs in browsers, needs
 * nothing else, and knows nothing of recording or taking sounds apart.
 */
export * from "./SoundEngine";
export * from "./render";
export * from "./timing";
export * from "./waves";
export { parseSoundAsset, validateSoundAsset } from "@gs2d/contracts";
export type {
  HarmonicWaveSpec,
  SoundAsset,
  SoundLoopAsset,
  SoundSequenceAsset,
  WaveTable,
} from "@gs2d/contracts";
