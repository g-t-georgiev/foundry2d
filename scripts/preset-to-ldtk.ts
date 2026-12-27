/**
 * Writes the Arcade maze preset as an LDtk project (roadmap decision 15),
 * with the same names, cells, entities, fields and layers:
 * `vpx scripts/preset-to-ldtk.ts <file.ldtk>`. It never overwrites a file.
 *
 * Two differences. What is to eat is entities instead of grid values: Dot
 * and Energizer, in the middle of their cells, on a layer that keeps the
 * grid's name, "collectibles", with the points they give from the enum
 * Points. And the characters and the fruit get a layer of their own,
 * "actors", moved right by half a cell. The arcade stands them on the seam
 * between two cells, and LDtk places a new entity on a cell of its layer,
 * so on this layer its grid lock lands on the seam.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { deserializeProject } from "../apps/levels/src/io/projectFile";
import { layerIdFor } from "../apps/levels/src/model/LevelProject";
import {
  ldtkEntityDef,
  ldtkLayerDef,
  ldtkLayerInstance,
  ldtkProject,
  ldtkText,
} from "../packages/contracts/src/ldtkStarter";
import type { EntityDef, EntityInstance, EnumDef, FieldDef } from "../apps/levels/src/model/types";

const out = process.argv[2];
if (!out?.endsWith(".ldtk")) {
  console.error("Usage: vpx scripts/preset-to-ldtk.ts <file.ldtk>");
  process.exit(2);
}
const preset = fileURLToPath(
  new URL("../apps/levels/presets/pacman.gs2dlevel.json", import.meta.url)
);
const project = deserializeProject(JSON.parse(readFileSync(preset, "utf8")));
const level = project.levels[0];
const TILE = project.gridSize;
const { levelFields } = project.defs;
const ACTORS = new Set(["Player", "Nibble", "Enemy", "Fruit"]);
const ACTORS_UID = 900;
const at = project.defs.layers.findIndex((l) => l.identifier === "entities");
const layers = [
  ...project.defs.layers
    .slice(0, at + 1)
    .map((l) => (l.identifier === "collectibles" ? { ...l, type: "Entities" as const } : l)),
  { ...project.defs.layers[at], uid: ACTORS_UID, identifier: "actors" },
  ...project.defs.layers.slice(at + 1),
];

/** The points a dot gives, named in the level so another value is one more line in LDtk. */
const POINTS: EnumDef = {
  uid: 901,
  identifier: "Points",
  values: [
    { id: "P10", color: "#ffb8ae" },
    { id: "P50", color: "#ff8a65" },
  ],
};
const edible = (uid: number, identifier: string, size: number, color: string, points: string) => ({
  uid,
  identifier,
  width: size,
  height: size,
  pivotX: 0.5,
  pivotY: 0.5,
  color,
  shape: "ellipse" as const,
  maxPerLevel: 0,
  fields: [
    {
      uid: uid + 1,
      identifier: "points",
      type: "Enum" as const,
      enumUid: POINTS.uid,
      defaultValue: points,
    },
  ],
});
/** By the value's name on the preset's grid. */
const EDIBLE: Record<string, EntityDef> = {
  dot: edible(910, "Dot", TILE / 2, "#ffb8ae", "P10"),
  energizer: edible(920, "Energizer", TILE, "#ff8a65", "P50"),
};
const entities: EntityDef[] = [...Object.values(EDIBLE), ...project.defs.entities];
const grid = project.defs.layers.find((l) => l.identifier === "collectibles")!;
const toEat = Array.from(level.doc.getLayer(layerIdFor(grid.uid))!.data).flatMap(
  (cell, i): EntityInstance[] => {
    const value = grid.intGridValues.find((v) => v.value === cell);
    if (!value) return [];
    return [
      {
        iid: "",
        defUid: EDIBLE[value.identifier].uid,
        layerUid: grid.uid,
        x: ((i % level.width) + 0.5) * TILE,
        y: (Math.floor(i / level.width) + 0.5) * TILE,
        fields: {},
      },
    ];
  }
);
const offsetOf = (uid: number) => (uid === ACTORS_UID ? TILE / 2 : 0);
const layerOf = (e: { defUid: number; layerUid: number }) =>
  ACTORS.has(entities.find((d) => d.uid === e.defUid)!.identifier) ? ACTORS_UID : e.layerUid;
const enums = [...project.defs.enums, POINTS];

const colorInt = (hex: string) => Number.parseInt(hex.slice(1), 16);
const enumOf = (f: FieldDef) => enums.find((e) => e.uid === f.enumUid)!;

/** LDtk's names for a field's type, and its value as the editor keeps it. */
function fieldType(f: FieldDef): { shown: string; type: string } {
  if (f.type === "Enum") {
    return { shown: `LocalEnum.${enumOf(f).identifier}`, type: `F_Enum(${f.enumUid})` };
  }
  if (f.type === "Bool" || f.type === "Color") return { shown: f.type, type: `F_${f.type}` };
  throw new Error(`The ${f.type} field ${f.identifier} has no LDtk type here yet.`);
}
function editorValue(f: FieldDef, value: unknown) {
  if (f.type === "Bool") return { id: "V_Bool", params: [value] };
  if (f.type === "Color") return { id: "V_Int", params: [colorInt(String(value))] };
  return { id: "V_String", params: [value] };
}

const fieldDef = (f: FieldDef) => ({
  identifier: f.identifier,
  doc: null,
  __type: fieldType(f).shown,
  uid: f.uid,
  type: fieldType(f).type,
  isArray: false,
  canBeNull: false,
  arrayMinLength: null,
  arrayMaxLength: null,
  editorDisplayMode: "Hidden",
  editorDisplayScale: 1,
  editorDisplayPos: "Above",
  editorLinkStyle: "StraightArrow",
  editorDisplayColor: null,
  editorAlwaysShow: false,
  editorShowInWorld: true,
  editorCutLongValues: true,
  editorTextSuffix: null,
  editorTextPrefix: null,
  useForSmartColor: f.type === "Enum",
  exportToToc: false,
  searchable: false,
  min: null,
  max: null,
  regex: null,
  acceptFileTypes: null,
  defaultOverride: f.defaultValue === undefined ? null : editorValue(f, f.defaultValue),
  textLanguageMode: null,
  symmetricalRef: false,
  autoChainRef: true,
  allowOutOfLevelRef: true,
  allowedRefs: "OnlySame",
  allowedRefsEntityUid: null,
  allowedRefTags: [],
  tilesetUid: null,
});

const fieldInstance = (f: FieldDef, given: unknown) => {
  const value = given ?? f.defaultValue;
  return {
    __identifier: f.identifier,
    __type: fieldType(f).shown,
    __value: value,
    __tile: null,
    defUid: f.uid,
    realEditorValues: given === undefined ? [] : [editorValue(f, given)],
  };
};

const layerDefs = layers.map((def) =>
  ldtkLayerDef({
    uid: def.uid,
    name: def.identifier,
    type: def.type,
    cell: TILE,
    offsetX: offsetOf(def.uid),
    values:
      def.type === "IntGrid" ? def.intGridValues.map((v) => ({ ...v, name: v.identifier })) : [],
  })
);

const entityDefs = entities.map((def) =>
  ldtkEntityDef({
    uid: def.uid,
    name: def.identifier,
    color: def.color,
    width: def.width,
    height: def.height,
    ellipse: def.shape === "ellipse",
    showName: !Object.values(EDIBLE).includes(def), // hundreds of names would cover the maze
    max: def.maxPerLevel,
    pivotX: def.pivotX,
    pivotY: def.pivotY,
    fieldDefs: def.fields.map(fieldDef),
  })
);

const layerInstances = layers.map((def, i) =>
  ldtkLayerInstance({
    def: layerDefs[i],
    levelUid: level.uid,
    columns: level.width,
    rows: level.height,
    newId: randomUUID,
    cells: def.type === "IntGrid" ? Array.from(level.doc.getLayer(layerIdFor(def.uid))!.data) : [],
    entities: [...toEat, ...level.entities]
      .filter((e) => layerOf(e) === def.uid)
      .map((e) => {
        const type = entities.find((d) => d.uid === e.defUid)!;
        return {
          __identifier: type.identifier,
          __grid: [Math.floor((e.x - offsetOf(def.uid)) / TILE), Math.floor(e.y / TILE)],
          __pivot: [type.pivotX, type.pivotY],
          __tags: [],
          __tile: null,
          __smartColor: type.color.toUpperCase(),
          iid: randomUUID(),
          width: type.width,
          height: type.height,
          defUid: type.uid,
          px: [e.x - offsetOf(def.uid), e.y],
          fieldInstances: type.fields.map((f) => fieldInstance(f, e.fields[f.uid])),
          __worldX: e.x,
          __worldY: e.y,
        };
      }),
  })
);

const ldtk = ldtkProject({
  newId: randomUUID,
  cell: TILE,
  width: level.width * TILE,
  height: level.height * TILE,
  background: project.levelBackground(level).toUpperCase(),
  defs: {
    layers: [...layerDefs].reverse(), // LDtk lists the top layer first
    entities: entityDefs,
    enums: enums.map((e) => ({
      identifier: e.identifier,
      uid: e.uid,
      values: e.values.map((v) => ({
        id: v.id,
        tileRect: null,
        color: colorInt(v.color ?? "#ffffff"),
      })),
      iconTilesetUid: null,
      externalRelPath: null,
      externalFileChecksum: null,
      tags: [],
    })),
    levelFields: levelFields.map(fieldDef),
  },
  level: {
    identifier: level.identifier,
    iid: randomUUID(),
    uid: level.uid,
    fieldInstances: levelFields.map((f) => fieldInstance(f, level.fields[f.uid])),
    layerInstances: [...layerInstances].reverse(),
  },
});

writeFileSync(out, ldtkText(ldtk), { flag: "wx" });
console.log("Wrote", out);
