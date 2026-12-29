import { validateAnimation, type AnimationAsset } from "./animation";
import { isRecord } from "./common";
import { levelsFromLdtk } from "./ldtk";
import { validateLevel, type LevelAsset } from "./level";
import {
  assetPlace,
  clipsOfSprites,
  isSetName,
  levelProblems,
  readsLdtk,
  scaledFile,
  sheetScales,
  soundFormats,
  soundProblems,
  validateManifest,
  type GameManifest,
  type ManifestKind,
} from "./manifest";
import { soundMistakes, validateSoundAsset, type SoundAsset } from "./sound";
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

/** The game's own sounds, and those of its sets, by the files it reads. */
function soundsOf(manifest: GameManifest, files: GameFiles) {
  const place = assetPlace(manifest, "sound");
  const own = { json: [] as string[], audio: [] as string[] };
  const sets: { set: string; id: string; path: string; json: boolean }[] = [];
  const ids = new Set<string>();
  if (!place) return { ...own, sets, ids };
  const reads = soundFormats(manifest);
  const endings = reads.filter((f) => f !== "json");
  const [before, after] = place.file.split("{id}").map(literal);
  const jsonName = new RegExp(`^${before}([^/]+)${after}$`);
  // Audio may be the game's own, named as it likes.
  const audioName = new RegExp(
    `^(?:${before})?([^/]+?)(?:${after.replace(/(\\\.sound)?\\\.json$/, "")})?\\.(?:${endings.join("|")})$`,
    "i"
  );
  const idOf = (name: string) => {
    const json = reads.includes("json") ? jsonName.exec(name) : null;
    const audio = !json && endings.length ? audioName.exec(name) : null;
    return json ? { id: json[1], json: true } : audio && { id: audio[1], json: false };
  };
  const below = (dir: string, path: string) =>
    !dir ? path : path.startsWith(`${dir}/`) ? path.slice(dir.length + 1) : null;
  for (const path of [...files.keys()].sort()) {
    const mine = below(place.dir, path);
    const found = mine === null ? null : idOf(mine);
    if (found) {
      ids.add(found.id);
      own[found.json ? "json" : "audio"].push(path);
    }
    const [set, name, ...deeper] =
      (place.sets === undefined ? null : below(place.sets, path))?.split("/") ?? [];
    const version = name === undefined || deeper.length ? null : idOf(name);
    if (version) sets.push({ set, path, ...version });
  }
  return { ...own, sets, ids };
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

  const sounds = soundsOf(manifest, files);
  const parsed = new Map<string, unknown>();
  for (const kind of KINDS) {
    const paths =
      kind === "sound"
        ? [...sounds.json, ...sounds.sets.filter((s) => s.json).map((s) => s.path)].sort()
        : filesOf(manifest, kind, files);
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
  const scales = sheetScales(manifest);
  const known = new Set(sheets.map((s) => s.path));
  for (const { path, asset } of sheets) {
    const { errors } = validateSpriteSheet(asset);
    problems(path, errors);
    if (!errors.length) {
      const scale = Number(/@(\d+)x(?:\.sheet)?\.json$/.exec(path)?.[1] ?? 1);
      if (scale === 1) {
        for (const s of scales) {
          const other = scaledFile(path, s);
          if (!known.has(other))
            report.warnings.push(
              `${path}: the game asks for it at ${s}×, but ${other} isn't there.`
            );
        }
      } else if (asset.scale !== scale) {
        report.errors.push(
          `${path}: its name says ${scale}×, but its scale is ${asset.scale ?? 1}.`
        );
      }
      // Every resolution of a sheet has the same id and sprites.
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
    if (errors.length) continue;
    problems(path, soundProblems(manifest, asset));
    report.warnings.push(...soundMistakes(asset).map((m) => `${path}: ${m}`));
  }

  report.found.sound = [
    ...report.found.sound!,
    ...sounds.audio,
    ...sounds.sets.filter((s) => !s.json).map((s) => s.path),
  ].sort();
  // A set only replaces sounds: one the game doesn't have is hardly ever meant.
  for (const { set, id, path } of sounds.sets) {
    if (!isSetName(set)) report.errors.push(`${path}: a set can't be called "${set}".`);
    if (!sounds.ids.has(id))
      report.warnings.push(`${path}: the game has no sound "${id}" of its own.`);
  }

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
  // Animation files are optional: clips come from frame names. A skin has only what differs.
  for (const kind of KINDS.filter((k) => k !== "animation" && !manifest.skin)) {
    if (assetPlace(manifest, kind) && !report.found[kind]?.length) {
      report.warnings.push(`No ${kind} files where gs2d.json puts them.`);
    }
  }
  return report;
}
