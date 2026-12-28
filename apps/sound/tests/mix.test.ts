import type { AssetStore } from "@gs2d/core";
import { describe, expect, it } from "vite-plus/test";
import type { SoundMap } from "../src/analysis/apart";
import { fromSoundFile, mixWork, StoredAudio, toSoundFile } from "../src/io/soundFile";
import {
  addLanes,
  changeLane,
  copyLane,
  EMPTY_MIX,
  heardFor,
  isPlain,
  laneEnd,
  mixProblem,
  mixSeconds,
  removeLane,
  replaceLane,
  splitLane,
  trimEnd,
  trimStart,
} from "../src/model/mix";
import { Picking } from "../src/model/picking";
import { TEMPLATES } from "../src/templates";

const WAV = "data:audio/wav;base64,AAAA";
const effect = TEMPLATES.find((t) => t.id === "effect")!.sound;
const two = addLanes(EMPTY_MIX, [
  { name: "Beep", audio: WAV, seconds: 2 },
  { name: "Beep", audio: WAV, seconds: 1, at: 1.5 },
]);

describe("a mix", () => {
  it("gives every sound a lane with a name of its own", () => {
    expect(two.lanes.map((l) => l.name)).toEqual(["Beep", "Beep 2"]);
    expect(mixSeconds(two)).toBe(2.5);
    expect(mixSeconds(changeLane(two, 1, { muted: true }))).toBe(2);
    expect(two.lanes.every(isPlain)).toBe(true);
  });

  it("trims without moving what is heard", () => {
    const [lane] = trimStart(two, 0, 0.5).lanes;
    expect([lane.at, lane.start, laneEnd(lane)]).toEqual([0.5, 0.5, 2]);
    // Further left than its sound goes, it stops where that begins.
    expect(trimStart(two, 1, 0).lanes[1]).toEqual(two.lanes[1]);
    expect(trimEnd(two, 0, 1.25).lanes[0].end).toBe(1.25);
    expect(trimEnd(two, 0, 9).lanes[0].end).toBe(2);
    const fast = changeLane(two, 0, { speed: 2, times: 3 });
    expect(heardFor(fast.lanes[0])).toBe(3);
    expect(trimEnd(fast, 0, 1.5).lanes[0].end).toBe(1);
  });

  it("splits, copies, removes and replaces lanes", () => {
    const faded = changeLane(two, 0, { fadeIn: 0.1, fadeOut: 0.2 });
    const [a, b] = splitLane(faded, 0, 0.75)!.lanes;
    expect([a.end, b.start, b.at]).toEqual([0.75, 0.75, 0.75]);
    expect([a.fadeIn, a.fadeOut, b.fadeIn, b.fadeOut]).toEqual([0.1, undefined, undefined, 0.2]);
    expect(splitLane(two, 1, 0.5)).toBeNull();
    expect(copyLane(two, 0).lanes[1]).toMatchObject({ name: "Beep 3", at: 2 });
    expect(removeLane(two, 0).lanes).toEqual([two.lanes[1]]);
    const parts = replaceLane(two, 1, [
      { name: "Low", audio: WAV, seconds: 0.5 },
      { name: "High", audio: WAV, seconds: 0.5, at: 0.25 },
    ]);
    expect(parts.lanes.map((l) => [l.name, l.at])).toEqual([
      ["Beep", 0],
      ["Low", 1.5],
      ["High", 1.75],
    ]);
  });

  it("keeps to what can be played, and says only what differs", () => {
    const [lane] = changeLane(two, 0, { level: 99, at: -3, start: 5, speed: 1, side: 0 }).lanes;
    expect(lane).toMatchObject({ level: 4, at: 0, start: 1.99, end: 2 });
    expect(Object.keys(lane)).not.toContain("speed");
  });

  it("is a work file of version 4, checked when it is opened", () => {
    const mix = addLanes(two, [{ name: "Tune", notes: effect, seconds: 0.25 }]);
    const file = toSoundFile(mixWork(mix, "both"));
    expect(file.version).toBe(4);
    expect(fromSoundFile(JSON.parse(JSON.stringify(file))).mix).toEqual(mix);
    expect(mixProblem({ lanes: [{ ...two.lanes[0], end: 5 }] })).toContain("can't be played");
    expect(mixProblem({ lanes: [{ ...two.lanes[0], audio: "https://a.b/c.wav" }] })).toContain(
      "has no sound"
    );
    expect(mixProblem({})).not.toBeNull();
  });

  it("keeps the audio of every lane in the shared store", async () => {
    const kept = new Map<string, { bytes: Uint8Array; type: string }>();
    const assets = {
      has: (hash: string) => Promise.resolve(kept.has(hash)),
      put: (bytes: Uint8Array, type: string) => {
        const hash = String(kept.size + 1).padStart(64, "0");
        kept.set(hash, { bytes, type });
        return Promise.resolve(hash);
      },
      get: (hash: string) => Promise.resolve(kept.get(hash) ?? null),
    } as unknown as AssetStore;
    const audio = new StoredAudio(assets);
    const file = toSoundFile(mixWork(two, "both"));
    const stored = await audio.toStored(file);
    expect(JSON.stringify(stored)).not.toContain("base64");
    // Both lanes have the same sound.
    expect(kept.size).toBe(1);
    expect(await audio.fromStored(stored)).toEqual(file);
  });
});

describe("picking", () => {
  const piece = (note: number, sound: number, from: number, hz: number) => ({
    note,
    sound,
    from,
    to: from + 1,
    low: hz,
    high: hz,
    level: 1,
    tone: { from: 0, hz: [hz, hz, hz], amp: [1, 1, 1] },
  });
  const map = {
    step: 0.01,
    seconds: 4,
    kinds: ["tune", "tune"],
    notes: [],
    pieces: [piece(0, 0, 0, 200), piece(0, 0, 0, 400), piece(1, 1, 2, 900), piece(2, -1, 3, 50)],
  } as unknown as SoundMap;

  it("starts with the studio's guess", () => {
    const picking = new Picking(map);
    expect(picking.sounds.map((s) => s.name)).toEqual(["Tune 1", "Tune 2"]);
    expect(picking.piecesOf(picking.sounds[0].id)).toEqual([0, 1]);
    expect(picking.soundOf(3)).toBe(-1);
    expect(picking.noteOf(1)).toEqual([0, 1]);
    expect(picking.inside({ from: 0, to: 3.2, low: 300, high: 1000 })).toEqual([1, 2]);
  });

  it("moves pieces between sounds, and undoes it", () => {
    const picking = new Picking(map);
    const [first, second] = picking.sounds.map((s) => s.id);
    picking.choose([1, 3]);
    const made = picking.give("new");
    expect(picking.piecesOf(made)).toEqual([1, 3]);
    expect(picking.sound(made)?.name).toBe("Sound 3");
    picking.choose([2]);
    picking.give(first);
    // A sound that has nothing left is gone.
    expect(picking.sound(second)).toBeUndefined();
    picking.undo();
    expect(picking.piecesOf(second)).toEqual([2]);
    picking.redo();
    expect(picking.piecesOf(first)).toEqual([0, 2]);
    picking.choose([0]);
    picking.give("none");
    expect(picking.soundOf(0)).toBe(-1);
  });

  it("gives a stretch of time and pitch to one sound alone, and joins two", () => {
    const picking = new Picking(map);
    const [first, second] = picking.sounds.map((s) => s.id);
    const area = { from: 1, to: 2, low: 100, high: 300 };
    picking.chooseArea(area);
    picking.give(first);
    picking.chooseArea(area);
    picking.give(second);
    expect(picking.sounds.map((s) => s.areas.length)).toEqual([0, 1]);
    picking.join(second, first);
    expect(picking.sounds).toHaveLength(1);
    expect(picking.sounds[0].areas).toEqual([area]);
    expect(picking.piecesOf(first)).toEqual([0, 1, 2]);
  });
});
