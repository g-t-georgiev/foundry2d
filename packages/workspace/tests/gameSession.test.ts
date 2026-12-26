import { MemoryStorage, type Storage } from "@gs2d/core";
import { describe, expect, it } from "vite-plus/test";
import {
  addressGameId,
  currentGame,
  rememberGame,
  reopenGame,
  starterManifest,
  windowGame,
  withGame,
} from "../src";
import { ProjectSession } from "../src/project/ProjectSession";

const remember = async (storage: Storage, name: string) => {
  const game = await rememberGame(storage, JSON.stringify(starterManifest(name)), "gs2d.json");
  // Different times, so the order is the order of opening.
  await new Promise((r) => setTimeout(r, 2));
  return game.record.id;
};

const sessionFor = (storage: Storage, game: string | null, name: string) =>
  new ProjectSession({
    app: "pixel",
    storage,
    game,
    titleSuffix: "Test",
    fileType: { description: "Test", mimeType: "application/json", extensions: [".test"] },
    serialize: () => ({ name }),
    getName: () => name,
  });

describe("game sessions", () => {
  it("reads and writes the game in an address, keeping the rest of it", () => {
    expect(addressGameId("?project=1&game=maze")).toBe("maze");
    expect(addressGameId("?game=%20")).toBeNull();
    expect(addressGameId("")).toBeNull();
    expect(withGame("./pixel/?recent=a", "my game")).toBe("/pixel/?recent=a&game=my+game");
    expect(withGame("https://studio.test/levels/?game=a#x", null)).toBe(
      "https://studio.test/levels/#x"
    );
  });

  it("a window works for the game its address names, several at once", async () => {
    const storage = new MemoryStorage();
    expect(await windowGame(storage, "")).toEqual({ mode: "detached" });
    const maze = await remember(storage, "Maze");
    const other = await remember(storage, "Other");
    for (const id of [maze, other]) {
      const linked = { mode: "linked", game: { record: { id } } };
      expect(await windowGame(storage, `?game=${id}`)).toMatchObject(linked);
      expect(await currentGame(storage, `?game=${id}`)).toMatchObject({ record: { id } });
    }
    expect(await windowGame(storage, "")).toEqual({ mode: "detached" });
    expect(await currentGame(storage, "")).toBeNull();
    expect(await windowGame(storage, "?game=nope")).toEqual({ mode: "unknown", id: "nope" });

    // Outside a page there is no address: the game opened last.
    expect(await currentGame(storage, undefined)).toMatchObject({ record: { id: other } });
    await new Promise((r) => setTimeout(r, 2));
    await reopenGame(storage, maze);
    expect((await storage.games.list()).map((g) => g.id)).toEqual([maze, other]);
  });

  it("keeps each game's recovery and recent files apart, and detached work as before", async () => {
    const storage = new MemoryStorage();
    const detached = sessionFor(storage, null, "solo");
    const inGame = sessionFor(storage, "maze", "hero");
    await detached.flushRecovery();
    await inGame.flushRecovery();
    // Detached work keeps the key it always had.
    expect((await storage.recovery.listRecovery()).sort()).toEqual([
      "pixel:game:maze",
      "pixel:session",
    ]);
    expect((await sessionFor(storage, null, "x").loadRecovery())?.json).toEqual({ name: "solo" });
    expect((await sessionFor(storage, "maze", "x").loadRecovery())?.json).toEqual({
      name: "hero",
    });
    expect(await sessionFor(storage, "other", "x").loadRecovery()).toBeNull();

    // Library entries saved in a game's tab carry the game.
    await inGame.save();
    await detached.save();
    const library = await storage.projects.list("pixel");
    expect(library.map((p) => [p.name, p.game])).toEqual(
      expect.arrayContaining([
        ["hero", "maze"],
        ["solo", undefined],
      ])
    );

    // Recent files: the game's in its tabs, the untagged ones when detached.
    await storage.recentFiles.put({ id: "a", app: "pixel", name: "a", openedAt: 1, handle: null });
    await storage.recentFiles.put({
      id: "b",
      app: "pixel",
      name: "b",
      openedAt: 2,
      handle: null,
      game: "maze",
    });
    expect((await detached.listRecent()).map((r) => r.id)).toEqual(["a"]);
    expect((await inGame.listRecent()).map((r) => r.id)).toEqual(["b"]);
  });
});
