import { MemoryStorage } from "@gs2d/core";
import { validateManifest } from "@gs2d/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  currentGame,
  forgetGame,
  gameExportNote,
  readManifest,
  rememberGame,
  starterManifest,
} from "../src";
import type { AnimationAsset, SpriteSheetAsset } from "@gs2d/contracts";

describe("the current game", () => {
  it("is the gs2d.json opened last, valid or not", async () => {
    const storage = new MemoryStorage();
    expect(await currentGame(storage)).toBeNull();
    const good = JSON.stringify(starterManifest("Maze"));
    await rememberGame(storage, good, "gs2d.json");
    expect((await currentGame(storage))?.manifest?.game).toBe("Maze");

    await new Promise((r) => setTimeout(r, 2));
    const broken = await rememberGame(storage, '{ "game": "Other", "version": 2 }', "gs2d.json");
    expect(broken.manifest).toBeNull();
    expect(broken.record.name).toBe("Other");
    expect(broken.errors).toContain("version must be 1.");
    expect((await currentGame(storage))?.record.name).toBe("Other");

    await forgetGame(storage, broken.record.id);
    expect((await currentGame(storage))?.record.name).toBe("Maze");
  });

  it("names unreadable files after themselves and says why", async () => {
    const storage = new MemoryStorage();
    const game = await rememberGame(storage, "{ nope", "gs2d.json");
    expect(game.record.name).toBe("gs2d.json");
    expect(game.errors[0]).toMatch(/^It isn't valid JSON/);
    expect(readManifest("[]").errors).toEqual(["gs2d.json must be a JSON object."]);
  });

  describe("renamed", () => {
    const folder = (path: string) => ({ kind: "directory", path });
    const open = async (storage: MemoryStorage, name: string, path: string) => {
      const text = JSON.stringify(starterManifest(name));
      const { record } = await rememberGame(storage, text, "folder", folder(path));
      await new Promise((r) => setTimeout(r, 2));
      return record;
    };
    const names = async (storage: MemoryStorage) =>
      (await storage.games.list()).map((g) => [g.id, g.name]);

    it("keeps its id, by its folder and then by its name", async () => {
      const storage = new MemoryStorage();
      await open(storage, "Maze", "/a");
      expect(await open(storage, "Nombit", "/a")).toMatchObject({ id: "maze", name: "Nombit" });
      // Its folder moved.
      expect(await open(storage, "Nombit", "/b")).toMatchObject({ id: "maze" });
      expect(await names(storage)).toEqual([["maze", "Nombit"]]);
      // Another game may take the old name.
      expect(await open(storage, "Maze", "/c")).toMatchObject({ id: "maze-2", name: "Maze" });
      expect(await open(storage, "Maze", "/c")).toMatchObject({ id: "maze-2" });
      expect(await names(storage)).toHaveLength(2);
    });

    it("keeps its name while its gs2d.json can't be read", async () => {
      const storage = new MemoryStorage();
      await open(storage, "Maze", "/a");
      const broken = await rememberGame(storage, "{ nope", "folder", folder("/a"));
      expect(broken.record).toMatchObject({ id: "maze", name: "Maze" });
    });

    it("knows a folder of the browser's by asking it", async () => {
      const storage = new MemoryStorage();
      const handle = (place: string) => ({
        kind: "directory",
        place,
        isSameEntry: (other: { place: string }) => Promise.resolve(other.place === place),
      });
      const text = (name: string) => JSON.stringify(starterManifest(name));
      await rememberGame(storage, text("Maze"), "a", handle("a"));
      const other = await rememberGame(storage, text("Other"), "b", handle("b"));
      const renamed = await rememberGame(storage, text("Nombit"), "a", handle("a"));
      expect([other.record.id, renamed.record.id]).toEqual(["other", "maze"]);
    });

    it("gets back the work of a game that was kept under both names", async () => {
      const storage = new MemoryStorage();
      const now = { openedAt: 1, manifest: "{}", handle: folder("/a") };
      await storage.games.put({ id: "maze", name: "Maze", ...now });
      await storage.games.put({ id: "nombit", name: "Nombit", ...now, openedAt: 2 });
      const project = { app: "packer", createdAt: 1, updatedAt: 5, data: { a: 1 } };
      await storage.projects.put({ ...project, id: "p", name: "pack", game: "maze" });
      await storage.projects.put({ ...project, id: "q", name: "solo" });
      const recent = { app: "pixel", name: "hero", openedAt: 1, handle: null };
      await storage.recentFiles.put({ ...recent, id: "r", game: "maze" });
      const bytes = (text: string) => new TextEncoder().encode(text);
      await storage.recovery.saveRecovery("pixel:game:maze", bytes("old"));
      await storage.recovery.saveRecovery("pixel:game:nombit", bytes("new"));

      expect(await open(storage, "Nombit", "/a")).toMatchObject({ id: "nombit" });
      expect(await names(storage)).toEqual([["nombit", "Nombit"]]);
      expect(await storage.projects.get("p")).toMatchObject({
        game: "nombit",
        updatedAt: 5,
        data: { a: 1 },
      });
      expect((await storage.projects.get("q"))?.game).toBeUndefined();
      expect((await storage.recentFiles.list())[0].game).toBe("nombit");
      const kept = await storage.recovery.listRecovery();
      expect(kept).toHaveLength(2);
      const work = await Promise.all(kept.map((k) => storage.recovery.loadRecovery(k)));
      expect(work.map((w) => new TextDecoder().decode(w!)).sort()).toEqual(["new", "old"]);
      expect(await storage.recovery.loadRecovery("pixel:game:nombit")).toEqual(bytes("new"));
      expect(kept.every((k) => k.endsWith(":game:nombit"))).toBe(true);
    });
  });

  it("starts new games from a valid manifest", () => {
    expect(validateManifest(starterManifest("New game")).errors).toEqual([]);
  });

  it("says what the current game makes of an export", async () => {
    const storage = new MemoryStorage();
    const sheet: SpriteSheetAsset = {
      version: 1,
      kind: "spritesheet",
      id: "hero",
      name: "hero",
      image: "hero.png",
      width: 8,
      height: 8,
      frames: { walk_0: { x: 0, y: 0, w: 8, h: 8 } },
    };
    const animation: AnimationAsset = {
      version: 1,
      kind: "animation",
      id: "hero-animation",
      name: "hero",
      sheet: "hero",
      clips: { walk: { frames: [{ sprite: "walk_0", ms: 100 }] } },
    };
    expect(await gameExportNote(storage, [sheet, animation], "pixel")).toBeNull();

    const manifest = starterManifest("Maze");
    manifest.assets.spritesheet = { dir: "sprites", tools: ["packer"] };
    manifest.requires = { animation: { clips: ["walk", "jump"] } };
    await rememberGame(storage, JSON.stringify(manifest), "gs2d.json");
    expect(await gameExportNote(storage, [sheet, animation], "pixel")).toBe(
      "Maze's gs2d.json lets Packer write its sprite sheets, not Pixel. It gives 1 of the 2 clips Maze asks for."
    );
    // A sheet alone gives clips through its frame names ("walk_0" is a frame of "walk").
    expect(await gameExportNote(storage, [sheet], "packer")).toBe(
      "It gives 1 of the 2 clips Maze asks for."
    );
    // Levels' tile sheets give no clips: only the sheet rule speaks.
    expect(await gameExportNote(storage, [sheet], "levels")).toBe(
      "Maze's gs2d.json lets Packer write its sprite sheets, not Levels."
    );
  });
});
