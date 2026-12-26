/**
 * `vpx scripts/example-copy.ts <canvas|pixi|phaser>`: a copy of an example
 * game in `build/example-<name>/`, for tests that save files into a game. It lies
 * as deep as the original, so its relative imports work, and links to the
 * packages the original uses.
 */
import { cpSync, mkdirSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const name = process.argv[2] ?? "";
if (!/^[a-z]+$/.test(name)) throw new Error("Which example?");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(root, "examples", name);
const to = join(root, "build", `example-${name}`);
// Links are removed as links: what they lead to stays.
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true, filter: (path) => !/[\\/](node_modules|dist)$/.test(path) });
const packages = readdirSync(join(from, "node_modules")).flatMap((entry) =>
  entry.startsWith("@")
    ? readdirSync(join(from, "node_modules", entry)).map((name) => `${entry}/${name}`)
    : [entry]
);
for (const entry of packages.filter((p) => !p.startsWith("."))) {
  const link = join(to, "node_modules", entry);
  mkdirSync(dirname(link), { recursive: true });
  // Straight to the folder: a link through the original's would be followed from here.
  symlinkSync(realpathSync(join(from, "node_modules", entry)), link, "junction");
}
