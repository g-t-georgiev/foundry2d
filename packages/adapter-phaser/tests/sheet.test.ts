import { describe, expect, it, vi } from "vite-plus/test";
import type { SpriteSheetAsset } from "@gs2d/contracts";
import type { Scene } from "phaser";
import { PhaserSheet, type SheetSource } from "../src";
import { uprightLayout } from "../src/upright";

/*
 * The calls the adapter makes: Phaser itself doesn't run without a browser.
 * e2e/examples.spec.ts checks what it draws.
 */

const at = { x: 0, y: 0, w: 8, h: 8 };
const asset = (names: string[], scale = 1): SpriteSheetAsset => ({
  version: 1,
  kind: "spritesheet",
  id: "s",
  name: "s",
  image: "s.png",
  width: 64,
  height: 64,
  scale,
  frames: Object.fromEntries(names.map((n) => [n, at])),
});
const image = {} as SheetSource;

function fakeScene() {
  const anims = new Map<string, { frames: object[]; repeat: number }>();
  const sprite = {
    frame: { name: "run/1" },
    anims: { currentFrame: { index: 2 }, isPlaying: true, timeScale: 1, update: vi.fn() },
    play: vi.fn(),
    stop: vi.fn(),
    setTexture: vi.fn(),
    setScale: vi.fn(),
    once: vi.fn(),
  };
  const textures = { addAtlasJSONHash: vi.fn(), remove: vi.fn() };
  const scene = {
    textures,
    add: { sprite: vi.fn(() => sprite) },
    anims: {
      create: ({ key, ...rest }: { key: string; frames: object[]; repeat: number }) =>
        anims.set(key, rest),
      remove: (key: string) => anims.delete(key),
    },
  };
  return { scene: scene as unknown as Scene, anims, sprite, textures };
}

describe("turned sprites", () => {
  it("get places of their own under the sheet, once each", () => {
    const sheet = asset(["still"]);
    expect(uprightLayout(sheet)).toBeNull();
    const source = { x: 1, y: 1, w: 60, h: 20 };
    const wide = { x: 10, y: 0, w: 40, h: 6, rotated: true, source };
    const frames = { ...sheet.frames, wide, twin: wide, other: { ...wide, x: 20, w: 30 } };
    const found = uprightLayout({ ...sheet, frames })!;
    expect(found.asset.frames).toEqual({
      still: at,
      wide: { x: 0, y: 66, w: 40, h: 6, source },
      twin: { x: 0, y: 66, w: 40, h: 6, source },
      other: { x: 0, y: 74, w: 30, h: 6, source },
    });
    expect(found.turned).toHaveLength(2);
    expect([found.asset.width, found.asset.height]).toEqual([64, 80]);
  });
});

describe("a sheet in Phaser", () => {
  it("adds an atlas and an animation per clip", () => {
    const { scene, anims, textures } = fakeScene();
    new PhaserSheet(scene, "hero", asset(["run/0", "run/1"]), image);
    expect(textures.addAtlasJSONHash).toHaveBeenCalledWith("hero", image, expect.anything());
    expect(anims.get("hero:run")).toEqual({
      frames: [
        { key: "hero", frame: "run/0", duration: 100 },
        { key: "hero", frame: "run/1", duration: 100 },
      ],
      repeat: -1,
    });
  });

  it("plays a clip once asked, at the art's size", () => {
    const { scene, sprite } = fakeScene();
    const sheet = new PhaserSheet(scene, "hero", asset(["run/0", "run/1", "still"], 2), image);
    const made = sheet.play("run");
    expect(sprite.setScale).toHaveBeenCalledWith(0.5);
    sheet.change(made, "run");
    expect(sprite.play).toHaveBeenCalledTimes(1);
    sheet.change(made, "still");
    expect(sprite.play).toHaveBeenLastCalledWith("hero:still");
    expect(() => sheet.play("fly")).toThrow('called "fly"');
  });

  it("follows the game's own time once it is given", () => {
    const { scene, sprite } = fakeScene();
    const sheet = new PhaserSheet(scene, "hero", asset(["run/0", "run/1"]), image);
    sheet.play("run");
    expect(sprite.anims.timeScale).toBe(1);
    sheet.advance(0);
    expect(sprite.anims.update).not.toHaveBeenCalled();
    sprite.anims.update.mockImplementation(() => expect(sprite.anims.timeScale).toBe(1));
    sheet.advance(16);
    expect(sprite.anims.update).toHaveBeenCalledWith(0, 16);
    expect(sprite.anims.timeScale).toBe(0);
  });

  it("follows its files, going on from the frame shown", () => {
    const { scene, anims, sprite, textures } = fakeScene();
    const sheet = new PhaserSheet(scene, "hero", asset(["run/0", "run/1"]), image);
    sheet.play("run");
    sheet.replace(asset(["run/0", "run/1", "run/2"]), image);
    expect(textures.remove).toHaveBeenCalledWith("hero");
    expect(anims.get("hero:run")!.frames).toHaveLength(3);
    expect(sprite.setTexture).toHaveBeenLastCalledWith("hero", "run/1");
    expect(sprite.play).toHaveBeenLastCalledWith({ key: "hero:run", startFrame: 1 });
    // The clip is gone: another sprite, standing still.
    sprite.play.mockClear();
    sheet.replace(asset(["other"]), image);
    expect(sprite.setTexture).toHaveBeenLastCalledWith("hero", "other");
    expect(sprite.play).not.toHaveBeenCalled();
  });
});
