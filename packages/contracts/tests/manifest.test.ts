import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import {
  assetPath,
  assetPlace,
  assetProblems,
  clipsOfSprites,
  missingClips,
  scaledFile,
  scaleFor,
  sheetScales,
  soundFormats,
  soundPath,
  checkGame,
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
      "Nombit's gs2d.json lets Packer, Pixel write its sprite sheets, not Levels.",
    ]);
    const good = level(
      {
        collision: {
          values: { wall: 1, gate: 2, enemy_house: 3, tunnel: 4, no_up: 5 },
          cells: [0],
        },
        collectibles: { values: { dot: 1, energizer: 2 }, cells: [0] },
      },
      ["Nibble", "Enemy"]
    );
    expect(assetProblems(pilot, good, "levels")).toEqual([]);
    const bad = level({ collision: { values: { wall: 1 }, cells: [0] } }, ["Nibble", "Ghost"]);
    expect(assetProblems(pilot, bad, "levels")).toEqual([
      'The "collision" grid needs the values: gate, enemy_house, tunnel, no_up.',
      'Nombit needs a "collectibles" grid.',
      "Nombit doesn't know the entity types: Ghost.",
    ]);
    expect(assetProblems({ ...pilot, contracts: {} }, sheet)).toEqual([
      "Nombit doesn't read sprite sheets.",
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
        "nibble.move.left": { frames: [{ sprite: "player/0", ms: 100 }] },
        life: { frames: [{ sprite: "player/0", ms: 100 }] },
      },
    };
    expect(missingClips(pilot, [animation])).toEqual([
      "nibble.death",
      "enemy.frightened",
      "fruit.Cherry",
    ]);
    expect(missingClips({ ...pilot, requires: undefined }, [])).toEqual([]);
    // A sheet's frame names give clips too, as engines read them.
    const skin = {
      ...sheet,
      frames: Object.fromEntries(
        ["nibble.death/0", "nibble.death/1", "enemy.frightened_0001", "fruit.Cherry"].map((n) => [
          n,
          { x: 0, y: 0, w: 1, h: 1 },
        ])
      ),
    };
    expect(missingClips(pilot, [skin, animation])).toEqual([]);
    expect(missingClips(pilot, [skin])).toEqual(["nibble.move.left", "life"]);
  });

  it("reads clips from frame names, keeping single sprites by their own names", () => {
    expect([
      ...clipsOfSprites([
        "nibble.move.left/0",
        "walk_0001",
        "run-2",
        "jump.3",
        "idle (1)",
        "score.200",
        "life",
        "hero1",
      ]),
    ]).toEqual([
      "nibble.move.left/0",
      "nibble.move.left",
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

describe("sound sets", () => {
  const game = (place: object, formats = ["json", "wav"]) =>
    ({
      version: 1,
      game: "Nombit",
      contracts: { sound: { version: 1, formats } },
      assets: { sound: { dir: "sounds", ...place } },
    }) as GameManifest;
  const sets = game({ sets: "sounds/sets/" });

  it("each have a folder, with files named as the game's own", () => {
    expect(validateManifest(sets).errors).toEqual([]);
    expect(assetPlace(sets, "sound")).toMatchObject({ dir: "sounds", sets: "sounds/sets" });
    expect(soundPath(sets, "coin", "json", "arcade")).toBe("sounds/sets/arcade/coin.sound.json");
    expect(soundPath(sets, "coin", "wav", "arcade")).toBe("sounds/sets/arcade/coin.wav");
    expect(soundPath(sets, "coin", "wav")).toBe("sounds/coin.wav");
    for (const name of ["", "..", "a/b", "a b"]) {
      expect(soundPath(sets, "coin", "wav", name)).toBeNull();
    }
    expect(soundPath(game({}), "coin", "wav", "arcade")).toBeNull();
  });

  it("are inside the game's folder, and only for sounds", () => {
    expect(validateManifest(game({ sets: "../sets" })).errors).toEqual([
      "assets.sound.sets must be a path inside the game's folder.",
    ]);
    const levels = {
      ...sets,
      contracts: { level: 1 },
      assets: { level: { dir: "levels", sets: "sets" } },
    };
    expect(validateManifest(levels).errors).toEqual(["assets.level.sets: only sounds have sets."]);
  });

  it("are checked like the game's own sounds, and only replace those", () => {
    const report = checkGame(
      new Map([
        ["gs2d.json", JSON.stringify(sets)],
        ["sounds/coin.wav", ""],
        ["sounds/sets/arcade/coin.sound.json", "{}"],
        ["sounds/sets/arcade/con.wav", ""],
        ["sounds/sets/arcade/old/coin.wav", ""],
        ["sounds/sets/readme.wav", ""],
      ])
    );
    expect(report.found.sound).toEqual([
      "sounds/coin.wav",
      "sounds/sets/arcade/coin.sound.json",
      "sounds/sets/arcade/con.wav",
    ]);
    expect(report.errors[0]).toBe("sounds/sets/arcade/coin.sound.json: version must be 1.");
    expect(report.warnings).toEqual([
      'sounds/sets/arcade/con.wav: the game has no sound "con" of its own.',
    ]);
  });
});

describe("sheet resolutions", () => {
  const game = (use: unknown): GameManifest =>
    ({
      version: 1,
      game: "G",
      contracts: { spritesheet: use },
      assets: { spritesheet: "s" },
    }) as GameManifest;

  it("are 1× alone unless the game asks for more", () => {
    expect(sheetScales(game(1))).toEqual([1]);
    expect(sheetScales(game({ version: 1 }))).toEqual([1]);
    expect(sheetScales(game({ version: 1, scales: [3, 1] }))).toEqual([1, 3]);
    expect(validateManifest(game({ version: 1, scales: [3, 1] })).errors).toEqual([]);
    for (const scales of [[], [2], [1, 1], [1, 1.5], [1, 5], 2]) {
      expect(validateManifest(game({ version: 1, scales })).errors).toEqual([
        "contracts.spritesheet.scales must list 1 and any others of: 2, 3, 4.",
      ]);
    }
  });

  it("have files of their own, and one for each screen", () => {
    expect(scaledFile("a/hero.sheet.json", 1)).toBe("a/hero.sheet.json");
    expect(scaledFile("a/hero.sheet.json", 2)).toBe("a/hero@2x.sheet.json");
    expect(scaledFile("a.b/hero.png", 3)).toBe("a.b/hero@3x.png");
    expect([1, 1.5, 2, 4].map((density) => scaleFor([3, 1, 2], density))).toEqual([1, 2, 2, 3]);
    expect(scaleFor([1], 2)).toBe(1);
  });
});

describe("sound formats", () => {
  const game = (sound: GameManifest["contracts"]["sound"]): GameManifest => ({
    version: 1,
    game: "Nombit",
    contracts: { sound },
    assets: { sound: { dir: "sounds", file: "sfx-{id}.sound.json" } },
  });

  it("are the notes unless the game says otherwise", () => {
    expect(soundFormats(game(1))).toEqual(["json"]);
    const both = game({ version: 1, formats: ["wav", "json"] });
    expect(validateManifest(both).errors).toEqual([]);
    expect(soundFormats(both)).toEqual(["wav", "json"]);
    expect(soundPath(both, "coin", "wav")).toBe("sounds/sfx-coin.wav");
    expect(soundPath(both, "coin", "json")).toBe("sounds/sfx-coin.sound.json");
  });

  it("must be known ones, for sounds only", () => {
    for (const formats of [[], ["flac"], ["wav", "wav"], "wav"]) {
      const { errors } = validateManifest(game({ version: 1, formats } as never));
      expect(errors).toEqual([
        "contracts.sound.formats must list different ones of: json, wav, ogg, mp3.",
      ]);
    }
    const levels = {
      ...game(1),
      contracts: { level: { version: 1, formats: ["wav"] } },
      assets: {},
    };
    expect(validateManifest(levels).errors).toEqual([
      "contracts.level.formats: only sounds have formats.",
    ]);
  });

  it("are all found by the game check", () => {
    const manifest = game({ version: 1, formats: ["wav"] });
    const report = checkGame(
      new Map([
        ["gs2d.json", JSON.stringify(manifest)],
        ["sounds/coin.wav", ""],
        ["sounds/coin.ogg", ""],
        ["sounds/sfx-old.sound.json", "{ nope"],
      ])
    );
    expect(report).toMatchObject({
      errors: [],
      warnings: [],
      found: { sound: ["sounds/coin.wav"] },
    });
  });
});
