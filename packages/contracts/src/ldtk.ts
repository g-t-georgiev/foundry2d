import { isInt, isRecord, isText } from "./common";
import { validateLevel, type FieldValue, type LevelAsset, type LevelEntity } from "./level";

/**
 * LDtk projects (`.ldtk`, https://ldtk.io/json) read as levels (roadmap
 * 12b.2): each LDtk level becomes a `LevelAsset`, the shape games play and
 * the checks know. LDtk's file is the level's one source; nothing is
 * written back.
 *
 * - IntGrid layers → `grids`, by layer name, with their value names;
 * - Entities layers → `entities`, at their pivot, with the layer's offset;
 * - level fields → `fields`; layers bottom to top → `drawOrder`.
 *
 * Tiles (Tiles, AutoLayer and an IntGrid's auto-tiles) aren't read yet:
 * they are named in `skipped`.
 */
export interface LdtkLevels {
  levels: LevelAsset[];
  /** Why the file, or one of its levels, can't be read. */
  errors: string[];
  /** What was left out, not wrong. */
  skipped: string[];
}

type Json = Record<string, unknown>;

/** The LDtk versions whose files this reads. */
const MAJOR = 1;
const MINOR = 5;

const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isRecord) : []);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** A field's `__value` in the contract's terms, by its LDtk type. */
function fieldValue(type: string, value: unknown, gridSize: number, offset: Point): FieldValue {
  if (value === null || value === undefined) return null;
  const array = /^Array<(.*)>$/.exec(type);
  if (array) {
    return Array.isArray(value)
      ? value.map((v) => fieldValue(array[1], v, gridSize, offset))
      : null;
  }
  // LDtk writes colours in capitals; the contract's are "#rrggbb" in small letters.
  if (type === "Color") return text(value).toLowerCase();
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (!isRecord(value)) return null;
  // LDtk gives points in cells; the contract's are pixels, at the cell's centre.
  if (type === "Point") {
    return {
      x: (num(value.cx) + 0.5) * gridSize + offset.x,
      y: (num(value.cy) + 0.5) * gridSize + offset.y,
    };
  }
  if (type === "EntityRef") {
    return { entity: text(value.entityIid), level: text(value.levelIid) };
  }
  return null; // Tile: a picture for the editor
}

interface Point {
  x: number;
  y: number;
}

const fieldsOf = (instances: unknown, gridSize: number, offset: Point) =>
  Object.fromEntries(
    list(instances).map((f) => [
      text(f.__identifier),
      fieldValue(text(f.__type), f.__value, gridSize, offset),
    ])
  );

/** Whether a file's JSON is an LDtk project. */
export const isLdtkProject = (raw: unknown): raw is Json =>
  isRecord(raw) && isRecord(raw.__header__) && raw.__header__.app === "LDtk";

function readLevel(level: Json, defs: Json, skipped: Set<string>): LevelAsset | string {
  const name = text(level.identifier);
  if (!Array.isArray(level.layerInstances)) {
    return `its layers are in a separate file; turn off "Save levels to separate files" in LDtk's project settings.`;
  }
  const instances = [...list(level.layerInstances)].reverse(); // LDtk lists the top layer first
  if (instances.length === 0) return "it has no layers.";
  const layerDefs = new Map(list(defs.layers).map((d) => [d.uid, d]));
  // The level's cells are those of its value grids (the smallest); any layer's without one.
  const intGrids = instances.filter((l) => l.__type === "IntGrid");
  const tileSize = Math.min(
    ...(intGrids.length ? intGrids : instances).map((l) => num(l.__gridSize))
  );
  if (!isInt(tileSize, 1)) return "its layers have no grid size.";
  const columns = Math.ceil(num(level.pxWid) / tileSize);
  const rows = Math.ceil(num(level.pxHei) / tileSize);

  const grids: LevelAsset["grids"] = {};
  const entities: LevelEntity[] = [];
  const drawOrder: string[] = [];
  for (const layer of instances) {
    const id = text(layer.__identifier);
    const size = num(layer.__gridSize);
    const offset = { x: num(layer.__pxTotalOffsetX), y: num(layer.__pxTotalOffsetY) };
    if (list(layer.gridTiles).length + list(layer.autoLayerTiles).length > 0) {
      skipped.add(`the tiles of the layer "${id}"`);
    }
    if (layer.__type === "IntGrid") {
      if (offset.x !== 0 || offset.y !== 0) {
        return `its value layer "${id}" has an offset; only entity layers may.`;
      }
      const values: Record<string, number> = {};
      for (const v of list(layerDefs.get(layer.layerDefUid)?.intGridValues)) {
        // A value without a name goes by its number.
        const valueName = text(v.identifier) || String(num(v.value));
        if (valueName in values) return `its layer "${id}" has two values named "${valueName}".`;
        values[valueName] = num(v.value);
      }
      grids[id] = {
        values,
        cells: Array.isArray(layer.intGridCsv) ? layer.intGridCsv.map(num) : [],
        ...(size !== tileSize && {
          grid: { size, columns: num(layer.__cWid), rows: num(layer.__cHei) },
        }),
      };
      drawOrder.push(id);
    } else if (layer.__type === "Entities") {
      for (const e of list(layer.entityInstances)) {
        const [x, y] = Array.isArray(e.px) ? e.px.map(num) : [0, 0];
        const [px, py] = Array.isArray(e.__pivot) ? e.__pivot.map(num) : [0, 0];
        const fields = fieldsOf(e.fieldInstances, size, offset);
        entities.push({
          type: text(e.__identifier),
          id: text(e.iid),
          layer: id,
          x: x + offset.x,
          y: y + offset.y,
          width: num(e.width),
          height: num(e.height),
          pivot: { x: px, y: py },
          ...(Object.keys(fields).length && { fields }),
        });
      }
      drawOrder.push(id);
    }
  }
  const fields = fieldsOf(level.fieldInstances, tileSize, { x: 0, y: 0 });
  const background = text(level.__bgColor);
  const asset: LevelAsset = {
    version: 1,
    kind: "level",
    id: name,
    name,
    tileSize,
    columns,
    rows,
    ...(background && { background: background.toLowerCase() }),
    grids,
    drawOrder,
    entities,
    ...(Object.keys(fields).length && { fields }),
  };
  const { errors } = validateLevel(asset);
  return errors.length ? errors.join(" ") : asset;
}

/** Reads an LDtk project's JSON: its levels, in LDtk's order, and what is wrong with it. */
export function levelsFromLdtk(raw: unknown): LdtkLevels {
  const fail = (error: string): LdtkLevels => ({ levels: [], errors: [error], skipped: [] });
  if (!isLdtkProject(raw)) return fail("This isn't an LDtk project.");
  const version = /^(\d+)\.(\d+)/.exec(text(raw.jsonVersion));
  if (!version || Number(version[1]) !== MAJOR || Number(version[2]) < MINOR) {
    return fail(
      `This was saved by LDtk ${text(raw.jsonVersion) || "(no version)"}; LDtk ${MAJOR}.${MINOR} or a later ${MAJOR}.x is needed (open it there and save).`
    );
  }
  const defs = isRecord(raw.defs) ? raw.defs : {};
  // Projects with several worlds keep their levels in them.
  const found = [...list(raw.levels), ...list(raw.worlds).flatMap((w) => list(w.levels))];
  if (found.length === 0) return fail("The project has no levels.");
  const levels: LevelAsset[] = [];
  const errors: string[] = [];
  const skipped = new Set<string>();
  const seen = new Set<string>();
  for (const level of found) {
    const name = text(level.identifier);
    const read = !isText(name)
      ? "it has no name."
      : seen.has(name)
        ? "another level has the same name."
        : readLevel(level, defs, skipped);
    seen.add(name);
    if (typeof read === "string") errors.push(`Level "${name}": ${read}`);
    else levels.push(read);
  }
  return { levels, errors, skipped: [...skipped] };
}
