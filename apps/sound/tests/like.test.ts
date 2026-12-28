import { soundMistakes, validateSoundAsset, type SoundSequenceAsset } from "@gs2d/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { segmentAudioBuffer } from "../src/analysis/analyzer";
import { Mixture, takeApart, together, type Part } from "../src/analysis/apart";
import { withinBand } from "../src/analysis/clean";
import { closeness } from "../src/analysis/closeness";
import { partialsOf } from "../src/analysis/partials";
import { withParts } from "../src/audio/audioFile";
import { recordingProblem, whole, withSounds } from "../src/model/recording";
import {
  durationOf,
  framesOf,
  onlyTrack,
  setFrames,
  smooth,
  toWholeFrames,
  tracksOf,
} from "../src/model/sound";
import { toSoundFile } from "../src/io/soundFile";

// These listen to seconds of sound: on a slow computer, longer than the usual 5 s.
vi.setConfig({ testTimeout: 60_000 });

const RATE = 48_000;
type Samples = Float32Array<ArrayBuffer>;

/** A note with five harmonics that dies away. */
const note = (hz: number, seconds: number, loud = 0.25): Samples =>
  Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    let v = 0;
    for (let h = 1; h <= 5; h++) v += Math.sin((2 * Math.PI * hz * h * i) / RATE) / h;
    return v * loud * Math.min(1, i / 200) * Math.exp((-4 * i) / RATE);
  });

function noise(seconds: number, fall = 0): Samples {
  let seed = 7;
  return Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return ((seed / 0xffffffff) * 2 - 1) * 0.3 * Math.exp((-fall * i) / RATE);
  });
}

/** A siren that swings between two pitches. */
function siren(seconds: number): Samples {
  let phase = 0;
  return Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    phase += (2 * Math.PI * (500 + 150 * Math.sin((2 * Math.PI * i) / RATE / 0.5))) / RATE;
    return 0.15 * (Math.sin(phase) + Math.sin(2 * phase) / 2);
  });
}

function mix(seconds: number, ...sounds: [Samples, number][]): Samples {
  const made = new Float32Array(Math.round(seconds * RATE));
  for (const [samples, at] of sounds) {
    const start = Math.round(at * RATE);
    samples.forEach((v, i) => start + i < made.length && (made[start + i] += v));
  }
  return made;
}

const levelAt = (samples: Samples, hz: number) => {
  let [re, im] = [0, 0];
  samples.forEach((v, i) => {
    re += v * Math.cos((2 * Math.PI * hz * i) / RATE);
    im += v * Math.sin((2 * Math.PI * hz * i) / RATE);
  });
  return (2 * Math.hypot(re, im)) / samples.length;
};

describe("how alike two sounds are", () => {
  it("goes by what is heard, not by the samples", () => {
    const one = note(440, 0.4);
    expect(closeness(one, one, RATE)).toBeCloseTo(1, 3);
    expect(
      closeness(
        one,
        one.map((v) => -v),
        RATE
      )
    ).toBeCloseTo(1, 3);
    expect(closeness(one, note(700, 0.4), RATE)).toBeLessThan(0.5);
    expect(closeness(one, new Float32Array(one.length), RATE)).toBe(0);
  });
});

describe("close notes", () => {
  const heard = mix(0.6, [note(440, 0.5), 0.05], [note(1100, 0.3), 0.2], [noise(0.2, 15), 0.3]);

  it("have every tone, and noise for the rest, and pass the contract", () => {
    const made = partialsOf(heard, RATE, { id: "x", name: "X" });
    expect(validateSoundAsset(made).errors).toEqual([]);
    expect(soundMistakes(made)).toEqual([]);
    const pitches = made.tracks[0].events.flatMap((e) => e.sweep.map(([, hz]) => hz));
    for (const hz of [440, 880, 1320, 1100, 2200])
      expect(
        pitches.some((p) => Math.abs(p / hz - 1) < 0.03),
        `${hz} Hz`
      ).toBe(true);
    expect(made.tracks.some((t) => t.kind === "noise")).toBe(true);
  });

  it("are more when they come closer", () => {
    const size = (detail: "close" | "closest") =>
      JSON.stringify(partialsOf(heard, RATE, { id: "x", name: "X" }, detail)).length;
    expect(size("closest")).toBeGreaterThan(size("close"));
  });
});

describe("finding sounds", () => {
  const found = (samples: Samples) =>
    together(
      samples,
      RATE,
      segmentAudioBuffer(samples, RATE, {}).map((s) => ({ start: s.startSec, end: s.endSec }))
    );
  const tune = mix(
    2,
    [note(440, 0.12), 0.2],
    [note(554, 0.12), 0.45],
    [note(659, 0.12), 0.7],
    [note(880, 0.2), 1],
    [note(659, 0.3), 1.4]
  );

  it("keeps the notes of a tune together, over its rests", () => {
    const [only, ...others] = found(tune);
    expect(others).toEqual([]);
    expect(only.start).toBeCloseTo(0.2, 1);
    expect(only.end).toBeCloseTo(1.7, 1);
  });

  it("tells the same sound again, and another one, apart", () => {
    const again = note(600, 0.2);
    expect(found(mix(1.6, [again, 0.2], [again, 0.6], [again, 1]))).toHaveLength(3);
    expect(found(mix(1.2, [again, 0.2], [noise(0.2), 0.6]))).toHaveLength(2);
  });
});

describe("taking apart", () => {
  const like = (part: Part, samples: Samples, at: number, seconds: number) =>
    closeness(mix(seconds, [part.samples, part.at]), mix(seconds, [samples, at]), RATE);

  it("tells a siren from what is heard over it", () => {
    const effect = note(1760, 0.4, 0.3);
    const parts = takeApart(mix(5, [siren(5), 0], [effect, 1.3], [effect, 3.1]), RATE);
    expect(parts[0].kind).toBe("loop");
    // Whole rounds of half a second, so that it can go on and on.
    expect(((parts[0].samples.length / RATE) % 0.5) - 0.25).not.toBeCloseTo(0, 1);
    for (const at of [1.3, 3.1]) {
      const best = Math.max(...parts.slice(1).map((p) => like(p, effect, at, 5)));
      expect(best).toBeGreaterThan(0.75);
    }
    expect(levelAt(parts[0].samples, 1760)).toBeLessThan(0.01);
  });

  it("tells two sounds apart that overlap", () => {
    const low = note(300, 0.8);
    /** A whistle that rises. */
    const whistle = Float32Array.from({ length: 0.5 * RATE }, (_, i) => {
      const t = i / RATE;
      return 0.2 * Math.sin(2 * Math.PI * (1700 * t + 1500 * t * t)) * Math.min(1, t * 100);
    });
    const both = mix(1.6, [low, 0.2], [whistle, 0.5]);
    const parts = takeApart(both, RATE);
    for (const [sound, at] of [
      [low, 0.2],
      [whistle, 0.5],
    ] as const)
      expect(Math.max(...parts.map((p) => like(p, sound, at, 1.6)))).toBeGreaterThan(0.75);
  });

  it("tells them apart even with the same voice", () => {
    const [low, high] = [note(300, 0.8), note(1870, 0.5)];
    const parts = takeApart(mix(1.6, [low, 0.2], [high, 0.5]), RATE);
    expect(Math.max(...parts.map((p) => like(p, high, 0.5, 1.6)))).toBeGreaterThan(0.9);
    expect(Math.max(...parts.map((p) => like(p, low, 0.2, 1.6)))).toBeGreaterThan(0.9);
  });

  it("leaves a single sound alone", () => {
    expect(takeApart(mix(1, [note(440, 0.6), 0.2]), RATE)).toHaveLength(1);
  });

  it("adds the sounds after the recording, each with a cut", () => {
    const raw = { channels: [note(440, 0.5)], sampleRate: RATE, loops: false };
    const { audio, seconds, spans } = withParts(raw, [{ samples: note(880, 0.2) }]);
    const next = withSounds(whole("data:audio/wav;base64,AA==", 0.5, "take"), 0, audio, seconds, [
      { ...spans[0], name: "take" },
    ]);
    expect(recordingProblem(next)).toBeNull();
    expect(next.cuts.map((c) => [c.name, c.on])).toEqual([
      ["take", false],
      ["take 2", true],
    ]);
    expect(next.cuts[1].start).toBeCloseTo(0.8);
  });
});

describe("low and high cut", () => {
  it("take out what is outside, and leave the rest", () => {
    const tone = (hz: number) =>
      Float32Array.from({ length: RATE }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / RATE));
    const made = withinBand(mix(1, [tone(60), 0], [tone(1000), 0], [tone(9000), 0]), RATE, {
      low: 300,
      high: 3000,
    });
    expect(levelAt(made, 1000)).toBeCloseTo(0.5, 1);
    expect(levelAt(made, 60)).toBeLessThan(0.005);
    expect(levelAt(made, 9000)).toBeLessThan(0.01);
  });

  it("make a file older studios say they can't read", () => {
    const plain = whole("data:audio/wav;base64,AA==", 1, "take");
    const file = (recording: typeof plain) =>
      toSoundFile({
        sound: { version: 1, id: "a", name: "a", kind: "sequence", durationSec: 1, tracks: [] },
        output: "game",
        recording,
      }).version;
    expect(file(plain)).toBe(2);
    expect(file({ ...plain, band: { low: 100 } })).toBe(3);
    expect(recordingProblem({ ...plain, band: { low: -1 } })).toMatch(/pitches/);
    expect(recordingProblem({ ...plain, detail: "some" })).toMatch(/notes/);
  });
});

describe("a game's frames", () => {
  const sound: SoundSequenceAsset = {
    version: 1,
    id: "s",
    name: "S",
    kind: "sequence",
    durationSec: 0.51,
    tracks: [
      {
        id: "a",
        wave: "soft",
        level: 0.3,
        events: [
          {
            delaySec: 0.11,
            sweep: [
              [0, 440],
              [0.09, 500],
            ],
          },
        ],
      },
      {
        id: "b",
        wave: "buzz",
        level: 0.2,
        events: [
          {
            sweep: [
              [0, 200],
              [0.2, 200],
            ],
          },
        ],
      },
    ],
  };

  it("are followed without a change, until it is fitted to them", () => {
    const follows = setFrames(sound, 60);
    expect(framesOf(follows)).toBe(60);
    expect(durationOf(follows)).toBeCloseTo(0.51);
    expect(tracksOf(follows)[0].events[0].delaySec).toBeCloseTo(0.11);
    const fitted = toWholeFrames(follows);
    expect(validateSoundAsset(fitted).errors).toEqual([]);
    expect(soundMistakes(fitted)).toEqual([]);
    const [event] = tracksOf(fitted)[0].events;
    expect(event.delayFrames).toBe(7);
    expect(event.delaySec).toBeUndefined();
    expect(event.sweep[1][0]).toBeCloseTo(5 / 60, 4);
    expect(durationOf(fitted)).toBeCloseTo(31 / 60, 4);
    // Back to its own time, it sounds the same.
    const back = setFrames(fitted, null);
    expect(back.timing).toBeUndefined();
    expect(tracksOf(back)[0].events[0].delaySec).toBeCloseTo(7 / 60, 4);
  });

  it("one track goes on alone, and a jumpy bend is smoothed", () => {
    const alone = onlyTrack(sound, 1);
    expect(tracksOf(alone).map((t) => t.id)).toEqual(["b"]);
    expect(alone.id).toBe("s-b");
    const { sweep } = smooth({
      sweep: [
        [0, 400],
        [0.1, 800],
        [0.2, 400],
      ],
    });
    expect(sweep[1][1]).toBeCloseTo(400 * Math.SQRT2, 0);
    expect([sweep[0][1], sweep[2][1]]).toEqual([400, 400]);
  });
});

/** A siren between two pitches. */
const swing = (low: number, high: number, round: number, seconds: number): Samples => {
  let phase = 0;
  return Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    const part = Math.abs((((i / RATE / round) % 1) + 1) * 2 - 3);
    phase += (2 * Math.PI * (low + (high - low) * part)) / RATE;
    return 0.15 * (Math.sin(phase) + Math.sin(2 * phase) / 2);
  });
};

it("knows a background that changes and comes back", () => {
  const calm = swing(400, 800, 0.4, 4);
  const alarm = swing(1800, 2600, 0.15, 4);
  const map = new Mixture(
    mix(12, [calm, 0], [alarm, 4], [calm, 8], [note(300, 0.3), 9]),
    RATE
  ).map();
  const loops = map.kinds.flatMap((kind, sound) =>
    kind === "loop" ? [map.pieces.filter((p) => p.sound === sound)] : []
  );
  expect(loops).toHaveLength(2);
  // The first is heard before and after the other.
  const heard = (pieces: (typeof loops)[0], at: number) =>
    pieces.some((p) => p.from <= at && p.to >= at);
  expect([2, 6, 10].map((at) => heard(loops[0], at))).toEqual([true, false, true]);
  expect([2, 6, 10].map((at) => heard(loops[1], at))).toEqual([false, true, false]);
});

it("follows a siren through its stages, under effects that repeat faster", () => {
  // Each stage is a little faster and higher, as when a level empties.
  const stages = [swing(440, 1000, 0.42, 4), swing(495, 1180, 0.35, 4), swing(620, 1320, 0.33, 4)];
  // Three times as loud as the siren, as in a real game.
  const chomp = swing(300, 1500, 0.25, 0.12).map((v) => v * 3);
  const chomps: [Samples, number][] = [];
  for (let at = 0.6; at < 11.5; at += at % 2.4 > 1.6 ? 0.9 : 0.133) chomps.push([chomp, at]);
  const sounds = stages.map((stage, i): [Samples, number] => [stage, i * 4]);
  const map = new Mixture(mix(12, ...sounds, ...chomps), RATE).map();
  const loops = map.kinds.flatMap((kind, sound) =>
    kind === "loop" ? [map.pieces.filter((p) => p.sound === sound)] : []
  );
  expect(loops).toHaveLength(3);
  loops.forEach((pieces, i) => {
    const middles = pieces.map((p) => (p.from + p.to) / 2);
    expect(Math.min(...middles)).toBeGreaterThan(i * 4 - 0.4);
    expect(Math.max(...middles)).toBeLessThan(i * 4 + 4.4);
  });
});

it("keeps a long glide apart from the notes around it", () => {
  let phase = 0;
  const glide = Float32Array.from({ length: Math.round(0.5 * RATE) }, (_, i) => {
    phase += (2 * Math.PI * 130 * 13 ** (i / (0.5 * RATE))) / RATE;
    return 0.3 * Math.sin(phase);
  });
  const notes = Array.from({ length: 12 }, (_, i): [Samples, number] => [
    note(400 + (i % 3) * 90, 0.14),
    0.2 + i * 0.15,
  ]);
  const map = new Mixture(mix(2.4, [glide, 0.95], ...notes), RATE).map();
  const { sound } = map.pieces
    .filter((p) => p.tone && p.high > 2 * p.low)
    .reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a));
  const mine = map.pieces.filter((p) => p.sound === sound);
  expect(Math.min(...mine.map((p) => p.from))).toBeGreaterThan(0.85);
  expect(Math.max(...mine.map((p) => p.to))).toBeLessThan(1.6);
});
