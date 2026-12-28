import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import {
  checkGame,
  levelsFromLdtk,
  nextLevelName,
  starterLdtk,
  validateManifest,
  type GameManifest,
} from "../src";

/** The Arcade maze as an LDtk project (scripts/preset-to-ldtk.ts). */
const text = readFileSync(new URL("./fixtures/maze.ldtk", import.meta.url), "utf8");
type Node = Record<string, unknown> & { layerInstances: Node[]; entityInstances: Node[] };
const project = () =>
  JSON.parse(text) as Record<string, unknown> & {
    levels: Node[];
    defs: { layers: Record<string, unknown>[] };
  };
const layer = (p: ReturnType<typeof project>, name: string) =>
  p.levels[0].layerInstances.find((l) => l.__identifier === name)!;

describe("reading LDtk projects as levels", () => {
  it("reads grids by name, entities at their pivot with the layer's offset, and the order", () => {
    const { levels, errors, skipped } = levelsFromLdtk(project());
    expect({ errors, skipped }).toEqual({ errors: [], skipped: [] });
    const [maze] = levels;
    expect(maze).toMatchObject({ id: "classic", tileSize: 8, columns: 28, rows: 36 });
    expect(maze.grids.collision.values).toMatchObject({ wall: 1 });
    expect(maze.grids.collision.cells).toHaveLength(28 * 36);
    expect(maze.drawOrder).toEqual(["collision", "collectibles", "entities", "actors", "hud"]);
    expect(Object.keys(maze.grids)).toEqual(["collision"]);
    const eaten = (type: string) => maze.entities!.filter((e) => e.type === type);
    expect([eaten("Dot").length, eaten("Energizer").length]).toEqual([240, 4]);
    expect(eaten("Dot")[0]).toMatchObject({
      layer: "collectibles",
      x: 12, // the middle of its cell
      y: 36,
      pivot: { x: 0.5, y: 0.5 },
      fields: { points: "P10" }, // a name from the project's enum
    });
    // On the seam between two cells: px is on the layer, moved by half a cell
    expect(maze.entities!.find((e) => e.type === "Nibble")).toMatchObject({
      layer: "actors",
      x: 112,
      y: 212,
      pivot: { x: 0.5, y: 0.5 },
      fields: { dir: "LEFT" },
    });
  });

  it("turns points into pixels and entity references into the contract's", () => {
    const p = project();
    const player = layer(p, "actors").entityInstances[0];
    player.fieldInstances = [
      { __identifier: "path", __type: "Array<Point>", __value: [{ cx: 1, cy: 2 }] },
      { __identifier: "door", __type: "EntityRef", __value: { entityIid: "e", levelIid: "l" } },
      { __identifier: "icon", __type: "Tile", __value: { x: 0, y: 0, w: 8, h: 8 } },
      { __identifier: "none", __type: "Int", __value: null },
    ];
    const read = levelsFromLdtk(p).levels[0].entities!.find((e) => e.id === player.iid)!;
    expect(read.fields).toEqual({
      path: [{ x: 16, y: 20 }], // the cell's centre, with the layer's 4 px
      door: { entity: "e", level: "l" },
      icon: null,
      none: null,
    });
  });

  it("refuses with a reason what it can't read", () => {
    const errorsOf = (change: (p: ReturnType<typeof project>) => void) => {
      const p = project();
      change(p);
      return levelsFromLdtk(p).errors.join(" ");
    };
    expect(levelsFromLdtk({ kind: "level" }).errors).toEqual(["This isn't an LDtk project."]);
    expect(errorsOf((p) => (p.jsonVersion = "1.4.1"))).toContain("saved by LDtk 1.4.1");
    expect(errorsOf((p) => (p.jsonVersion = "2.0.0"))).toContain("saved by LDtk 2.0.0");
    expect(errorsOf((p) => (p.levels = []))).toBe("The project has no levels.");
    expect(errorsOf((p) => p.levels.push(p.levels[0]))).toContain("the same name");
    expect(errorsOf((p) => Object.assign(p.levels[0], { layerInstances: null }))).toContain(
      "in a separate file"
    );
    expect(errorsOf((p) => (layer(p, "collision").__pxTotalOffsetX = 4))).toContain(
      "has an offset"
    );
    expect(errorsOf((p) => (layer(p, "collision").intGridCsv = [1]))).toContain("hold 1008 cells");
  });

  it("says which layers' tiles it left out", () => {
    const p = project();
    layer(p, "collision").autoLayerTiles = [{ px: [0, 0] }];
    expect(levelsFromLdtk(p).skipped).toEqual(['the tiles of the layer "collision"']);
  });
});

describe("a game that reads LDtk levels", () => {
  const manifest = {
    version: 1,
    game: "Maze",
    contracts: { level: 2 },
    assets: { level: "assets/levels" },
    requires: { level: { grids: { collision: ["wall", "lava"] } } },
  };

  it("declares the level contract's version 2, written by no studio tool", () => {
    expect(validateManifest(manifest).errors).toEqual([]);
    const place = (level: unknown) => validateManifest({ ...manifest, assets: { level } }).errors;
    expect(place({ dir: "a", file: "{id}.ldtk" })).toEqual([]);
    expect(place({ dir: "a", file: "{id}.json" })[0]).toContain("ending in .ldtk");
    expect(place({ dir: "a", tools: ["levels"] })[0]).toContain("LDtk writes");
    expect(validateManifest({ ...manifest, contracts: { level: 3 } }).errors[0]).toContain(
      "1 and 2"
    );
  });

  it("is checked level by level against what it requires", () => {
    const report = checkGame(
      new Map([
        ["gs2d.json", JSON.stringify(manifest)],
        ["assets/levels/maze.ldtk", text],
      ])
    );
    expect(report.found.level).toEqual(["assets/levels/maze.ldtk"]);
    expect(report.errors).toEqual([
      'assets/levels/maze.ldtk: Level "classic": The "collision" grid needs the values: lava.',
    ]);
  });
});

describe("a starter project for a game", () => {
  let n = 0;
  const options = { level: "level_1", newId: () => `id-${++n}` };
  const manifest = {
    version: 1,
    game: "Maze",
    contracts: { level: 2 },
    assets: { level: "levels" },
    requires: { level: { grids: { collision: ["wall", "gate"] }, entities: ["Player", "Fruit"] } },
  } as GameManifest;

  it("has the layers, values and entities gs2d.json asks for, and one empty level", () => {
    const starter = starterLdtk(manifest, options);
    const { levels, errors } = levelsFromLdtk(starter);
    expect(errors).toEqual([]);
    expect(levels).toHaveLength(1);
    expect(levels[0]).toMatchObject({ id: "level_1", columns: 20, rows: 15, entities: [] });
    expect(levels[0].grids.collision.values).toEqual({ wall: 1, gate: 2 });
    expect(levels[0].drawOrder).toEqual(["collision", "entities"]);
    const { defs } = starter as { defs: { entities: { identifier: string }[] } };
    expect(defs.entities.map((e) => e.identifier)).toEqual(["Player", "Fruit"]);
    const files = new Map([
      ["gs2d.json", JSON.stringify(manifest)],
      ["levels/level_1.ldtk", JSON.stringify(starter)],
    ]);
    expect(checkGame(files).errors).toEqual([]);
  });

  it("is the game's own project with nothing placed, when it has one", () => {
    const like = project();
    const starter = starterLdtk(manifest, { ...options, like }) as ReturnType<typeof project>;
    expect(starter.defs).toEqual(like.defs); // fields, enums, colours, offsets
    expect(like).toEqual(project()); // left as it was
    const [level] = levelsFromLdtk(starter).levels;
    expect(level).toMatchObject({ id: "level_1", columns: 28, rows: 36, entities: [] });
    expect(new Set(level.grids.collision.cells)).toEqual(new Set([0]));
    expect(level.drawOrder).toEqual(["collision", "collectibles", "entities", "actors", "hud"]);
    expect(level.fields).toEqual(levelsFromLdtk(like).levels[0].fields);
    const iids = (p: object) => JSON.stringify(p).match(/"iid":"[^"]*"/g)!;
    expect(iids(starter).filter((id) => iids(like).includes(id))).toEqual([]);
  });

  it("keeps what every level of the game starts with", () => {
    const like = project();
    const start = { grids: { collision: ["gate", "enemy_house"] }, entities: ["Nibble"] };
    const asks: GameManifest = { ...manifest, requires: { level: { start } } };
    expect(validateManifest(asks).errors).toEqual([]);
    const starter = starterLdtk(asks, { ...options, like });
    const [before] = levelsFromLdtk(like).levels;
    const [level] = levelsFromLdtk(starter).levels;
    const { gate, enemy_house: house } = before.grids.collision.values;
    expect(level.grids.collision.cells).toEqual(
      before.grids.collision.cells.map((c) => (c === gate || c === house ? c : 0))
    );
    expect(level.grids.collision.cells).toContain(gate);
    const [nibble] = before.entities!.filter((e) => e.type === "Nibble");
    expect(level.entities).toEqual([{ ...nibble, id: expect.any(String) as string }]);
    expect(level.entities![0].id).not.toBe(nibble.id);
  });

  it("starts from gs2d.json when the game's project can't be used", () => {
    const like = { ...project(), externalLevels: true };
    const starter = starterLdtk(manifest, { ...options, like });
    expect(levelsFromLdtk(starter).levels[0]).toMatchObject({ columns: 20 });
    expect(nextLevelName(["classic", "Level_1", "level_3"])).toBe("level_2");
  });
});
