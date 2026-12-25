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

  expect(maze.grids).toEqual(exported.grids);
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
  expect(plain(maze.entities)).toEqual(plain(exported.entities));
});
