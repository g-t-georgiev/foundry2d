import { readFileSync } from "node:fs";
import { isSoundAsset, type GameManifest, type SoundAsset } from "@gs2d/contracts";
import { describe, expect, it } from "vite-plus/test";
import { encodeWav, peakOf } from "../src/audio/wav";
import { exportFiles, formatFor, gameFiles, type Maker } from "../src/export";
import { fromGameSound, fromSoundFile, toSoundFile } from "../src/io/soundFile";
import { soundText } from "../src/io/soundJson";
import {
  addBend,
  addNotes,
  addTrack,
  changeNotes,
  convert,
  durationOf,
  forGame,
  hzOf,
  kindOf,
  lengthOf,
  nameOf,
  note,
  noteAt,
  pitchAt,
  problemsOf,
  removeNotes,
  removeTrack,
  safeId,
  semitoneOf,
  setBend,
  setDuration,
  setLength,
  setStart,
  setTrackLevel,
  startOf,
  tracksOf,
  transpose,
} from "../src/model/sound";
import { SoundProject } from "../src/model/SoundProject";
import { TEMPLATES } from "../src/templates";

/** An empty mix has no notes. */
const WITH_NOTES = TEMPLATES.filter((t) => t.id !== "mix");

const text = (name: string) =>
  readFileSync(
    new URL(`../../../packages/contracts/tests/fixtures/${name}.sound.json`, import.meta.url),
    "utf8"
  ).replace(/\r\n/g, "\n");
const NAMES = ["intro", "siren-normal-0", "waka-wa"];
const intro = fromGameSound(text("intro")).sound;
const template = (id: string) => TEMPLATES.find((t) => t.id === id)!.sound;
const effect = template("effect");
const first = { track: 0, note: 0 };

const quiet = { channels: [new Float32Array(10)], sampleRate: 48_000, loops: false };
const silence: Maker = {
  mix: () => Promise.reject(new Error("not asked for")),
  render: () => Promise.resolve(quiet),
  heard: () => Promise.resolve(quiet),
  notes: () => Promise.resolve(effect),
  ogg: () => Promise.resolve(new Uint8Array(1)),
  canOgg: () => Promise.resolve(true),
  mp3: () => Promise.resolve(new Uint8Array(1)),
};

describe("a game's files", () => {
  it.each(NAMES)("%s is written back as it was read", (name) => {
    expect(soundText(forGame(fromGameSound(text(name)).sound))).toBe(text(name));
  });

  it("refuses what isn't a sound, saying why", () => {
    expect(() => fromGameSound("{")).toThrow("not valid JSON");
    expect(() => fromGameSound('{"kind":"level"}')).toThrow("can't be read");
    expect(() => fromSoundFile({ format: "gs2d.pack" })).toThrow("Not a Game Studio 2D sound");
    expect(() => fromSoundFile({ format: "gs2d.sound", version: 9 })).toThrow("version: 9");
  });

  it("keeps everything in a work file, empty tracks too", () => {
    const sound = addTrack(effect);
    const file: unknown = JSON.parse(JSON.stringify(toSoundFile({ sound, output: "wav" })));
    expect(fromSoundFile(file)).toEqual({ sound, output: "wav" });
    expect(isSoundAsset(sound)).toBe(false);
    expect(tracksOf(forGame(sound)!)).toHaveLength(1);
  });

  it("leaves out waves nothing uses, and has nothing to give without notes", () => {
    const sound = { ...effect, customWaves: { mine: [0, 15] } };
    expect(forGame(sound)!.customWaves).toBeUndefined();
    expect(forGame(template("tune"))).toBeNull();
  });

  it("writes long waves over several lines", () => {
    const written = soundText({ wave: Array.from({ length: 64 }, (_, i) => i % 16) });
    expect(Math.max(...written.split("\n").map((l) => l.length))).toBeLessThanOrEqual(100);
    expect((JSON.parse(written) as { wave: number[] }).wave).toHaveLength(64);
  });
});

describe("templates", () => {
  it.each(WITH_NOTES.map((t) => [t.id, t.sound] as const))("%s can be worked on", (_, sound) => {
    expect(problemsOf(sound)).toEqual([]);
  });
});

describe("notes", () => {
  it("move in the unit they were given in", () => {
    const frames = { delayFrames: 30, sweep: [[0, 440]] as [number, number][] };
    expect(setStart(frames, 1, 60)).toEqual({ ...frames, delayFrames: 60 });
    expect(setStart(note(0, 1, 440), -3, 60).delaySec).toBe(0);
  });

  it("stretch with their bends and loudness", () => {
    const event = {
      ...note(0, 1, 100, 200),
      envelope: [
        [0, 1],
        [1, 0],
      ] as [number, number][],
    };
    const longer = setLength(event, 2);
    expect(longer.sweep).toEqual([
      [0, 100],
      [2, 200],
    ]);
    expect(longer.envelope).toEqual([
      [0, 1],
      [2, 0],
    ]);
    expect(lengthOf(setLength({ sweep: [[0, 440]] }, 0.5))).toBe(0.5);
  });

  it("bend between their neighbours", () => {
    const { event, point } = addBend(note(0, 1, 100, 300), 0.5, 250);
    expect(point).toBe(1);
    expect(pitchAt(event, 0.25)).toBe(175);
    expect(setBend(event, 1, 5, 250).sweep[1][0]).toBe(0.999);
    expect(setBend(event, 0, 0.4, 250).sweep[0]).toEqual([0, 250]);
  });

  it("know their names", () => {
    expect(nameOf(semitoneOf(440))).toBe("A4");
    expect(nameOf(semitoneOf(261.63))).toBe("C4");
    expect(hzOf(69 + 12)).toBe(880);
    expect(transpose(note(0, 1, 440), 2).sweep[1][1]).toBe(880);
  });

  it("are added in time order, and make the sound long enough", () => {
    const { sound, added } = addNotes(effect, [
      { track: 0, event: note(1, 0.5, 440) },
      { track: 0, event: note(0, 0.1, 220) },
    ]);
    expect(added).toEqual([
      { track: 0, note: 1 },
      { track: 0, note: 2 },
    ]);
    expect(startOf(noteAt(sound, { track: 0, note: 2 }), 60)).toBe(1);
    expect(durationOf(sound)).toBe(1.5);
    expect(tracksOf(removeNotes(sound, added))[0].events).toEqual(tracksOf(effect)[0].events);
  });
});

describe("sounds", () => {
  it("never end before their notes, and keep their length in frames", () => {
    expect(durationOf(setDuration(effect, 0.01))).toBe(0.2);
    const longer = setDuration(intro, 5);
    expect(longer.timing?.durationFrames).toBe(300);
  });

  it("turn into another kind and stay readable", () => {
    for (const { sound } of WITH_NOTES) {
      for (const kind of ["once", "loop", "siren"] as const) {
        const other = convert(sound, kind);
        expect(kindOf(other)).toBe(kind);
        expect(problemsOf(other)).toEqual([]);
      }
    }
    expect(tracksOf(convert(convert(intro, "loop"), "once"))).toEqual(tracksOf(intro));
  });

  it("have a level per track, which its notes follow", () => {
    const own = changeNotes(effect, [first], (e) => ({ ...e, level: 0.1 }));
    const louder = setTrackLevel(own, 0, 0.4);
    expect(tracksOf(louder)[0].level).toBe(0.4);
    expect(noteAt(louder, first)?.level).toBe(0.2);
  });

  it("keep one track, and get file names that work everywhere", () => {
    expect(removeTrack(effect, 0)).toBe(effect);
    expect(tracksOf(removeTrack(addTrack(effect), 0))[0].id).toBe("track-2");
    expect(safeId(" Big jump! ")).toBe("Big-jump");
    expect(safeId("…")).toBe("sound");
  });
});

describe("undo", () => {
  it("takes a whole drag back as one step", () => {
    const project = new SoundProject({ sound: effect, output: "game" });
    for (const level of [0.3, 0.4, 0.5]) project.drag(setTrackLevel(effect, 0, level));
    project.endDrag("Change the level");
    expect(tracksOf(project.sound)[0].level).toBe(0.5);
    project.history.undo();
    expect(project.sound).toBe(effect);
    expect(project.history.canUndo).toBe(false);
    project.drag(addTrack(effect));
    project.endDrag(null);
    expect(project.sound).toBe(effect);
  });
});

describe("what a game gets", () => {
  const manifest = (sound: GameManifest["contracts"]["sound"]): GameManifest => ({
    version: 1,
    game: "Nombit",
    contracts: { sound },
    assets: { sound: "sounds" },
  });
  const work = { sound: effect, output: "game" as const };
  const noisy: SoundAsset = {
    ...effect,
    tracks: [{ ...tracksOf(effect)[0], kind: "noise" }],
  } as SoundAsset;

  it("is the file it prefers", async () => {
    const paths = async (use: GameManifest["contracts"]["sound"], output = "game" as const) =>
      (await gameFiles(manifest(use), { sound: effect, output }, silence)).map((f) => f.path);
    expect(await paths(1)).toEqual(["sounds/effect.sound.json"]);
    expect(await paths({ version: 1, formats: ["wav", "json"] })).toEqual(["sounds/effect.wav"]);
    expect(await paths({ version: 1, formats: ["ogg", "wav"] })).toEqual(["sounds/effect.ogg"]);
  });

  it("goes to its sound set, when the game has those", async () => {
    const arcade = { ...work, set: "arcade" };
    const sets: GameManifest = {
      ...manifest(1),
      assets: { sound: { dir: "sounds", sets: "sounds/sets" } },
    };
    expect((await gameFiles(sets, arcade, silence)).map((f) => f.path)).toEqual([
      "sounds/sets/arcade/effect.sound.json",
    ]);
    await expect(gameFiles(manifest(1), arcade, silence)).rejects.toThrow("assets.sound.sets");
    expect(fromSoundFile(JSON.parse(JSON.stringify(toSoundFile(arcade))))).toEqual(arcade);
    expect(fromSoundFile({ ...toSoundFile(work), set: "../x" })).toEqual(work);
  });

  it("is audio when its engine can't play the notes", () => {
    const both = manifest({ version: 1, formats: ["json", "wav"] });
    expect(formatFor(both, { ...work, sound: noisy })).toBe("wav");
    expect(() => formatFor(manifest(1), { ...work, sound: noisy })).toThrow("doesn't play: noise");
  });

  it("is refused when the game doesn't read it", async () => {
    expect(() => formatFor(manifest(1), { ...work, output: "wav" })).toThrow(
      "Nombit reads its sounds from .sound.json"
    );
    const closed: GameManifest = {
      ...manifest(1),
      assets: { sound: { dir: "sounds", tools: [] } },
    };
    expect(await gameFiles(closed, work, silence)).toEqual([]);
    await expect(
      exportFiles({ sound: template("tune"), output: "game" }, "wav", silence)
    ).rejects.toThrow("no notes");
  });
});

describe("WAV files", () => {
  it("hold the samples, cut off where they are too loud", () => {
    const samples = new Float32Array([0, 0.5, -2, 1]);
    const bytes = encodeWav([samples], 48_000);
    const view = new DataView(bytes.buffer);
    expect(new TextDecoder().decode(bytes.slice(0, 16))).toMatch(/^RIFF.{4}WAVEfmt $/s);
    expect(view.getUint32(24, true)).toBe(48_000);
    expect(view.getUint32(40, true)).toBe(8);
    expect([0, 1, 2, 3].map((i) => view.getInt16(44 + i * 2, true))).toEqual([
      0, 16384, -32767, 32767,
    ]);
    expect(peakOf([samples])).toBe(2);
  });
});
