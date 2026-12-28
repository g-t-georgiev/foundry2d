import { describe, expect, it } from "vite-plus/test";
import { OWN_WAVE, type Analysis } from "../src/analysis/analyzer";
import { onWave } from "../src/analysis/likeNotes";
import { recordingWork, toSoundFile } from "../src/io/soundFile";
import { recordingProblem, whole } from "../src/model/recording";
import { tracksOf } from "../src/model/sound";

const WAV = "data:audio/wav;base64,AAAA";

describe("the wave of a melody", () => {
  const asset = {
    version: 1,
    id: "s",
    name: "S",
    kind: "sequence",
    durationSec: 1,
    tracks: [
      {
        id: "a",
        wave: "pulse",
        level: 0.2,
        events: [
          {
            sweep: [
              [0, 440],
              [1, 440],
            ],
            level: 0.1,
          },
        ],
      },
      {
        id: "n",
        kind: "noise",
        wave: "soft",
        level: 0.2,
        events: [
          {
            sweep: [
              [0, 900],
              [1, 900],
            ],
          },
        ],
      },
    ],
  };
  const analysis = {
    kind: "notes",
    pitchFrames: [],
    asset,
    timbre: {
      harmonics: [1, 0.5],
      best: "pulse",
      like: { soft: 0.5, buzz: 0.6, rasp: 0.7, pulse: 0.9 },
      own: { steps: [0, 15], harmonics: { real: [0, 0, 0], imag: [0, 1, 0.5] } },
    },
  } as unknown as Analysis;

  it("changes on every tone, as loud as before", () => {
    const [tone, noise] = tracksOf(onWave(analysis, "soft").asset);
    expect(tone.wave).toBe("soft");
    // A soft wave is louder than a pulse at the same level: 0.692 to 0.633.
    expect(tone.level).toBeCloseTo(0.183, 3);
    expect(tone.events[0].level! / tone.level).toBeCloseTo(0.5, 2);
    expect(noise).toEqual(asset.tracks[1]);
  });

  it("can be the recording's own", () => {
    const { asset: made } = onWave(analysis, OWN_WAVE);
    expect(tracksOf(made)[0].wave).toBe(OWN_WAVE);
    expect(made.harmonicWaves?.[OWN_WAVE]).toBeDefined();
    expect(onWave(analysis, "buzz").asset.customWaves).toBeUndefined();
  });

  it("is kept with the recording, in a newer file", () => {
    const recording = { ...whole(WAV, 1, "r"), wave: "buzz" };
    expect(recordingProblem(recording)).toBeNull();
    expect(recordingProblem({ ...recording, wave: "loud" })).not.toBeNull();
    expect(toSoundFile(recordingWork(recording, "r")).version).toBe(4);
  });
});
