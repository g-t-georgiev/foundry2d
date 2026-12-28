import { describe, expect, it } from "vite-plus/test";
import type { SoundAsset } from "@gs2d/contracts";
import { validateSoundAsset } from "@gs2d/contracts";
import { durationOf, endOf, harmonicsOf, BUILTIN_WAVES, loudnessOf, stretched } from "../src";

const base = { version: 1, id: "s", name: "S" } as const;
const tune: SoundAsset = {
  ...base,
  kind: "sequence",
  durationSec: 1,
  timing: { fpsBasis: 50 },
  tracks: [
    {
      id: "a",
      wave: "soft",
      level: 0.5,
      events: [
        {
          delayFrames: 25,
          sweep: [
            [0, 440],
            [0.25, 880],
          ],
          envelope: [
            [0, 1],
            [0.25, 0.5],
          ],
        },
      ],
    },
  ],
};

describe("stretched", () => {
  it("takes longer at the same pitches", () => {
    const slow = stretched(tune, 2);
    expect(durationOf(slow)).toBe(2);
    if (slow.kind !== "sequence") throw new Error("still a sequence");
    const [event] = slow.tracks[0].events;
    expect(endOf(event, 50)).toBe(1.5);
    expect(event.sweep).toEqual([
      [0, 440],
      [0.5, 880],
    ]);
    expect(event.envelope).toEqual([
      [0, 1],
      [0.5, 0.5],
    ]);
    expect(validateSoundAsset(slow).valid).toBe(true);
  });

  it("slows a siren and a pattern down, however their time is given", () => {
    const siren: SoundAsset = {
      ...base,
      kind: "loop",
      wave: "soft",
      level: 0.5,
      loopMode: "lfo",
      lfo: { shape: "sine", loHz: 200, hiHz: 400, rateHz: 4 },
    };
    expect(durationOf(stretched(siren, 2))).toBe(0.5);
    const pattern: SoundAsset = {
      ...base,
      kind: "loop",
      wave: "soft",
      level: 0.5,
      loopMode: "pattern",
      pattern: { framesPerCycle: 30, tracks: tune.kind === "sequence" ? tune.tracks : [] },
    };
    expect(durationOf(stretched(pattern, 3))).toBe(1.5);
    expect(validateSoundAsset(stretched(pattern, 3)).valid).toBe(true);
  });

  it("leaves a sound at its own rate as it is", () => {
    expect(stretched(tune, 1)).toBe(tune);
  });
});

it("knows how loud each wave is", () => {
  for (const wave of Object.values(BUILTIN_WAVES)) {
    const { real, imag } = harmonicsOf(wave);
    expect(loudnessOf(real, imag)).toBeGreaterThan(0.4);
    expect(loudnessOf(real, imag)).toBeLessThanOrEqual(1);
  }
});
