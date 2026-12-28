import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import {
  brokenRules,
  levelsFromLdtk,
  ruleMistakes,
  validateManifest,
  type LevelAsset,
  type LevelEntity,
  type LevelRule,
} from "../src";

const maze = () =>
  levelsFromLdtk(JSON.parse(readFileSync(new URL("./fixtures/maze.ldtk", import.meta.url), "utf8")))
    .levels[0];

const entity = (type: string, x: number, y: number, fields = {}): LevelEntity => ({
  type,
  id: `${type} ${x} ${y} ${JSON.stringify(fields)}`,
  layer: "things",
  x,
  y,
  width: 8,
  height: 8,
  fields,
});
/** 4 × 3 cells of 10 pixels: a wall on the left, two gates beside each other. */
const level = (entities: LevelEntity[] = [], cells?: number[]): LevelAsset => ({
  version: 1,
  kind: "level",
  id: "one",
  name: "one",
  tileSize: 10,
  columns: 4,
  rows: 3,
  grids: {
    walls: { values: { wall: 1, gate: 2 }, cells: cells ?? [1, 0, 0, 0, 1, 2, 2, 0, 1, 0, 0, 0] },
  },
  entities,
});
const broken = (of: LevelAsset, ...rules: LevelRule[]) => brokenRules(of, { rules });

describe("the rules a game declares for its levels", () => {
  it("hold for the pilot game's maze", () => {
    const names = (type: string) =>
      new Set((maze().entities ?? []).filter((e) => e.type === type).map((e) => e.fields?.name));
    expect(names("Enemy").size).toBe(4);
    const rules: LevelRule[] = [
      { entity: "Nibble", count: 1, at: "row-seam" },
      { entity: "Enemy", each: { field: "name", values: [...names("Enemy")] as string[] } },
      { entity: "Dot", min: 1, at: "middle", on: { grid: "collision", values: [null, "no_up"] } },
      { grid: "collision", value: "gate", count: 2, together: "row" },
    ];
    expect(brokenRules(maze(), { rules, size: { columns: 28, rows: 36, tileSize: 8 } })).toEqual(
      []
    );
    expect(brokenRules(maze(), { size: { columns: 20, tileSize: 16 } })).toEqual([
      "Its cells must be 16 pixels, not 8.",
      "It must be 20 × 36 cells, not 28 × 36.",
    ]);
  });

  it("count entities and cells", () => {
    const one = level([entity("Player", 15, 5)]);
    expect(broken(one, { entity: "Player", count: 1 }, { entity: "Coin", max: 3 })).toEqual([]);
    expect(
      broken(
        one,
        { entity: "Player", count: 2 },
        { entity: "Coin", min: 1, why: "There is nothing to win." },
        { grid: "walls", value: "gate", max: 1 }
      )
    ).toEqual([
      'It needs exactly 2 of "Player", and has 1.',
      'It needs at least 1 of "Coin", and has 0. There is nothing to win.',
      'It needs at most 1 "gate" cells in "walls", and has 2.',
    ]);
  });

  it("ask for one entity with each value of a field", () => {
    const rule: LevelRule = { entity: "Enemy", each: { field: "name", values: ["A", "B", "C"] } };
    const named = (...names: string[]) =>
      level(names.map((name, i) => entity("Enemy", 15 + i * 10, 5, { name })));
    expect(broken(named("C", "A", "B"), rule)).toEqual([]);
    expect(broken(named("A", "A", "X"), rule)).toEqual([
      'It needs a "Enemy" with each name; missing: B, C.',
      'More than one "Enemy" has the name: A.',
      'The name of "Enemy" must be one of A, B, C; it isn\'t at (35, 5).',
    ]);
  });

  it("say where entities may stand", () => {
    const on: LevelRule = { entity: "Coin", on: { grid: "walls", values: [null] } };
    const inside = level([entity("Coin", 15, 5)]);
    expect(broken(inside, on, { entity: "Coin", at: "middle" })).toEqual([]);
    const outside = level([5, 45, -5].map((x) => entity("Coin", x, 5)));
    expect(broken(outside, on)).toEqual([
      '"Coin" must be on these cells of "walls": empty; it isn\'t at (5, 5), (45, 5), (-5, 5).',
    ]);
    const seam = level([entity("Coin", 20, 15)]);
    expect(broken(seam, { entity: "Coin", at: "row-seam" })).toEqual([]);
    expect(broken(seam, { entity: "Coin", at: "column-seam" })).toEqual([
      '"Coin" must stand on the seam between two cells of a column; it doesn\'t at (20, 15).',
    ]);
  });

  it("keep cells of a value together", () => {
    const gates = (...at: number[]) =>
      level(
        [],
        Array.from({ length: 12 }, (_, i) => (at.includes(i) ? 2 : 0))
      );
    const together = (how: "row" | "column" | "group") =>
      ({ grid: "walls", value: "gate", together: how }) as const;
    expect(broken(gates(5, 6), together("row"))).toEqual([]);
    expect(broken(gates(1, 5, 6), together("group"))).toEqual([]);
    expect(broken(gates(1, 5), together("column"))).toEqual([]);
    // The end of one row and the start of the next aren't neighbours.
    expect(broken(gates(3, 4), together("row"), together("group"))).toEqual([
      'The "gate" cells in "walls" must be side by side in one row.',
      'The "gate" cells in "walls" must be together.',
    ]);
  });

  it("are checked themselves", () => {
    expect(
      ruleMistakes(
        [
          { entity: "A", grid: "b" },
          { entity: "A", at: "corner", count: -1, colour: 1 },
          { grid: "b", together: "heap" },
          { entity: "A", each: { field: "name" }, on: { grid: "b", values: [] } },
        ],
        { width: 3 }
      )
    ).toEqual([
      "requires.level.size must give columns, rows and tileSize as numbers.",
      "requires.level.rules[0] must name an entity, or a grid and its value.",
      "requires.level.rules[1] has unknown parts: colour.",
      "requires.level.rules[1].count must be a whole number, 0 or more.",
      "requires.level.rules[1].at must be one of: middle, row-seam, column-seam.",
      "requires.level.rules[2].value must name one of the grid's values.",
      "requires.level.rules[2].together must be one of: row, column, group.",
      "requires.level.rules[3].each must be { field, values }, with different values.",
      "requires.level.rules[3].on must be { grid, values }, with different values.",
    ]);
    const manifest = {
      version: 1,
      game: "G",
      contracts: { level: 2 },
      assets: { level: "l" },
      requires: { level: { rules: {}, start: { entities: "Player" } } },
    };
    expect(validateManifest(manifest).errors).toEqual([
      "requires.level.rules must be a list.",
      "requires.level.start must be { grids, entities }, as requires.level has them.",
    ]);
  });
});
