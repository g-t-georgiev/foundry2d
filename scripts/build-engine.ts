/**
 * `vp run build:engine`: builds the sound engine as `build/sound-engine`: a
 * package of one file with its types and no dependencies, for any game to
 * install (`npm pack build/sound-engine` makes a `.tgz` of it).
 */
import { copyFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite-plus/pack";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const from = join(root, "packages/sound-engine");
const folder = join(root, "build/sound-engine");
rmSync(folder, { recursive: true, force: true });
await build({
  cwd: from,
  config: false,
  entry: { index: "src/index.ts" },
  outDir: folder,
  format: "esm",
  platform: "browser",
  target: "es2022",
  dts: { eager: true, sourcemap: false },
  sourcemap: false,
  logLevel: "warn",
});
const files = readdirSync(folder).sort();
if (files.join() !== "index.d.ts,index.js") {
  throw new Error(`Expected index.js and its types, got ${files.join(", ")}.`);
}
for (const file of files) {
  if (/^(import|export) .* from /m.test(readFileSync(join(folder, file), "utf8")))
    throw new Error(`${file} needs another package.`);
}
const { name, version } = JSON.parse(readFileSync(join(from, "package.json"), "utf8")) as {
  name: string;
  version: string;
};
const manifest = {
  name,
  version,
  license: "MIT",
  description: "Plays Game Studio 2D's notes (.sound.json) and audio files in browser games.",
  type: "module",
  sideEffects: false,
  exports: { ".": { types: "./index.d.ts", default: "./index.js" } },
  types: "./index.d.ts",
  files: ["index.js", "index.d.ts"],
};
writeFileSync(join(folder, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
copyFileSync(join(from, "README.md"), join(folder, "README.md"));
copyFileSync(join(root, "LICENSE"), join(folder, "LICENSE"));
const size = readFileSync(join(folder, "index.js")).length;
console.log(`Wrote build/sound-engine (${Math.round(size / 1024)} KB).`);
