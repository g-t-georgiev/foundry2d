import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { Folder } from "../src/folder";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "gs2d-folder-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Windows' short name of a folder (GAMEWI~1); the long one where a drive has none. */
const shortName = (path: string) =>
  execFileSync("powershell", [
    "-NoProfile",
    "-Command",
    `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${path}').ShortPath`,
  ])
    .toString()
    .trim();

it.runIf(process.platform === "win32")(
  "is the same folder by its short name",
  async () => {
    const game = join(dir, "game with a long name");
    mkdirSync(game);
    writeFileSync(join(game, "maze.ldtk"), "{}");
    const folder = new Folder(shortName(game));
    expect((await folder.read("maze.ldtk", [".ldtk"])).toString()).toBe("{}");
    await expect(folder.read("../maze.ldtk", [".ldtk"])).rejects.toThrow("isn't inside");
  },
  20_000
);
