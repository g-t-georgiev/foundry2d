import { isRecord } from "./common";
import { isLdtkProject } from "./ldtk";
import type { GameManifest } from "./manifest";

/**
 * A starter LDtk project for a game (roadmap 12b.6): its layers, values and
 * entities already defined, with one empty level to draw. From a project the
 * game already has, when there is one, since only that knows the entities'
 * fields, enums, sizes and colours; from `requires.level` otherwise.
 */
export interface LdtkStarter {
  /** The level's name, its id in the game: letters, digits and "_". */
  level: string;
  /** Makes LDtk's unique ids (a UUID each). */
  newId: () => string;
  /** One of the game's own projects, its JSON parsed. */
  like?: unknown;
}

type Json = Record<string, unknown>;

const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isRecord) : []);

/** New definitions' cells and level, in pixels and cells; both can be changed in LDtk. */
const CELL = 16;
const COLUMNS = 20;
const ROWS = 15;

/** Told apart easily on LDtk's dark background. */
const COLORS = ["#4D9BE6", "#F79617", "#91DB69", "#E83B3B", "#A884F3", "#F9C22B", "#30E1B9"];
const colorOf = (i: number) => COLORS[i % COLORS.length];

/** LDtk's file header, for the version this writes. */
export const LDTK_HEADER = {
  __header__: {
    fileType: "LDtk Project JSON",
    app: "LDtk",
    doc: "https://ldtk.io/json",
    schema: "https://ldtk.io/files/JSON_SCHEMA.json",
    appAuthor: "Sebastien 'deepnight' Benard",
    appVersion: "1.5.3",
    url: "https://ldtk.io",
  },
  jsonVersion: "1.5.3",
  appBuildId: 473702,
};

/** A project's settings around its definitions and levels, as LDtk's own defaults mostly. */
export function ldtkProject(settings: {
  newId: () => string;
  cell: number;
  /** The level's size in pixels. */
  width: number;
  height: number;
  background: string;
  defs: Json;
  level: Json;
}): Json {
  const { newId, cell, width, height, background, defs, level } = settings;
  return {
    ...LDTK_HEADER,
    iid: newId(),
    nextUid: 1000,
    identifierStyle: "Free",
    toc: [],
    worldLayout: "Free",
    worldGridWidth: width,
    worldGridHeight: height,
    defaultLevelWidth: width,
    defaultLevelHeight: height,
    defaultPivotX: 0.5,
    defaultPivotY: 0.5,
    defaultGridSize: cell,
    defaultEntityWidth: 16,
    defaultEntityHeight: 16,
    bgColor: "#40465B",
    defaultLevelBgColor: background,
    minifyJson: false,
    externalLevels: false,
    exportTiled: false,
    simplifiedExport: false,
    imageExportMode: "None",
    exportLevelBg: true,
    pngFilePattern: null,
    backupOnSave: false,
    backupLimit: 10,
    backupRelPath: null,
    levelNamePattern: "level_%idx",
    tutorialDesc: null,
    customCommands: [],
    flags: [],
    defs: { tilesets: [], externalEnums: [], ...defs },
    levels: [
      {
        worldX: 0,
        worldY: 0,
        worldDepth: 0,
        pxWid: width,
        pxHei: height,
        __bgColor: background,
        bgColor: null,
        useAutoIdentifier: false,
        bgRelPath: null,
        bgPos: null,
        bgPivotX: 0.5,
        bgPivotY: 0.5,
        __smartColor: "#ADADB5",
        __bgPos: null,
        externalRelPath: null,
        __neighbours: [],
        ...level,
      },
    ],
    worlds: [],
    dummyWorldIid: newId(),
  };
}

export function ldtkLayerDef(layer: {
  uid: number;
  name: string;
  type: string;
  cell: number;
  offsetX?: number;
  values?: { value: number; name: string; color: string }[];
}): Json {
  return {
    __type: layer.type,
    identifier: layer.name,
    type: layer.type,
    uid: layer.uid,
    doc: null,
    uiColor: null,
    gridSize: layer.cell,
    guideGridWid: 0,
    guideGridHei: 0,
    displayOpacity: 1,
    inactiveOpacity: 0.6,
    hideInList: false,
    hideFieldsWhenInactive: true,
    canSelectWhenInactive: true,
    renderInWorldView: true,
    pxOffsetX: layer.offsetX ?? 0,
    pxOffsetY: 0,
    parallaxFactorX: 0,
    parallaxFactorY: 0,
    parallaxScaling: true,
    requiredTags: [],
    excludedTags: [],
    autoTilesKilledByOtherLayerUid: null,
    uiFilterTags: [],
    useAsyncRender: false,
    intGridValues: (layer.values ?? []).map((v) => ({
      value: v.value,
      identifier: v.name,
      color: v.color.toUpperCase(),
      tile: null,
      groupUid: 0,
    })),
    intGridValuesGroups: [],
    autoRuleGroups: [],
    autoSourceLayerDefUid: null,
    tilesetDefUid: null,
    tilePivotX: 0,
    tilePivotY: 0,
    biomeFieldUid: null,
  };
}

export function ldtkEntityDef(entity: {
  uid: number;
  name: string;
  color: string;
  width: number;
  height: number;
  ellipse?: boolean;
  showName?: boolean;
  /** Instances allowed per level; 0 means no limit. */
  max?: number;
  pivotX?: number;
  pivotY?: number;
  fieldDefs?: Json[];
}): Json {
  return {
    identifier: entity.name,
    uid: entity.uid,
    tags: [],
    exportToToc: false,
    allowOutOfBounds: false,
    doc: null,
    width: entity.width,
    height: entity.height,
    resizableX: false,
    resizableY: false,
    minWidth: null,
    maxWidth: null,
    minHeight: null,
    maxHeight: null,
    keepAspectRatio: false,
    tileOpacity: 1,
    fillOpacity: 0.4,
    lineOpacity: 1,
    hollow: false,
    color: entity.color.toUpperCase(),
    renderMode: entity.ellipse ? "Ellipse" : "Rectangle",
    showName: entity.showName ?? true,
    tilesetId: null,
    tileRenderMode: "FitInside",
    tileRect: null,
    uiTileRect: null,
    nineSliceBorders: [],
    maxCount: entity.max ?? 0,
    limitScope: "PerLevel",
    limitBehavior: "MoveLastOne",
    pivotX: entity.pivotX ?? 0.5,
    pivotY: entity.pivotY ?? 0.5,
    fieldDefs: entity.fieldDefs ?? [],
  };
}

/** A layer of a level; empty unless `cells` or `entities` say otherwise. */
export function ldtkLayerInstance(layer: {
  def: Json;
  levelUid: number;
  columns: number;
  rows: number;
  newId: () => string;
  cells?: number[];
  entities?: Json[];
}): Json {
  const { def, columns, rows } = layer;
  return {
    __identifier: def.identifier,
    __type: def.type,
    __cWid: columns,
    __cHei: rows,
    __gridSize: def.gridSize,
    __opacity: 1,
    __pxTotalOffsetX: def.pxOffsetX,
    __pxTotalOffsetY: def.pxOffsetY,
    __tilesetDefUid: null,
    __tilesetRelPath: null,
    iid: layer.newId(),
    levelId: layer.levelUid,
    layerDefUid: def.uid,
    pxOffsetX: 0,
    pxOffsetY: 0,
    visible: true,
    optionalRules: [],
    intGridCsv:
      def.type === "IntGrid"
        ? (layer.cells ?? Array.from({ length: columns * rows }, () => 0))
        : [],
    autoLayerTiles: [],
    seed: 1,
    overrideTilesetUid: null,
    gridTiles: [],
    entityInstances: layer.entities ?? [],
  };
}

/** A reference to an entity points at one that is gone, or has a new id. */
function unlink(field: Json): void {
  if (!String(field.__type).includes("EntityRef")) return;
  field.__value = String(field.__type).startsWith("Array") ? [] : null;
  field.realEditorValues = [];
}

type Start = NonNullable<NonNullable<NonNullable<GameManifest["requires"]>["level"]>["start"]>;

/**
 * The game's own project with its first level only, and what is placed there
 * taken out, except for what every level of the game starts with.
 */
function emptied(like: unknown, { level: name, newId }: LdtkStarter, start: Start): Json | null {
  if (!isLdtkProject(like)) return null;
  const project = structuredClone(like);
  const worlds = list(project.worlds);
  const inWorlds = list(project.levels).length === 0;
  const [level] = inWorlds ? worlds.flatMap((w) => list(w.levels)) : list(project.levels);
  // Levels in files of their own aren't read, here or by the game.
  if (!level || !Array.isArray(level.layerInstances) || project.externalLevels === true) {
    return null;
  }
  Object.assign(level, {
    identifier: name,
    useAutoIdentifier: false,
    iid: newId(),
    worldX: 0,
    worldY: 0,
    worldDepth: 0,
    __neighbours: [],
  });
  for (const field of list(level.fieldInstances)) unlink(field);
  const defs = isRecord(project.defs) ? list(project.defs.layers) : [];
  for (const layer of list(level.layerInstances)) {
    const kept = list(layer.entityInstances).filter((e) =>
      start.entities?.includes(String(e.__identifier))
    );
    for (const entity of kept) {
      entity.iid = newId();
      for (const field of list(entity.fieldInstances)) unlink(field);
    }
    Object.assign(layer, {
      iid: newId(),
      autoLayerTiles: [],
      gridTiles: [],
      entityInstances: kept,
    });
    const names = start.grids?.[String(layer.__identifier)] ?? [];
    const values = new Set(
      list(defs.find((d) => d.uid === layer.layerDefUid)?.intGridValues)
        .filter((v) => names.includes(String(v.identifier)))
        .map((v) => v.value)
    );
    if (Array.isArray(layer.intGridCsv)) {
      layer.intGridCsv = layer.intGridCsv.map((v) => (values.has(v) ? (v as number) : 0));
    }
  }
  Object.assign(project, { iid: newId(), dummyWorldIid: newId(), toc: [] });
  if (inWorlds) {
    const [world] = worlds.filter((w) => list(w.levels).includes(level));
    Object.assign(world, { iid: newId(), levels: [level] });
    project.worlds = [world];
  } else {
    project.levels = [level];
  }
  return project;
}

/** A project from what gs2d.json asks for: a layer per grid and one of entities over them. */
function fromRequirements(manifest: GameManifest, { level, newId }: LdtkStarter): Json {
  const { grids = {}, entities = [] } = manifest.requires?.level ?? {};
  const wanted = Object.entries(grids);
  let uid = 1;
  const next = () => uid++;
  // Without anything asked for, a layer of each kind to start with.
  const layers = (wanted.length ? wanted : [["collision", ["wall"]] as const]).map(
    ([name, values]) =>
      ldtkLayerDef({
        uid: next(),
        name,
        type: "IntGrid",
        cell: CELL,
        values: values.map((v, i) => ({ value: i + 1, name: v, color: colorOf(i) })),
      })
  );
  const taken = new Set(wanted.map(([name]) => name));
  layers.push(
    ldtkLayerDef({
      uid: next(),
      name: taken.has("entities") ? "entity_layer" : "entities",
      type: "Entities",
      cell: CELL,
    })
  );
  const levelUid = next();
  const topFirst = [...layers].reverse(); // as LDtk lists them
  return ldtkProject({
    newId,
    cell: CELL,
    width: COLUMNS * CELL,
    height: ROWS * CELL,
    background: "#000000",
    defs: {
      layers: topFirst,
      entities: entities.map((name, i) =>
        ldtkEntityDef({ uid: next(), name, color: colorOf(i), width: CELL, height: CELL })
      ),
      enums: [],
      levelFields: [],
    },
    level: {
      identifier: level,
      iid: newId(),
      uid: levelUid,
      fieldInstances: [],
      layerInstances: topFirst.map((def) =>
        ldtkLayerInstance({ def, levelUid, columns: COLUMNS, rows: ROWS, newId })
      ),
    },
  });
}

/** The starter project's JSON; write it with `ldtkText`. */
export function starterLdtk(manifest: GameManifest, options: LdtkStarter): unknown {
  const start = manifest.requires?.level?.start ?? {};
  return emptied(options.like, options, start) ?? fromRequirements(manifest, options);
}

export const ldtkText = (project: unknown) => `${JSON.stringify(project, null, "\t")}\n`;

/** A free name for a new level among the ones a game has: level_1, level_2… */
export function nextLevelName(taken: Iterable<string>): string {
  const names = new Set([...taken].map((t) => t.toLowerCase()));
  let n = 1;
  while (names.has(`level_${n}`)) n++;
  return `level_${n}`;
}
