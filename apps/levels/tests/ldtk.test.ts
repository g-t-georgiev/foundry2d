import { readFileSync } from "node:fs";
import { levelsFromLdtk, type LevelEntity } from "@gs2d/contracts";
import { expect, it } from "vite-plus/test";
import { toLevelContract } from "../src/io/contractFormat";
import { deserializeProject } from "../src/io/projectFile";

const read = (path: string): unknown =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));

it("the Arcade maze as an LDtk project reads as the level this editor exports", () => {
  const preset = deserializeProject(read("../presets/pacman.gs2dlevel.json"));
  const exported = toLevelContract(preset, preset.levels[0]);
  const [maze] = levelsFromLdtk(
    read("../../../packages/contracts/tests/fixtures/maze.ldtk")
  ).levels;

  // What is to eat is entities there, in the middle of the grid's cells.
  const { collectibles, ...grids } = exported.grids;
  expect(maze.grids).toEqual(grids);
  const edible = { Dot: ["dot", "P10"], Energizer: ["energizer", "P50"] } as Record<
    string,
    [string, string]
  >;
  const cells = collectibles.cells.map(() => 0);
  for (const { type, x, y, fields } of maze.entities ?? []) {
    if (!edible[type]) continue;
    const [value, points] = edible[type];
    expect([x % 8, y % 8, fields!.points]).toEqual([4, 4, points]);
    cells[Math.floor(y / 8) * maze.columns + Math.floor(x / 8)] = collectibles.values[value];
  }
  expect(cells).toEqual(collectibles.cells);
  expect(maze.fields).toEqual(exported.fields);
  expect(maze.background).toBe(exported.background);
  // Ids are LDtk's own, and the characters have a layer of their own there.
  const plain = (entities: LevelEntity[] = []) =>
    entities
      .map(({ type, x, y, width, height, fields }) =>
        JSON.stringify([
          type,
          x,
          y,
          width,
          height,
          Object.keys(fields ?? {}).sort(),
          fields?.name,
          fields?.dir,
          fields?.inHouse,
        ])
      )
      .sort();
  expect(plain(maze.entities?.filter((e) => !edible[e.type]))).toEqual(plain(exported.entities));
});
