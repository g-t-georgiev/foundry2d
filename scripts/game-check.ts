/**
 * `vp run game:check -- <game folder>`: checks a game against its gs2d.json
 * (roadmap 12.5), reading only. Every asset where the manifest places it is
 * checked against its contract and what the game requires, and the clips
 * of its Aseprite drawings against the ones it needs. Exits with 1
 * when something is wrong.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import process from "node:process";
import { drawingNames, isDrawingPath } from "../apps/packer/src/io/drawings";
import { checkGame } from "../packages/contracts/src";

const folder = process.argv.slice(2).find((a) => a !== "--");
if (!folder) {
  console.error("Usage: vp run game:check -- <game folder>");
  process.exit(2);
}

/** JSON files, LDtk projects and the images next to them, without node_modules and hidden folders. */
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
    else if (/\.(png|webp|jpe?g|gif)$/i.test(name)) files.set(key, "");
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
const report = checkGame(files, new Map(drawings));
console.log(`${report.game} (${folder})`);
for (const [kind, paths] of Object.entries(report.found)) {
  console.log(`  ${kind}: ${paths.length ? paths.join(", ") : "none"}`);
}
for (const warning of report.warnings) console.log(`warning: ${warning}`);
for (const error of report.errors) console.log(`error: ${error}`);
console.log(
  report.errors.length
    ? `${report.errors.length} problem${report.errors.length === 1 ? "" : "s"}.`
    : "No problems."
);
process.exit(report.errors.length ? 1 : 0);
