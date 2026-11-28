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
