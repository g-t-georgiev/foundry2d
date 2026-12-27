import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodePng, writePiskel } from "@gs2d/atlas";
import type { SpriteSheetAsset } from "@gs2d/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { packGame, reportLines } from "../node/packGame";
import { gs2dPack } from "../node/plugin";
import { drawingSprites, ownSprites } from "../src/io/drawings";
import { ImageStore } from "../src/io/images";
import { fromPackFile, toPackFile } from "../src/io/packFile";
import { PackProject } from "../src/model/PackProject";

const FIXTURES = new URL("../../../packages/formats/tests/fixtures/aseprite/", import.meta.url);
const drawing = (name: string) =>
  new Uint8Array(readFileSync(new URL(`${name}.aseprite`, FIXTURES)));

describe("Aseprite drawings as sprites", () => {
  it("are named after their tags, not their file; frames outside every tag are reported", async () => {
    const { sprites, notes } = await drawingSprites(drawing("layers"), "art/hero.aseprite");
    expect(sprites.map((s) => s.name)).toEqual([
      "player.move.left/0",
      "player.move.left/1",
      "player.move.left/2",
      "turn/0",
      "turn/1",
      "fruit.Cherry/0",
    ]);
    expect(notes).toEqual(["left out frame 5 of art/hero.aseprite, outside every tag"]);
  });

  it("are named after their file without tags, numbered when there are several frames", async () => {
    const one = await drawingSprites(drawing("gray"), "art/wall.ase");
    expect(one.sprites.map((s) => s.name)).toEqual(["art/wall"]);
    const many = await drawingSprites(drawing("order"), "art/wall.aseprite");
    expect(many.sprites.map((s) => s.name).slice(0, 2)).toEqual(["art/wall_0", "art/wall_1"]);
  });

  it("come from Piskel's files too, their layers over each other", async () => {
    const red = new Uint8ClampedArray([255, 0, 0, 255]);
    const clear = new Uint8ClampedArray([0, 0, 255, 128]);
    const layer = { name: "a", visible: true, locked: false, opacity: 255 };
    const { text } = await writePiskel(
      {
        width: 1,
        height: 1,
        layers: [layer, { ...layer, name: "b" }],
        frames: [
          { duration: 100, cels: [red, null] },
          { duration: 100, cels: [red, clear] },
        ],
        tags: [],
        palette: [],
        grid: [0, 0, 16, 16],
      },
      "hero"
    );
    const { sprites } = await drawingSprites(new TextEncoder().encode(text), "art/hero.piskel");
    expect(sprites.map((s) => [s.name, ...s.image.data])).toEqual([
      ["art/hero_0", 255, 0, 0, 255],
      ["art/hero_1", 127, 0, 128, 255],
    ]);
  });

  it("never overwrite a clip of another drawing", async () => {
    const owners = new Map<string, string>();
    const read = await drawingSprites(drawing("layers"), "a.aseprite");
    expect(ownSprites(read, "a.aseprite", owners).clash).toBe(false);
    expect(ownSprites(read, "a.aseprite", owners).sprites).toHaveLength(6); // saved again
    const second = ownSprites({ ...read, notes: [] }, "b.aseprite", owners);
    expect(second).toMatchObject({ sprites: [], clash: true });
    expect(second.notes).toContain('"turn" is in a.aseprite and b.aseprite; a.aseprite is used');
  });

  it("import into Packer, marked in the work file", async () => {
    const file = (name: string) => ({
      file: new File([drawing("layers")], name),
      path: `art/${name}`,
    });
    const read = await new ImageStore().read([file("a.aseprite"), file("b.ase")]);
    expect(read.failed).toEqual([]);
    expect(read.clashes).toEqual(["art/b.ase"]);
    expect(read.names.get("art/b.ase")).toEqual([]);
    const project = new PackProject();
    expect(project.addImages(read.images)).toEqual({ added: 6, updated: 0 });
    const again = fromPackFile(JSON.parse(JSON.stringify(toPackFile(project))));
    expect(again.images.every((i) => i.drawing)).toBe(true);
    const bad = await new ImageStore().read([
      { file: new File([new Uint8Array(200)], "t"), path: "t.aseprite" },
    ]);
    expect(bad.failed[0]).toMatch(/^t\.aseprite \(/);
  });
});

describe("packing without a window", () => {
  let game: string;
  const manifest = {
    version: 1,
    game: "Test",
    contracts: { spritesheet: 1 },
    assets: { spritesheet: "assets/sprites" },
    workFiles: "art",
  };
  const write = (path: string, data: unknown) =>
    writeFileSync(
      join(game, path),
      data instanceof Uint8Array ? data : JSON.stringify(data, null, 2)
    );
  const pack = (sprites: unknown[] = [], settings: object = {}) => ({
    format: "gs2d.pack",
    version: 1,
    name: "arcade",
    settings: { drawings: true, ...settings },
    sprites,
  });
  const sheet = () =>
    JSON.parse(
      readFileSync(join(game, "assets/sprites/arcade.sheet.json"), "utf8")
    ) as SpriteSheetAsset;

  beforeEach(() => {
    game = mkdtempSync(join(tmpdir(), "gs2d-pack-"));
    mkdirSync(join(game, "art/actors"), { recursive: true });
    write("gs2d.json", manifest);
    write("art/arcade.gs2dpack", pack());
    write("art/actors/hero.aseprite", drawing("layers"));
  });
  afterEach(() => rmSync(game, { recursive: true, force: true }));

  it("writes the sheet where gs2d.json says, and only what changed", async () => {
    const [report] = await packGame(game);
    expect(report.error).toBeUndefined();
    expect(report.written).toEqual([
      "assets/sprites/arcade.png",
      "assets/sprites/arcade.sheet.json",
    ]);
    expect(Object.keys(sheet().frames)).toContain("player.move.left/2");
    const png = readFileSync(join(game, "assets/sprites/arcade.png"));
    const { width, height } = await decodePng(new Uint8Array(png));
    expect([width, height]).toEqual([sheet().width, sheet().height]);
    const [again] = await packGame(game);
    expect(again.written).toEqual([]);
    expect(reportLines(again)[0]).toBe("art/arcade.gs2dpack: 6 sprites, already up to date");
  });

  it("reads sprites of drawings from the drawings, keeping pivots and other sprites", async () => {
    const store = new ImageStore();
    const hero = { file: new File([drawing("layers")], "h"), path: "art/actors/hero.aseprite" };
    const { images } = await store.read([hero]);
    const project = new PackProject();
    project.addImages([
      ...images,
      { ...images[0], name: "old.clip/0" }, // its tag is gone from the drawing
      { ...images[0], name: "logo", drawing: undefined },
    ]);
    project.setPivot([project.sprites.find((s) => s.name === "turn/0")!.id], { x: 0.5, y: 1 });
    project.setSettings({ drawings: true });
    write("art/arcade.gs2dpack", toPackFile(project));
    await packGame(game);
    const { frames } = JSON.parse(
      readFileSync(join(game, "assets/sprites/untitled.sheet.json"), "utf8")
    ) as SpriteSheetAsset;
    expect(Object.keys(frames)).toContain("logo");
    expect(Object.keys(frames)).not.toContain("old.clip/0");
    expect(frames["turn/0"].pivot).toEqual({ x: 0.5, y: 1 });
  });

  it("leaves the game's sheet alone when a drawing can't be read", async () => {
    await packGame(game);
    const before = readFileSync(join(game, "assets/sprites/arcade.png"));
    write("art/actors/hero.aseprite", drawing("layers").slice(0, 900));
    const [report] = await packGame(game);
    expect(report.error).toMatch(/^art\/actors\/hero\.aseprite: .*partly saved/);
    expect(readFileSync(join(game, "assets/sprites/arcade.png"))).toEqual(before);
  });

  it("only packs what asks for it, and refuses two packs for one sheet", async () => {
    write("art/other.gs2dpack", pack([], { drawings: false }));
    expect(await packGame(game)).toHaveLength(1);
    cpSync(join(game, "art/arcade.gs2dpack"), join(game, "art/second.gs2dpack"));
    const [, second] = await packGame(game);
    expect(second.error).toBe(
      "art/arcade.gs2dpack writes assets/sprites/arcade.png too; rename one."
    );
    rmSync(join(game, "gs2d.json"));
    await expect(packGame(game)).rejects.toThrow("gs2d.json is missing");
  });

  it("runs in a dev server: at the start and after a drawing is saved", async () => {
    const said: string[] = [];
    const log = (text: string) => void said.push(text);
    let changed: (event: string, path: string) => void = () => {};
    gs2dPack().configureServer({
      config: { root: game, logger: { info: log, warn: log, error: log } },
      watcher: { add: () => {}, on: (_, listener) => (changed = listener) },
    });
    await expect.poll(() => said).toHaveLength(2); // what was packed, and the note
    write("art/actors/hero.aseprite", drawing("gray"));
    changed("change", join(game, "notes.txt"));
    changed("change", join(game, "art/actors/hero.aseprite"));
    await expect.poll(() => said, { timeout: 3000 }).toHaveLength(3);
    expect(said[2]).toContain("[gs2d] art/arcade.gs2dpack: 1 sprite, wrote");
    expect(Object.keys(sheet().frames)).toEqual(["art/actors/hero"]);
  });
});
