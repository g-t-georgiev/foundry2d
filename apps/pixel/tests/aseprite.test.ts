import { readFileSync } from "node:fs";
import { HistoryManager } from "@gs2d/core";
import { readAseprite, readAsepriteLayers } from "@gs2d/formats";
import { describe, expect, it } from "vite-plus/test";
import { decodeSpriteFile, encodeSpriteFile, lossesOf } from "../src/io/aseprite";
import { fromProjectFile, toProjectFile } from "../src/io/project";
import { AddFrameCommand, MoveFrameCommand, RemoveFrameCommand } from "../src/model/commands";
import { DEFAULT_PALETTE, Sprite } from "../src/model/Sprite";

const drawing = (name: string) => {
  const url = new URL(
    `../../../packages/formats/tests/fixtures/aseprite/${name}.aseprite`,
    import.meta.url
  );
  return new File([readFileSync(url)], `${name}.aseprite`);
};
const bytesOf = async (blob: Blob | string) => new Uint8Array(await new Blob([blob]).arrayBuffer());
/** What the library keeps between opening and saving: plain JSON. */
const kept = (json: unknown): unknown => JSON.parse(JSON.stringify(json));
const ranges = (sprite: Sprite) => sprite.tags.map((t) => `${t.name} ${t.from}-${t.to}`);

describe("Aseprite drawings in Pixel", () => {
  it("opens one and saves the same drawing", async () => {
    const file = drawing("plain");
    const json = await decodeSpriteFile(file);
    expect(lossesOf(json)).toEqual([]);
    const { sprite, name } = fromProjectFile(kept(json));
    expect(name).toBe("plain");
    expect(sprite.doc.layers.map((l) => [l.name, l.visible, l.locked])).toEqual([
      ["Körper", true, false],
      ["shade", true, true],
      ["guide", false, false],
    ]);
    expect(sprite.palette).toEqual(["#000000", "#c82828", "#145adc"]);

    const saved = await bytesOf(
      await encodeSpriteFile(kept(toProjectFile(sprite, name)), "plain.aseprite")
    );
    expect(await readAsepriteLayers(saved)).toEqual(await readAsepriteLayers(await bytesOf(file)));
  });

  it("names what it can't keep, and forgets the list in its own work", async () => {
    const json = await decodeSpriteFile(drawing("extras"));
    expect(lossesOf(json)).toHaveLength(4);
    const { sprite } = fromProjectFile(kept(json));
    expect(lossesOf(toProjectFile(sprite, "extras"))).toEqual([]);
  });

  it("saves a new sprite with its FPS and palette, and reads them back", async () => {
    const sprite = Sprite.create(8, 4);
    sprite.setFps(12);
    sprite.insertFrame(sprite.createFrame(), 1);
    sprite.doc.layers[0].set(7, 3, 0x80332211);
    const file = await encodeSpriteFile(toProjectFile(sprite, "new"), "new.aseprite");
    const { frames } = await readAseprite(await bytesOf(file));
    expect(frames.map((f) => f.duration)).toEqual([83, 83]);
    expect(Array.from(frames[1].data.slice(-4))).toEqual([0x11, 0x22, 0x33, 0x80]);

    const again = fromProjectFile(await decodeSpriteFile(new File([file], "new.aseprite"))).sprite;
    expect([again.fps, again.frames.map((f) => f.duration)]).toEqual([12, [null, null]]);
    expect(again.palette).toEqual([...DEFAULT_PALETTE]);
    again.setPalette(["#112233"]);
    const changed = await encodeSpriteFile(toProjectFile(again, "new"), "new.ase");
    expect((await readAsepriteLayers(await bytesOf(changed))).drawing.palette).toEqual([
      [0x11, 0x22, 0x33, 255],
    ]);
  });

  it("keeps its own work files as they are, whatever they are called", async () => {
    const json = toProjectFile(Sprite.create(2, 2), "old");
    const text = await encodeSpriteFile(json, "old.gs2dsprite");
    expect(text).toBe(JSON.stringify(json));
    expect(await decodeSpriteFile(new File([text], "work.json"))).toEqual(kept(json));
    await expect(decodeSpriteFile(new File(["nope"], "x.aseprite"))).rejects.toThrow(
      "Not an Aseprite drawing."
    );
  });

  it("moves the tags with the frames, and undo puts them back", () => {
    const sprite = Sprite.create(2, 2);
    for (let i = 1; i < 5; i++) sprite.insertFrame(sprite.createFrame(), i);
    const tag = { direction: 0, repeat: 0, color: [0, 0, 0] as [number, number, number] };
    sprite.tags = [
      { ...tag, name: "walk", from: 0, to: 2 },
      { ...tag, name: "hit", from: 3, to: 3 },
    ];
    const history = new HistoryManager();
    // After the last frame of "walk": it becomes part of it.
    history.execute(new AddFrameCommand(sprite, sprite.createFrame(), 3));
    expect(ranges(sprite)).toEqual(["walk 0-3", "hit 4-4"]);
    history.execute(new RemoveFrameCommand(sprite, 0));
    expect(ranges(sprite)).toEqual(["walk 0-2", "hit 3-3"]);
    history.execute(new RemoveFrameCommand(sprite, 3));
    expect(ranges(sprite)).toEqual(["walk 0-2"]);
    history.execute(new MoveFrameCommand(sprite, 0, 1));
    expect(ranges(sprite)).toEqual(["walk 0-2"]);
    for (let i = 0; i < 4; i++) history.undo();
    expect(ranges(sprite)).toEqual(["walk 0-2", "hit 3-3"]);
    expect(sprite.frames).toHaveLength(5);
  });

  it("leaves out tags that make no sense in a work file", () => {
    const json = toProjectFile(Sprite.create(2, 2), "bad");
    const tag = { name: "a", from: 0, to: 0, direction: 0, repeat: 0, color: [1, 2, 3] };
    const tags = [tag, { ...tag, to: 4 }, { ...tag, color: "red" }, null];
    const { sprite } = fromProjectFile({ ...json, tags, drawing: { grid: "x" } });
    expect(sprite.tags).toEqual([tag]);
    expect(sprite.drawing).toBeNull();
  });
});

describe("Piskel's files in Pixel", () => {
  const sprite = Sprite.create(3, 2);
  sprite.doc.layers[0].data.set([0xff0000ff, 0x80123456, 0, 0, 0, 0xffffffff]);
  const piskel = async (change: object = {}) => {
    const text = await encodeSpriteFile(toProjectFile(sprite, "hero"), "hero.piskel");
    const json = JSON.parse(text as string) as { piskel: object };
    Object.assign(json.piskel, change);
    return new File([JSON.stringify(json)], "hero.piskel");
  };

  it("open and are saved as they were", async () => {
    const file = await piskel({ description: "The hero" });
    const json = await decodeSpriteFile(file);
    expect(lossesOf(json)).toEqual([]);
    const opened = fromProjectFile(kept(json));
    expect(opened.name).toBe("hero");
    expect(opened.sprite.doc.layers[0].data).toEqual(sprite.doc.layers[0].data);
    expect(await encodeSpriteFile(kept(json), "hero.piskel")).toBe(await file.text());
  });

  it("aren't written when they can't hold everything", async () => {
    const { sprite: tagged } = fromProjectFile(await decodeSpriteFile(drawing("plain")));
    await expect(encodeSpriteFile(toProjectFile(tagged, "a"), "a.piskel")).rejects.toThrow(
      "Piskel has no tags"
    );
  });

  it("open as a copy when frames are hidden, and say when they are damaged", async () => {
    expect(lossesOf(await decodeSpriteFile(await piskel({ hiddenFrames: [0] })))).toHaveLength(1);
    for (const text of [
      "",
      "{}",
      '{"modelVersion":2,"piskel":{"width":1,"height":1,"layers":["x"]}}',
    ])
      await expect(decodeSpriteFile(new File([text], "a.piskel"))).rejects.toThrow(
        "Piskel drawing"
      );
  });
});
