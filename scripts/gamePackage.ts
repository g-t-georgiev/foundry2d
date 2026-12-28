/** Builds a package of the studio's for games to install, without what the studio itself needs. */
import {
  copyFileSync,
  cpSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite-plus/pack";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

export interface GamePackage {
  /** Its folder under `packages/`; the package is written to `build/` under the same name. */
  folder: string;
  description: string;
  /** Source files from the repository's folder, by the name they are imported by; "index" is the package itself. */
  entries: Record<string, string>;
  /** Other packages it may import, with the versions; the game has them when it uses that entry. */
  peers?: Record<string, string>;
  /** A folder of files that go along. */
  extra?: string;
}

export async function buildGamePackage(asked: GamePackage): Promise<void> {
  const { folder, description, entries, peers = {}, extra } = asked;
  const from = join(root, "packages", folder);
  const to = join(root, "build", folder);
  const { name, version } = JSON.parse(readFileSync(join(from, "package.json"), "utf8")) as {
    name: string;
    version: string;
  };
  rmSync(to, { recursive: true, force: true });
  const mayNeed = [name, ...Object.keys(peers)];
  for (const [entry, source] of Object.entries(entries)) {
    // Each by itself: what they share is the package's own "index", which they import.
    await build({
      cwd: from,
      config: false,
      entry: { [entry]: join(root, source) },
      outDir: to,
      clean: false,
      format: "esm",
      platform: "neutral",
      target: "es2022",
      dts: { eager: true, sourcemap: false },
      sourcemap: false,
      logLevel: "warn",
      deps: { neverBundle: entry === "index" ? Object.keys(peers) : [...mayNeed, /^node:/] },
    });
  }
  const expected = Object.keys(entries).flatMap((e) => [`${e}.d.ts`, `${e}.js`]);
  const files = readdirSync(to).sort();
  if (files.join() !== expected.sort().join()) {
    throw new Error(`Expected ${expected.join(", ")}; got ${files.join(", ")}.`);
  }
  for (const file of files) {
    const text = readFileSync(join(to, file), "utf8");
    for (const [, needed] of text.matchAll(/^(?:import|export) (?:.* from )?"([^"]+)"/gm)) {
      const isFine =
        !file.startsWith("index.") && (mayNeed.includes(needed) || needed.startsWith("node:"));
      if (!isFine) throw new Error(`${file} needs ${needed}.`);
    }
  }
  const exported = Object.keys(entries).map((entry) => [
    entry === "index" ? "." : `./${entry}`,
    { types: `./${entry}.d.ts`, default: `./${entry}.js` },
  ]);
  if (extra) {
    cpSync(join(from, extra), join(to, extra), { recursive: true });
    exported.push([`./${extra}/*`, `./${extra}/*` as never]);
  }
  const manifest = {
    name,
    version,
    license: "MIT",
    description,
    type: "module",
    sideEffects: false,
    exports: Object.fromEntries(exported) as object,
    types: "./index.d.ts",
    files: [...files, ...(extra ? [extra] : [])],
    ...(Object.keys(peers).length && {
      peerDependencies: peers,
      peerDependenciesMeta: Object.fromEntries(
        Object.keys(peers).map((peer) => [peer, { optional: true }])
      ),
    }),
  };
  writeFileSync(join(to, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  copyFileSync(join(from, "README.md"), join(to, "README.md"));
  copyFileSync(join(root, "LICENSE"), join(to, "LICENSE"));
  const sizes = files
    .filter((file) => file.endsWith(".js"))
    .map((file) => `${file} ${Math.ceil(statSync(join(to, file)).size / 1024)} KB`);
  console.log(`Wrote build/${folder} (${sizes.join(", ")}).`);
}
