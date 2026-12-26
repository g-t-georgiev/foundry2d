/**
 * `vpx scripts/release-files.ts <folder>`: what a release of the desktop app
 * holds, for the **Release** workflow: the signed Windows installer, and the
 * `latest.json` that installed apps read to find it.
 */
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { Buffer } from "node:buffer";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const REPOSITORY = "https://github.com/g-t-georgiev/game-studio-2d";

const to = process.argv[2];
if (!to) throw new Error("Which folder do the files go to?");
const app = join(dirname(fileURLToPath(import.meta.url)), "../apps/desktop");
const { version } = JSON.parse(readFileSync(join(app, "package.json"), "utf8")) as {
  version: string;
};
const built = join(app, "src-tauri/target/release/bundle/nsis");
const installer = readdirSync(built).find((f) => f.endsWith(`_${version}_x64-setup.exe`));
if (!installer) throw new Error(`There is no installer of version ${version}.`);
const signature = readFileSync(join(built, `${installer}.sig`), "utf8").trim();
// Installed apps refuse a signature that doesn't name the version.
const comment = Buffer.from(signature, "base64").toString("utf8");
if (!comment.split(/\s/).includes(`version:${version}`)) {
  throw new Error(`The signature doesn't say it is for version ${version}.`);
}

mkdirSync(to, { recursive: true });
const name = `game-studio-2d_${version}_x64-setup.exe`; // GitHub changes spaces in names
copyFileSync(join(built, installer), join(to, name));
const latest = {
  version,
  pub_date: new Date().toISOString(),
  platforms: {
    "windows-x86_64": { signature, url: `${REPOSITORY}/releases/download/v${version}/${name}` },
  },
};
writeFileSync(join(to, "latest.json"), `${JSON.stringify(latest, null, 2)}\n`);
console.log(`Version ${version}: ${name}, latest.json`);
