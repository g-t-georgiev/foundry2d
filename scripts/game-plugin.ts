/**
 * `vp run game:plugin -- <game folder>`: writes the plugin that packs the
 * game's drawings in its own dev server (roadmap 12b.5) into the game, as
 * `gs2dPack.js` with its types. One file without dependencies, so the game
 * doesn't need the studio. Run it again to update the copy.
 */
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { build } from "vite-plus";

const folder = process.argv.slice(2).find((a) => a !== "--");
if (!folder || !existsSync(join(folder, "gs2d.json"))) {
  console.error("Usage: vp run game:plugin -- <game folder, where its gs2d.json is>");
  process.exit(2);
}

const HEADER = `// Written by Game Studio 2D (vp run game:plugin); don't edit, write it again to update.
// Packs the Aseprite drawings beside a .gs2dpack file while the dev server runs.
`;
const TYPES = `${HEADER}export interface PackOptions {
  /** The game's folder, where its gs2d.json is. Defaults to Vite's root. */
  dir?: string;
}
export function gs2dPack(options?: PackOptions): {
  name: string;
  apply: "serve";
  configureServer(server: {
    config: {
      root: string;
      logger: { info(text: string): void; warn(text: string): void; error(text: string): void };
    };
    watcher: {
      add(path: string): unknown;
      on(event: "all", listener: (event: string, path: string) => void): unknown;
    };
  }): void;
};
`;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const result = await build({
  root: join(root, "apps/packer"),
  configFile: false,
  logLevel: "warn",
  ssr: { noExternal: true },
  build: {
    ssr: join(root, "apps/packer/node/plugin.ts"),
    write: false,
    minify: false,
    target: "node20",
    rollupOptions: { output: { format: "es" } },
  },
});
const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
  "output" in r ? r.output : []
);
const [chunk] = outputs;
if (outputs.length !== 1 || chunk?.type !== "chunk") throw new Error("Expected a single file.");
const outside = chunk.imports.filter((i) => !i.startsWith("node:"));
if (outside.length) throw new Error(`The plugin would need ${outside.join(", ")}.`);
writeFileSync(
  join(folder, "gs2dPack.js"),
  `/* oxlint-disable */\n// @ts-nocheck\n${HEADER}${chunk.code}`
);
writeFileSync(join(folder, "gs2dPack.d.ts"), TYPES);
console.log(`Wrote gs2dPack.js (${Math.round(chunk.code.length / 1024)} KB) and gs2dPack.d.ts.`);
console.log('In the Vite config: import { gs2dPack } from "./gs2dPack.js"; plugins: [gs2dPack()]');
