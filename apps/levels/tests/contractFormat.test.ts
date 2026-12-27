import { readFileSync } from "node:fs";
import {
  assetPath,
  cellName,
  checkGame,
  validateAsset,
  validateLevel,
  validateSpriteSheet,
  type GameManifest,
} from "@gs2d/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  contractJson,
  levelTilesets,
  tilesetSheet,
  toLevelContract,
} from "../src/io/contractFormat";
import { HistoryManager } from "@gs2d/core";
import { deserializeProject, serializeProject } from "../src/io/projectFile";
import { SetLevelPropertiesCommand } from "../src/model/commands";
import { layerIdFor } from "../src/model/LevelProject";
import { isOnSnapPoint } from "../src/model/entities";
import { createProjectFromPreset } from "../src/model/presets";
import { encodeTile } from "../src/model/tiles";

function setup() {
  const project = createProjectFromPreset("pacman");
  const level = project.levels[0];
  const collision = project.defs.layers.find((l) => l.identifier === "collision")!;
  const entities = project.defs.layers.find((l) => l.type === "Entities")!;
  const grid = level.doc.getLayer(layerIdFor(collision.uid))!;
  grid.set(0, 0, 1);
  grid.set(1, 0, 4);
  grid.set(2, 0, 9); // a value without a name
  const tileset = project.addTileset({
    identifier: "maze",
    tileSize: 8,
    spacing: 0,
    padding: 0,
    image: { dataUrl: "data:image/png;base64,AAAA", width: 32, height: 16, fileName: "maze.png" },
  });
  const art = project.addTilesLayer("walls_art", tileset.uid);
  level.doc.getLayer(layerIdFor(art.uid))!.set(2, 3, encodeTile(5, true));
  const ghost = project.defs.entities.find((e) => e.identifier === "Enemy")!;
  project.insertEntity(level, {
    iid: "extra-ghost",
    defUid: ghost.uid,
    layerUid: entities.uid,
    x: 108,
    y: 116,
    fields: {},
  });
  project.addLevelField("Int", "time");
  return { project, level, tileset };
}

describe("the Game Studio 2D level export", () => {
  it("writes a valid level contract with named values, tiles and entities", () => {
    const { project, level } = setup();
    const asset = toLevelContract(project, level);
    expect(validateLevel(asset).errors).toEqual([]);
    expect(validateAsset(asset).valid).toBe(true);
    const collision = asset.grids.collision;
    expect(collision.values).toMatchObject({ wall: 1, tunnel: 4 });
    expect(cellName(collision, 0, 0, asset.columns)).toBe("wall");
    expect(cellName(collision, 1, 0, asset.columns)).toBe("tunnel");
    expect(cellName(collision, 2, 0, asset.columns)).toBeNull();
    expect(asset.tiles!.walls_art).toMatchObject({ sheet: "maze" });
    expect(asset.tiles!.walls_art.cells[3 * asset.columns + 2]).toBe(encodeTile(5, true));
    expect(asset.entities).toContainEqual(
      expect.objectContaining({
        type: "Enemy",
        id: "extra-ghost",
        layer: "entities",
        x: 108,
        y: 116,
        pivot: { x: 0.5, y: 0.5 },
      })
    );
    expect(asset.fields).toMatchObject({
      wallColor: "#2121ff",
      time: expect.any(Number) as number,
    });
    expect(asset.background).toBe("#000000");
  });

  it("writes every tileset it uses as a sprite sheet holding its tile names", () => {
    const { project, level, tileset } = setup();
    expect(levelTilesets(project)).toEqual([tileset]);
    const sheet = tilesetSheet(tileset);
    expect(validateSpriteSheet(sheet).errors).toEqual([]);
    expect(sheet).toMatchObject({ id: "maze", image: "maze.png", width: 32, height: 16 });
    expect(sheet.frames.tile_5).toEqual({ x: 8, y: 8, w: 8, h: 8 });
    const names = toLevelContract(project, level).tiles!.walls_art.tileNames;
    expect(names).toEqual(Object.keys(sheet.frames));
  });

  it("writes number lists on one line, and the JSON reads back the same", () => {
    const { project, level } = setup();
    const asset = toLevelContract(project, level);
    const text = contractJson(asset);
    expect(JSON.parse(text)).toEqual(asset);
    expect(text).toMatch(/"cells": \[1, 4, 0, 0, /);
    expect(text.split("\n").length).toBeLessThan(500);
  });

  it("exports the arcade maze preset as the pilot game reads it", () => {
    const project = createProjectFromPreset("pacman");
    const asset = toLevelContract(project, project.levels[0]);
    expect(validateLevel(asset).errors).toEqual([]);
    // Back to front: the texts and HUD over the actors.
    expect(asset.drawOrder).toEqual(["collision", "collectibles", "entities", "hud"]);
    expect(asset.entities!.filter((e) => e.layer === "hud")).toHaveLength(14);
    const { collision, collectibles } = asset.grids;
    const at = (grid: typeof collision, col: number, row: number) =>
      cellName(grid, col, row, asset.columns);
    const count = (grid: typeof collision, name: string) =>
      grid.cells.filter((c) => c === grid.values[name]).length;
    expect(Object.keys(collision.values)).toEqual([
      "wall",
      "gate",
      "enemy_house",
      "tunnel",
      "no_up",
    ]);
    expect(Object.keys(collectibles.values)).toEqual(["dot", "energizer"]);
    expect([count(collectibles, "dot"), count(collectibles, "energizer")]).toEqual([240, 4]);
    expect([at(collision, 13, 15), at(collision, 14, 15)]).toEqual(["gate", "gate"]);
    expect(count(collision, "enemy_house")).toBe(18);
    expect([at(collision, 0, 17), at(collision, 27, 17)]).toEqual(["tunnel", "tunnel"]);
    expect([at(collision, 12, 14), at(collision, 15, 26)]).toEqual(["no_up", "no_up"]);
    for (const row of [0, 1, 2, 34, 35]) {
      expect(collision.cells.slice(row * 28, row * 28 + 28).every((c) => c === 0)).toBe(true);
    }
    const byId = Object.fromEntries((asset.entities ?? []).map((e) => [e.id, e]));
    expect(byId["nibble-spawn"]).toMatchObject({ type: "Nibble", x: 112, y: 212 });
    expect(byId["enemy-drift"]).toMatchObject({
      type: "Enemy",
      x: 96,
      y: 140,
      fields: { name: "DRIFT", inHouse: true, dir: "UP" },
    });
    expect(byId["scatter-mope"]).toMatchObject({ type: "ScatterTarget", x: 4, y: 284 });
    // Every actor stands on its type's snap points, as the game seats them.
    for (const instance of project.levels[0].entities) {
      const def = project.getEntityDef(instance.defUid)!;
      expect(isOnSnapPoint(def, instance, project.gridSize), instance.iid).toBe(true);
    }
    expect(asset.id).toBe("classic");
    expect(asset.name).toBe("Classic");
    expect(asset.fields).toEqual({
      wallColor: "#2121ff",
      dotColor: "#ffb8ae",
      gateColor: "#ffb8ff",
    });
  });

  it("passes the pilot game's check where its gs2d.json puts it", () => {
    const manifestText = readFileSync(
      new URL("../../../packages/contracts/tests/fixtures/gs2d.json", import.meta.url),
      "utf8"
    );
    const manifest = JSON.parse(manifestText) as GameManifest;
    const project = createProjectFromPreset("pacman");
    const asset = toLevelContract(project, project.levels[0]);
    const path = assetPath(manifest, "level", asset.id)!;
    expect(path).toBe("public/assets/levels/maze-classic.level.json");
    const report = checkGame(
      new Map([
        ["gs2d.json", manifestText],
        [path, contractJson(asset)],
      ])
    );
    expect(report.found.level).toEqual([path]);
    expect(report.errors).toEqual([]);
  });

  it("exports a level's display name, kept in the work file and undoable", () => {
    const project = createProjectFromPreset("blank");
    const level = project.levels[0];
    expect(toLevelContract(project, level).name).toBe(level.identifier);
    const history = new HistoryManager();
    history.execute(
      new SetLevelPropertiesCommand(project, level, { displayName: "  First steps " }, "Name")
    );
    expect(toLevelContract(project, level)).toMatchObject({
      id: level.identifier,
      name: "First steps",
    });
    const copy = deserializeProject(JSON.parse(JSON.stringify(serializeProject(project))));
    expect(copy.levels[0].displayName).toBe("First steps");
    history.undo();
    expect(level.displayName).toBeNull();
    expect(serializeProject(project).levels[0]).not.toHaveProperty("displayName");
  });
});
