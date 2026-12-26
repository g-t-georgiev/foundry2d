/**
 * Rebuilds Levels' arcade maze preset (apps/levels/presets/pacman.gs2dlevel.json)
 * from the pilot game's classic map and the names it reads (docs/contracts.md,
 * "The pilot game's names"). Run with `vpx scripts/pacman-preset.ts`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deserializeProject, serializeProject } from "../apps/levels/src/io/projectFile";
import { layerIdFor } from "../apps/levels/src/model/LevelProject";
import type { FieldDef } from "../apps/levels/src/model/types";

const file = fileURLToPath(
  new URL("../apps/levels/presets/pacman.gs2dlevel.json", import.meta.url)
);
const TILE = 8;

/** The game's classic map (src/game/mazes.ts): `#` wall, `.` dot, `o` energizer, `-` gate, `H` enemy house, `T` tunnel. */
const MAP = [
  "                            ",
  "                            ",
  "                            ",
  "############################",
  "#............##............#",
  "#.####.#####.##.#####.####.#",
  "#o####.#####.##.#####.####o#",
  "#.####.#####.##.#####.####.#",
  "#..........................#",
  "#.####.##.########.##.####.#",
  "#.####.##.########.##.####.#",
  "#......##....##....##......#",
  "######.##### ## #####.######",
  "     #.##### ## #####.#     ",
  "     #.##          ##.#     ",
  "     #.## ###--### ##.#     ",
  "######.## #HHHHHH# ##.######",
  "TTTTTT.   #HHHHHH#   .TTTTTT",
  "######.## #HHHHHH# ##.######",
  "     #.## ######## ##.#     ",
  "     #.##          ##.#     ",
  "     #.## ######## ##.#     ",
  "######.## ######## ##.######",
  "#............##............#",
  "#.####.#####.##.#####.####.#",
  "#.####.#####.##.#####.####.#",
  "#o..##.......  .......##..o#",
  "###.##.##.########.##.##.###",
  "###.##.##.########.##.##.###",
  "#......##....##....##......#",
  "#.##########.##.##########.#",
  "#.##########.##.##########.#",
  "#..........................#",
  "############################",
  "                            ",
  "                            ",
];
/** Where enemies can't turn up (the game's specialNoUpTiles). */
const NO_UP = [
  [12, 14],
  [15, 14],
  [12, 26],
  [15, 26],
];

const raw = JSON.parse(readFileSync(file, "utf8")) as { preset: unknown };
const project = deserializeProject(raw);
const level = project.levels[0];

// Fresh definitions: the old layers, entities and enums go.
for (const uid of project.defs.entities.map((d) => d.uid)) project.removeEntityDef(uid);
for (const uid of project.defs.enums.map((d) => d.uid)) project.removeEnum(uid);
for (const uid of project.defs.levelFields.map((f) => f.uid)) project.removeLevelField(uid);
const oldLayers = project.defs.layers.map((l) => l.uid);
for (const uid of oldLayers.slice(0, -1)) project.removeLayerDef(uid);

const collision = project.addIntGridLayer("collision", [
  { value: 1, identifier: "wall", color: "#2121ff" },
  { value: 2, identifier: "gate", color: "#ffb8ff" },
  { value: 3, identifier: "enemy_house", color: "#6b3f6b" },
  { value: 4, identifier: "tunnel", color: "#9a9a9a" },
  { value: 5, identifier: "no_up", color: "#ff9900" },
]);
const collectibles = project.addIntGridLayer("collectibles", [
  { value: 1, identifier: "dot", color: "#ffb8ae" },
  { value: 2, identifier: "energizer", color: "#ff8a65" },
]);
project.removeLayerDef(oldLayers.at(-1)!);
const entities = project.addEntitiesLayer("entities");
/** The texts and HUD, drawn over the actors (layers set the draw order, back to front). */
const hud = project.addEntitiesLayer("hud");

const walls = level.doc.getLayer(layerIdFor(collision.uid))!;
const food = level.doc.getLayer(layerIdFor(collectibles.uid))!;
const WALLS: Record<string, number> = { "#": 1, "-": 2, H: 3, T: 4 };
const FOOD: Record<string, number> = { ".": 1, o: 2 };
MAP.forEach((line, row) => {
  line.split("").forEach((char, col) => {
    if (WALLS[char]) walls.set(col, row, WALLS[char]);
    if (FOOD[char]) food.set(col, row, FOOD[char]);
  });
});
for (const [col, row] of NO_UP) walls.set(col, row, 5);

const ENEMIES = [
  ["BLINKY", "#ff0000"],
  ["PINKY", "#ffb8ff"],
  ["INKY", "#00ffff"],
  ["CLYDE", "#ffb852"],
] as const;
const enemyEnum = project.addEnum("EnemyName");
for (const [id, color] of ENEMIES) {
  project.addEnumValue(enemyEnum.uid, id);
  project.updateEnumValue(enemyEnum.uid, id, { color });
}
const dirEnum = project.addEnum("Dir");
// Levels colours an entity by its first Enum field: the player's is `dir`, so it stays yellow.
for (const id of ["LEFT", "RIGHT", "UP", "DOWN"]) {
  project.addEnumValue(dirEnum.uid, id);
  project.updateEnumValue(dirEnum.uid, id, { color: "#ffff00" });
}

const field = (
  entityUid: number,
  type: FieldDef["type"],
  identifier: string,
  patch: Partial<FieldDef>
) => {
  const f = project.addField(entityUid, type, identifier)!;
  project.updateField(entityUid, f.uid, patch);
  return f;
};

const player = project.addEntityDef("Player", {
  snapX: "line",
  snapY: "centre",
  color: "#ffff00",
  width: 16,
  height: 16,
  shape: "ellipse",
  maxPerLevel: 1,
});
const playerDir = field(player.uid, "Enum", "dir", { enumUid: dirEnum.uid, defaultValue: "LEFT" });
const enemy = project.addEntityDef("Enemy", {
  snapX: "line",
  snapY: "centre",
  color: "#ff0000",
  width: 16,
  height: 16,
  maxPerLevel: 4,
});
const enemyName = field(enemy.uid, "Enum", "name", {
  enumUid: enemyEnum.uid,
  defaultValue: "BLINKY",
});
const inHouse = field(enemy.uid, "Bool", "inHouse", { defaultValue: false });
const enemyDir = field(enemy.uid, "Enum", "dir", { enumUid: dirEnum.uid, defaultValue: "LEFT" });
const fruit = project.addEntityDef("Fruit", {
  snapX: "line",
  snapY: "centre",
  color: "#e5484d",
  width: 16,
  height: 16,
  shape: "ellipse",
  maxPerLevel: 1,
});
const target = project.addEntityDef("ScatterTarget", {
  snapX: "centre",
  snapY: "centre",
  color: "#8a8a8a",
  width: TILE,
  height: TILE,
  maxPerLevel: 4,
});
const targetName = field(target.uid, "Enum", "name", {
  enumUid: enemyEnum.uid,
  defaultValue: "BLINKY",
});

/** The game's seat for a pair of tiles: on the seam after `col`, on the row's centre line. */
const seam = (col: number, row: number) => ({ x: (col + 1) * TILE, y: row * TILE + TILE / 2 });
const place = (
  iid: string,
  defUid: number,
  at: { x: number; y: number },
  fields: Record<number, unknown>,
  layerUid = entities.uid
) =>
  project.insertEntity(level, {
    iid,
    defUid,
    layerUid,
    ...at,
    fields: Object.fromEntries(Object.entries(fields)) as never,
  });

place("player-spawn", player.uid, seam(13, 26), { [playerDir.uid]: "LEFT" });
const SEATS = {
  BLINKY: [13, 14, false, "LEFT"],
  PINKY: [13, 17, true, "DOWN"],
  INKY: [11, 17, true, "UP"],
  CLYDE: [15, 17, true, "UP"],
} as const;
for (const [name, [col, row, house, dir]] of Object.entries(SEATS)) {
  place(`enemy-${name.toLowerCase()}`, enemy.uid, seam(col, row), {
    [enemyName.uid]: name,
    [inHouse.uid]: house,
    [enemyDir.uid]: dir,
  });
}
place("fruit-spawn", fruit.uid, seam(13, 20), {});
const TARGETS = { BLINKY: [25, 0], PINKY: [2, 0], INKY: [27, 35], CLYDE: [0, 35] } as const;
for (const [name, [col, row]] of Object.entries(TARGETS)) {
  place(
    `scatter-${name.toLowerCase()}`,
    target.uid,
    { x: col * TILE + TILE / 2, y: row * TILE + TILE / 2 },
    { [targetName.uid]: name }
  );
}
/**
 * Where the game writes its texts and HUD, as entities (one each, all optional: a game without
 * one keeps its own place). The box is the space the text takes; its pivot is the text's anchor:
 * left-aligned texts start on a grid line, right-aligned ones (scores, the fruit row) end on one,
 * centred ones sit on the line through their middle. Places as the pilot game draws them now:
 * the round's message and the player's label in the middle of the arcade's rows 20 and 14,
 * centred on the house door's seam; the HUD one character per cell on row centres, the lives and
 * fruit as 2x2-cell icons on rows 34-35.
 * On their own layer, `hud`, above the actors' (layers set the draw order; the order within a
 * layer means nothing). Listed in the game's gs2d.json order, as its own export has them.
 */
const TEXTS = [
  // [identifier, pivotX, width in cells, height in px, snapY, x, y, colour]
  ["OneUpLabel", 0, 3, TILE, "centre", 24, 4, "#ffffff"],
  ["HighScoreLabel", 0, 10, TILE, "centre", 72, 4, "#ffffff"],
  ["TwoUpLabel", 0, 3, TILE, "centre", 176, 4, "#ffffff"],
  ["OneUpScore", 1, 7, TILE, "centre", 56, 12, "#ffffff"],
  ["HighScore", 1, 7, TILE, "centre", 136, 12, "#ffffff"],
  ["TwoUpScore", 1, 7, TILE, "centre", 208, 12, "#ffffff"],
  ["Paused", 0, 6, TILE, "centre", 168, 4, "#00ffff"],
  ["PausedTwoPlayers", 0, 6, TILE, "centre", 88, 284, "#00ffff"],
  ["Lives", 0, 10, 2 * TILE, "line", 16, 280, "#ffff00"], // up to 5 icons, rightward
  ["FruitRack", 1, 14, 2 * TILE, "line", 208, 280, "#e5484d"], // up to 7 icons, leftward
  ["Credits", 0, 9, TILE, "centre", 16, 284, "#ffffff"], // CREDIT 0, FREE PLAY
  ["PlayerLabel", 0.5, 10, TILE, "centre", 112, 116, "#00ffff"], // PLAYER ONE / TWO
  ["Message", 0.5, 14, TILE, "centre", 112, 164, "#ffff00"], // READY!, GAME OVER, LEVEL CLEARED!
  ["Replay", 0.5, 8, TILE, "line", 112, 280, "#ff3b3b"], // the replay marker
] as const;
const textDefs = TEXTS.map(([identifier, pivotX, cells, height, snapY, x, y, color]) => {
  const def = project.addEntityDef(identifier, {
    snapX: "line",
    snapY,
    pivotX,
    pivotY: 0.5,
    color,
    width: cells * TILE,
    height,
    maxPerLevel: 1,
  });
  place(`text-${identifier.toLowerCase()}`, def.uid, { x, y }, {}, hud.uid);
  return def;
});
// The game shows a level with the id "classic" as an edited copy of its built-in maze.
// Actors stand on the seam between two tiles: x on grid lines, y on row centres (snap points).
project.renameLevel(level.uid, "classic");
project.setLevelProperties(level, { displayName: "Classic" });
project.setDefaultLevelBg("#000000");
// The colours the game draws the maze with, as it exports them (optional level fields).
const COLOURS = [
  ["wallColor", "#2121ff"],
  ["dotColor", "#ffb8ae"],
  ["gateColor", "#ffb8ff"],
] as const;
const colourFields = COLOURS.map(([identifier, defaultValue]) => {
  const f = project.addLevelField("Color", identifier)!;
  project.updateLevelField(f.uid, { defaultValue });
  return f;
});
project.setLevelProperties(level, { bgColor: null }); // the level uses the default

const out = {
  ...serializeProject(project),
  preset: {
    label: "Arcade maze",
    description:
      "The pilot game's 28×36 maze: collision and collectibles grids, the player, four enemies, the fruit, the enemies' scatter targets and where the round's texts and HUD go.",
    order: 1,
  },
};
/**
 * Stable uids, close to the old preset's (layers 1, 2 and 12, the level 4,
 * enemies 7), so tests and saved references keep working.
 */
const UIDS = new Map<number, number>([
  [collision.uid, 1],
  [collectibles.uid, 2],
  [entities.uid, 12],
  [hud.uid, 34],
  [level.uid, 4],
  [enemyEnum.uid, 5],
  [player.uid, 6],
  [enemy.uid, 7],
  [enemyName.uid, 8],
  [inHouse.uid, 9],
  [fruit.uid, 10],
  [enemyDir.uid, 11],
  [target.uid, 13],
  [targetName.uid, 14],
  [playerDir.uid, 15],
  [dirEnum.uid, 16],
  ...colourFields.map((f, i) => [f.uid, 17 + i] as [number, number]),
  ...textDefs.map((d, i) => [d.uid, 20 + i] as [number, number]),
]);
const uid = (n: number) => UIDS.get(n) ?? n;
for (const l of out.defs.layers) l.uid = uid(l.uid);
for (const e of out.defs.enums ?? []) e.uid = uid(e.uid);
for (const e of out.defs.entities ?? []) {
  e.uid = uid(e.uid);
  for (const f of e.fields) {
    f.uid = uid(f.uid);
    if (typeof f.enumUid === "number") f.enumUid = uid(f.enumUid);
  }
}
for (const l of out.levels) {
  l.uid = uid(l.uid);
  if (typeof l.activeDefUid === "number") l.activeDefUid = uid(l.activeDefUid);
  for (const layer of l.layers) layer.defUid = uid(layer.defUid);
  for (const e of l.entities ?? []) {
    e.defUid = uid(e.defUid);
    e.layerUid = uid(e.layerUid);
    e.fields = Object.fromEntries(
      Object.entries(e.fields).map(([k, v]) => [String(uid(Number(k))), v])
    );
  }
}
for (const f of out.defs.levelFields ?? []) f.uid = uid(f.uid);
for (const l of out.levels) {
  l.fields = Object.fromEntries(
    Object.entries(l.fields ?? {}).map(([k, v]) => [String(uid(Number(k))), v])
  );
}
out.nextUid = 35;

const { format, version, preset, ...rest } = out;
const text = `${JSON.stringify({ format, version, preset, ...rest }, null, 2)}\n`;
deserializeProject(JSON.parse(text)); // still a valid project
writeFileSync(file, text);
console.log("Wrote", file);
