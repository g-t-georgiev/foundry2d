import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import {
  assetPath,
  assetPlace,
  assetProblems,
  clipsOfSprites,
  missingClips,
  validateManifest,
  type AnimationAsset,
  type GameManifest,
  type LevelAsset,
  type SpriteSheetAsset,
} from "../src";

const pilot = JSON.parse(
  readFileSync(new URL("./fixtures/gs2d.json", import.meta.url), "utf8")
) as GameManifest;

const sheet: SpriteSheetAsset = {
  version: 1,
  kind: "spritesheet",
  id: "actors",
  name: "Actors",
  image: "actors.png",
  width: 16,
  height: 16,
  frames: { "player/0": { x: 0, y: 0, w: 16, h: 16 } },
};

const level = (grids: LevelAsset["grids"], types: string[] = []): LevelAsset => ({
  version: 1,
  kind: "level",
  id: "1",
  name: "Maze",
  tileSize: 8,
  columns: 1,
  rows: 1,
  grids,
  entities: types.map((type, i) => ({
    type,
    id: `e${i}`,
    layer: "entities",
    x: 0,
    y: 0,
    width: 8,
    height: 8,
  })),
});

describe("gs2d.json places and requirements", () => {
  it("accepts the pilot game's manifest", () => {
    expect(validateManifest(pilot).errors).toEqual([]);
  });

  it("takes a dev server on this computer only", () => {
    const errors = (devServer: unknown) => validateManifest({ ...pilot, devServer }).errors;
    expect(errors("http://localhost:3000")).toEqual([]);
    expect(errors("http://127.0.0.1:3000/")).toEqual([]);
    for (const bad of ["https://studio.test", "http://localhost:3000/x", "localhost:3000", 3000]) {
      expect(errors(bad)).toHaveLength(1);
    }
  });

  it("names every problem with places and requirements", () => {
    const bad = {
      ...pilot,
      assets: {
        spritesheet: { dir: "sprites", file: "sheet.json", tools: ["levels", "sound"] },
        level: { file: "{id}.level.json" },
      },
      requires: {
        animation: { clips: ["a", "a"] },
        level: { grids: { collision: "wall" }, entities: [1] },
        sound: {},
      },
    };
    expect(validateManifest(bad).errors).toEqual([
      "assets.spritesheet.file must be a file name with {id} in it, ending in .json.",
      "assets.spritesheet.tools: sound can't write sprite sheets (pixel, packer, levels can).",
      "assets.level.dir must be a path inside the game's folder.",
      "requires.sound isn't something a game can require (animation, level).",
      "requires.animation.clips must be a list of different clip names.",
      "requires.level.grids must map grid names to lists of value names.",
      "requires.level.entities must be a list of different entity types.",
    ]);
  });

  it("resolves where each kind is written, with the defaults", () => {
    expect(assetPlace(pilot, "animation")).toEqual({
      dir: "public/assets/sprites",
      file: "{id}.animation.json",
      tools: ["pixel", "packer"],
    });
    expect(assetPath(pilot, "spritesheet", "actors")).toBe(
      "public/assets/sprites/actors.sheet.json"
    );
    expect(assetPath(pilot, "level", "1")).toBe("public/assets/levels/maze-1.level.json");
    expect(assetPath(pilot, "sound", "waka")).toBe("src/audio/sounds/waka.sound.json");
    const noLevels = { ...pilot, contracts: { spritesheet: 1 } };
    expect(assetPath(noLevels, "level", "1")).toBeNull();
  });

  it("says before writing what the game won't take", () => {
    expect(assetProblems(pilot, sheet, "packer")).toEqual([]);
    expect(assetProblems(pilot, sheet, "levels")).toEqual([
      "Arcade Maze Lab's gs2d.json lets Packer, Pixel write its sprite sheets, not Levels.",
    ]);
    const good = level(
      {
        collision: {
          values: { wall: 1, gate: 2, enemy_house: 3, tunnel: 4, no_up: 5 },
          cells: [0],
        },
        collectibles: { values: { dot: 1, energizer: 2 }, cells: [0] },
      },
      ["Player", "Enemy"]
    );
    expect(assetProblems(pilot, good, "levels")).toEqual([]);
    const bad = level({ collision: { values: { wall: 1 }, cells: [0] } }, ["Player", "Ghost"]);
    expect(assetProblems(pilot, bad, "levels")).toEqual([
      'The "collision" grid needs the values: gate, enemy_house, tunnel, no_up.',
      'Arcade Maze Lab needs a "collectibles" grid.',
      "Arcade Maze Lab doesn't know the entity types: Ghost.",
    ]);
    expect(assetProblems({ ...pilot, contracts: {} }, sheet)).toEqual([
      "Arcade Maze Lab doesn't read sprite sheets.",
    ]);
  });

  it("lists the required clips no animation gives yet", () => {
    const animation: AnimationAsset = {
      version: 1,
      kind: "animation",
      id: "actors-animation",
      name: "Actors",
      sheet: "actors",
      clips: {
        "player.move.left": { frames: [{ sprite: "player/0", ms: 100 }] },
        life: { frames: [{ sprite: "player/0", ms: 100 }] },
      },
    };
    expect(missingClips(pilot, [animation])).toEqual([
      "player.death",
      "enemy.frightened",
      "fruit.Cherry",
    ]);
    expect(missingClips({ ...pilot, requires: undefined }, [])).toEqual([]);
    // A sheet's frame names give clips too, as engines read them.
    const skin = {
      ...sheet,
      frames: Object.fromEntries(
        ["player.death/0", "player.death/1", "enemy.frightened_0001", "fruit.Cherry"].map((n) => [
          n,
          { x: 0, y: 0, w: 1, h: 1 },
        ])
      ),
    };
    expect(missingClips(pilot, [skin, animation])).toEqual([]);
    expect(missingClips(pilot, [skin])).toEqual(["player.move.left", "life"]);
  });

  it("reads clips from frame names, keeping single sprites by their own names", () => {
    expect([
      ...clipsOfSprites([
        "player.move.left/0",
        "walk_0001",
        "run-2",
        "jump.3",
        "idle (1)",
        "score.200",
        "life",
        "hero1",
      ]),
    ]).toEqual([
      "player.move.left/0",
      "player.move.left",
      "walk_0001",
      "walk",
      "run-2",
      "run",
      "jump.3",
      "jump",
      "idle (1)",
      "idle",
      "score.200",
      "score",
      "life",
      "hero1",
    ]);
  });
});
