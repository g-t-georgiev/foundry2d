import { isSoundAsset, type GameManifest, type SoundSequenceAsset } from "@gs2d/contracts";
import { bytesToDataUrl, MemoryStorage } from "@gs2d/core";
import { describe, expect, it } from "vite-plus/test";
import { analyze, segmentAudioBuffer } from "../src/analysis/analyzer";
import { quietest, soundWithin, withoutNoise } from "../src/analysis/clean";
import { audioType, finished, formatOf } from "../src/audio/audioFile";
import { gainFor, loudnessAt } from "../src/audio/loudness";
import { framesOf, withLength } from "../src/audio/mp3";
import { fromCore, joined } from "../src/audio/recorder";
import { oggOf } from "../src/audio/ogg";
import { encodeWav } from "../src/audio/wav";
import { exportFiles, gameFiles, playable, type Maker } from "../src/export";
import {
  fromSoundFile,
  recordingWork,
  StoredAudio,
  toSoundFile,
  type SoundFile,
} from "../src/io/soundFile";
import {
  addCut,
  changeCut,
  cutAt,
  isWhole,
  joinCuts,
  moveEdge,
  removeCut,
  splitCut,
  whole,
  type Recording,
} from "../src/model/recording";
import { SoundProject } from "../src/model/SoundProject";

const RATE = 48_000;
/** A tone per part, each given as its pitch and seconds; 0 Hz is silence. */
function tones(...parts: [hz: number, seconds: number][]): Float32Array<ArrayBuffer> {
  const made = parts.flatMap(([hz, seconds]) =>
    Array.from({ length: Math.round(seconds * RATE) }, (_, i) =>
      hz ? 0.5 * Math.sin((2 * Math.PI * hz * i) / RATE) : 0
    )
  );
  return new Float32Array(made);
}

const samples = tones([0, 0.2], [440, 0.4], [0, 0.4], [880, 0.4], [0, 0.2]);
const wav = encodeWav([samples], RATE);
const recording = whole(bytesToDataUrl(wav, "audio/wav"), samples.length / RATE, "take");
const two = cutAt(
  recording,
  [
    { start: 0.2, end: 0.6 },
    { start: 1, end: 1.4 },
  ],
  "take"
);
const names = ({ cuts }: Recording) => cuts.map((c) => c.name);

describe("cuts", () => {
  it("start as the whole recording", () => {
    expect(isWhole(recording, recording.cuts[0])).toBe(true);
    expect(names(two)).toEqual(["take 1", "take 2"]);
    expect(isWhole(two, two.cuts[0])).toBe(false);
  });

  it("have edges that stop at their neighbours and at each other", () => {
    expect(moveEdge(two, 0, "end", 5).cuts[0].end).toBe(1);
    expect(moveEdge(two, 1, "start", 0).cuts[1].start).toBe(0.6);
    expect(moveEdge(two, 1, "end", 5).cuts[1].end).toBe(1.6);
    expect(moveEdge(two, 0, "start", 0.9).cuts[0].start).toBe(0.59);
  });

  it("are split, joined, added and removed", () => {
    const split = splitCut(two, 0.4)!;
    expect(split.cuts.map((c) => [c.start, c.end])).toEqual([
      [0.2, 0.4],
      [0.4, 0.6],
      [1, 1.4],
    ]);
    expect(new Set(names(split)).size).toBe(3);
    expect(splitCut(two, 0.8)).toBeNull();
    expect(joinCuts(two, 0).cuts).toMatchObject([{ start: 0.2, end: 1.4, name: "take 1" }]);
    const added = addCut(two, 0.7, 5, "take")!;
    expect(added.index).toBe(1);
    expect(added.recording.cuts[1]).toMatchObject({ start: 0.7, end: 1 });
    expect(addCut(two, 0.6, 0.6, "take")).toBeNull();
    expect(names(removeCut(two, 0))).toEqual(["take 2"]);
  });

  it("never share a name", () => {
    expect(names(changeCut(two, 1, { name: "Take 1" }))).toEqual(["take 1", "Take 2"]);
  });

  it("are undone one step at a time", () => {
    const project = new SoundProject(recordingWork(two, "take"));
    project.dragRecording(moveEdge(two, 0, "end", 0.7));
    project.dragRecording(moveEdge(two, 0, "end", 0.8));
    project.endDrag("Move an end");
    expect(project.recording!.cuts[0].end).toBe(0.8);
    project.editRecording("Nothing", { ...project.recording! });
    project.history.undo();
    expect(project.recording).toEqual(two);
    expect(project.history.canUndo).toBe(false);
  });
});

describe("a recording's work file", () => {
  it("keeps the audio and the cuts, under version 2", () => {
    const file = toSoundFile(recordingWork(two, "take", "ogg"));
    expect(file.version).toBe(2);
    const read = fromSoundFile(JSON.parse(JSON.stringify(file)));
    expect(read).toEqual(recordingWork(two, "take", "ogg"));
  });

  it("is refused when it can't be right", () => {
    const file = toSoundFile(recordingWork(two, "take"));
    const broken = (part: object) => () =>
      fromSoundFile({ ...file, recording: { ...file.recording, ...part } });
    expect(broken({ audio: "x" })).toThrow("no audio");
    expect(broken({ cuts: [two.cuts[1], two.cuts[0]] })).toThrow("a cut that can't be");
    expect(broken({ seconds: 0.5 })).toThrow("a cut that can't be");
  });

  it("has its audio in the studio's store once, and gets it back", async () => {
    const { assets } = new MemoryStorage();
    const stored = new StoredAudio(assets);
    const file = toSoundFile(recordingWork(two, "take"));
    const kept = (await stored.toStored(file)) as SoundFile;
    expect(kept.recording!.audio).toMatch(/^asset:/);
    expect(await new StoredAudio(assets).fromStored(kept)).toEqual(file);
    // Tidied away meanwhile: it is stored again.
    await assets.prune([]);
    const again = await stored.toStored(file);
    expect(await stored.fromStored(again)).toEqual(file);
  });
});

describe("a recording's files", () => {
  const maker: Maker = {
    mix: () => Promise.reject(new Error("not asked for")),
    render: () => Promise.reject(new Error("not asked for")),
    heard: () => Promise.resolve({ channels: [samples, samples], sampleRate: RATE, loops: false }),
    notes: (heard, name) =>
      Promise.resolve(analyze(heard.channels[0], heard.sampleRate, name).asset),
    ogg: () => Promise.resolve(new Uint8Array(1)),
    canOgg: () => Promise.resolve(true),
    mp3: () => Promise.resolve(new Uint8Array(1)),
  };
  const manifest = (formats?: ("json" | "wav" | "ogg" | "mp3")[]): GameManifest => ({
    version: 1,
    game: "bells",
    contracts: { sound: { version: 1, features: [], formats } },
    assets: { sound: "sounds" },
  });

  it("are the opened file itself while it is untouched", async () => {
    const [file] = await exportFiles(recordingWork(recording, "take"), "wav", maker);
    expect(file.name).toBe("take.wav");
    expect(file.bytes).toEqual(wav);
  });

  it("are one for each ticked cut, both ears kept", async () => {
    const files = await exportFiles(recordingWork(two, "take"), "wav", maker);
    expect(files.map((f) => f.name)).toEqual(["take-1.wav", "take-2.wav"]);
    expect(files[0].bytes).toHaveLength(44 + 0.4 * RATE * 4);
    const one = changeCut(two, 0, { on: false });
    expect(await exportFiles(recordingWork(one, "take"), "ogg", maker)).toHaveLength(1);
    const none = changeCut(one, 1, { on: false });
    await expect(exportFiles(recordingWork(none, "take"), "wav", maker)).rejects.toThrow("ticked");
  });

  it("stay audio for a game that reads any, and become notes for one that doesn't", async () => {
    const paths = async (formats?: Parameters<typeof manifest>[0], from = two) =>
      (await gameFiles(manifest(formats), recordingWork(from, "take"), maker)).map((f) => f.path);
    expect(await paths(["json", "ogg"])).toEqual(["sounds/take-1.ogg", "sounds/take-2.ogg"]);
    expect(await paths(["ogg", "wav"], recording)).toEqual(["sounds/take.wav"]);
    expect(await paths()).toEqual(["sounds/take-1.sound.json", "sounds/take-2.sound.json"]);
    // Where OGG can't be written, the next best goes out.
    const without = { ...maker, canOgg: () => Promise.resolve(false) };
    const files = await gameFiles(manifest(["ogg", "wav"]), recordingWork(two, "take"), without);
    expect(files[0].path).toBe("sounds/take-1.wav");
    expect(await paths(["mp3"])).toEqual(["sounds/take-1.mp3", "sounds/take-2.mp3"]);
    const mp3 = { ...recording, audio: recording.audio.replace("audio/wav", "audio/mpeg") };
    expect(await paths(["mp3"], mp3)).toEqual(["sounds/take.mp3"]);
  });

  it("fade where they were cut, not at the recording's own ends", () => {
    const loud = new Float32Array(RATE).fill(1);
    const heard = { channels: [loud], sampleRate: RATE, loops: false };
    const [first] = cutAt({ audio: "", seconds: 1, cuts: [] }, [{ start: 0, end: 0.5 }], "a").cuts;
    const [cut] = finished(heard, { audio: "", seconds: 1, cuts: [first] }, first).channels;
    expect(cut).toHaveLength(RATE / 2);
    expect([cut[0], cut[1000], cut.at(-1)]).toEqual([1, 1, 0]);
    expect(loud.at(-1)).toBe(1);
  });

  it("are told apart by what they start with", () => {
    const type = (start: string) => audioType(new TextEncoder().encode(start.padEnd(12, "\0")));
    expect(audioType(wav)).toBe("audio/wav");
    expect(type("OggS")).toBe("audio/ogg");
    expect(type("ID3")).toBe("audio/mpeg");
    expect(audioType(Uint8Array.of(0xff, 0xfb, 0x90))).toBe("audio/mpeg");
    expect(formatOf(recording)).toBe("wav");
  });
});

describe("what is heard in a recording", () => {
  it("is found between the pauses", () => {
    const spans = segmentAudioBuffer(samples, RATE);
    expect(spans).toHaveLength(2);
    expect(spans[0].startSec).toBeCloseTo(0.19, 1);
    expect(spans[1].endSec).toBeCloseTo(1.41, 1);
    expect(segmentAudioBuffer(samples, RATE, { minSilenceGapMs: 500 })).toHaveLength(1);
    expect(segmentAudioBuffer(new Float32Array(0), RATE)).toEqual([]);
  });

  it("becomes notes at its pitches", () => {
    const { kind, asset } = analyze(tones([440, 0.3], [660, 0.3]), RATE, { id: "a", name: "A" });
    expect(kind).toBe("notes");
    expect(isSoundAsset(asset)).toBe(true);
    const events = (asset as SoundSequenceAsset).tracks.flatMap((t) => t.events);
    const points = events.flatMap((e) => e.sweep.map(([at, hz]) => [(e.delaySec ?? 0) + at, hz]));
    const near = (time: number) =>
      points.reduce((a, b) => (Math.abs(b[0] - time) < Math.abs(a[0] - time) ? b : a))[1];
    expect(Math.abs(near(0.1) - 440)).toBeLessThan(6);
    expect(Math.abs(near(0.5) - 660)).toBeLessThan(9);
  });

  it("becomes a siren when it swings", () => {
    let phase = 0;
    const siren = Float32Array.from({ length: RATE * 2 }, (_, i) => {
      const at = ((i / RATE) * 4) % 1;
      const hz = 400 + 300 * (at < 0.5 ? at * 2 : 2 - at * 2);
      return 0.4 * Math.sin((phase += (2 * Math.PI * hz) / RATE));
    });
    const { kind, asset } = analyze(siren, RATE, { id: "a", name: "A" });
    expect(kind).toBe("siren");
    expect(asset).toMatchObject({ kind: "loop", loopMode: "lfo", lfo: { shape: "triangle" } });
    const { lfo } = asset as { lfo: { periodSec: number; loHz: number; hiHz: number } };
    expect(lfo.periodSec).toBeCloseTo(0.25, 1);
    expect(Math.abs(lfo.hiHz - 700)).toBeLessThan(40);
  });

  it("is noise when it hisses, and nothing when it is silent", () => {
    let seed = 1;
    const hiss = Float32Array.from({ length: RATE / 2 }, () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return (seed / 0xffffffff - 0.5) * 0.6;
    });
    const { kind, asset } = analyze(hiss, RATE, { id: "a", name: "A" });
    expect(kind).toBe("noise");
    expect((asset as SoundSequenceAsset).tracks.some((t) => t.kind === "noise")).toBe(true);
    const silent = analyze(new Float32Array(RATE / 2), RATE, { id: "a", name: "A" }).asset;
    expect((silent as SoundSequenceAsset).tracks.flatMap((t) => t.events)).toEqual([]);
  });

  it("loses what a game's engine can't play", () => {
    const sound: SoundSequenceAsset = {
      version: 1,
      id: "a",
      name: "A",
      kind: "sequence",
      durationSec: 1,
      harmonicWaves: { own: { real: [0, 0], imag: [0, 1] } },
      tracks: [
        {
          id: "t",
          wave: "own",
          level: 0.2,
          events: [
            {
              sweep: [
                [0, 440],
                [1, 440],
              ],
              envelope: [
                [0, 1],
                [1, 0],
              ],
            },
          ],
        },
      ],
    };
    const plain = playable(sound, []) as SoundSequenceAsset;
    expect(isSoundAsset(plain)).toBe(true);
    expect(plain.harmonicWaves).toBeUndefined();
    expect(plain.customWaves!.own).toHaveLength(32);
    expect(plain.tracks[0].events[0].envelope).toBeUndefined();
    expect(playable(sound, ["harmonicWaves", "envelope"])).toEqual(sound);
  });
});

describe("what is recorded", () => {
  const ears = (...values: number[][]) => values.map((v) => new Float32Array(v));

  it("is put together, in one ear when both hear the same", () => {
    const { channels } = joined([ears([0.5, 0.25], [0.5, 0.25]), ears([0.125])], RATE);
    expect(channels).toEqual(ears([0.5, 0.25, 0.125]));
    expect(joined([ears([0.5], [0.25])], RATE).channels).toEqual(ears([0.5], [0.25]));
    expect(joined([], RATE).channels[0]).toHaveLength(0);
  });

  it("is read as the desktop app sends it", () => {
    const bytes = new ArrayBuffer(8 + 16);
    new Uint32Array(bytes, 0, 2).set([44_100, 2]);
    new Float32Array(bytes, 8).set([0.5, -0.5, 0.25, -0.25]);
    const heard = fromCore(bytes);
    expect(heard.sampleRate).toBe(44_100);
    expect(heard.channels).toEqual(ears([0.5, 0.25], [-0.5, -0.25]));
  });
});

describe("MP3 files", () => {
  it("get a first frame that says exactly how long the sound is", () => {
    // Three empty frames: 128, 32 and 128 kbit/s, in one ear.
    const frame = (kbits: number, size: number) => {
      const bytes = new Uint8Array(size);
      bytes.set([0xff, 0xfb, (kbits << 4) | 0x04, 0xc4]);
      return bytes;
    };
    const mp3 = new Uint8Array([...frame(9, 384), ...frame(1, 96), ...frame(9, 384)]);
    expect(framesOf(mp3)).toEqual([0, 384, 480]);
    const file = withLength(mp3, 2000);
    expect(framesOf(file)).toEqual([0, 384, 768, 864]);
    expect(file.subarray(384)).toEqual(mp3);
    const text = (at: number, length: number) =>
      String.fromCharCode(...file.subarray(at, at + length));
    expect(text(21, 4)).toBe("Xing");
    const view = new DataView(file.buffer);
    expect([view.getUint32(29), view.getUint32(33)]).toEqual([3, file.length]);
    // LAME's own fields: 576 samples before the sound, the rest behind it.
    expect(text(141, 9)).toBe("LAME3.100");
    const delays = (file[162] << 16) | (file[163] << 8) | file[164];
    expect([delays >> 12, delays & 4095]).toEqual([576, 3 * 1152 - 576 - 2000]);
    expect(() => framesOf(new Uint8Array(8))).toThrow();
  });
});

describe("OGG files", () => {
  /** The pages of a file: flags, samples up to the end, and packets' bytes. */
  function pagesOf(file: Uint8Array) {
    const view = new DataView(file.buffer);
    const pages: { flags: number; at: number; bytes: number }[] = [];
    for (let i = 0; i < file.length;) {
      expect(String.fromCharCode(...file.subarray(i, i + 4))).toBe("OggS");
      const bytes = file.subarray(i + 27, i + 27 + file[i + 26]).reduce((a, b) => a + b, 0);
      pages.push({ flags: file[i + 5], at: Number(view.getBigInt64(i + 6, true)), bytes });
      i += 27 + file[i + 26] + bytes;
    }
    return pages;
  }

  it("say exactly how long the sound is", () => {
    const packets = Array.from({ length: 80 }, () => new Uint8Array(300));
    const pages = pagesOf(oggOf(packets, 1, 60_000, 312));
    // 60 312 samples are 63 packets of 960; the rest is left out.
    expect(pages.map((p) => p.flags)).toEqual([2, 0, 0, 4]);
    expect(pages.map((p) => p.at)).toEqual([0, 0, 48_000, 60_312]);
    expect(pages[2].bytes + pages[3].bytes).toBe(63 * 300);
  });
});

describe("cleaning a recording", () => {
  /** The same hiss every time. */
  const hiss = (length: number, loud: number) => {
    let seed = 1;
    return Float32Array.from({ length }, () => {
      seed = (seed * 16807) % 2147483647;
      return ((seed / 2147483647) * 2 - 1) * loud;
    });
  };
  const rms = (part: Float32Array) =>
    Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length);
  const between = (all: Float32Array, from: number, to: number) =>
    all.slice(from * RATE, to * RATE);
  const noise = hiss(samples.length, 0.02);
  const noisy = samples.map((v, i) => v + noise[i]);

  it("takes the hiss out and leaves the tones", () => {
    const part = quietest(noisy, RATE)!;
    // One of the pauses.
    expect(rms(between(samples, part.from, part.to))).toBeLessThan(0.001);
    const clean = withoutNoise(noisy, RATE, { strength: 0.6, ...part });
    expect(clean).toHaveLength(noisy.length);
    const quieter = rms(between(clean, 0.7, 0.9)) / rms(between(noisy, 0.7, 0.9));
    expect(20 * Math.log10(quieter)).toBeLessThan(-18);
    const tone = between(samples, 0.3, 0.5);
    const off = between(clean, 0.3, 0.5).map((v, i) => v - tone[i]);
    expect(rms(off) / rms(tone)).toBeLessThan(0.05);
  });

  it("takes out more the stronger it is", () => {
    const left = [0, 0.5, 1].map((strength) =>
      rms(between(withoutNoise(noisy, RATE, { strength, from: 0.7, to: 0.9 }), 0.7, 0.9))
    );
    expect(left[0]).toBeGreaterThan(left[1]);
    expect(left[1]).toBeGreaterThan(left[2]);
    // Hardly any bursts of noise slip through at its strongest: they would twitter.
    expect(20 * Math.log10(left[2] / rms(between(noisy, 0.7, 0.9)))).toBeLessThan(-26);
  });

  it("learns no noise from full silence or from the sound itself", () => {
    expect(quietest(samples, RATE)).toBeNull();
    expect(quietest(tones([440, 1]), RATE)).toBeNull();
  });

  it("finds where a sound starts and ends, also in noise", () => {
    for (const heard of [samples, noisy]) {
      const found = soundWithin(heard, RATE, 0, 0.9)!;
      expect(found.start).toBeCloseTo(0.2, 1);
      expect(found.end).toBeCloseTo(0.6, 1);
    }
    expect(soundWithin(samples, RATE, 0.7, 0.9)).toBeNull();
    // A faint blip before it isn't its start.
    const blip = samples.map((v, i) => (i > 0.05 * RATE && i < 0.09 * RATE ? 0.01 : v));
    expect(soundWithin(blip, RATE, 0, 0.9)!.start).toBeCloseTo(0.2, 1);
  });

  it("measures loudness as the standard does", () => {
    // BS.1770: a full 997 Hz tone in one ear is -3.01 LUFS.
    const full = tones([997, 1]).map((v) => v * 2);
    expect(loudnessAt([full])).toBeCloseTo(-3.01, 1);
    expect(loudnessAt([full, full])).toBeCloseTo(0, 1);
  });

  it("brings sounds to one loudness, and never cuts them off", () => {
    const loud = tones([997, 1]);
    const quiet = loud.map((v) => v / 10);
    for (const tone of [loud, quiet]) {
      const gain = gainFor([tone], "even");
      expect(loudnessAt([tone.map((v) => v * gain)])).toBeCloseTo(-18, 1);
    }
    // A click can't be made as loud without being cut off.
    const click = new Float32Array(RATE);
    click[100] = 0.5;
    expect(gainFor([click], "even") * 0.5).toBeCloseTo(0.891, 2);
    expect(gainFor([quiet], "full") * 0.05).toBeCloseTo(0.891, 2);
    expect(gainFor([new Float32Array(100)], "even")).toBe(1);
  });

  it("fades and evens out each sound on its own", () => {
    const heard = { channels: [samples], sampleRate: RATE, loops: false };
    const faded = changeCut(two, 0, { fadeIn: 0.2, fadeOut: 0.1 });
    const [made] = finished(heard, faded, faded.cuts[0]).channels;
    const top = (from: number, to: number) =>
      between(made, from, to).reduce((a, v) => Math.max(a, Math.abs(v)), 0);
    expect(top(0.09, 0.11)).toBeCloseTo(0.25, 1);
    expect(top(0.2, 0.3)).toBeCloseTo(0.5, 2);
    expect(top(0.38, 0.4)).toBeLessThan(0.11);
    const full: Recording = { ...two, loudness: "full" };
    expect(
      finished(heard, full, full.cuts[1]).channels[0].reduce((a, v) => Math.max(a, v), 0)
    ).toBeCloseTo(0.891, 2);
    // The opened samples stay as they are.
    expect(samples.reduce((a, v) => Math.max(a, v), 0)).toBeCloseTo(0.5, 3);
  });

  it("is kept in the work file, and refused when it can't be right", () => {
    const work = recordingWork(
      {
        ...changeCut(two, 0, { fadeIn: 0.1 }),
        noise: { strength: 0.5, from: 0, to: 0.2 },
        loudness: "even",
      },
      "take"
    );
    const file = JSON.parse(JSON.stringify(toSoundFile(work))) as { recording: object };
    expect(fromSoundFile(file).recording).toEqual(work.recording);
    for (const wrong of [{ noise: { strength: 1, from: 2, to: 1 } }, { loudness: "loud" }]) {
      expect(() =>
        fromSoundFile({ ...file, recording: { ...file.recording, ...wrong } })
      ).toThrow();
    }
  });

  it("keeps fades at the ends they belong to when a cut is split and joined", () => {
    const faded = changeCut(two, 0, { fadeIn: 0.1, fadeOut: 0.05 });
    const split = splitCut(faded, 0.4)!;
    expect(split.cuts.slice(0, 2).map(({ fadeIn, fadeOut }) => [fadeIn, fadeOut])).toEqual([
      [0.1, undefined],
      [undefined, 0.05],
    ]);
    expect(joinCuts(split, 0).cuts[0]).toMatchObject({ fadeIn: 0.1, fadeOut: 0.05 });
  });

  it("makes a sound of its own, even of a whole recording", () => {
    const heard = { channels: [samples], sampleRate: RATE, loops: false };
    expect(finished(heard, recording, recording.cuts[0])).toBe(heard);
    const loud: Recording = { ...recording, loudness: "full" };
    expect(finished(heard, loud, loud.cuts[0])).not.toBe(heard);
  });
});
