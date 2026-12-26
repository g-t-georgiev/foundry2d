import { Buffer } from "node:buffer";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
import { createServer as createDevServer } from "vite-plus";
import { ldtkText, starterLdtk } from "../../packages/contracts/src/ldtkStarter";
import { gs2dStudioLink } from "../../packages/workspace/vite/studioLink";
import { runOption } from "../helpers";

const EXE = "apps/desktop/src-tauri/target/debug/gs2d-studio.exe";

let data: string;
let game: string;
let app: ChildProcess;
let browser: Browser;

/** A port nobody uses: a new one per start, since the last one may take a moment to close. */
const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

/** Starts the studio, its storage in a folder of the test's own. */
async function start(...args: string[]): Promise<Page> {
  const port = await freePort();
  app = spawn(EXE, args, {
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: data,
      GS2D_TEST_DATA: join(data, "studio"),
      GS2D_TEST_PICK: join(data, "pick"),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
    },
    stdio: "inherit",
  });
  await expect(async () => {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 5_000 });
  }).toPass({ timeout: 20_000 });
  const hub = await windowAt(/localhost\/$/);
  // The welcome tours cover the page the first time.
  await hub.evaluate(() => {
    for (const app of ["studio", "pixel", "packer", "docs"]) {
      localStorage.setItem(`gs2d.tours.${app}`, JSON.stringify(["intro"]));
    }
  });
  // A tool opening at the same time (a file the studio is started with) cancels a reload.
  await expect(() => hub.reload()).toPass({ timeout: 10_000 });
  return hub;
}

/** What the system's dialogs answer from now on. */
const answer = (path: string) => writeFileSync(join(data, "pick"), path);

const pages = () => browser.contexts().flatMap((c) => c.pages());

/** The window whose address matches, once it is there. */
async function windowAt(address: RegExp): Promise<Page> {
  let found: Page | undefined;
  await expect
    .poll(() => (found = pages().find((p) => address.test(p.url()))) !== undefined)
    .toBe(true);
  await found!.waitForLoadState();
  return found!;
}

const toolReady = (page: Page) => page.waitForFunction(() => "foundry" in window);

/** Asks a window to close, as its ✕ does. */
const close = (page: Page) =>
  page.evaluate(() => {
    const { __TAURI_INTERNALS__: tauri } = window as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string): Promise<void> };
    };
    void tauri.invoke("ask_to_close");
  });

const exited = () =>
  expect.poll(() => app.exitCode !== null, { message: "the studio exits" }).toBe(true);

test.beforeEach(() => {
  data = mkdtempSync(join(tmpdir(), "gs2d-desktop-"));
  game = join(data, "my game");
  mkdirSync(join(game, "art"), { recursive: true });
  answer(game);
});

test.afterEach(() => {
  // With its WebView2 processes, which would stay behind.
  if (app.exitCode === null) {
    try {
      execFileSync("taskkill", ["/PID", String(app.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      // Gone already: a test may end the studio itself just before.
    }
  }
  // WebView2's processes let go of their files a moment later.
  rmSync(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

test("tools open in windows of their own, once each", async () => {
  const hub = await start();
  expect(await hub.evaluate(() => [isSecureContext, "showDirectoryPicker" in window])).toEqual([
    true,
    true,
  ]);
  const link = hub.locator("#toolLinks").getByRole("link", { name: "Pixel" });
  await link.click();
  const pixel = await windowAt(/\/pixel\//);
  await toolReady(pixel);
  await link.click();
  await hub.locator("#toolLinks").getByRole("link", { name: "Manual" }).click();
  await windowAt(/\/docs\//);
  expect(hub.url()).toMatch(/localhost\/$/);
  expect(pages().filter((p) => p.url().includes("/pixel/"))).toHaveLength(1);
  // The files are on the computer: no offline copy that would outlive an update.
  const workers = () => navigator.serviceWorker.getRegistrations().then((r) => r.length);
  expect(await hub.evaluate(workers)).toBe(0);

  // Send to Packer opens Packer, and Pixel stays; the next one goes to the open window.
  await pixel.locator("#spriteName").fill("hero");
  await pixel.locator("#spriteName").press("Enter");
  await pixel.locator("#sendButton button").first().click();
  const packer = await windowAt(/\/packer\//);
  await toolReady(packer);
  await expect(packer.locator("#statMessage")).toContainText("From Pixel: Added 1 sprite");
  await expect(pixel.locator("#spriteName")).toHaveValue("hero");
  await pixel.locator("#sendButton button").first().click();
  await expect(pixel.locator("#messageDisplay")).toContainText("Sent to Packer");
});

test("closing a window keeps its unsaved work, also after a restart", async () => {
  let hub = await start();
  const openPixel = async () => {
    await hub.locator("#toolLinks").getByRole("link", { name: "Pixel" }).click();
    const pixel = await windowAt(/\/pixel\//);
    await toolReady(pixel);
    return pixel;
  };
  let pixel = await openPixel();
  await pixel.locator("#spriteName").fill("kept");
  await pixel.locator("#spriteName").press("Enter");
  await close(pixel); // at once: before the tool's own timer saves it
  await expect.poll(() => pages().filter((p) => p.url().includes("/pixel/")).length).toBe(0);
  await close(hub);
  await exited();

  hub = await start();
  await expect(hub.locator("#continueList")).toContainText("kept");
  pixel = await openPixel();
  await expect(pixel.locator("#spriteName")).toHaveValue("kept");
});

const manifest = (devServer: string, name = "Desk") =>
  JSON.stringify({
    version: 1,
    game: name,
    contracts: { spritesheet: 1, animation: 1 },
    assets: { spritesheet: "assets/sprites", animation: "assets/sprites" },
    workFiles: "art",
    devServer,
  });

const plain = "packages/formats/tests/fixtures/aseprite/plain.aseprite";

const openGame = async (hub: Page) => {
  await hub.locator("#openGameFolder").click();
  await expect(hub.locator(".game-name")).toHaveText("Desk");
};

test("a game's folder: listed, watched, exported into, and open again after a restart", async () => {
  writeFileSync(join(game, "gs2d.json"), manifest("http://localhost:4998"));
  let hub = await start();
  await openGame(hub);
  const files = hub.locator(".game-files .recent-name");
  await expect(hub.locator("#gameSection")).toContainText("No work files yet");

  // A file another program saves shows up by itself.
  writeFileSync(join(game, "art/hero.aseprite"), readFileSync(plain));
  await expect(files).toHaveText(["art/hero.aseprite"]);
  await files.first().click(); // Aseprite opens it, with no dev server
  await expect(hub.locator("#gameSection [role=status]")).toContainText("Opening art/hero");

  await hub.getByRole("button", { name: "Open art/hero.aseprite in Pixel" }).click();
  const pixel = await windowAt(/\/pixel\/.*game=desk/);
  await toolReady(pixel);
  await expect(pixel.locator("#spriteName")).toHaveValue("hero");
  await pixel.keyboard.press("Shift+N");
  const before = readFileSync(join(game, "art/hero.aseprite"));
  await pixel.keyboard.press("Control+s");
  await expect(pixel.locator("#messageDisplay")).toContainText("Saved to hero.aseprite");
  expect(readFileSync(join(game, "art/hero.aseprite")).equals(before)).toBe(false);

  // Send to game writes where gs2d.json says.
  await runOption(pixel, "#sendButton", "game");
  await expect.poll(() => existsSync(join(game, "assets/sprites/hero.sheet.json"))).toBe(true);

  // Its gs2d.json is read again when it changes.
  writeFileSync(join(game, "gs2d.json"), manifest("http://localhost:4997"));
  await expect(hub.locator("#gameSection [role=status]")).toContainText("Read gs2d.json again");

  await close(pixel);
  await close(hub);
  await exited();
  hub = await start();
  answer("nothing"); // it must not ask again
  await hub.getByRole("button", { name: "Desk" }).click();
  await expect(hub.locator(".game-name")).toHaveText("Desk");
  await expect(hub.locator(".game-files .recent-name")).toHaveText(["art/hero.aseprite"]);
});

test("a page can't reach files nobody opened", async () => {
  writeFileSync(join(data, "secret.txt"), "x");
  const hub = await start();
  const failure = (command: string, args: object) =>
    hub.evaluate(
      ([command, args]) =>
        (
          window as unknown as {
            __TAURI_INTERNALS__: { invoke(c: string, a: object): Promise<unknown> };
          }
        ).__TAURI_INTERNALS__
          .invoke(command, args)
          .then(
            () => "worked",
            (e: { name: string }) => e.name
          ),
      [command, args] as const
    );
  const secret = join(data, "secret.txt");
  expect(await failure("read_file", { path: secret })).toBe("NotAllowedError");
  expect(await failure("server_start", { path: data })).toBe("NotAllowedError");
  await hub.locator("#openGameFolder").click();
  await expect(hub.locator("#createManifest")).toBeVisible(); // a folder without gs2d.json
  expect(await failure("read_file", { path: secret })).toBe("NotAllowedError");
  expect(await failure("read_file", { path: join(game, "..", "secret.txt") })).not.toBe("worked");
});

test("the game's dev server starts and stops, also with the studio", async () => {
  const port = await freePort();
  const url = `http://localhost:${port}`;
  writeFileSync(join(game, "gs2d.json"), manifest(url));
  writeFileSync(
    join(game, "package.json"),
    JSON.stringify({ type: "module", scripts: { start: "node server.js" } })
  );
  writeFileSync(
    join(game, "server.js"),
    `import { createServer } from "node:http";
console.log("game ready");
createServer((_, res) => res.end("the game")).listen(${port}, "localhost");`
  );
  const answers = () =>
    fetch(url).then(
      (r) => r.text(),
      () => "nothing"
    );
  const hub = await start();
  await openGame(hub);
  await hub.getByRole("button", { name: "Start (npm run start)" }).click();
  await expect.poll(answers, { timeout: 20_000 }).toBe("the game");
  await hub.locator("#stopServer").click();
  await expect(hub.locator(".game-output")).toContainText("game ready");
  await expect.poll(answers).toBe("nothing");

  await hub.locator("#startServer").click();
  await expect.poll(answers, { timeout: 20_000 }).toBe("the game");
  // Even when the studio is ended from outside.
  execFileSync("taskkill", ["/PID", String(app.pid), "/F"], { stdio: "ignore" });
  await expect.poll(answers).toBe("nothing");
});

test("a level plays in the running game, which hears about changed assets", async () => {
  const contracts = join(process.cwd(), "packages/contracts/src/studioLink.ts");
  writeFileSync(
    join(game, "index.html"),
    `<h1></h1><p></p><script type="module">
import { connectStudio } from ${JSON.stringify(`/@fs/${contracts.replaceAll("\\", "/")}`)};
let level = null;
const studio = connectStudio(import.meta.hot, {
  name: "Maze",
  currentLevel: () => level,
  playLevel(asked) {
    level = asked;
    document.querySelector("h1").textContent = asked.level;
    studio.changed();
  },
  reloadAssets(paths) {
    document.querySelector("p").textContent = paths.join();
  },
});
</script>`
  );
  const server = await createDevServer({
    configFile: false,
    logLevel: "silent",
    root: game,
    optimizeDeps: { noDiscovery: true },
    server: { port: 0, host: "127.0.0.1", fs: { strict: false }, watch: null },
    plugins: [gs2dStudioLink()],
  });
  await server.listen();
  const url = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`;
  const levels = {
    version: 1,
    game: "Desk",
    contracts: { level: 2 },
    assets: { level: "levels" },
    devServer: url,
  } as const;
  writeFileSync(join(game, "gs2d.json"), JSON.stringify(levels));
  mkdirSync(join(game, "levels"));
  const project = ldtkText(
    starterLdtk(levels, { level: "First", newId: () => crypto.randomUUID() })
  );
  writeFileSync(join(game, "levels/maze.ldtk"), project);

  const player = await chromium.launch();
  try {
    const page = await player.newPage();
    await page.goto(url);
    const hub = await start();
    await openGame(hub);
    await expect(hub.locator("#runningGame")).toHaveText("Maze is running.");
    await hub.getByRole("button", { name: "Play levels/maze.ldtk in the game" }).click();
    await expect(page.locator("h1")).toHaveText("First");
    await expect(hub.locator("#runningGame")).toHaveText("Maze plays First (levels/maze.ldtk).");

    writeFileSync(join(game, "levels/maze.ldtk"), `${project}\n`);
    await expect(page.locator("p")).toHaveText("levels/maze.ldtk");
    await page.close();
    await expect(hub.locator("#runningGame")).toContainText("isn't running");
  } finally {
    await player.close();
    await server.close();
  }
});

test("the game runs in the studio's window, but can't use the studio", async () => {
  mkdirSync(join(game, "levels"));
  writeFileSync(join(game, "levels/note.js"), "export default 1;");
  writeFileSync(
    join(game, "index.html"),
    `<button onclick="this.textContent++">0</button><p></p><script type="module">
import note from "/levels/note.js";
const show = (n) => (document.querySelector("p").textContent = "note " + n);
show(note);
import.meta.hot.accept("/levels/note.js", (next) => show(next.default));
</script>`
  );
  const server = await createDevServer({
    configFile: false,
    logLevel: "silent",
    root: game,
    optimizeDeps: { noDiscovery: true },
    server: { port: 0, host: "127.0.0.1" },
    plugins: [gs2dStudioLink()],
  });
  await server.listen();
  const url = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`;
  const manifest = { version: 1, game: "Desk", contracts: {}, assets: {}, devServer: url };
  writeFileSync(join(game, "gs2d.json"), JSON.stringify(manifest));
  try {
    const hub = await start();
    await openGame(hub);
    await hub.getByRole("button", { name: "Show the game here" }).click();
    const shown = hub.frameLocator("#preview iframe");
    await shown.getByRole("button").click();
    await expect(shown.getByRole("button")).toHaveText("1");

    // A file saved in the game: it takes it, and goes on.
    writeFileSync(join(game, "levels/note.js"), "export default 2;");
    await expect(shown.locator("p")).toHaveText("note 2");
    await expect(shown.getByRole("button")).toHaveText("1");

    // The game's page asks the core for a file, each way the studio's own pages can.
    const secret = join(game, "gs2d.json");
    const asks = async (path: string) => {
      const core = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: Invoke } })
        .__TAURI_INTERNALS__;
      type Invoke = (command: string, args: object) => Promise<unknown>;
      const tries = [
        fetch("http://ipc.localhost/read_file", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Tauri-Callback": "1",
            "Tauri-Error": "2",
          },
          body: JSON.stringify({ path }),
        }).then(async (r) => (r.ok ? `answered: ${await r.text()}` : "refused")),
        core?.invoke?.("read_file", { path }).then(() => "answered") ??
          Promise.resolve("no bridge"),
      ];
      const late = new Promise<string>((done) => setTimeout(done, 3000, "no answer"));
      return Promise.all(tries.map((t) => Promise.race([t.catch(() => "refused"), late])));
    };
    const frame = hub.frames().find((f) => f.url().startsWith(url))!;
    const got = await frame.evaluate(asks, secret);
    expect(got.filter((g) => g.startsWith("answered"))).toEqual([]);
    // The studio's page is answered.
    expect(await hub.evaluate(asks, secret)).toContain("answered");
  } finally {
    await server.close();
  }
});

test("a pack of the drawings beside it shows them, from a button that says Packer", async () => {
  const drawing = (name: string) =>
    readFileSync(join("packages/formats/tests/fixtures/aseprite", `${name}.aseprite`));
  writeFileSync(
    join(game, "gs2d.json"),
    JSON.stringify({
      version: 1,
      game: "Maze",
      contracts: { spritesheet: 1, level: 2 },
      assets: { spritesheet: "sprites", level: "levels" },
      workFiles: "art",
    })
  );
  mkdirSync(join(game, "levels"));
  writeFileSync(join(game, "levels/maze.ldtk"), "{}");
  writeFileSync(join(game, "art/hero.aseprite"), drawing("gray"));
  const pack = JSON.stringify({
    format: "gs2d.pack",
    version: 1,
    name: "sprites",
    settings: { dataFormat: "gs2d", drawings: true },
    sprites: [],
  });
  writeFileSync(join(game, "art/sprites.gs2dpack"), pack);
  const hub = await start();
  await hub.getByRole("button", { name: "Open game folder…" }).click();
  for (const [file, program] of [
    ["art/hero.aseprite", "Aseprite"],
    ["art/hero.aseprite", "Pixel"],
    ["levels/maze.ldtk", "LDtk"],
  ]) {
    await expect(hub.getByRole("button", { name: `Open ${file} in ${program}` })).toBeVisible();
  }
  await hub.getByRole("button", { name: "Open art/sprites.gs2dpack in Packer" }).click();
  const packer = await windowAt(/\/packer\//);
  await toolReady(packer);
  await expect(packer.locator("#spriteCount")).toHaveText("1");
  await expect(packer.locator("#liveFolders")).toContainText("art");
  // Showing them is no edit: nothing to save, nothing to undo.
  await expect(packer.locator("#statFile")).toHaveText("sprites.gs2dpack");
  await expect(packer.locator('[data-command="undo"]')).toBeDisabled();

  // Saved again in another program, the drawing's new clips come in.
  writeFileSync(join(game, "art/hero.aseprite"), drawing("layers"));
  await expect(packer.locator("#spriteCount")).toHaveText("6");
  await expect(packer.locator("#statFile")).toHaveText("sprites.gs2dpack");
  expect(readFileSync(join(game, "art/sprites.gs2dpack"), "utf8")).toBe(pack);
});

test("the hub offers a newer version, and refuses one the owner didn't sign", async () => {
  let version = "0.0.1";
  let downloads = 0;
  const releases = createHttpServer((req, res) => {
    if (req.url === "/setup.exe") {
      downloads++;
      res.end("not an installer");
      return;
    }
    const signature = Buffer.from("untrusted comment: nobody's").toString("base64");
    const file = { url: `http://${req.headers.host}/setup.exe`, signature };
    res.end(JSON.stringify({ version, platforms: { "windows-x86_64": file } }));
  });
  await new Promise<void>((done) => releases.listen(0, "127.0.0.1", done));
  const { port } = releases.address() as AddressInfo;
  process.env.GS2D_TEST_UPDATE = `http://127.0.0.1:${port}/latest.json`;
  try {
    const hub = await start();
    await expect(hub.locator("#appVersion")).toHaveText(/^Game Studio 2D \d+\.\d+\.\d+$/);
    const check = hub.getByRole("button", { name: "Check for updates" });
    await check.click();
    await expect(hub.locator("#updateStatus")).toHaveText("This is the newest version.");
    await expect(hub.locator("#updateSection")).toBeHidden();

    version = "99.0.0";
    await check.click();
    const offer = hub.locator("#updateSection");
    await expect(offer.getByRole("heading")).toHaveText("Version 99.0.0 is here");
    // Nothing is fetched before the user says so.
    expect(downloads).toBe(0);
    await offer.getByRole("button", { name: "Update and restart" }).click();
    await expect(offer.getByRole("status")).toContainText("It couldn't be updated");
    expect(downloads).toBe(1);
    await expect(offer.getByRole("button", { name: "Update and restart" })).toBeEnabled();
  } finally {
    delete process.env.GS2D_TEST_UPDATE;
    releases.close();
  }
});

test("a file the studio is started with opens in its tool, also when it runs already", async () => {
  const first = join(game, "art/first one.aseprite");
  const second = join(game, "art/second.aseprite");
  for (const file of [first, second]) writeFileSync(file, readFileSync(plain));
  await start(first);
  const pixel = await windowAt(/\/pixel\//);
  await toolReady(pixel);
  await expect(pixel.locator("#spriteName")).toHaveValue("first one");

  const { ...env } = process.env;
  spawn(EXE, [second], { env: { ...env, WEBVIEW2_USER_DATA_FOLDER: data } });
  await expect(pixel.locator("#spriteName")).toHaveValue("second");
});

const at = (tool: string, id: string) => new RegExp(`/${tool}/.*game=${id}`);
const count = (address: RegExp) => pages().filter((p) => address.test(p.url())).length;

test("two games at once: each with its window, its tools and its unsaved work", async () => {
  const other = join(data, "other");
  mkdirSync(other);
  writeFileSync(join(game, "gs2d.json"), manifest("http://localhost:4998"));
  writeFileSync(join(other, "gs2d.json"), manifest("http://localhost:4998", "Other"));
  const desk = await start();
  await openGame(desk); // the start window becomes the game's
  await expect.poll(() => count(/localhost\/$/)).toBe(0);
  expect(existsSync(join(game, ".gs2d"))).toBe(false); // only looked at

  answer(other);
  await desk.locator("#openGameFolder").click();
  const second = await windowAt(/localhost\/\?game=other/);
  await expect(second.locator(".game-name")).toHaveText("Other");
  await expect(desk.locator(".game-name")).toHaveText("Desk");

  const pixelOf = async (hub: Page, id: string, name: string) => {
    await hub.locator("#toolLinks").getByRole("link", { name: "Pixel" }).click();
    const pixel = await windowAt(at("pixel", id));
    await toolReady(pixel);
    await pixel.locator("#spriteName").fill(name);
    await pixel.locator("#spriteName").press("Enter");
    return pixel;
  };
  const deskPixel = await pixelOf(desk, "desk", "for desk");
  const otherPixel = await pixelOf(second, "other", "for other");
  const recovery = (folder: string) => {
    const file = join(folder, ".gs2d/recovery/pixel.json");
    return existsSync(file) ? readFileSync(file, "utf8") : "";
  };
  await expect.poll(() => recovery(game)).toContain("for desk");
  await expect.poll(() => recovery(other)).toContain("for other");
  expect(readFileSync(join(game, ".gs2d/.gitignore"), "utf8")).toBe("*\n");

  // Send to stays in the game, also while the other game's Packer is open.
  await second.locator("#toolLinks").getByRole("link", { name: "Packer" }).click();
  const otherPacker = await windowAt(at("packer", "other"));
  await toolReady(otherPacker);
  await runOption(deskPixel, "#sendButton", "packer");
  const deskPacker = await windowAt(at("packer", "desk"));
  await toolReady(deskPacker);
  await expect(deskPacker.locator("#statMessage")).toContainText("From Pixel: Added 1 sprite");
  await expect(otherPacker.locator("#statMessage")).not.toContainText("From Pixel");

  // Home goes to the game's window; closing it closes its tools and only those.
  // Pixel has unsaved work, which must not ask about leaving: its window stays.
  let asked = 0;
  otherPixel.on("dialog", (dialog) => {
    asked++;
    void dialog.accept();
  });
  await otherPixel.locator('a[href="../"]').click();
  await expect.poll(() => second.evaluate(() => document.hasFocus())).toBe(true);
  expect(asked).toBe(0);
  expect(count(at("pixel", "other"))).toBe(1);
  await second.locator("#closeGame").click();
  await windowAt(/localhost\/$/);
  await expect.poll(() => count(/game=other/)).toBe(0);
  expect(count(/game=desk/)).toBe(3);
});

test("a game's tools come back with it, with what they had open", async () => {
  writeFileSync(join(game, "gs2d.json"), manifest("http://localhost:4998"));
  writeFileSync(join(game, "art/hero.aseprite"), readFileSync(plain));
  let hub = await start();
  await openGame(hub);
  await hub.getByRole("button", { name: "Open art/hero.aseprite in Pixel" }).click();
  await expect((await windowAt(at("pixel", "desk"))).locator("#spriteName")).toHaveValue("hero");
  await hub.locator("#toolLinks").getByRole("link", { name: "Packer" }).click();
  const packer = await windowAt(at("packer", "desk"));
  await toolReady(packer);
  await packer.locator("#projectName").fill("unsaved pack");
  await packer.locator("#projectName").press("Enter");
  await close(hub); // the game's window: its tools go too, and the studio ends
  await exited();

  hub = await start();
  await expect(hub.locator("#continueList")).toContainText("unsaved pack");
  await hub.getByRole("button", { name: "Desk" }).click();
  const pixel = await windowAt(at("pixel", "desk"));
  await expect(pixel.locator("#spriteName")).toHaveValue("hero");
  await expect((await windowAt(at("packer", "desk"))).locator("#projectName")).toHaveValue(
    "unsaved pack"
  );

  // A tool closed by itself stays closed the next time.
  await toolReady(pixel);
  await close(pixel);
  await expect
    .poll(() => readFileSync(join(game, ".gs2d/session.json"), "utf8"))
    .not.toContain("pixel");

  // A file started from the system opens for the game it is in.
  spawn(EXE, [join(game, "art/hero.aseprite")], {
    env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: data },
  });
  await expect((await windowAt(at("pixel", "desk"))).locator("#spriteName")).toHaveValue("hero");
});
