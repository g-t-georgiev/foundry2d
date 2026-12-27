import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { checkGame } from "@gs2d/contracts";
import { drawingNames, isDrawingPath } from "../src/io/drawings";

/** Checks a game's folder against its gs2d.json, reading only. */
export async function checkFolder(folder: string) {
  /** JSON files, LDtk projects, images and sounds, without node_modules and hidden folders. */
  const files = new Map<string, string>();
  const drawingPaths: string[] = [];
  const walk = (dir: string, depth: number) => {
    for (const name of readdirSync(dir)) {
      if (name.startsWith(".") || name === "node_modules") continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (depth < 6) walk(path, depth + 1);
        continue;
      }
      const key = relative(folder, path).split("\\").join("/");
      if (/\.(json|ldtk)$/.test(name)) files.set(key, readFileSync(path, "utf8"));
      else if (/\.(png|webp|jpe?g|gif|wav|ogg|mp3)$/i.test(name)) files.set(key, "");
      else if (isDrawingPath(name)) drawingPaths.push(key);
    }
  };
  walk(folder, 0);
  const drawings = await Promise.all(
    drawingPaths.map(
      async (path) =>
        [path, await drawingNames(new Uint8Array(readFileSync(join(folder, path))), path)] as const
    )
  );
  return checkGame(files, new Map(drawings));
}

/** A report as lines for a terminal. */
export const checkLines = ({
  found,
  warnings,
  errors,
}: Awaited<ReturnType<typeof checkFolder>>): string[] => [
  ...Object.entries(found).map(([kind, paths]) => `  ${kind}: ${paths.join(", ") || "none"}`),
  ...warnings.map((w) => `warning: ${w}`),
  ...errors.map((e) => `error: ${e}`),
  errors.length ? `${errors.length} problem${errors.length === 1 ? "" : "s"}.` : "No problems.",
];
