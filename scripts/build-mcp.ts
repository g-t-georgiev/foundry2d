/**
 * `vp run build:mcp`: builds the MCP server for a game's files (roadmap
 * 15.1) as `build/mcp/gs2d-mcp.mjs`: one file without dependencies, which
 * Node.js runs from anywhere.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite-plus";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const result = await build({
  root: join(root, "apps/mcp"),
  configFile: false,
  logLevel: "warn",
  ssr: { noExternal: true },
  build: {
    ssr: join(root, "apps/mcp/src/main.ts"),
    write: false,
    minify: false,
    target: "node22",
    rollupOptions: { output: { format: "es", codeSplitting: false } },
  },
});
const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) =>
  "output" in r ? r.output : []
);
const [chunk] = outputs;
if (outputs.length !== 1 || chunk?.type !== "chunk") {
  throw new Error(`Expected a single file, got ${outputs.map((o) => o.fileName).join(", ")}.`);
}
const outside = [...chunk.imports, ...chunk.dynamicImports].filter((i) => !i.startsWith("node:"));
if (outside.length) throw new Error(`The server would need ${outside.join(", ")}.`);
const folder = join(root, "build/mcp");
mkdirSync(folder, { recursive: true });
writeFileSync(join(folder, "gs2d-mcp.mjs"), chunk.code);
console.log(`Wrote build/mcp/gs2d-mcp.mjs (${Math.round(chunk.code.length / 1024)} KB).`);
