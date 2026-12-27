import { randomUUID } from "node:crypto";
import type { RgbaImage } from "@gs2d/atlas";
import { isLdtkProject, levelsFromLdtk } from "@gs2d/contracts";
import * as z from "zod";
import { Refusal } from "./folder";
import type {
  Entity,
  EntityDef,
  EnumDef,
  Field,
  FieldDef,
  Layer,
  LayerDef,
  Level,
  Project,
  World,
} from "./ldtkFile";
import { box, blank, rgba } from "./picture";

/** LDtk projects: what an agent reads of them, and the changes it may ask for. */

const cellValue = z
  .union([z.string(), z.number().int()])
  .describe("A value's name or number; 0 is empty");
const place = {
  x: z.number().optional().describe("Pixels in the level, at the entity's pivot"),
  y: z.number().optional(),
  cell: z
    .object({ x: z.number().int(), y: z.number().int() })
    .optional()
    .describe("Instead of x and y: the cell it stands in, from 0"),
};
const fields = z
  .record(z.string(), z.unknown())
  .describe(
    'Field name → value. Colours are "#rrggbb", points {"cx":1,"cy":2} in cells, references the id of an entity; null empties a field'
  );

export const levelChange = z.discriminatedUnion("do", [
  z
    .object({
      do: z.literal("paint_cells"),
      level: z.string(),
      layer: z.string(),
      x: z.number().int().describe("Cell of the first character"),
      y: z.number().int(),
      rows: z.array(z.string()).describe("A character per cell; a space leaves its cell alone"),
      legend: z.record(z.string().length(1), cellValue).describe('Such as {"#":"wall",".":0}'),
    })
    .describe("Sets cells from rows of text"),
  z
    .object({
      do: z.literal("fill_cells"),
      level: z.string(),
      layer: z.string(),
      x: z.number().int(),
      y: z.number().int(),
      width: z.number().int().min(1),
      height: z.number().int().min(1),
      value: cellValue,
    })
    .describe("Sets a rectangle of cells"),
  z
    .object({
      do: z.literal("add_entity"),
      level: z.string(),
      layer: z
        .string()
        .optional()
        .describe("Without it, the one layer this kind already stands in"),
      entity: z.string(),
      ...place,
      width: z.number().int().min(1).optional(),
      height: z.number().int().min(1).optional(),
      fields: fields.optional(),
    })
    .describe("Places an entity; the answer has its id"),
  z.object({ do: z.literal("move_entity"), id: z.string(), ...place }),
  z.object({ do: z.literal("remove_entity"), id: z.string() }),
  z.object({
    do: z.literal("set_fields"),
    id: z.string().optional().describe("The entity; or give level for the level's own fields"),
    level: z.string().optional(),
    fields,
  }),
  z
    .object({ do: z.literal("copy_level"), level: z.string(), name: z.string() })
    .describe("Adds a level that starts as a copy of another"),
  z.object({ do: z.literal("rename_level"), level: z.string(), name: z.string() }),
  z.object({ do: z.literal("remove_level"), level: z.string() }),
]);
export type LevelChange = z.infer<typeof levelChange>;

/** Lists a version of LDtk may leave out. */
const list = <T>(v: T[] | null | undefined): T[] => v ?? [];
const names = (items: { identifier: string }[]) =>
  items.map((i) => i.identifier).join(", ") || "none";

function byName<T extends { identifier: string }>(items: T[], name: string, what: string): T {
  const found = items.find((i) => i.identifier === name);
  if (!found) throw new Refusal(`There is no ${what} "${name}"; there are: ${names(items)}.`);
  return found;
}

export function openProject(text: string): Project {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new Refusal("The LDtk file isn't JSON.", { cause: error });
  }
  if (!isLdtkProject(json)) throw new Refusal("This isn't an LDtk project.");
  const project = json as unknown as Project;
  if (project.externalLevels) {
    throw new Refusal(
      'Its levels are in separate files; turn off "Save levels to separate files" in LDtk.'
    );
  }
  return project;
}

/** The lists its levels are in: its own, or one per world. */
const levelLists = (project: Project): { levels: Level[]; world: World }[] =>
  list(project.worlds).length
    ? list(project.worlds).map((world) => ({ levels: world.levels, world }))
    : [{ levels: project.levels, world: project }];

/** The list a level is in, and its world. */
function homeOf(project: Project, level: Level) {
  const home = levelLists(project).find((l) => l.levels.includes(level));
  if (!home) throw new Refusal(`The level "${level.identifier}" is in no world.`);
  return home;
}
const allLevels = (project: Project) => levelLists(project).flatMap((l) => l.levels);
function layerDefOf(project: Project, layer: Layer): LayerDef {
  const def = project.defs.layers.find((d) => d.uid === layer.layerDefUid);
  if (!def) throw new Refusal(`The layer "${layer.__identifier}" isn't described in the project.`);
  return def;
}
function entityDefOf(project: Project, entity: Entity): EntityDef {
  const def = project.defs.entities.find((d) => d.uid === entity.defUid);
  if (!def) throw new Refusal(`"${entity.__identifier}" isn't described in the project.`);
  return def;
}
const enumsOf = (project: Project): EnumDef[] => [
  ...list(project.defs.enums),
  ...list(project.defs.externalEnums),
];

const typeText = (project: Project, def: FieldDef) => {
  const [, name] = /Enum\.([^>]*)/.exec(def.__type) ?? [];
  const found = enumsOf(project).find((e) => e.identifier === name);
  const values =
    found &&
    ` (${list(found.values)
      .map((v) => v.id)
      .join(" | ")})`;
  return `${def.identifier}: ${def.__type}${values ?? ""}${def.canBeNull ? ", may be empty" : ""}`;
};

/** What the project consists of. */
export function describeProject(project: Project): string {
  const lines = ["Levels:"];
  for (const level of allLevels(project)) {
    lines.push(`  ${level.identifier}: ${level.pxWid}×${level.pxHei} px`);
  }
  lines.push("Layers, top first:");
  for (const def of list(project.defs.layers)) {
    const values = list(def.intGridValues).map((v) => `${v.value} ${v.identifier ?? "(no name)"}`);
    const tags = [
      ...(list(def.requiredTags).length
        ? [`only entities tagged ${def.requiredTags.join(", ")}`]
        : []),
      ...(list(def.excludedTags).length
        ? [`no entities tagged ${def.excludedTags.join(", ")}`]
        : []),
    ];
    lines.push(
      `  ${[`${def.identifier} (${def.type}, cells of ${def.gridSize} px)`, ...values, ...tags].join("; ")}`
    );
  }
  lines.push("Entities:");
  for (const def of list(project.defs.entities)) {
    const parts = [`${def.width}×${def.height}`];
    if (list(def.tags).length) parts.push(`tagged ${def.tags.join(", ")}`);
    if (def.maxCount) parts.push(`at most ${def.maxCount} (${def.limitScope})`);
    parts.push(...list(def.fieldDefs).map((f) => typeText(project, f)));
    lines.push(`  ${def.identifier}: ${parts.join("; ")}`);
  }
  if (list(project.defs.levelFields).length) {
    lines.push("Fields of a level:");
    for (const f of list(project.defs.levelFields)) lines.push(`  ${typeText(project, f)}`);
  }
  return lines.join("\n");
}

const MARKS = "123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** More of one kind than this are only counted, unless asked for. */
const MANY = 20;

const fieldsText = (holder: { fieldInstances: Field[] }) => {
  const found = list(holder.fieldInstances).map((f) => [f.__identifier, f.__value] as const);
  return found.length ? ` ${JSON.stringify(Object.fromEntries(found))}` : "";
};

/** One level: its cells as rows of text, its entities with their ids. */
export function describeLevel(
  project: Project,
  name: string,
  kinds: readonly string[] = []
): string {
  const level = byName(allLevels(project), name, "level");
  const lines = [`${name}: ${level.pxWid}×${level.pxHei} px${fieldsText(level)}`];
  for (const layer of list(level.layerInstances)) {
    const def = layerDefOf(project, layer);
    if (layer.__type === "IntGrid") {
      const values = list(def.intGridValues);
      const mark = new Map(values.map((v, i) => [v.value, MARKS[i] ?? "?"]));
      lines.push(
        `\n${layer.__identifier}: ${layer.__cWid}×${layer.__cHei} cells of ${layer.__gridSize} px`,
        `legend: . empty, ${values.map((v) => `${mark.get(v.value)} ${v.identifier ?? v.value}`).join(", ")}`
      );
      for (let y = 0; y < layer.__cHei; y++) {
        const row = layer.intGridCsv.slice(y * layer.__cWid, (y + 1) * layer.__cWid);
        lines.push(row.map((v) => (v === 0 ? "." : (mark.get(v) ?? "?"))).join(""));
      }
    } else if (layer.__type === "Entities") {
      lines.push(
        `\n${layer.__identifier}: ${layer.entityInstances.length} entities${kinds.length ? "" : `; kinds with over ${MANY} are only counted, name them to see each`}`
      );
      for (const kind of new Set(layer.entityInstances.map((e) => e.__identifier))) {
        const found = layer.entityInstances.filter((e) => e.__identifier === kind);
        if (kinds.length ? !kinds.includes(kind) : found.length > MANY) {
          lines.push(`  ${found.length} × ${kind}`);
          continue;
        }
        for (const e of found) {
          lines.push(
            `  ${e.iid} ${kind} at ${e.px.join()}, cell ${e.__grid.join()}${fieldsText(e)}`
          );
        }
      }
    } else lines.push(`\n${layer.__identifier}: tiles, only seen in LDtk`);
  }
  return lines.join("\n");
}

/** A plan of the level: value cells and entities in their editor colours. */
export function drawLevel(project: Project, name: string, scale: number): RgbaImage {
  const level = byName(allLevels(project), name, "level");
  const image = blank(level.pxWid * scale, level.pxHei * scale);
  box(image, 0, 0, image.width, image.height, rgba(level.__bgColor ?? "#000000"));
  for (const layer of [...list(level.layerInstances)].reverse()) {
    if (layer.__type === "IntGrid") {
      const colors = new Map(
        list(layerDefOf(project, layer).intGridValues).map((v) => [v.value, rgba(v.color)])
      );
      const size = layer.__gridSize * scale;
      for (const [i, v] of layer.intGridCsv.entries()) {
        const color = colors.get(v);
        const x = (i % layer.__cWid) * size + layer.__pxTotalOffsetX * scale;
        const y = Math.floor(i / layer.__cWid) * size + layer.__pxTotalOffsetY * scale;
        if (color) box(image, x, y, size, size, color);
      }
    }
    for (const e of list(layer.entityInstances)) {
      const x = (e.px[0] + layer.__pxTotalOffsetX - e.__pivot[0] * e.width) * scale;
      const y = (e.px[1] + layer.__pxTotalOffsetY - e.__pivot[1] * e.height) * scale;
      const [r, g, b] = rgba(entityDefOf(project, e).color);
      const [w, h] = [e.width * scale, e.height * scale];
      box(image, x, y, w, h, [r, g, b, 255]);
      if (w > 4 && h > 4) box(image, x + 1, y + 1, w - 2, h - 2, [r >> 1, g >> 1, b >> 1, 255]);
    }
  }
  return image;
}

/** LDtk's own form of one value, and what it shows as `__value`. */
function valueOf(
  project: Project,
  def: FieldDef,
  type: string,
  value: unknown
): [object | null, unknown] {
  const wrong = (needs: string) => new Refusal(`The field "${def.identifier}" needs ${needs}.`);
  const wrap = (id: string, v: unknown) => ({ id, params: [v] });
  if (value === null || value === undefined) {
    if (!def.canBeNull) throw wrong("a value");
    return [null, null];
  }
  const text = () => {
    if (typeof value !== "string" || !value) throw wrong("text");
    const escaped = value.replaceAll("\\", "\\\\").replaceAll("\n", "\\n");
    return [wrap("V_String", escaped), value] as [object, unknown];
  };
  if (type === "Int" || type === "Float") {
    if (typeof value !== "number" || !Number.isFinite(value)) throw wrong("a number");
    if (type === "Int" && !Number.isInteger(value)) throw wrong("a whole number");
    if ((def.min !== null && value < def.min) || (def.max !== null && value > def.max)) {
      throw wrong(`a number from ${def.min ?? "any"} to ${def.max ?? "any"}`);
    }
    return [wrap(type === "Int" ? "V_Int" : "V_Float", value), value];
  }
  if (type === "Bool") {
    if (typeof value !== "boolean") throw wrong("true or false");
    return [wrap("V_Bool", value), value];
  }
  if (type === "Color") {
    if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) throw wrong('a "#rrggbb"');
    return [wrap("V_Int", parseInt(value.slice(1), 16)), value.toUpperCase()];
  }
  if (type.includes("Enum.")) {
    const found = enumsOf(project).find((e) => e.identifier === type.split("Enum.")[1]);
    const options = list(found?.values).map((v) => v.id);
    if (!options.includes(value as string)) throw wrong(`one of ${options.join(", ")}`);
    return text();
  }
  if (type === "Point") {
    const { cx, cy } = value as { cx?: unknown; cy?: unknown };
    if (!Number.isInteger(cx) || !Number.isInteger(cy)) throw wrong('{"cx":…,"cy":…}');
    return [wrap("V_String", `${Number(cx)},${Number(cy)}`), { cx, cy }];
  }
  if (type === "EntityRef") {
    if (def.symmetricalRef)
      throw new Refusal(`"${def.identifier}" links both ways; set it in LDtk.`);
    if (typeof value !== "string") throw wrong("the id of an entity");
    const { entity, layer, level, world } = findEntity(project, value);
    return [
      wrap("V_String", entity.iid),
      {
        entityIid: entity.iid,
        layerIid: layer.iid,
        levelIid: level.iid,
        worldIid: world === project ? project.dummyWorldIid : world.iid,
      },
    ];
  }
  if (type === "String" || type === "Multilines" || type === "FilePath") return text();
  throw new Refusal(`"${def.identifier}" (${type}) can only be set in LDtk.`);
}

function fieldInstance(project: Project, def: FieldDef, value: unknown): Field {
  const array = /^Array<(.*)>$/.exec(def.__type);
  let real: (object | null)[];
  let shown: unknown;
  if (array) {
    if (!Array.isArray(value)) throw new Refusal(`The field "${def.identifier}" needs a list.`);
    const [least, most] = [def.arrayMinLength ?? 0, def.arrayMaxLength ?? Infinity];
    if (value.length < least || value.length > most) {
      throw new Refusal(`The field "${def.identifier}" takes ${least} to ${most} values.`);
    }
    const values = value.map((v) => valueOf(project, def, array[1], v));
    real = values.map(([r]) => r);
    shown = values.map(([, s]) => s);
  } else {
    const [r, s] = valueOf(project, def, def.__type, value);
    real = [r];
    shown = s;
  }
  return {
    __identifier: def.identifier,
    __type: def.__type,
    __value: shown,
    __tile: null,
    defUid: def.uid,
    realEditorValues: real,
  };
}

/** A field nobody set: LDtk keeps no value of its own and shows the default. */
function defaultField(project: Project, def: FieldDef): Field {
  const of = (__value: unknown): Field => ({
    __identifier: def.identifier,
    __type: def.__type,
    __value,
    __tile: null,
    defUid: def.uid,
    realEditorValues: [],
  });
  if (def.__type.startsWith("Array")) {
    if (def.arrayMinLength) {
      throw new Refusal(`Give the field "${def.identifier}": ${typeText(project, def)}.`);
    }
    return of([]);
  }
  const given = def.defaultOverride?.params?.[0];
  if (given !== undefined) {
    if (def.__type === "Color" && typeof given === "number") {
      return of(`#${given.toString(16).padStart(6, "0").toUpperCase()}`);
    }
    return of(
      typeof given === "string" ? given.replaceAll("\\n", "\n").replaceAll("\\\\", "\\") : given
    );
  }
  if (def.canBeNull) return of(null);
  const plain: Record<string, unknown> = {
    Int: 0,
    Float: 0,
    Bool: false,
    String: "",
    Multilines: "",
    Color: "#000000",
  };
  if (!(def.__type in plain)) {
    throw new Refusal(`Give the field "${def.identifier}": ${typeText(project, def)}.`);
  }
  return of(plain[def.__type]);
}

function setFields(
  project: Project,
  holder: { fieldInstances: Field[] },
  defs: FieldDef[],
  given: Record<string, unknown>
): void {
  const next = new Map(list(holder.fieldInstances).map((f) => [f.defUid, f]));
  for (const [name, value] of Object.entries(given)) {
    const def = byName(defs, name, "field");
    next.set(def.uid, fieldInstance(project, def, value));
  }
  holder.fieldInstances = defs.map((d) => next.get(d.uid) ?? defaultField(project, d));
}

function findEntity(project: Project, id: string) {
  for (const { levels, world } of levelLists(project)) {
    for (const level of levels) {
      for (const layer of list(level.layerInstances)) {
        const entity = list(layer.entityInstances).find((e) => e.iid === id);
        if (entity) return { entity, layer, level, world };
      }
    }
  }
  throw new Refusal(`There is no entity with the id "${id}".`);
}

/** The JSON of all fields that point to an entity. */
const pointsTo = (holder: { fieldInstances: Field[] }, id: string) =>
  list(holder.fieldInstances).some(
    (f) => f.__type.includes("EntityRef") && JSON.stringify(f.realEditorValues).includes(id)
  );

/** Whether levels lie freely in the world, so entities have a place in it too. */
const isFree = (world: World) => world.worldLayout === "Free" || world.worldLayout === "GridVania";

type Where = { x?: number; y?: number; cell?: { x: number; y: number } };

function putAt(
  { entity, layer, level, world }: { entity: Entity; layer: Layer; level: Level; world: World },
  def: EntityDef,
  { x, y, cell }: Where
): void {
  const size = layer.__gridSize;
  const [px, py] = entity.__pivot;
  if (cell) {
    x = Math.round((cell.x + px) * size);
    y = Math.round((cell.y + py) * size);
  }
  if (x === undefined || y === undefined) throw new Refusal("Give x and y, or a cell.");
  const [left, top] = [Math.round(x), Math.round(y)];
  if (!def.allowOutOfBounds && (left < 0 || top < 0 || left > level.pxWid || top > level.pxHei)) {
    throw new Refusal(`${left},${top} is outside the level (${level.pxWid}×${level.pxHei}).`);
  }
  entity.px = [left, top];
  entity.__grid = [
    Math.floor((left - (px === 1 ? 1 : 0)) / size),
    Math.floor((top - (py === 1 ? 1 : 0)) / size),
  ];
  if (isFree(world)) {
    entity.__worldX = level.worldX + left;
    entity.__worldY = level.worldY + top;
  }
}

function newLevelName(project: Project, name: string): string {
  if (!/^\w+$/.test(name)) throw new Refusal("A level's name takes letters, digits and _ only.");
  if (allLevels(project).some((l) => l.identifier === name)) {
    throw new Refusal(`There is a level "${name}" already.`);
  }
  return name;
}

function valueLayer(project: Project, levelName: string, name: string) {
  const level = byName(allLevels(project), levelName, "level");
  const layers = list(level.layerInstances).map((l) => ({ identifier: l.__identifier, l }));
  const { l: layer } = byName(layers, name, "layer");
  if (layer.__type !== "IntGrid") throw new Refusal(`"${name}" isn't a layer of values.`);
  const values = list(layerDefOf(project, layer).intGridValues);
  const number = (value: string | number) => {
    if (value === 0) return 0;
    const found = values.find((v) => v.value === value || v.identifier === value);
    if (!found) {
      const known = values.map((v) => v.identifier ?? v.value).join(", ");
      throw new Refusal(`"${name}" has no value "${value}"; it has: ${known}.`);
    }
    return found.value;
  };
  const set = (x: number, y: number, value: number) => {
    if (x < 0 || y < 0 || x >= layer.__cWid || y >= layer.__cHei) {
      throw new Refusal(`Cell ${x},${y} is outside "${name}" (${layer.__cWid}×${layer.__cHei}).`);
    }
    layer.intGridCsv[y * layer.__cWid + x] = value;
  };
  return { number, set };
}

/** Whether a layer takes this kind of entity. */
function takes(layerDef: LayerDef, { tags }: EntityDef): boolean {
  const [needs, not] = [list(layerDef.requiredTags), list(layerDef.excludedTags)];
  return (
    (!needs.length || needs.some((t) => tags.includes(t))) && !not.some((t) => tags.includes(t))
  );
}

function addEntity(project: Project, change: Extract<LevelChange, { do: "add_entity" }>): string {
  const level = byName(allLevels(project), change.level, "level");
  const { world } = homeOf(project, level);
  const def = byName(list(project.defs.entities), change.entity, "entity");
  const open = list(level.layerInstances)
    .filter((l) => l.__type === "Entities" && takes(layerDefOf(project, l), def))
    .map((l) => ({ identifier: l.__identifier, layer: l }));
  const used = open.filter(({ layer: l }) => l.entityInstances.some((e) => e.defUid === def.uid));
  const [only] = used.length === 1 ? used : open.length === 1 ? open : [];
  if (!change.layer && !only) throw new Refusal(`Say which layer: ${names(open)}.`);
  const { layer } = change.layer
    ? byName(open, change.layer, `layer for ${change.entity} called`)
    : only;
  if (def.maxCount) {
    const of = (l: Layer) => list(l.entityInstances).filter((e) => e.defUid === def.uid).length;
    const layers =
      def.limitScope === "PerLayer"
        ? [layer]
        : (def.limitScope === "PerWorld" ? allLevels(project) : [level]).flatMap((l) =>
            list(l.layerInstances)
          );
    if (layers.reduce((sum, l) => sum + of(l), 0) >= def.maxCount) {
      throw new Refusal(
        `There can be at most ${def.maxCount} × ${change.entity}; move one instead.`
      );
    }
  }
  const size = (side: "width" | "height", may: boolean) => {
    if (change[side] !== undefined && change[side] !== def[side] && !may) {
      throw new Refusal(`The ${side} of ${change.entity} is fixed at ${def[side]}.`);
    }
    return change[side] ?? def[side];
  };
  const entity: Entity = {
    __identifier: def.identifier,
    __grid: [0, 0],
    __pivot: [def.pivotX, def.pivotY],
    __tags: def.tags,
    __tile: def.tileRect ?? null,
    __smartColor: def.color,
    iid: randomUUID(),
    width: size("width", def.resizableX),
    height: size("height", def.resizableY),
    defUid: def.uid,
    px: [0, 0],
    fieldInstances: [],
  };
  putAt({ entity, layer, level, world }, def, change);
  setFields(project, entity, list(def.fieldDefs), change.fields ?? {});
  layer.entityInstances.push(entity);
  return `Added ${change.entity} ${entity.iid} to ${layer.__identifier}.`;
}

function copyLevel(project: Project, from: string, name: string): string {
  const level = byName(allLevels(project), from, "level");
  const { levels, world } = homeOf(project, level);
  newLevelName(project, name);
  // New ids throughout; what pointed inside the level points inside the copy.
  const ids = [
    level.iid,
    ...list(level.layerInstances).flatMap((l) => [
      l.iid,
      ...list(l.entityInstances).map((e) => e.iid),
    ]),
  ];
  let text = JSON.stringify({ ...level, __neighbours: [] });
  for (const id of ids) text = text.replaceAll(id, randomUUID());
  const copy = JSON.parse(text) as Level;
  copy.identifier = name;
  copy.useAutoIdentifier = false;
  copy.uid = project.nextUid++;
  for (const layer of list(copy.layerInstances)) layer.levelId = copy.uid;
  if (isFree(world)) {
    const vania = world.worldLayout === "GridVania";
    const step = (vania ? world.worldGridWidth : level.layerInstances?.[0]?.__gridSize) ?? 16;
    const right = Math.max(...levels.map((l) => l.worldX + l.pxWid));
    copy.worldX = vania ? Math.ceil(right / step) * step : right + step;
    for (const layer of list(copy.layerInstances)) {
      for (const e of list(layer.entityInstances)) {
        if (typeof e.__worldX === "number") e.__worldX += copy.worldX - level.worldX;
      }
    }
  }
  levels.push(copy);
  return `Added the level ${name}, a copy of ${from}.`;
}

function applyOne(project: Project, change: LevelChange): string {
  switch (change.do) {
    case "paint_cells": {
      const { number, set } = valueLayer(project, change.level, change.layer);
      const legend = new Map(Object.entries(change.legend).map(([c, v]) => [c, number(v)]));
      let count = 0;
      for (const [dy, row] of change.rows.entries()) {
        for (const [dx, mark] of Array.from(row).entries()) {
          if (mark === " " && !legend.has(mark)) continue;
          const value = legend.get(mark);
          if (value === undefined) throw new Refusal(`The legend doesn't say what "${mark}" is.`);
          set(change.x + dx, change.y + dy, value);
          count++;
        }
      }
      return `Set ${count} cells of ${change.layer}.`;
    }
    case "fill_cells": {
      const { number, set } = valueLayer(project, change.level, change.layer);
      const value = number(change.value);
      for (let y = change.y; y < change.y + change.height; y++) {
        for (let x = change.x; x < change.x + change.width; x++) set(x, y, value);
      }
      return `Set ${change.width * change.height} cells of ${change.layer}.`;
    }
    case "add_entity":
      return addEntity(project, change);
    case "move_entity": {
      const found = findEntity(project, change.id);
      putAt(found, entityDefOf(project, found.entity), change);
      return `Moved ${found.entity.__identifier} to ${found.entity.px.join()}.`;
    }
    case "remove_entity": {
      const { entity, layer } = findEntity(project, change.id);
      const user = allLevels(project)
        .flatMap((l) => [
          { name: l.identifier, holder: l },
          ...list(l.layerInstances)
            .flatMap((i) => list(i.entityInstances))
            .map((e) => ({ name: `${e.__identifier} ${e.iid}`, holder: e })),
        ])
        .find((h) => h.holder !== entity && pointsTo(h.holder, change.id));
      if (user) {
        throw new Refusal(`${user.name} points to it; change that field first.`);
      }
      layer.entityInstances = list(layer.entityInstances).filter((e) => e !== entity);
      return `Removed ${entity.__identifier} ${change.id}.`;
    }
    case "set_fields": {
      if (change.id) {
        const { entity } = findEntity(project, change.id);
        setFields(project, entity, list(entityDefOf(project, entity).fieldDefs), change.fields);
        return `Set ${Object.keys(change.fields).join(", ")} of ${entity.__identifier}.`;
      }
      if (!change.level) throw new Refusal("Give an entity's id, or a level.");
      const level = byName(allLevels(project), change.level, "level");
      setFields(project, level, list(project.defs.levelFields), change.fields);
      return `Set ${Object.keys(change.fields).join(", ")} of ${change.level}.`;
    }
    case "copy_level":
      return copyLevel(project, change.level, change.name);
    case "rename_level": {
      const level = byName(allLevels(project), change.level, "level");
      level.identifier = newLevelName(project, change.name);
      level.useAutoIdentifier = false;
      return `Renamed ${change.level} to ${change.name}.`;
    }
    case "remove_level": {
      const level = byName(allLevels(project), change.level, "level");
      const { levels } = homeOf(project, level);
      if (levels.length === 1) throw new Refusal("The last level has to stay.");
      levels.splice(levels.indexOf(level), 1);
      for (const l of levels) {
        l.__neighbours = list(l.__neighbours).filter((n) => n.levelIid !== level.iid);
      }
      return `Removed the level ${change.level}.`;
    }
  }
}

/** Makes all the changes, or none: a refusal names the one that can't be made. */
export function changeProject(
  project: Project,
  changes: LevelChange[]
): { next: Project; done: string[] } {
  const next = structuredClone(project);
  const done = changes.map((change, i) => {
    try {
      return applyOne(next, change);
    } catch (error) {
      if (!(error instanceof Refusal) || changes.length === 1) throw error;
      throw new Refusal(`Change ${i + 1} (${change.do}): ${error.message} Nothing was changed.`);
    }
  });
  const before = new Set(levelsFromLdtk(project).errors);
  const wrong = levelsFromLdtk(next).errors.filter((e) => !before.has(e));
  if (wrong.length) throw new Refusal(`Nothing was changed: ${wrong.join(" ")}`);
  if (
    allLevels(next).some((l) => list(l.layerInstances).some((i) => list(i.autoLayerTiles).length))
  ) {
    done.push("Tiles that LDtk's rules draw follow once the project is saved in LDtk.");
  }
  return { next, done };
}
