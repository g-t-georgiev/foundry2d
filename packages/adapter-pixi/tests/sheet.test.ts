import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import type { AnimationAsset, SpriteSheetAsset } from "@gs2d/contracts";
import { TextureSource } from "pixi.js";
import { PixiSheet } from "../src";

// PixiJS's shared ticker asks for frames; none come here.
beforeAll(() => {
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterAll(() => vi.unstubAllGlobals());

const asset = (frames: SpriteSheetAsset["frames"], scale?: number): SpriteSheetAsset => ({
  version: 1,
  kind: "spritesheet",
  id: "s",
  name: "s",
  image: "s.png",
  width: 64,
  height: 64,
  ...(scale && { scale }),
  frames,
});
const image = () => new TextureSource({ width: 64, height: 64 });
const at = { x: 0, y: 0, w: 8, h: 8 };
const run: AnimationAsset = {
  version: 1,
  kind: "animation",
  id: "a",
  name: "a",
  sheet: "s",
  clips: {
    run: {
      frames: [
        { sprite: "run/0", ms: 50 },
        { sprite: "run/1", ms: 70 },
      ],
      playback: "once",
    },
  },
};

describe("a sheet in PixiJS", () => {
  it("makes textures of trimmed and turned sprites", () => {
    const source = { x: 2, y: 3, w: 16, h: 16 };
    const { textures } = new PixiSheet(
      asset({ a: { x: 1, y: 2, w: 10, h: 4, rotated: true, source, pivot: { x: 0.5, y: 1 } } }),
      image()
    );
    const a = textures.get("a")!;
    expect([a.width, a.height, a.rotate]).toEqual([16, 16, 2]);
    expect(a.frame).toMatchObject({ x: 1, y: 2, width: 4, height: 10 });
    expect(a.trim).toMatchObject({ x: 2, y: 3, width: 10, height: 4 });
    expect(a.defaultAnchor).toMatchObject({ x: 0.5, y: 1 });
  });

  it("shows an @2x sheet at the art's size", () => {
    const { textures } = new PixiSheet(asset({ a: at }, 2), image());
    expect(textures.get("a")!.width).toBe(4);
  });

  it("plays clips with their timing, and changes them", () => {
    const frames = { "run/0": at, "run/1": at, still: { ...at, pivot: { x: 0, y: 0 } } };
    const sheet = new PixiSheet(asset(frames), image(), run);
    const sprite = sheet.play("run");
    expect([sprite.totalFrames, sprite.loop, sprite.playing]).toEqual([2, false, true]);
    expect(sprite.anchor.x).toBe(0.5);
    sprite.gotoAndPlay(1);
    sheet.change(sprite, "run");
    expect(sprite.currentFrame).toBe(1);
    sheet.change(sprite, "still");
    expect([sprite.totalFrames, sprite.anchor.x]).toEqual([1, 0]);
    expect(() => sheet.play("fly")).toThrow('called "fly"');
  });

  it("follows the game's own time once it is given", () => {
    const sheet = new PixiSheet(asset({ "run/0": at, "run/1": at }), image(), run);
    const sprite = sheet.play("run");
    sheet.advance(0);
    expect(sprite.autoUpdate).toBe(false);
    sheet.advance(49);
    expect(sprite.currentFrame).toBe(0);
    sheet.advance(2);
    expect([sprite.currentFrame, sprite.playing]).toEqual([1, true]);
    expect(sheet.play("run").autoUpdate).toBe(false);
  });

  it("follows its files without replacing what is on the screen", () => {
    const sheet = new PixiSheet(asset({ "run/0": at, "run/1": at }), image(), run);
    const sprite = sheet.play("run");
    sprite.gotoAndPlay(1);
    const texture = sheet.textures.get("run/1")!;
    const next = image();
    sheet.replace(asset({ "run/0": at, "run/1": { ...at, x: 20 } }), next, run);
    expect([sprite.currentFrame, sprite.playing]).toEqual([1, true]);
    expect(sprite.texture).toBe(texture);
    expect(texture.source).toBe(next);
    expect(texture.frame.x).toBe(20);
    // A clip that is gone keeps its last look.
    sheet.replace(asset({ other: at }), image());
    expect(sprite.texture).toBe(texture);
  });
});
