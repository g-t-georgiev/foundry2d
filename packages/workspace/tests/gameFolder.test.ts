import { MemoryStorage } from "@gs2d/core";
import { describe, expect, it } from "vite-plus/test";
import {
  createManifest,
  currentGameFolder,
  exportOnSave,
  listWorkFiles,
  openGameFolder,
  placePath,
  starterManifest,
  writeGameFiles,
  type DirectoryHandleLike,
  type FileHandleLike,
} from "../src";

/** An in-memory folder with the parts of the File System Access API the studio uses. */
class FakeFile implements FileHandleLike {
  readonly kind = "file" as const;
  text = "";
  constructor(readonly name: string) {}
  getFile() {
    return Promise.resolve(new File([this.text], this.name));
  }
  createWritable() {
    const chunks: (Blob | string)[] = [];
    return Promise.resolve({
      write: (data: Blob | string) => {
        chunks.push(data);
        return Promise.resolve();
      },
      close: async () => {
        this.text = await new Blob(chunks).text();
      },
    });
  }
}

class FakeDir implements DirectoryHandleLike {
  readonly kind = "directory" as const;
  readonly entries = new Map<string, FakeDir | FakeFile>();
  constructor(readonly name: string) {}

  private get<T extends FakeDir | FakeFile>(name: string, make: () => T, create = false): T {
    const found = this.entries.get(name);
    if (found) return found as T;
    if (!create) throw Object.assign(new Error(`${name} not found`), { name: "NotFoundError" });
    const made = make();
    this.entries.set(name, made);
    return made;
  }
  getDirectoryHandle(name: string, options?: { create?: boolean }) {
    return Promise.resolve(this.get(name, () => new FakeDir(name), options?.create));
  }
  getFileHandle(name: string, options?: { create?: boolean }) {
    return Promise.resolve(this.get(name, () => new FakeFile(name), options?.create));
  }
  resolve(handle: unknown): Promise<string[] | null> {
    for (const [name, entry] of this.entries) {
      if (entry === handle) return Promise.resolve([name]);
      if (entry instanceof FakeDir) {
        const inner = entry.resolveSync(handle);
        if (inner) return Promise.resolve([name, ...inner]);
      }
    }
    return Promise.resolve(null);
  }
  resolveSync(handle: unknown): string[] | null {
    for (const [name, entry] of this.entries) {
      if (entry === handle) return [name];
      const inner = entry instanceof FakeDir ? entry.resolveSync(handle) : null;
      if (inner) return [name, ...inner];
    }
    return null;
  }
  values(): AsyncIterable<FakeDir | FakeFile> {
    const entries = [...this.entries.values()];
    return (async function* () {
      for (const entry of entries) yield await Promise.resolve(entry);
    })();
  }
  async read(path: string): Promise<string> {
    const parts = path.split("/");
    let dir = await Promise.resolve<FakeDir>(this as FakeDir);
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    return (await dir.getFileHandle(parts.at(-1)!)).text;
  }
}

describe("game folders", () => {
  it("opens a folder by its gs2d.json, or writes a starter into one without", async () => {
    const storage = new MemoryStorage();
    const dir = new FakeDir("maze-game");
    expect(await openGameFolder(storage, dir)).toBeNull();
    const game = await createManifest(storage, dir, starterManifest("Maze"));
    expect(game.manifest?.game).toBe("Maze");
    expect(JSON.parse(await dir.read("gs2d.json"))).toMatchObject({ game: "Maze" });
    expect((await currentGameFolder(storage))?.dir).toBe(dir);
  });

  it("writes files into nested folders and finds the work files", async () => {
    const storage = new MemoryStorage();
    const dir = new FakeDir("game");
    const game = await createManifest(storage, dir, starterManifest("Maze"));
    await writeGameFiles(dir, [
      { path: "workFiles/levels/maze.gs2dlevel", data: "{}" },
      { path: "workFiles/hero.gs2dsprite", data: new Uint8Array([123, 125]) },
      { path: "workFiles/notes.txt", data: "" },
      { path: "assets/levels/1.level.json", data: "{}" },
    ]);
    expect(await dir.read("workFiles/hero.gs2dsprite")).toBe("{}");
    const files = await listWorkFiles(game, (name) => /\.gs2d(sprite|level|pack)$/.test(name));
    expect(files.map((f) => f.path)).toEqual([
      "workFiles/hero.gs2dsprite",
      "workFiles/levels/maze.gs2dlevel",
    ]);
    await expect(writeGameFiles(dir, [{ path: "../x.json", data: "" }])).rejects.toThrow(
      /inside the game/
    );
  });

  it("exports on save only work files inside the game, where the manifest says", async () => {
    const storage = new MemoryStorage();
    const dir = new FakeDir("game");
    await createManifest(storage, dir, starterManifest("Maze"));
    await writeGameFiles(dir, [{ path: "workFiles/maze.gs2dlevel", data: "{}" }]);
    const inside = await (
      await dir.getDirectoryHandle("workFiles")
    ).getFileHandle("maze.gs2dlevel");
    const build = (manifest: Parameters<typeof placePath>[0]) => [
      { path: placePath(manifest, "level", "1.level.json")!, data: '{"kind":"level"}' },
    ];

    expect(
      await exportOnSave(storage, new FakeFile("elsewhere.gs2dlevel"), "levels", build)
    ).toBeNull();
    expect(await exportOnSave(storage, null, "levels", build)).toBeNull();
    expect(await exportOnSave(storage, inside, "levels", build)).toBe(
      "Exported to Maze: assets/levels/1.level.json"
    );
    expect(await dir.read("assets/levels/1.level.json")).toBe('{"kind":"level"}');
    expect(await exportOnSave(storage, inside, "levels", () => [])).toBe(
      "Maze takes nothing from Levels"
    );

    // The manifest is read again on every save: a broken one stops the export.
    await writeGameFiles(dir, [{ path: "gs2d.json", data: '{"version":2}' }]);
    expect(await exportOnSave(storage, inside, "levels", build)).toMatch(
      /^Not exported to Maze: its gs2d.json has problems/
    );
  });
});
