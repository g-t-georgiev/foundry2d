/**
 * `vpx scripts/release-files.ts <folder>`: what a release of the desktop app
 * holds for the system this runs on, for the **Release** workflow: its
 * installers, and the `latest.json` that installed apps read to find the
 * signed one. The workflow puts the systems' `latest.json` together.
 */
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { Buffer } from "node:buffer";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const REPOSITORY = "https://github.com/g-t-georgiev/game-studio-2d";

interface Built {
  /** The folder of the bundle, and how its file ends. */
  bundle: string;
  ending: string;
  /** The name in the release: GitHub changes spaces in names. */
  name: (version: string) => string;
  /** What installed apps look it up as, when they update with it. */
  platforms?: string[];
}

const SYSTEMS: Partial<Record<string, Built[]>> = {
  "win32-x64": [
    {
      bundle: "nsis",
      ending: "_x64-setup.exe",
      name: (v) => `game-studio-2d_${v}_x64-setup.exe`,
      platforms: ["windows-x86_64"],
    },
  ],
  "darwin-arm64": [
    { bundle: "dmg", ending: ".dmg", name: (v) => `game-studio-2d_${v}_macos_arm64.dmg` },
    {
      bundle: "macos",
      ending: ".app.tar.gz",
      name: (v) => `game-studio-2d_${v}_macos_arm64.app.tar.gz`,
      platforms: ["darwin-aarch64"],
    },
  ],
  "linux-x64": [
    {
      bundle: "deb",
      ending: ".deb",
      name: (v) => `game-studio-2d_${v}_amd64.deb`,
      platforms: ["linux-x86_64-deb"],
    },
    {
      bundle: "appimage",
      ending: ".AppImage",
      name: (v) => `game-studio-2d_${v}_amd64.AppImage`,
      platforms: ["linux-x86_64"],
    },
  ],
};

const to = process.argv[2];
if (!to) throw new Error("Which folder do the files go to?");
const app = join(dirname(fileURLToPath(import.meta.url)), "../apps/desktop");
const { version } = JSON.parse(readFileSync(join(app, "package.json"), "utf8")) as {
  version: string;
};
const system = `${process.platform}-${process.arch}`;
const built = SYSTEMS[system];
if (!built) throw new Error(`There are no releases for ${system}.`);

mkdirSync(to, { recursive: true });
const platforms: Record<string, { signature: string; url: string }> = {};
for (const { bundle, ending, name: nameOf, platforms: keys = [] } of built) {
  const folder = join(app, "src-tauri/target/release/bundle", bundle);
  // The app's own folder on macOS isn't named after the version.
  const file = readdirSync(folder).find(
    (f) => f.endsWith(ending) && (bundle === "macos" || f.includes(`_${version}_`))
  );
  if (!file) throw new Error(`There is no ${ending} of version ${version}.`);
  const name = nameOf(version);
  copyFileSync(join(folder, file), join(to, name));
  console.log(`Version ${version}: ${name}`);
  if (!keys.length) continue;
  const signature = readFileSync(join(folder, `${file}.sig`), "utf8").trim();
  // Installed apps refuse a signature that doesn't name the version.
  const comment = Buffer.from(signature, "base64").toString("utf8");
  if (!comment.split(/\s/).includes(`version:${version}`)) {
    throw new Error(`The signature of ${name} doesn't say it is for version ${version}.`);
  }
  const url = `${REPOSITORY}/releases/download/v${version}/${name}`;
  for (const key of keys) platforms[key] = { signature, url };
}
const latest = { version, pub_date: new Date().toISOString(), platforms };
writeFileSync(join(to, "latest.json"), `${JSON.stringify(latest, null, 2)}\n`);
