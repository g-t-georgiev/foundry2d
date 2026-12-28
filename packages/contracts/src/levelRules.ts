import { isFinitePositive, isInt, isRecord, isText } from "./common";
import type { LevelAsset, LevelEntity, LevelGrid } from "./level";

/**
 * Rules a game declares for its levels (`requires.level.rules` in gs2d.json):
 * what the studio checks when a level is saved, so that it is known before
 * the game refuses it. Each is about an entity type or about a grid's value.
 */
export type LevelRule = EntityRule | CellRule;

interface Count {
  /** Exactly this many. */
  count?: number;
  min?: number;
  max?: number;
}

interface Told {
  /** Why, in the game's words; shown after the problem. */
  why?: string;
}

/** About the entities of one type. */
export interface EntityRule extends Count, Told {
  entity: string;
  /** Exactly one entity for each of these values of a field, and no other value. */
  each?: { field: string; values: string[] };
  /** What the cell under it may hold, by the grid's value names; `null` is an empty cell. */
  on?: { grid: string; values: (string | null)[] };
  /** Where it stands: in the middle of a cell, or on the seam between two in a row or a column. */
  at?: "middle" | "row-seam" | "column-seam";
}

/** About the cells of one value. */
export interface CellRule extends Count, Told {
  grid: string;
  value: string;
  /** They are one group: side by side in one row, in one column, or touching in any way. */
  together?: "row" | "column" | "group";
}

/** The size every level of the game has; what isn't named is free. */
export interface LevelSize {
  columns?: number;
  rows?: number;
  tileSize?: number;
}

const PLACES = ["middle", "row-seam", "column-seam"];
const GROUPS = ["row", "column", "group"];
const COUNTS = ["count", "min", "max"] as const;
const ENTITY_KEYS = ["entity", "each", "on", "at", "why", ...COUNTS];
const CELL_KEYS = ["grid", "value", "together", "why", ...COUNTS];

const isNames = (v: unknown, withEmpty = false): boolean =>
  Array.isArray(v) &&
  v.length > 0 &&
  v.every((n) => isText(n) || (withEmpty && n === null)) &&
  new Set(v).size === v.length;

/** What is wrong with the rules and the size as a gs2d.json has them. */
export function ruleMistakes(rules: unknown, size: unknown): string[] {
  const errors: string[] = [];
  if (size !== undefined) {
    const keys = ["columns", "rows", "tileSize"];
    const ok =
      isRecord(size) &&
      Object.keys(size).every((k) => keys.includes(k)) &&
      Object.values(size).every((v) => isInt(v, 1));
    if (!ok) errors.push("requires.level.size must give columns, rows and tileSize as numbers.");
  }
  if (rules === undefined) return errors;
  if (!Array.isArray(rules)) return [...errors, "requires.level.rules must be a list."];
  rules.forEach((rule: unknown, i) => {
    const where = `requires.level.rules[${i}]`;
    if (!isRecord(rule) || isText(rule.entity) === isText(rule.grid)) {
      errors.push(`${where} must name an entity, or a grid and its value.`);
      return;
    }
    const known = isText(rule.entity) ? ENTITY_KEYS : CELL_KEYS;
    const odd = Object.keys(rule).filter((k) => !known.includes(k));
    if (odd.length) errors.push(`${where} has unknown parts: ${odd.join(", ")}.`);
    for (const key of COUNTS) {
      if (rule[key] !== undefined && !isInt(rule[key], 0))
        errors.push(`${where}.${key} must be a whole number, 0 or more.`);
    }
    if (rule.why !== undefined && !isText(rule.why)) errors.push(`${where}.why must be a text.`);
    if (isText(rule.grid)) {
      if (!isText(rule.value)) errors.push(`${where}.value must name one of the grid's values.`);
      if (rule.together !== undefined && !GROUPS.includes(rule.together as string))
        errors.push(`${where}.together must be one of: ${GROUPS.join(", ")}.`);
      return;
    }
    const { each, on, at } = rule;
    if (each !== undefined && !(isRecord(each) && isText(each.field) && isNames(each.values)))
      errors.push(`${where}.each must be { field, values }, with different values.`);
    if (on !== undefined && !(isRecord(on) && isText(on.grid) && isNames(on.values, true)))
      errors.push(`${where}.on must be { grid, values }, with different values.`);
    if (at !== undefined && !PLACES.includes(at as string))
      errors.push(`${where}.at must be one of: ${PLACES.join(", ")}.`);
  });
  return errors;
}

/** "exactly 1", "at least 2"…, or `null` when so many are fine. */
function miscounted({ count, min, max }: Count, found: number): string | null {
  if (count !== undefined && found !== count) return `exactly ${count}`;
  if (min !== undefined && found < min) return `at least ${min}`;
  if (max !== undefined && found > max) return `at most ${max}`;
  return null;
}

const listed = (names: readonly (string | null)[]) => names.map((n) => n ?? "empty").join(", ");
/** The first few places, and how many more there are. */
const places = (at: readonly string[]) =>
  at.length > 3 ? `${at.slice(0, 3).join(", ")} and ${at.length - 3} more` : at.join(", ");

interface Cells {
  size: number;
  columns: number;
  rows: number;
}

const cellsOf = (level: LevelAsset, grid?: LevelGrid): Cells =>
  grid?.grid ?? { size: level.tileSize, columns: level.columns, rows: level.rows };

/** The name of the value at a cell: `null` when it is empty, `undefined` off the level. */
function nameAt(level: LevelAsset, grid: LevelGrid, x: number, y: number) {
  const { size, columns, rows } = cellsOf(level, grid);
  const [column, row] = [Math.floor(x / size), Math.floor(y / size)];
  if (column < 0 || row < 0 || column >= columns || row >= rows) return undefined;
  const value = grid.cells[row * columns + column] ?? 0;
  if (!value) return null;
  return Object.entries(grid.values).find(([, v]) => v === value)?.[0] ?? null;
}

const isWhole = (n: number) => Math.abs(n - Math.round(n)) < 1e-6;

function stands({ x, y }: LevelEntity, size: number, at: NonNullable<EntityRule["at"]>): boolean {
  const middle = (v: number) => isWhole(v / size - 0.5);
  const seam = (v: number) => isWhole(v / size);
  if (at === "row-seam") return seam(x) && middle(y);
  if (at === "column-seam") return middle(x) && seam(y);
  return middle(x) && middle(y);
}

const PLACE_TEXT = {
  middle: "in the middle of a cell",
  "row-seam": "on the seam between two cells of a row",
  "column-seam": "on the seam between two cells of a column",
};

function entityProblems(level: LevelAsset, rule: EntityRule): string[] {
  const { entity, each, on, at } = rule;
  const all = (level.entities ?? []).filter((e) => e.type === entity);
  const where = (of: readonly LevelEntity[]) => places(of.map((e) => `(${e.x}, ${e.y})`));
  const problems: string[] = [];
  const wanted = miscounted(rule, all.length);
  if (wanted) problems.push(`It needs ${wanted} of "${entity}", and has ${all.length}.`);
  if (each) {
    const { field, values } = each;
    const valueOf = (e: LevelEntity) => e.fields?.[field];
    const missing = values.filter((v) => !all.some((e) => valueOf(e) === v));
    if (missing.length)
      problems.push(`It needs a "${entity}" with each ${field}; missing: ${missing.join(", ")}.`);
    const twice = values.filter((v) => all.filter((e) => valueOf(e) === v).length > 1);
    if (twice.length)
      problems.push(`More than one "${entity}" has the ${field}: ${twice.join(", ")}.`);
    const other = all.filter((e) => !values.includes(valueOf(e) as string));
    if (other.length)
      problems.push(
        `The ${field} of "${entity}" must be one of ${values.join(", ")}; it isn't at ${where(other)}.`
      );
  }
  const grid = on && level.grids[on.grid];
  if (on && grid) {
    const wrong = all.filter((e) => {
      const name = nameAt(level, grid, e.x, e.y);
      return name === undefined || !on.values.includes(name);
    });
    if (wrong.length)
      problems.push(
        `"${entity}" must be on these cells of "${on.grid}": ${listed(on.values)}; it isn't at ${where(wrong)}.`
      );
  }
  if (at) {
    const { size } = cellsOf(level, grid);
    const wrong = all.filter((e) => !stands(e, size, at));
    if (wrong.length)
      problems.push(`"${entity}" must stand ${PLACE_TEXT[at]}; it doesn't at ${where(wrong)}.`);
  }
  return problems;
}

/** Whether the cells touch each other, as the rule wants. */
function areTogether(cells: readonly number[], columns: number, how: string): boolean {
  if (cells.length < 2) return true;
  const left = new Set(cells);
  const queue = [cells[0]];
  left.delete(cells[0]);
  for (let cell = queue.pop(); cell !== undefined; cell = queue.pop()) {
    const column = cell % columns;
    const next = [
      ...(how === "column"
        ? []
        : [column > 0 ? cell - 1 : -1, column < columns - 1 ? cell + 1 : -1]),
      ...(how === "row" ? [] : [cell - columns, cell + columns]),
    ];
    for (const n of next) if (left.delete(n)) queue.push(n);
  }
  return left.size === 0;
}

const GROUP_TEXT = { row: "side by side in one row", column: "in one column", group: "together" };

function cellProblems(level: LevelAsset, rule: CellRule): string[] {
  const { value, together } = rule;
  const grid = level.grids[rule.grid];
  const number = grid?.values[value];
  if (!grid || number === undefined) return []; // the required grids say it
  const { columns } = cellsOf(level, grid);
  const cells = grid.cells.flatMap((v, i) => (v === number ? [i] : []));
  const problems: string[] = [];
  const wanted = miscounted(rule, cells.length);
  if (wanted)
    problems.push(
      `It needs ${wanted} "${value}" cells in "${rule.grid}", and has ${cells.length}.`
    );
  if (together && !areTogether(cells, columns, together))
    problems.push(`The "${value}" cells in "${rule.grid}" must be ${GROUP_TEXT[together]}.`);
  return problems;
}

/** Why a level breaks the rules of a game, or an empty list. */
export function brokenRules(
  level: LevelAsset,
  { rules = [], size = {} }: { rules?: readonly LevelRule[]; size?: LevelSize }
): string[] {
  const { columns, rows, tileSize } = { ...level, ...size };
  const problems: string[] = [];
  if (isFinitePositive(tileSize) && tileSize !== level.tileSize)
    problems.push(`Its cells must be ${tileSize} pixels, not ${level.tileSize}.`);
  if (columns !== level.columns || rows !== level.rows)
    problems.push(`It must be ${columns} × ${rows} cells, not ${level.columns} × ${level.rows}.`);
  for (const rule of rules) {
    const broken = "entity" in rule ? entityProblems(level, rule) : cellProblems(level, rule);
    problems.push(...broken.map((p) => (rule.why ? `${p} ${rule.why}` : p)));
  }
  return problems;
}
