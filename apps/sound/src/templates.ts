import type { SoundAsset, SoundSequenceTrack } from "@gs2d/contracts";
import type { ToolTemplate } from "@gs2d/workspace";
import { EMPTY_MIX, type Mix } from "./model/mix";

const once = (
  id: string,
  name: string,
  durationSec: number,
  tracks: SoundSequenceTrack[]
): SoundAsset => ({ version: 1, id, name, kind: "sequence", durationSec, tracks });

const track = (
  id: string,
  name: string,
  wave: string,
  level: number,
  events: SoundSequenceTrack["events"] = []
): SoundSequenceTrack => ({ id, name, wave, level, events });

/** Sounds to start from (read by Sound and the studio's hub). */
export const TEMPLATES: readonly (ToolTemplate & { sound: SoundAsset; mix?: Mix })[] = [
  {
    id: "effect",
    label: "Effect",
    description: "One short rising note, to bend into a jump, a coin or a hit.",
    sound: once("effect", "Effect", 0.25, [
      track("tone", "Tone", "buzz", 0.2, [
        {
          delaySec: 0,
          sweep: [
            [0, 330],
            [0.2, 660],
          ],
        },
      ]),
    ]),
  },
  {
    id: "tune",
    label: "Tune",
    description: "Four empty seconds with a melody, a harmony and a bass track.",
    sound: once("tune", "Tune", 4, [
      track("melody", "Melody", "soft", 0.16),
      track("harmony", "Harmony", "soft", 0.08),
      track("bass", "Bass", "buzz", 0.12),
    ]),
  },
  {
    id: "loop",
    label: "Loop",
    description: "Two notes that repeat for as long as the game wants.",
    sound: {
      version: 1,
      id: "loop",
      name: "Loop",
      kind: "loop",
      loopMode: "pattern",
      wave: "soft",
      level: 0.15,
      pattern: {
        periodSec: 0.5,
        tracks: [
          track("tone", "Tone", "soft", 0.15, [
            {
              delaySec: 0,
              sweep: [
                [0, 220],
                [0.2, 220],
              ],
            },
            {
              delaySec: 0.25,
              sweep: [
                [0, 277.18],
                [0.2, 277.18],
              ],
            },
          ]),
        ],
      },
    },
  },
  {
    id: "siren",
    label: "Siren",
    description: "One tone that swings between two pitches without end.",
    sound: {
      version: 1,
      id: "siren",
      name: "Siren",
      kind: "loop",
      wave: "soft",
      level: 0.1,
      loopMode: "lfo",
      lfo: { shape: "triangle", loHz: 440, hiHz: 880, periodSec: 0.5 },
    },
  },
  {
    id: "mix",
    label: "Mix",
    description: "Empty lanes, to blend recordings and sounds into one.",
    sound: once("mix", "Mix", 1, []),
    mix: EMPTY_MIX,
  },
];
