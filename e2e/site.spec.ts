import { readFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { ldtkText, starterLdtk } from "../packages/contracts/src/ldtkStarter";
import { runOption } from "./helpers";

/**
 * The site as a whole (roadmap 11.2, 11.3): the studio's hub at the root,
 * every tool under its path on the same origin, sharing the browser's
 * storage, and opened from the hub with what to open in its address.
 */
test.beforeEach(async ({ page }) => {
  // The first-run tours would cover the pages; the hub's has its own test.
  await page.addInitScript(() => {
    for (const app of ["studio", "pixel", "packer", "sound"]) {
      localStorage.setItem(`gs2d.tours.${app}`, JSON.stringify(["intro", "workbench"]));
    }
  });
});

interface Window2 {
  studio: { ready: Promise<unknown> };
  foundry: {
    session: {
      loadRecovery(): Promise<unknown>;
      storage: { projects: { list(): Promise<{ app: string; name: string }[]> } };
    };
  };
}

const hubReady = async (page: Page) => {
  await page.waitForFunction(() => "studio" in window);
  await page.evaluate(async () => {
    await (window as unknown as Window2).studio.ready;
  });
};

/** Something of the open game's menu, or of a "New…" menu. */
const fromMenu = async (page: Page, menu: "game" | "new", name: string | RegExp) => {
  const button = page.locator(menu === "game" ? ".game-button" : ".new-button");
  await button.filter({ visible: true }).click();
  await page.getByRole("menuitem", { name }).click();
};

/** What the hub said last. */
const said = (page: Page) => page.locator("#message");

const toolReady = (page: Page) => page.waitForFunction(() => "foundry" in window);

test("the hub links every tool, each under its path of the site", async ({ page }) => {
  for (const [name, path, title] of [
    ["Pixel", "/pixel/", "— Pixel$"],
    ["Packer", "/packer/", "— Packer$"],
    ["Sound", "/sound/", "— Sound$"],
    ["Manual", "/docs/", "^Manual — Game Studio 2D$"],
  ]) {
    await page.goto("./");
    await page.locator("#toolLinks").getByRole("link", { name }).click();
    // The manual adds the article being read to its address.
    await expect(page).toHaveURL(new RegExp(`${path}(#.*)?$`));
    await expect(page).toHaveTitle(new RegExp(title));
  }
  // Without the slash, the path still leads to the tool.
  await page.goto("./packer");
  await expect(page).toHaveURL(/\/packer\/$/);
});

test("new work starts from the hub, and saved work comes back to it", async ({ page }) => {
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto("./");
  await hubReady(page);
  await expect(page.locator("#libraryEmpty")).toContainText("Nothing saved");
  await page.locator(".new-button").filter({ visible: true }).click();
  const news = page.getByRole("menu");
  await expect(news.locator("p")).toHaveText(["Pixel", "Packer", "Sound"]);
  await page.keyboard.press("Escape");
  await expect(news).toBeHidden();
  await fromMenu(page, "new", "32 × 32");
  await toolReady(page);
  await expect(page).toHaveURL(/\/pixel\/$/);
  await expect(page.locator("#documentSizeSelect")).toHaveValue("32x32");

  await page.goto("./packer/?new=godot");
  await toolReady(page);
  // The tool opened the template, without its start panel, and the address is clean again.
  await expect(page).toHaveURL(/\/packer\/$/);
  await expect(page.locator("project-browser dialog")).toBeHidden();
  await page.locator("#projectName").fill("pacman");
  await page.locator("#projectName").press("Enter");
  await page.keyboard.press("Control+s");
  await expect(page.locator("#statFile")).toContainText("studio library");

  await page.goto("./pixel/?new=16");
  await toolReady(page);
  await expect(page.locator("#documentSizeSelect")).toHaveValue("16x16");
  await page.locator("#spriteName").fill("hero");
  await page.locator("#spriteName").press("Enter");
  await page.keyboard.press("Control+s");
  await expect(page.locator("#fileDisplay")).toContainText("studio library");

  // Unsaved work in Packer.
  await page.goto("./packer/");
  await toolReady(page);
  await page.locator("#projectName").fill("unsaved pack");
  await page.locator("#projectName").press("Enter");
  await expect
    .poll(() =>
      page.evaluate(
        async () => (await (window as unknown as Window2).foundry.session.loadRecovery()) !== null
      )
    )
    .toBe(true);

  await page.goto("./");
  await hubReady(page);
  await expect(page.locator("#continueList")).toContainText("unsaved pack");
  await page.getByRole("button", { name: "Saved in the studio" }).click();
  const cards = page.locator("#libraryList .card");
  await expect(cards).toHaveCount(2);
  await page.locator("#libraryFilters").getByRole("button", { name: "Pixel" }).click();
  await expect(cards).toHaveText([/hero/]);
  await page.locator("#libraryFilters").getByRole("button", { name: "All" }).click();
  const search = page.getByRole("searchbox", { name: "Search saved projects" });
  await search.fill("pac");
  await expect(cards).toHaveText([/pacman/]);
  await search.fill("");

  // A saved project opens in its tool, straight from the hub.
  await cards.filter({ hasText: "hero" }).click();
  await toolReady(page);
  await expect(page.locator("#spriteName")).toHaveValue("hero");
  await expect(page.locator("#fileDisplay")).toContainText("studio library");
  await expect(page.locator("project-browser dialog")).toBeHidden();

  // Continue goes back to the unsaved pack.
  await page.goto("./");
  await hubReady(page);
  await page.locator("#continueList .card").click();
  await toolReady(page);
  await expect(page.locator("#projectName")).toHaveValue("unsaved pack");

  // Deleting from the hub asks first (accepted here).
  await page.goto("./");
  await hubReady(page);
  await page.getByRole("button", { name: "Saved in the studio" }).click();
  await page.locator(".card-wrap", { hasText: "hero" }).hover();
  await page.getByRole("button", { name: 'Delete "hero" from the studio' }).click();
  await expect(cards).toHaveText([/pacman/]);
});

test("the hub's pages and filters are in its address, and long lists show more", async ({
  page,
}) => {
  await page.goto("./");
  await hubReady(page);
  await page.evaluate(async () => {
    interface Saved {
      studio: { storage: { projects: { put(project: object): Promise<void> } } };
    }
    const { projects } = (window as unknown as Saved).studio.storage;
    for (let i = 1; i <= 30; i++) {
      const name = `sprite ${i}`;
      await projects.put({ id: name, app: "pixel", name, data: {}, createdAt: i, updatedAt: i });
    }
    const pack = { id: "pack", app: "packer", name: "pack", data: {} };
    await projects.put({ ...pack, createdAt: 1, updatedAt: 1 });
  });
  await page.reload();
  await hubReady(page);

  const cards = page.locator("#libraryList .card");
  const all = page.locator("#libraryFilters").getByRole("button", { name: "All" });
  await page.getByRole("button", { name: "Saved in the studio" }).click();
  await expect(cards).toHaveCount(24);
  await page.locator("#libraryList").getByRole("button", { name: "Show more" }).click();
  await expect(cards).toHaveCount(31);
  // The keyboard goes on where the new ones begin.
  await expect(cards.nth(24)).toBeFocused();

  await page.locator("#libraryFilters").getByRole("button", { name: "Pixel" }).click();
  await page.getByRole("searchbox", { name: "Search saved projects" }).fill("sprite 30");
  await expect(cards).toHaveText([/sprite 30/]);
  await expect(page).toHaveURL(/\?page=library&tool=pixel&find=sprite\+30$/);
  await page.reload();
  await hubReady(page);
  await expect(cards).toHaveCount(1);

  // Another page drops the filter; Back brings the page and the filter back.
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\?page=settings$/);
  await expect(page.locator("#settings")).toBeVisible();
  await page.goBack();
  await expect(cards).toHaveCount(1);
  await expect(all).toHaveAttribute("aria-pressed", "false");
  await page.locator("#library").getByRole("button", { name: "Back" }).click();
  await expect(page.locator("#start")).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test("recent files open in their tool from the hub", async ({ page }) => {
  // The browser's private file system stands in for the save picker.
  await page.addInitScript(() => {
    Object.assign(window, {
      showSaveFilePicker: async () =>
        (await navigator.storage.getDirectory()).getFileHandle("maze.gs2dpack", { create: true }),
    });
  });
  await page.goto("./packer/");
  await toolReady(page);
  await page.keyboard.press("Control+Shift+s");
  await expect(page.locator("#statFile")).toContainText("maze.gs2dpack");

  await page.goto("./");
  await hubReady(page);
  await page.locator("#recentList .recent-open", { hasText: "maze.gs2dpack" }).click();
  await toolReady(page);
  await expect(page.locator("#statFile")).toContainText("maze.gs2dpack");
  await expect(page).toHaveURL(/\/packer\/$/);
});

test("the tools share one browser storage", async ({ page }) => {
  await page.goto("./pixel/");
  await toolReady(page);
  await page.locator("#spriteName").fill("shared hero");
  await page.keyboard.press("Control+s");
  await expect(page.locator("#fileDisplay")).toContainText("studio library");

  await page.goto("./packer/");
  await toolReady(page);
  const library = await page.evaluate(async () =>
    (await (window as unknown as Window2).foundry.session.storage.projects.list()).map(
      (p) => `${p.app}: ${p.name}`
    )
  );
  expect(library).toContain("pixel: shared hero");
});

test("the hub has its own first-run tour", async ({ page: shared }) => {
  // A page of its own: the usual setup marks the tours as seen.
  const page = await shared.context().newPage();
  await page.goto("./");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const card = page.locator("guided-tour").getByRole("dialog");
  await expect(card).toBeVisible();
  await expect(card).toContainText("Welcome to Game Studio 2D");
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  await page.reload();
  await hubReady(page);
  await page.waitForTimeout(300);
  await expect(card).toBeHidden();
});

test("storage: what it keeps is said, and unused images can be removed", async ({ page }) => {
  await page.goto("./");
  await hubReady(page);
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.locator("#storageUsage")).toContainText("used");
  // A browser starts no programs, so there is nothing to choose.
  await expect(page.locator("#programsSection")).toBeHidden();
  await page.getByRole("button", { name: "Remove unused images" }).click();
  await expect(page.locator("#storageMessage")).toHaveText("Every stored image is in use.");
});

test("the hub keeps the game's gs2d.json, and the tools check their exports against it", async ({
  page,
}) => {
  const manifest = {
    version: 1,
    game: "Nombit",
    contracts: { spritesheet: 1, level: 1 },
    assets: {
      spritesheet: { dir: "public/sprites", tools: ["packer"] },
      level: { dir: "public/levels", file: "maze-{id}.level.json" },
    },
    requires: { level: { grids: { collision: ["wall", "warp"] }, entities: ["Nibble"] } },
  };
  // The browser's private file system stands in for the open picker.
  await page.addInitScript(() => {
    Object.assign(window, {
      showOpenFilePicker: async () => [
        await (await navigator.storage.getDirectory()).getFileHandle("gs2d.json"),
      ],
    });
  });
  const write = (text: string) =>
    page.evaluate(async (text) => {
      const root = await navigator.storage.getDirectory();
      const file = await root.getFileHandle("gs2d.json", { create: true });
      const writable = await file.createWritable();
      await writable.write(text);
      await writable.close();
    }, text);

  await page.goto("./");
  await hubReady(page);
  const start = page.locator("#startGames");
  await expect(start).toContainText("Open your game's folder");

  // A broken one is kept and its problems listed.
  await write(JSON.stringify({ ...manifest, version: 2, assets: { level: "../x" } }));
  await start.getByRole("button", { name: "Open just a gs2d.json…" }).click();
  await expect(page.locator("#reports .game-problems li")).toHaveText([
    "version must be 1.",
    "assets.level must be a path inside the game's folder.",
  ]);

  // Fixed and read again: where each kind goes, and what the game needs.
  await write(JSON.stringify(manifest));
  await fromMenu(page, "game", "Read again");
  await expect(page.locator(".game-name")).toHaveText("Nombit");
  await fromMenu(page, "game", "Game details");
  const facts = page.getByRole("dialog", { name: "Nombit" });
  await expect(facts.locator(".game-places tbody tr")).toHaveText([
    /Sprite sheets.*version 1.*public\/sprites\/\{id\}\.sheet\.json.*Packer/,
    /Levels.*public\/levels\/maze-\{id\}\.level\.json$/,
  ]);
  await expect(facts).toContainText("collision (wall, warp)");
  await facts.getByRole("button", { name: "Close" }).click();
  await expect(facts).toHaveCount(0);

  // Pixel, opened from the hub, works for the game and says what the game won't take.
  await page.locator("#toolLinks").getByRole("link", { name: "Pixel" }).click();
  await toolReady(page);
  await page.keyboard.press("Control+e");
  await page.getByRole("tab", { name: "Spritesheet" }).click();
  await page.locator("#exData").selectOption("gs2d");
  await page.locator("#exRun").click();
  await expect(page.locator("#messageDisplay")).toContainText(
    "gs2d.json lets Packer write its sprite sheets, not Pixel."
  );

  // Forgotten, the start page doesn't list it any more.
  page.once("dialog", (dialog) => void dialog.accept());
  await page.goto("./");
  await hubReady(page);
  await start.getByRole("button", { name: "Forget Nombit" }).click();
  await expect(start.locator(".game-card")).toHaveCount(0);
});

test("a game's folder: its gs2d.json, its work files, and export on save", async ({ page }) => {
  // The browser's private file system stands in for the game's folder and the pickers.
  await page.addInitScript(() => {
    const game = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle("game", { create: true });
    Object.assign(window, {
      showDirectoryPicker: game,
      showSaveFilePicker: async ({ suggestedName }: { suggestedName: string }) => {
        const art = await (await game()).getDirectoryHandle("workFiles", { create: true });
        return art.getFileHandle(suggestedName, { create: true });
      },
    });
  });
  const read = (path: string) =>
    page.evaluate(async (path) => {
      let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("game");
      const parts = path.split("/");
      for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
      return (await (await dir.getFileHandle(parts.at(-1)!)).getFile()).text();
    }, path);

  await page.goto("./");
  await hubReady(page);
  const section = page.locator("#startGames");
  await section.getByRole("button", { name: "Open game folder…" }).click();
  await expect(section).toContainText("game has no gs2d.json");
  await section.getByRole("button", { name: "Create gs2d.json here" }).click();
  await expect(page.locator(".game-name")).toHaveText("game");
  expect(JSON.parse(await read("gs2d.json"))).toMatchObject({ version: 1, game: "game" });
  await expect(page.locator("#files")).toContainText("No work files yet");

  // A sprite saved into the game's work files writes its sheet, image and clip
  // (opened from the hub's link, the tab works for the game: ?game=).
  await page.locator("#toolLinks").getByRole("link", { name: "Pixel" }).click();
  await expect(page).toHaveURL(/\/pixel\/\?game=game$/);
  await toolReady(page);
  await page.keyboard.press("Control+Shift+s");
  await expect(page.locator("#messageDisplay")).toContainText(
    "Exported to game: assets/sprites/untitled.sheet.json, assets/sprites/untitled.animation.json"
  );
  expect(JSON.parse(await read("assets/sprites/untitled.sheet.json"))).toMatchObject({
    kind: "spritesheet",
    image: "untitled.png",
  });
  expect((await read("assets/sprites/untitled.png")).length).toBeGreaterThan(0);

  // The hub lists the work files, and opens one in its tool.
  await page.goto("./?game=game");
  await hubReady(page);
  const files = page.locator(".tree-file");
  await expect(files).toHaveText([/untitled\.aseprite/]);
  await files.dblclick();
  await toolReady(page);
  await expect(page.locator("#spriteName")).toHaveValue("untitled");
});

test("the hub plays LDtk levels in the running game", async ({ page }) => {
  const plain = await readFile("packages/formats/tests/fixtures/aseprite/plain.aseprite");
  await page.addInitScript(() => {
    Object.assign(window, {
      showDirectoryPicker: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle("ldtk-game", { create: true }),
    });
  });
  // Stands in for the game's dev server and its plugin, which have their own tests.
  const studios = new Set<ServerResponse>();
  const tell = (event: object) => {
    for (const s of studios) s.write(`data: ${JSON.stringify(event)}\n\n`);
  };
  const asked: unknown[] = [];
  const game = createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", req.headers.origin ?? "");
    if (req.url === "/") {
      res.setHeader("Content-Type", "text/html");
      res.end("<button onclick='this.textContent++'>0</button>");
      return;
    }
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": "text/event-stream" }).write(": linked\n\n");
      studios.add(res);
      return;
    }
    let body = "";
    req.on("data", (chunk) => (body += String(chunk)));
    req.on("end", () => {
      const request = JSON.parse(body) as { id: string; level: string };
      asked.push(request);
      res.end("{}");
      const ok = request.level !== "Broken";
      tell({ type: "answer", page: 1, id: request.id, ok, message: ok ? "" : "It has no player." });
    });
  });
  await new Promise<void>((done) => game.listen(0, "127.0.0.1", done));
  const devServer = `http://127.0.0.1:${(game.address() as AddressInfo).port}`;
  const project = ldtkText(
    starterLdtk(
      { version: 1, game: "Maze", contracts: { level: 2 }, assets: { level: "levels" } },
      { level: "First", newId: () => crypto.randomUUID() }
    )
  );
  const two = JSON.parse(project) as { levels: { identifier: string }[] };
  two.levels.push({ ...two.levels[0], identifier: "Broken" });
  await page.goto("./");
  await hubReady(page);
  await page.evaluate(
    async ({ devServer, bytes, ldtk }) => {
      const root = await navigator.storage.getDirectory();
      const game = await root.getDirectoryHandle("ldtk-game", { create: true });
      const put = async (dir: FileSystemDirectoryHandle, name: string, text: string) => {
        const file = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await file.write(text);
        await file.close();
      };
      const manifest = {
        version: 1,
        game: "Maze",
        contracts: { level: 2 },
        assets: { level: "levels" },
      };
      await put(game, "gs2d.json", JSON.stringify({ ...manifest, workFiles: "art", devServer }));
      const art = await game.getDirectoryHandle("art", { create: true });
      const drawing = await (
        await art.getFileHandle("hero.aseprite", { create: true })
      ).createWritable();
      await drawing.write(new Uint8Array(bytes));
      await drawing.close();
      // Read by the game directly, from its levels folder
      const levels = await game.getDirectoryHandle("levels", { create: true });
      await put(levels, "maze.ldtk", ldtk);
    },
    { devServer, bytes: [...plain], ldtk: JSON.stringify(two) }
  );

  await page.getByRole("button", { name: "Open game folder…" }).click();
  const files = page.locator(".tree-file");
  await expect(files).toHaveText(["hero.aseprite", "maze.ldtk"]);
  // Both have a picture: the drawing's first frame, and the first level.
  await expect(files.locator("canvas")).toHaveCount(2);
  await fromMenu(page, "game", "Game details");
  await expect(page.locator(".game-places")).toContainText("LDtk projects");
  await page.keyboard.press("Escape");

  // Play is there while a game that plays levels runs.
  await files.filter({ hasText: "maze.ldtk" }).click();
  const details = page.locator("#details");
  const running = page.locator("#runningGame");
  const play = (level: string) =>
    details.getByRole("button", { name: `Play ${level} of levels/maze.ldtk in the game` });
  await expect(details.locator(".level-list li")).toHaveCount(2);
  await expect(play("First")).toBeHidden();
  await expect.poll(() => studios.size).toBe(1);
  const level = { file: "levels/maze.ldtk", level: "First" };
  tell({ type: "hello", protocol: 1, game: "Maze", can: ["level"], level, page: 1 });
  await expect(running).toHaveText("Maze plays First (levels/maze.ldtk).");
  await play("First").click();
  await expect(said(page)).toHaveText("The game plays First.");
  expect(asked).toMatchObject([{ type: "level", ...level }]);
  await play("Broken").click();
  await expect(said(page)).toHaveText("The game can't play Broken. It has no player.");

  // The game in the middle (roadmap 13.6), in place of the pictures.
  const stage = page.locator("#stage");
  const gallery = page.locator("#gallery");
  await expect(gallery.locator(".gallery-card")).toHaveText(["maze", "hero"]);
  await stage.getByRole("button", { name: "Show the game" }).click();
  await expect(gallery).toBeHidden();
  const pane = page.locator("#preview");
  const counter = pane.frameLocator("iframe").getByRole("button");
  await counter.click();
  const levels = stage.getByLabel("Level", { exact: true });
  await expect(levels.locator("option")).toHaveText(["First", "Broken"]);
  await expect(levels.locator("option:checked")).toHaveText("First");
  await levels.selectOption("Broken");
  await expect(pane.getByRole("status")).toHaveText(
    "The game can't play Broken. It has no player."
  );
  // The list goes back to what is played, and the keys to the game.
  await expect(levels.locator("option:checked")).toHaveText("First");
  await expect(pane.locator("iframe")).toBeFocused();
  await stage.getByRole("button", { name: "Restart level" }).click();
  await expect.poll(() => asked.length).toBe(4);
  expect(asked[3]).toMatchObject(level);
  // Drawing the window anew, or another page of it, leaves the game alone.
  await fromMenu(page, "game", "Read again");
  await expect(said(page)).toContainText("Maze is open.");
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(pane).toBeHidden();
  await page.locator("#settings").getByRole("button", { name: "Back" }).click();
  await expect(counter).toHaveText("1");
  await stage.getByRole("button", { name: "Reload" }).click();
  await expect(counter).toHaveText("0");
  await stage.getByRole("button", { name: "Hide" }).click();
  await expect(pane).toBeHidden();
  await expect(pane.locator("iframe")).toHaveCount(0);
  await expect(gallery).toBeVisible();

  tell({ type: "bye", page: 1 });
  await expect(play("First")).toBeHidden();

  // Nothing starts Aseprite from a browser: Pixel opens the drawing.
  await files.filter({ hasText: "hero.aseprite" }).click();
  await details.getByRole("button", { name: "Open (Pixel)" }).click();
  await toolReady(page);
  await expect(page.locator("#spriteName")).toHaveValue("hero");
  await expect(page.locator("#fileDisplay")).toHaveText("hero.aseprite");
  game.closeAllConnections();
  game.close();
});

test("the hub checks a game and starts LDtk levels for it", async ({ page }) => {
  const drawing = await readFile("packages/formats/tests/fixtures/aseprite/layers.aseprite");
  await page.addInitScript(() => {
    Object.assign(window, {
      showDirectoryPicker: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle("check-game", { create: true }),
    });
  });
  await page.goto("./");
  await hubReady(page);
  await page.evaluate(
    async (bytes) => {
      const root = await navigator.storage.getDirectory();
      const game = await root.getDirectoryHandle("check-game", { create: true });
      const put = async (dir: FileSystemDirectoryHandle, name: string, data: BlobPart) => {
        const file = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await file.write(new Blob([data]));
        await file.close();
      };
      const manifest = {
        version: 1,
        game: "Maze",
        contracts: { level: 2, spritesheet: 1 },
        assets: { level: "levels", spritesheet: "sprites" },
        workFiles: "art",
        requires: {
          animation: { clips: ["player.move.left", "player.death"] },
          level: { grids: { collision: ["wall", "gate"] }, entities: ["Player"] },
        },
      };
      await put(game, "gs2d.json", JSON.stringify(manifest));
      const art = await game.getDirectoryHandle("art", { create: true });
      await put(art, "hero.aseprite", new Uint8Array(bytes));
      await put(art, "broken.aseprite", "nope");
    },
    [...drawing]
  );

  await page.getByRole("button", { name: "Open game folder…" }).click();
  await page.getByRole("tab", { name: "Problems 1" }).click();
  const check = page.locator(".game-check");
  await expect(check.locator(".game-problems li")).toHaveText([/^art\/broken\.aseprite: /]);
  await expect(check.locator(".game-notes")).toContainText(
    "drawn but not packed yet: player.move.left (art/hero.aseprite)"
  );
  await expect(check.locator(".game-notes")).toContainText(
    "in no sheet, animation or drawing (the game draws its own): player.death"
  );

  // The file it names is marked, and has no picture; the other one shows its clips.
  const files = page.locator(".tree-file");
  await expect(files.getByRole("img", { name: "Has a problem" })).toHaveCount(1);
  await expect(files.locator("canvas")).toHaveCount(1);
  await files.filter({ hasText: "hero" }).click();
  const clips = page.locator("#details .clip");
  await expect(clips.first()).toHaveAttribute("aria-pressed", "true");
  await clips.last().click();
  await expect(clips.last()).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Find a file").fill("brok");
  await expect(files).toHaveText(["broken.aseprite"]);

  // Opened again, the window is as it was left: the search, the file, its clip and the tab.
  await page.reload();
  await hubReady(page);
  await expect(page.getByLabel("Find a file")).toHaveValue("brok");
  await expect(files).toHaveText(["broken.aseprite"]);
  await expect(page.locator("#details h2")).toHaveText("hero.aseprite");
  await expect(clips.last()).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("tab", { name: "Problems 1" })).toHaveAttribute(
    "aria-selected",
    "true"
  );
  await page.getByLabel("Find a file").fill("");

  // A starter from what gs2d.json asks for; the next one follows the game's own project.
  const levels = () =>
    page.evaluate(async () => {
      const root = await navigator.storage.getDirectory();
      const game = await root.getDirectoryHandle("check-game");
      const dir = await game.getDirectoryHandle("levels");
      type Project = { defs: { layers: { identifier: string }[] } };
      const found: Record<string, Project> = {};
      for await (const [name, file] of dir.entries())
        found[name] = JSON.parse(
          await (await (file as FileSystemFileHandle).getFile()).text()
        ) as Project;
      return found;
    });
  await fromMenu(page, "new", "Level file");
  await expect(said(page)).toHaveText(
    "Wrote levels/level_1.ldtk. Open levels/level_1.ldtk from the game's folder yourself."
  );
  await expect(page.locator("#files")).toContainText("level_1.ldtk");
  const first = (await levels())["level_1.ldtk"];
  expect(first.defs.layers.map((l) => l.identifier)).toEqual(["entities", "collision"]);

  // Without a value the game needs, the check names the file and the level.
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await (await root.getDirectoryHandle("check-game")).getDirectoryHandle("levels");
    const handle = await dir.getFileHandle("level_1.ldtk");
    const text = (await (await handle.getFile()).text()).replace('"gate"', '"door"');
    const file = await handle.createWritable();
    await file.write(text);
    await file.close();
  });
  await check.getByRole("button", { name: "Check again" }).click();
  await expect(check.locator(".game-problems")).toContainText(
    'levels/level_1.ldtk: Level "level_1": The "collision" grid needs the values: gate.'
  );
  await fromMenu(page, "new", "Level file");
  await expect(said(page)).toContainText("Wrote levels/level_2.ldtk");
  expect(JSON.stringify((await levels())["level_2.ldtk"].defs)).toContain('"door"');
});

test("Send to: a sprite goes from Pixel to Packer", async ({ page }) => {
  await page.goto("./pixel/");
  await toolReady(page);
  await page.locator("#spriteName").fill("hero");
  await page.locator("#spriteName").press("Enter");

  // Packer isn't open: this tab opens it, which takes the sprite.
  await runOption(page, "#sendButton", "packer");
  await expect(page).toHaveURL(/\/packer\/$/);
  await toolReady(page);
  await expect(page.locator("#statMessage")).toContainText("From Pixel: Added 1 sprite");
  expect(
    await page.evaluate(() =>
      (
        window as unknown as { foundry: { project: { sprites: { name: string }[] } } }
      ).foundry.project.sprites.map((s) => s.name)
    )
  ).toEqual(["hero"]);

  // Back in Pixel, its work came back.
  await page.goBack();
  await toolReady(page);
  await expect(page.locator("#spriteName")).toHaveValue("hero");

  // Without a game folder, Send to game says what to do.
  await page.goto("./pixel/");
  await toolReady(page);
  await runOption(page, "#sendButton", "game");
  await expect(page.locator("#messageDisplay")).toContainText("from your game's window");
});

test("Send to: a tool open in another tab takes what is sent at once", async ({
  page,
  context,
}) => {
  const packer = await context.newPage();
  await packer.goto("./packer/");
  await toolReady(packer);
  await page.goto("./pixel/");
  await toolReady(page);
  await runOption(page, "#sendButton", "packer");
  await expect(page.locator("#messageDisplay")).toContainText(
    "Sent to Packer, open in another window"
  );
  await expect(page).toHaveURL(/\/pixel\/$/);
  await expect(packer.locator("#statMessage")).toContainText("From Pixel: Added 1 sprite");
});

test("Send to: tags made in Pixel name the sprites in Packer, and the game suggests clips", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.assign(window, {
      showDirectoryPicker: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle("tag-game", { create: true }),
    });
  });
  await page.goto("./");
  await hubReady(page);
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const game = await root.getDirectoryHandle("tag-game", { create: true });
    const file = await (await game.getFileHandle("gs2d.json", { create: true })).createWritable();
    await file.write(
      JSON.stringify({
        version: 1,
        game: "Tags",
        contracts: { spritesheet: 1 },
        assets: { spritesheet: "sprites" },
        requires: { animation: { clips: ["player.death", "life"] } },
      })
    );
    await file.close();
  });
  await page.getByRole("button", { name: "Open game folder…" }).click();
  await expect(page.locator(".game-name")).toHaveText("Tags");
  await page.locator("#toolLinks").getByRole("link", { name: "Pixel" }).click();
  await toolReady(page);
  await page.keyboard.press("Shift+N");
  await page.keyboard.press("Shift+T");
  const clips = page.locator("#tagClips option");
  await expect(clips).toHaveCount(2);
  await expect(clips.first()).toHaveAttribute("value", "player.death");
  await page.locator("#tagName").fill("player.death");
  await page.locator("#tagFrom").fill("1");
  await page.keyboard.press("Enter");
  await expect(page.locator("#tagsList .tag")).toHaveText(["player.death"]);

  await runOption(page, "#sendButton", "packer");
  await expect(page).toHaveURL(/\/packer\//);
  await toolReady(page);
  await expect(page.locator("#statMessage")).toContainText("From Pixel: Added 2 sprites");
  expect(
    await page.evaluate(() =>
      (
        window as unknown as { foundry: { project: { sprites: { name: string }[] } } }
      ).foundry.project.sprites.map((s) => s.name)
    )
  ).toEqual(["player.death/0", "player.death/1"]);
});

test("game sessions: tabs work for the game in their address, detached work stays apart", async ({
  page,
  context,
}) => {
  // The browser's private file system stands in for the game's folder.
  await context.addInitScript(() => {
    Object.assign(window, {
      showDirectoryPicker: async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle("maze-game", { create: true }),
    });
  });
  const pixelName = (p: Page) => p.locator("#spriteName");
  const rename = async (p: Page, name: string) => {
    await pixelName(p).fill(name);
    await pixelName(p).press("Enter");
    // Unsaved work reaches the recovery store a moment after the edit.
    await p.evaluate(async () => {
      const app = window as unknown as { foundry: { session: { flushRecovery(): Promise<void> } } };
      await app.foundry.session.flushRecovery();
    });
  };

  // Detached work, as before sessions.
  await page.goto("./pixel/");
  await toolReady(page);
  await rename(page, "solo");

  // Open a game; the hub's links now carry it.
  await page.goto("./");
  await hubReady(page);
  await page.getByRole("button", { name: "Open game folder…" }).click();
  await page.getByRole("button", { name: "Create gs2d.json here" }).click();
  await expect(page.locator(".game-name")).toHaveText("maze-game");
  await page.locator("#toolLinks").getByRole("link", { name: "Pixel" }).click();
  await expect(page).toHaveURL(/\/pixel\/\?game=maze-game$/);
  await toolReady(page);
  await expect(page.locator(".game-badge-name")).toHaveText("maze-game");
  await expect(page.locator('#sendButton option[value="game"]')).toHaveText("Send to maze-game");
  // A game's tab starts from the game's own work, not the detached one.
  await expect(pixelName(page)).not.toHaveValue("solo");
  await rename(page, "hero");

  // Each comes back on its own.
  await page.goto("./pixel/");
  await toolReady(page);
  await expect(pixelName(page)).toHaveValue("solo");
  await expect(page.locator('#sendButton option[value="game"]')).toBeDisabled();
  // Its game's work is there again under the game's address.
  await page.goto("./pixel/?game=maze-game");
  await toolReady(page);
  await expect(pixelName(page)).toHaveValue("hero");

  // The hub's Continue names the game of each unsaved work.
  const hub = await context.newPage();
  await hub.goto("./");
  await hubReady(hub);
  const cards = hub.locator("#continueList .card");
  await expect(cards).toHaveCount(2);
  await expect(cards.filter({ hasText: "hero" })).toContainText("for maze-game");
  await expect(cards.filter({ hasText: "solo" })).not.toContainText("for maze-game");

  // The game's window lists only its own work; closing it leaves the start window.
  await hub.goto("./?game=maze-game");
  await hubReady(hub);
  const unsaved = hub.locator("#unsavedFiles .tree-item");
  await expect(unsaved).toHaveText([/hero/]);
  await unsaved.click();
  await expect(hub.getByRole("link", { name: "Continue in Pixel" })).toHaveAttribute(
    "href",
    /game=maze-game/
  );
  await fromMenu(hub, "game", "Close game");
  await expect(hub).toHaveURL(/\/$/);
  await hubReady(hub);
  await expect(hub.locator(".game-name")).toBeHidden();
  await expect(page.locator(".game-badge-name")).toHaveText("maze-game");

  // Forgotten, the tool says so and stops writing into it.
  hub.once("dialog", (dialog) => void dialog.accept());
  await hub.getByRole("button", { name: "Forget maze-game" }).click();
  await expect(page.locator(".game-badge-warning")).toContainText("doesn't know");
  await expect(page.locator('#sendButton option[value="game"]')).toBeDisabled();
});

test("a click on the hub's bar counts while the page still loads", async ({ page }) => {
  await page.route(/\/src\/main\.ts/, async (route) => {
    await new Promise((done) => setTimeout(done, 1000));
    await route.continue();
  });
  await page.goto("./", { waitUntil: "commit" });
  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.locator("#settings")).toBeVisible();
});
