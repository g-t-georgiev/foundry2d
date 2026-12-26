import { describe, expect, it } from "vite-plus/test";
import { clipsOfSheet, engineSheet, spriteAt } from "../src";
import type { AnimationAsset, SpriteSheetAsset } from "../src";

const at = { x: 0, y: 0, w: 4, h: 6 };
const sheet: SpriteSheetAsset = {
  version: 1,
  kind: "spritesheet",
  id: "s",
  name: "s",
  image: "s.png",
  width: 32,
  height: 32,
  frames: {
    "walk/10": at,
    "walk/2": at,
    "walk/1": at,
    turned: { x: 8, y: 2, w: 4, h: 6, rotated: true, source: { x: 1, y: 2, w: 8, h: 8 } },
    foot: { ...at, pivot: { x: 0.5, y: 1 } },
  },
};
const animation = (clips: AnimationAsset["clips"]): AnimationAsset => ({
  version: 1,
  kind: "animation",
  id: "a",
  name: "a",
  sheet: "s",
  timing: { fpsBasis: 50 },
  clips,
});

describe("a sheet for an engine", () => {
  it("makes clips of numbered sprites, in the numbers' order", () => {
    const clips = clipsOfSheet(sheet);
    expect(clips.get("walk")!.frames.map((f) => f.sprite)).toEqual(["walk/1", "walk/2", "walk/10"]);
    expect(clips.get("foot")).toEqual({ frames: [{ sprite: "foot", ms: 100 }], loop: true });
  });

  it("takes the animation file's timing, and plays there and back", () => {
    const frames = [
      { sprite: "walk/1", ms: 30 },
      { sprite: "walk/2", frames: 2 },
      { sprite: "foot" },
    ];
    const clips = clipsOfSheet(
      sheet,
      animation({
        walk: { frames, playback: "pingpong" },
        die: { frames, playback: "once" },
        gone: { frames: [{ sprite: "nowhere" }] },
      })
    );
    expect(clips.get("walk")!.frames.map((f) => [f.sprite, f.ms])).toEqual([
      ["walk/1", 30],
      ["walk/2", 40],
      ["foot", 100],
      ["walk/2", 40],
    ]);
    expect(clips.has("gone")).toBe(false);
    const shown = (name: string, ms: number) => spriteAt(clips.get(name)!, ms);
    expect([0, 29, 30, 70, 170, 210].map((ms) => shown("walk", ms))).toEqual([
      "walk/1",
      "walk/1",
      "walk/2",
      "foot",
      "walk/2",
      "walk/1",
    ]);
    expect(shown("die", 9999)).toBe("foot");
  });

  it("describes trimmed and turned sprites as TexturePacker does", () => {
    const { frames, meta } = engineSheet(sheet);
    expect(meta).toEqual({ scale: 1, size: { w: 32, h: 32 } });
    expect(frames.turned).toEqual({
      frame: { x: 8, y: 2, w: 4, h: 6 },
      rotated: true,
      trimmed: true,
      spriteSourceSize: { x: 1, y: 2, w: 4, h: 6 },
      sourceSize: { w: 8, h: 8 },
      anchor: { x: 0.5, y: 0.5 },
    });
    expect(frames.foot).toMatchObject({ trimmed: false, anchor: { x: 0.5, y: 1 } });
  });
});
