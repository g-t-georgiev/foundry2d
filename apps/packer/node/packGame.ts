import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative } from "node:path";
import { validateManifest, type GameManifest } from "@gs2d/contracts";
import { packForGame, packsDrawings, type Drawing } from "../src/headless";
import { isDrawingPath } from "../src/io/drawings";
import { PACK_EXTENSION } from "../src/io/packFile";

/** What happened to one work file; paths are relative to the game's folder. */
export interface PackReport {
  pack: string;
  /** Files whose content changed. */
  written: string[];
  sprites: number;
  notes: string[];
  /** Why nothing was written. */
  error?: string;
}

const slashes = (path: string) => path.split("\\").join("/");
const byName = new Intl.Collator("en", { numeric: true }).compare;

/** Files under `dir` that `wanted` takes, in a steady order. */
async function find(dir: string, wanted: (name: string) => boolean): Promise<string[]> {
  const found: string[] = [];
  const walk = async (folder: string, depth: number) => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        if (depth < 8) await walk(path, depth + 1);
      } else if (wanted(entry.name)) found.push(path);
    }
  };
  await walk(dir, 0);
  return found.sort(byName);
}

async function readManifest(dir: string): Promise<GameManifest> {
  let json: unknown;
  try {
    json = JSON.parse(await readFile(join(dir, "gs2d.json"), "utf8"));
  } catch (error) {
    throw new Error("The game's gs2d.json is missing or isn't JSON.", { cause: error });
  }
  const check = validateManifest(json);
  if (!check.valid) throw new Error(`gs2d.json: ${check.errors.join(" ")}`);
  return json as GameManifest;
}

const sameBytes = async (path: string, data: Uint8Array) => {
  try {
    return (await readFile(path)).equals(data);
  } catch {
    return false; // not there yet
  }
};

/**
 * Packs the drawings of every work file in the game that asks for it
 * ("Pack Aseprite files beside this pack"), and writes the sheets that
 * changed where gs2d.json says. A pack with a problem writes nothing.
 */
export async function packGame(dir: string): Promise<PackReport[]> {
  const manifest = await readManifest(dir);
  const reports: PackReport[] = [];
  /** Written path → the pack it belongs to. */
  const taken = new Map<string, string>();
  const packs = await find(join(dir, manifest.workFiles ?? "."), (n) => n.endsWith(PACK_EXTENSION));
  for (const path of packs) {
    const report: PackReport = {
      pack: slashes(relative(dir, path)),
      written: [],
      sprites: 0,
      notes: [],
    };
    try {
      const json: unknown = JSON.parse(await readFile(path, "utf8"));
      if (!packsDrawings(json)) continue;
      const folder = dirname(path);
      const drawings: Drawing[] = await Promise.all(
        (await find(folder, isDrawingPath)).map(async (file) => ({
          path: `${basename(folder)}/${slashes(relative(folder, file))}`,
          bytes: new Uint8Array(await readFile(file)),
        }))
      );
      const { files, sprites, notes } = await packForGame(
        json,
        drawings,
        manifest,
        basename(path, PACK_EXTENSION)
      );
      report.sprites = sprites;
      report.notes = notes;
      const clash = files.find((f) => taken.has(f.path));
      if (clash) throw new Error(`${taken.get(clash.path)} writes ${clash.path} too; rename one.`);
      // Images first: a sheet never describes an image that isn't there yet.
      files.sort((a, b) => Number(a.path.endsWith(".json")) - Number(b.path.endsWith(".json")));
      for (const { path: to, data } of files) {
        taken.set(to, report.pack);
        const target = join(dir, to);
        if (await sameBytes(target, data)) continue;
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, data);
        report.written.push(to);
      }
    } catch (error) {
      report.error = (error as Error).message;
    }
    reports.push(report);
  }
  return reports;
}

/** A report as lines for a terminal. */
export function reportLines({ pack, written, sprites, notes, error }: PackReport): string[] {
  if (error) return [`${pack}: nothing packed. ${error}`];
  const result = written.length ? `wrote ${written.join(", ")}` : "already up to date";
  return [
    `${pack}: ${sprites} sprite${sprites === 1 ? "" : "s"}, ${result}`,
    ...notes.map((n) => `${pack}: ${n}`),
  ];
}
