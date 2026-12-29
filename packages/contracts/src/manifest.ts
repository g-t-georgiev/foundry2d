import { isInt, isRecord, isText, result, type ValidationResult } from "./common";
import type { AnimationAsset } from "./animation";
import type { LevelAsset } from "./level";
import { brokenRules, ruleMistakes, type LevelRule, type LevelSize } from "./levelRules";
import { SOUND_FEATURES, soundFeatures, type SoundAsset, type SoundFeature } from "./sound";
import type { SpriteSheetAsset } from "./spritesheet";

/**
 * `gs2d.json` at the root of a game's folder (roadmap 12.2): which
 * contracts the game reads, where and under which names each kind of asset
 * is written, which tools may write it, and what the game needs. The studio
 * writes nothing the game didn't ask for.
 */
export interface GameManifest {
  version: 1;
  /** The game's name. */
  game: string;
  /**
   * Whether this folder is a skin: it holds only what is different from its game, so
   * a kind without files is no reason for a warning. Default false.
   */
  skin?: boolean;
  contracts: Partial<{
    /** With the scales the game wants every sheet in. */
    spritesheet: SheetUse;
    animation: ContractUse;
    /** 1: `.level.json` files (this package's `level` contract); 2: LDtk projects (`.ldtk`). */
    level: ContractUse;
    /** With the optional features the game's sound engine plays. */
    sound: SoundUse;
  }>;
  /** Where each kind is written: a folder relative to the game's, or the full place. */
  assets: Partial<Record<ManifestKind, string | AssetPlace>>;
  /** Where the tools keep their work files in the game's repository. */
  workFiles?: string;
  /**
   * The game's dev server on this computer, e.g. "http://localhost:3000". The hub starts
   * it, and plays levels in the game through it (the `gs2dStudioLink` Vite plugin).
   */
  devServer?: string;
  /** What the game needs, so a tool can say what's missing before writing. */
  requires?: Requirements;
}

/** The kinds a manifest names. */
export type ManifestKind = "spritesheet" | "animation" | "level" | "sound";

/** The studio's tools that write assets. */
export type ToolName = "pixel" | "packer" | "levels" | "sound";

/** A contract's version, or the version and the optional features the game supports. */
export type ContractUse<Feature extends string = string> =
  | number
  | { version: number; features?: Feature[] };

/** The scales a sheet can be written in: whole ones, so pixel art stays sharp. */
export const SHEET_SCALES: readonly number[] = [1, 2, 3, 4];

/** How a game reads its sprite sheets. */
export type SheetUse =
  | number
  | {
      version: number;
      features?: string[];
      /**
       * The resolutions of every sheet, e.g. [1, 2]: `hero.sheet.json` and `hero@2x.sheet.json`,
       * each with its image. The game takes the one for its screen and draws both at the same
       * size. 1 is always there. Default [1].
       */
      scales?: number[];
    };

/** The files a game can read its sounds from: notes for its sound engine, or audio. */
export const SOUND_FORMATS = ["json", "wav", "ogg", "mp3"] as const;
export type SoundFormat = (typeof SOUND_FORMATS)[number];

/** How a game reads its sounds. */
export type SoundUse =
  | number
  | {
      version: number;
      features?: SoundFeature[];
      /** The files it reads, the one it prefers first. Defaults to `.sound.json` only. */
      formats?: SoundFormat[];
    };

/** Where and how one kind of asset is written. */
export interface AssetPlace {
  /** The folder, relative to the game's. */
  dir: string;
  /** The file name, with `{id}` for the asset's id. Defaults to "{id}.sheet.json" and so on. */
  file?: string;
  /** The studio's tools that may write it. Defaults to every tool that can (none for `.ldtk`). */
  tools?: ToolName[];
  /**
   * Sounds only: the folder of the game's sound sets, relative to the game's. Each folder in it
   * is a set, named after it, with the sounds that are different in it, named as in `dir`.
   */
  sets?: string;
}

export interface Requirements {
  /** Clip names the game asks for (every animation file together). */
  animation?: { clips: string[] };
  level?: {
    /** Grid names and the value names each must define. */
    grids?: Record<string, string[]>;
    /** Entity types a level may hold; others are refused. */
    entities?: string[];
    /** The size every level has. */
    size?: LevelSize;
    /** What else a level must keep to: how many, where, and what belongs together. */
    rules?: LevelRule[];
    /**
     * What a new level starts with, copied from the first level of the game's first LDtk
     * project: cells by grid and value name, and entities by type.
     */
    start?: { grids?: Record<string, string[]>; entities?: string[] };
  };
}

/** A kind's place with the defaults filled in. */
export interface ResolvedPlace {
  dir: string;
  file: string;
  tools: ToolName[];
  /** Where the sound sets are, when the game has them. */
  sets?: string;
}

const KINDS = ["spritesheet", "animation", "level", "sound"] as const;

/** Each kind's file name when the manifest gives none. */
export const DEFAULT_FILES: Record<ManifestKind, string> = {
  spritesheet: "{id}.sheet.json",
  animation: "{id}.animation.json",
  level: "{id}.level.json",
  sound: "{id}.sound.json",
};

/** The `level` contract's version for LDtk projects, which LDtk writes and the game reads. */
export const LDTK_LEVELS = 2;
const LDTK_FILE = "{id}.ldtk";

/** The versions a game may read, per kind. */
const VERSIONS: Record<ManifestKind, readonly number[]> = {
  spritesheet: [1],
  animation: [1],
  level: [1, LDTK_LEVELS],
  sound: [1],
};

const useVersion = (use: unknown) => (isRecord(use) ? use.version : use);

/** Whether the game reads its levels from LDtk projects. */
export const readsLdtk = (manifest: GameManifest): boolean =>
  useVersion(manifest.contracts.level) === LDTK_LEVELS;

/** The tools that can write each kind (Levels writes its tilesets as sheets). */
export const WRITERS: Record<ManifestKind, readonly ToolName[]> = {
  spritesheet: ["pixel", "packer", "levels"],
  animation: ["pixel", "packer"],
  level: ["levels"],
  sound: ["sound"],
};

const TOOL_LABELS: Record<ToolName, string> = {
  pixel: "Pixel",
  packer: "Packer",
  levels: "Levels",
  sound: "Sound",
};

const KIND_LABELS: Record<ManifestKind, string> = {
  spritesheet: "sprite sheets",
  animation: "animations",
  level: "levels",
  sound: "sounds",
};

/** A relative path inside the game's folder: no drive, no leading slash, no "..". */
const isInsidePath = (v: unknown): v is string =>
  isText(v) && !/^([a-z]:|[\\/])/i.test(v) && !v.split(/[\\/]/).includes("..");

/** A file name with `{id}` in it and the given ending, without folders. */
const isFilePattern = (v: unknown, ending: string): v is string =>
  isText(v) && v.includes("{id}") && v.endsWith(ending) && !/[\\/]/.test(v);

/** An address of this computer, without a path. */
function isLocalServer(v: unknown): v is string {
  if (!isText(v)) return false;
  try {
    const url = new URL(v);
    return (
      /^https?:$/.test(url.protocol) &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
      v.replace(/\/$/, "") === url.origin
    );
  } catch {
    return false;
  }
}

const isNameList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every(isText) && new Set(v).size === v.length;

function checkPlace(kind: ManifestKind, place: unknown, ldtk: boolean, errors: string[]): void {
  const where = `assets.${kind}`;
  if (typeof place === "string") {
    if (!isInsidePath(place)) errors.push(`${where} must be a path inside the game's folder.`);
    return;
  }
  if (!isRecord(place)) {
    errors.push(`${where} must be a folder, or { dir, file, tools }.`);
    return;
  }
  if (!isInsidePath(place.dir))
    errors.push(`${where}.dir must be a path inside the game's folder.`);
  const ending = ldtk ? ".ldtk" : ".json";
  if (place.file !== undefined && !isFilePattern(place.file, ending)) {
    errors.push(`${where}.file must be a file name with {id} in it, ending in ${ending}.`);
  }
  if (place.sets !== undefined) {
    if (kind !== "sound") errors.push(`${where}.sets: only sounds have sets.`);
    else if (!isInsidePath(place.sets))
      errors.push(`${where}.sets must be a path inside the game's folder.`);
  }
  if (place.tools !== undefined) {
    const allowed = ldtk ? [] : WRITERS[kind];
    const bad = Array.isArray(place.tools)
      ? place.tools.filter((t) => !allowed.includes(t as ToolName))
      : ["(not a list)"];
    if (bad.length) {
      errors.push(
        ldtk
          ? `${where}.tools: LDtk writes the .ldtk files, not the studio's tools (${bad.join(", ")}).`
          : `${where}.tools: ${bad.join(", ")} can't write ${KIND_LABELS[kind]} (${allowed.join(", ")} can).`
      );
    }
  }
}

function checkRequirements(raw: unknown, errors: string[]): void {
  if (raw === undefined) return;
  if (!isRecord(raw)) {
    errors.push("requires must be an object.");
    return;
  }
  for (const key of Object.keys(raw)) {
    if (key !== "animation" && key !== "level") {
      errors.push(`requires.${key} isn't something a game can require (animation, level).`);
    }
  }
  const { animation, level } = raw;
  if (animation !== undefined && !(isRecord(animation) && isNameList(animation.clips))) {
    errors.push("requires.animation.clips must be a list of different clip names.");
  }
  if (level === undefined) return;
  if (!isRecord(level)) {
    errors.push("requires.level must be an object.");
    return;
  }
  if (level.grids !== undefined) {
    const ok = isRecord(level.grids) && Object.values(level.grids).every(isNameList);
    if (!ok) errors.push("requires.level.grids must map grid names to lists of value names.");
  }
  if (level.entities !== undefined && !isNameList(level.entities)) {
    errors.push("requires.level.entities must be a list of different entity types.");
  }
  errors.push(...ruleMistakes(level.rules, level.size));
  const { start } = level;
  if (start === undefined) return;
  const isStart =
    isRecord(start) &&
    (start.entities === undefined || isNameList(start.entities)) &&
    (start.grids === undefined ||
      (isRecord(start.grids) && Object.values(start.grids).every(isNameList)));
  if (!isStart)
    errors.push("requires.level.start must be { grids, entities }, as requires.level has them.");
}

export function validateManifest(raw: unknown): ValidationResult {
  if (!isRecord(raw)) return result(["gs2d.json must be a JSON object."]);
  const errors: string[] = [];
  if (raw.version !== 1) errors.push("version must be 1.");
  if (!isText(raw.game)) errors.push("game must be the game's name.");
  if (raw.skin !== undefined && typeof raw.skin !== "boolean")
    errors.push("skin must be true or false.");
  if (!isRecord(raw.contracts)) errors.push("contracts must list the kinds the game reads.");
  else {
    for (const [kind, use] of Object.entries(raw.contracts)) {
      if (!(KINDS as readonly string[]).includes(kind)) {
        errors.push(`contracts.${kind} isn't a kind the studio writes (${KINDS.join(", ")}).`);
        continue;
      }
      const version = useVersion(use);
      const versions = VERSIONS[kind as ManifestKind];
      if (!isInt(version, 1))
        errors.push(`contracts.${kind} must be a version, or { version, features }.`);
      else if (!versions.includes(version))
        errors.push(`contracts.${kind}: the studio knows version ${versions.join(" and ")}.`);
      if (isRecord(use) && use.features !== undefined) {
        const allowed: readonly string[] = kind === "sound" ? SOUND_FEATURES : [];
        const bad = Array.isArray(use.features)
          ? use.features.filter((f) => !allowed.includes(f as string))
          : ["(not a list)"];
        if (bad.length)
          errors.push(`contracts.${kind}.features has unknown features: ${bad.join(", ")}.`);
      }
      if (isRecord(use) && use.scales !== undefined) {
        const { scales } = use;
        const ok =
          Array.isArray(scales) &&
          scales.includes(1) &&
          scales.every((s) => SHEET_SCALES.includes(s as number)) &&
          new Set(scales).size === scales.length;
        if (kind !== "spritesheet")
          errors.push(`contracts.${kind}.scales: only sprite sheets have scales.`);
        else if (!ok)
          errors.push(
            `contracts.spritesheet.scales must list 1 and any others of: ${SHEET_SCALES.slice(1).join(", ")}.`
          );
      }
      if (isRecord(use) && use.formats !== undefined) {
        const known: readonly string[] = SOUND_FORMATS;
        const ok = isNameList(use.formats) && use.formats.length > 0;
        if (kind !== "sound" || !ok || !(use.formats as string[]).every((f) => known.includes(f)))
          errors.push(
            kind === "sound"
              ? `contracts.sound.formats must list different ones of: ${known.join(", ")}.`
              : `contracts.${kind}.formats: only sounds have formats.`
          );
      }
    }
  }
  if (!isRecord(raw.assets)) errors.push("assets must say where each kind goes.");
  else {
    for (const [kind, place] of Object.entries(raw.assets)) {
      if (!(KINDS as readonly string[]).includes(kind)) {
        errors.push(`assets.${kind} isn't a kind.`);
        continue;
      }
      const ldtk =
        kind === "level" &&
        isRecord(raw.contracts) &&
        useVersion(raw.contracts.level) === LDTK_LEVELS;
      checkPlace(kind as ManifestKind, place, ldtk, errors);
      if (isRecord(raw.contracts) && !(kind in raw.contracts)) {
        errors.push(`assets.${kind} has no matching contracts.${kind}.`);
      }
    }
  }
  if (raw.workFiles !== undefined && !isInsidePath(raw.workFiles)) {
    errors.push("workFiles must be a path inside the game's folder.");
  }
  if (raw.devServer !== undefined && !isLocalServer(raw.devServer)) {
    errors.push('devServer must be an address on this computer, like "http://localhost:3000".');
  }
  checkRequirements(raw.requires, errors);
  return result(errors);
}

/** The resolutions the game wants its sheets in, the smallest first. */
export function sheetScales(manifest: GameManifest): readonly number[] {
  const use = manifest.contracts.spritesheet;
  const scales = typeof use === "object" ? use.scales : undefined;
  return scales ? [...scales].sort((a, b) => a - b) : [1];
}

/** A sheet's file in another resolution: "hero.sheet.json" → "hero@2x.sheet.json". */
export const scaledFile = (path: string, scale: number): string =>
  scale === 1 ? path : path.replace(/(\.sheet)?\.[^./\\]+$/, (ending) => `@${scale}x${ending}`);

/** The resolution for a screen of this density: the smallest that is sharp on it, else the largest. */
export function scaleFor(scales: readonly number[], density: number): number {
  const sorted = [...scales].sort((a, b) => a - b);
  return sorted.find((s) => s >= density) ?? sorted.at(-1) ?? 1;
}

/** Where a kind is written, with the defaults; `null` when the game doesn't read it. */
export function assetPlace(manifest: GameManifest, kind: ManifestKind): ResolvedPlace | null {
  const place = manifest.assets[kind];
  if (place === undefined || manifest.contracts[kind] === undefined) return null;
  const given = typeof place === "string" ? { dir: place } : place;
  const ldtk = kind === "level" && readsLdtk(manifest);
  return {
    dir: given.dir.replace(/[\\/]+$/, ""),
    file: given.file ?? (ldtk ? LDTK_FILE : DEFAULT_FILES[kind]),
    tools: ldtk ? [] : (given.tools ?? [...WRITERS[kind]]),
    ...(given.sets === undefined ? {} : { sets: given.sets.replace(/[\\/]+$/, "") }),
  };
}

/** The files the game reads its sounds from, the preferred one first; none when it reads no sounds. */
export function soundFormats(manifest: GameManifest): readonly SoundFormat[] {
  const use = manifest.contracts.sound;
  if (use === undefined) return [];
  return (typeof use === "number" ? undefined : use.formats) ?? ["json"];
}

/** Whether a sound set can have this name: a folder's, without spaces and signs. */
export const isSetName = (name: string): boolean => /^[A-Za-z0-9_-]+$/.test(name);

/**
 * Where the sound `id` goes in one format, or its version in a sound set; audio files are named
 * after the `.json`'s pattern. `null` when the game reads no sounds, or has no sets.
 */
export function soundPath(
  manifest: GameManifest,
  id: string,
  format: SoundFormat,
  set?: string
): string | null {
  const place = assetPlace(manifest, "sound");
  if (!place) return null;
  let { dir } = place;
  if (set !== undefined) {
    if (place.sets === undefined || !isSetName(set)) return null;
    dir = `${place.sets}/${set}`;
  }
  const json = place.file.replaceAll("{id}", id);
  const file = format === "json" ? json : json.replace(/(\.sound)?\.json$/, `.${format}`);
  return dir ? `${dir}/${file}` : file;
}

/** The path, relative to the game's folder, of the asset `id` of `kind`; `null` when not read. */
export function assetPath(manifest: GameManifest, kind: ManifestKind, id: string): string | null {
  const place = assetPlace(manifest, kind);
  if (!place) return null;
  const file = place.file.replaceAll("{id}", id);
  return place.dir ? `${place.dir}/${file}` : file;
}

/** The manifest kind of an asset (sounds keep their contract's kinds). */
export const assetKind = (asset: { kind: string }): ManifestKind =>
  asset.kind === "sequence" || asset.kind === "loop" ? "sound" : (asset.kind as ManifestKind);

type AnyAsset = SpriteSheetAsset | AnimationAsset | LevelAsset | SoundAsset;

/**
 * Why `tool` shouldn't write `asset` into this game, or an empty list: the
 * game doesn't read the kind, another tool writes it, a sound uses
 * features its engine lacks, or a level misses what the game requires.
 */
export function assetProblems(manifest: GameManifest, asset: AnyAsset, tool?: ToolName): string[] {
  const kind = assetKind(asset);
  const place = assetPlace(manifest, kind);
  if (!place) return [`${manifest.game} doesn't read ${KIND_LABELS[kind]}.`];
  if (kind === "level" && readsLdtk(manifest)) {
    return [`${manifest.game} reads its levels from LDtk files (.ldtk); edit them in LDtk.`];
  }
  const problems: string[] = [];
  if (tool && !place.tools.includes(tool)) {
    const who = place.tools.map((t) => TOOL_LABELS[t]).join(", ") || "no tool";
    problems.push(
      `${manifest.game}'s gs2d.json lets ${who} write its ${KIND_LABELS[kind]}, not ${TOOL_LABELS[tool]}.`
    );
  }
  if (kind === "sound") problems.push(...soundProblems(manifest, asset as SoundAsset));
  if (kind === "level") problems.push(...levelProblems(manifest, asset as LevelAsset));
  return problems;
}

/**
 * Why a tool shouldn't write a sound into this game, or an empty list: the
 * game doesn't read sounds, or the sound uses features its engine lacks.
 */
export function soundProblems(manifest: GameManifest, sound: SoundAsset): string[] {
  const use = manifest.contracts.sound;
  if (use === undefined) return [`${manifest.game} doesn't read sounds.`];
  const supported = new Set(typeof use === "number" ? [] : (use.features ?? []));
  const missing = [...soundFeatures(sound)].filter((f) => !supported.has(f));
  return missing.length
    ? [`${manifest.game}'s sound engine doesn't play: ${missing.join(", ")}.`]
    : [];
}

/** What a level misses of the game's `requires.level`, holds that the game doesn't know, or breaks. */
export function levelProblems(manifest: GameManifest, level: LevelAsset): string[] {
  const needs = manifest.requires?.level;
  if (!needs) return [];
  const problems: string[] = [];
  for (const [grid, values] of Object.entries(needs.grids ?? {})) {
    const have = level.grids[grid];
    if (!have) {
      problems.push(`${manifest.game} needs a "${grid}" grid.`);
      continue;
    }
    const missing = values.filter((v) => !(v in have.values));
    if (missing.length) {
      problems.push(`The "${grid}" grid needs the values: ${missing.join(", ")}.`);
    }
  }
  if (needs.entities) {
    const known = new Set(needs.entities);
    const unknown = [...new Set((level.entities ?? []).map((e) => e.type))].filter(
      (t) => !known.has(t)
    );
    if (unknown.length) {
      problems.push(`${manifest.game} doesn't know the entity types: ${unknown.join(", ")}.`);
    }
  }
  problems.push(...brokenRules(level, needs));
  return problems;
}

/** A numbered frame: the clip's name, a separator ("/", "_", "-", ".", " " or "(n)") and the number. */
const FRAME = /^(.+?)(?:[\s_\-./]+\(?|\s*\()(\d+)\)?$/;

/** The clip a numbered sprite is a frame of, and its number; `null` for any other name. */
export function frameOfClip(sprite: string): { clip: string; number: number } | null {
  const frame = FRAME.exec(sprite);
  return frame && { clip: frame[1], number: Number(frame[2]) };
}

/**
 * The clips a sheet's sprite names give, the way engines build animations
 * from frame names (Phaser's `generateFrameNames`, PixiJS's `animations`):
 * every sprite is a one-frame clip of its own name, and numbered frames
 * (`player.move.left/0`, `walk_0001`, `run (2)`) are frames of the clip
 * named before the number.
 */
export function clipsOfSprites(names: Iterable<string>): Set<string> {
  const clips = new Set<string>();
  for (const name of names) {
    clips.add(name);
    const frame = frameOfClip(name);
    if (frame) clips.add(frame.clip);
  }
  return clips;
}

/**
 * The clips of `requires.animation` the files don't give yet: neither a
 * sheet's sprite names (see `clipsOfSprites`) nor an animation file's
 * clips. Not a reason to refuse a file: the game may draw those itself.
 */
export function missingClips(
  manifest: GameManifest,
  assets: readonly (AnimationAsset | SpriteSheetAsset)[]
): string[] {
  const clips = manifest.requires?.animation?.clips ?? [];
  const have = new Set<string>();
  for (const asset of assets) {
    const names =
      asset.kind === "animation"
        ? Object.keys(asset.clips)
        : clipsOfSprites(Object.keys(asset.frames));
    for (const name of names) have.add(name);
  }
  return clips.filter((c) => !have.has(c));
}
