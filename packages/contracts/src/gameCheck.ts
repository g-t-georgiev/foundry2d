import { validateAnimation, type AnimationAsset } from "./animation";
import { isRecord } from "./common";
import { levelsFromLdtk } from "./ldtk";
import { validateLevel, type LevelAsset } from "./level";
import {
  assetPlace,
  clipsOfSprites,
  levelProblems,
  readsLdtk,
  soundFormats,
  soundProblems,
  validateManifest,
  type GameManifest,
  type ManifestKind,
} from "./manifest";
import { validateSoundAsset, type SoundAsset } from "./sound";
import { validateSpriteSheet, type SpriteSheetAsset } from "./spritesheet";

/**
 * A whole game against its gs2d.json (roadmap 12.5): every asset where the
 * manifest says, checked against its contract and what the game requires.
 * Plain data in, plain data out: a script reads a folder for it (`vp run
 * game:check`), the hub can read a folder handle.
 */

/** The game's files the check needs: path (relative, "/") → text. */
export type GameFiles = ReadonlyMap<string, string>;

/**
 * The game's Aseprite drawings by path, each with the sprite names it gives
 * (`<tag>/0`…) or why it can't be read. Whoever reads the files fills it in,
 * so the contracts don't depend on Aseprite's format.
 */
export type GameDrawings = ReadonlyMap<string, { sprites: string[] } | { error: string }>;

export interface GameReport {
  game: string;
  /** What the game would refuse or the studio wrote wrong. */
  errors: string[];
  /** Worth a look, not wrong (e.g. required clips no sheet gives: the game draws its own). */
  warnings: string[];
  /** What was found, kind by kind. */
  found: Partial<Record<ManifestKind, string[]>>;
}

const KINDS: ManifestKind[] = ["spritesheet", "animation", "level", "sound"];

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The audio files among the game's sounds, in the formats it reads. */
function audioOf(manifest: GameManifest, files: GameFiles): string[] {
  const place = assetPlace(manifest, "sound");
  const endings = soundFormats(manifest).filter((f) => f !== "json");
  if (!place || !endings.length) return [];
  const name = new RegExp(
    `^${literal(place.dir ? `${place.dir}/` : "")}[^/]+\\.(${endings.join("|")})$`,
    "i"
  );
  return [...files.keys()].filter((path) => name.test(path)).sort();
}

/** The files of a kind: in its folder (not below), matching its file name. */
function filesOf(manifest: GameManifest, kind: ManifestKind, files: GameFiles): string[] {
  const place = assetPlace(manifest, kind);
  if (!place) return [];
  const prefix = place.dir ? `${place.dir}/` : "";
  const name = new RegExp(`^${place.file.split("{id}").map(literal).join("[^/]+")}$`);
  return [...files.keys()]
    .filter((path) => path.startsWith(prefix) && name.test(path.slice(prefix.length)))
    .sort();
}

/**
 * Checks a game's gs2d.json (the text at "gs2d.json"), every asset it places
 * and, when given, the drawings under its `workFiles`: a clip drawn but not
 * packed yet is told apart from one that is nowhere.
 */
export function checkGame(files: GameFiles, drawings: GameDrawings = new Map()): GameReport {
  const text = files.get("gs2d.json");
  const report: GameReport = { game: "?", errors: [], warnings: [], found: {} };
  if (text === undefined) {
    report.errors.push("There is no gs2d.json at the game's root.");
    return report;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    report.errors.push(`gs2d.json isn't valid JSON: ${(error as Error).message}`);
    return report;
  }
  const { errors } = validateManifest(raw);
  if (isRecord(raw) && typeof raw.game === "string") report.game = raw.game;
  if (errors.length) {
    report.errors.push(...errors.map((e) => `gs2d.json: ${e}`));
    return report;
  }
  const manifest = raw as GameManifest;

  const parsed = new Map<string, unknown>();
  for (const kind of KINDS) {
    if (kind === "sound" && !soundFormats(manifest).includes("json")) continue;
    const paths = filesOf(manifest, kind, files);
    report.found[kind] = paths;
    for (const path of paths) {
      try {
        parsed.set(path, JSON.parse(files.get(path)!));
      } catch (error) {
        report.errors.push(`${path} isn't valid JSON: ${(error as Error).message}`);
      }
    }
  }
  const assets = <T>(kind: ManifestKind) =>
    (report.found[kind] ?? []).flatMap((path) =>
      parsed.has(path) ? [{ path, asset: parsed.get(path) as T }] : []
    );
  const problems = (path: string, list: readonly string[]) =>
    report.errors.push(...list.map((e) => `${path}: ${e}`));

  const sheets = assets<SpriteSheetAsset>("spritesheet");
  const sheetSprites = new Map<string, string[]>();
  for (const { path, asset } of sheets) {
    const { errors } = validateSpriteSheet(asset);
    problems(path, errors);
    if (!errors.length) {
      sheetSprites.set(asset.id, Object.keys(asset.frames));
      const image = `${path.slice(0, path.lastIndexOf("/") + 1)}${asset.image}`;
      if (!files.has(image)) report.errors.push(`${path}: its image ${image} is missing.`);
    }
  }
  const animations = assets<AnimationAsset>("animation");
  for (const { path, asset } of animations) {
    const sprites = isRecord(asset) ? sheetSprites.get(asset.sheet) : undefined;
    problems(path, validateAnimation(asset, sprites).errors);
    if (isRecord(asset) && !sprites) {
      report.errors.push(`${path}: no sprite sheet with the id "${String(asset.sheet)}".`);
    }
  }
  const ldtk = readsLdtk(manifest);
  for (const { path, asset } of assets<LevelAsset>("level")) {
    if (ldtk) {
      const { levels, errors, skipped } = levelsFromLdtk(asset);
      problems(path, errors);
      for (const level of levels) {
        problems(
          path,
          levelProblems(manifest, level).map((e) => `Level "${level.id}": ${e}`)
        );
      }
      if (skipped.length)
        report.warnings.push(`${path}: not read by the studio yet: ${skipped.join(", ")}.`);
      continue;
    }
    const { errors } = validateLevel(asset);
    problems(path, errors);
    if (!errors.length) problems(path, levelProblems(manifest, asset));
  }
  for (const { path, asset } of assets<SoundAsset>("sound")) {
    const { errors } = validateSoundAsset(asset);
    problems(path, errors);
    if (!errors.length) problems(path, soundProblems(manifest, asset));
  }

  const audio = audioOf(manifest, files);
  if (audio.length) report.found.sound = [...(report.found.sound ?? []), ...audio].sort();

  /** Clip → the first drawing that has it. */
  const drawn = new Map<string, string>();
  const work = manifest.workFiles ? `${manifest.workFiles.replace(/\/+$/, "")}/` : "";
  for (const [path, drawing] of [...drawings].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!path.startsWith(work)) continue;
    if ("error" in drawing) {
      report.errors.push(`${path}: ${drawing.error}`);
      continue;
    }
    for (const clip of clipsOfSprites(drawing.sprites)) {
      if (!drawn.has(clip)) drawn.set(clip, path);
    }
  }

  const asked = manifest.requires?.animation?.clips ?? [];
  if (asked.length) {
    const have = new Set<string>();
    for (const sprites of sheetSprites.values())
      for (const c of clipsOfSprites(sprites)) have.add(c);
    for (const { asset } of animations) {
      if (isRecord(asset) && isRecord(asset.clips))
        for (const c of Object.keys(asset.clips)) have.add(c);
    }
    const unpacked = asked.filter((c) => !have.has(c) && drawn.has(c));
    if (unpacked.length) {
      report.warnings.push(
        `${unpacked.length} of the ${asked.length} required clips are drawn but not packed yet: ${unpacked.map((c) => `${c} (${drawn.get(c)})`).join(", ")}.`
      );
    }
    const missing = asked.filter((c) => !have.has(c) && !drawn.has(c));
    if (missing.length) {
      report.warnings.push(
        `${missing.length} of the ${asked.length} required clips are in no sheet, animation or drawing (the game draws its own): ${missing.join(", ")}.`
      );
    }
  }
  // Animation files are optional: clips come from frame names.
  for (const kind of KINDS.filter((k) => k !== "animation")) {
    if (assetPlace(manifest, kind) && !report.found[kind]?.length) {
      report.warnings.push(`No ${kind} files where gs2d.json puts them.`);
    }
  }
  return report;
}
