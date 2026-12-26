import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { chromium, expect, test, type Browser, type Page } from "@playwright/test";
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
      GS2D_TEST_PICK: game, // what every system dialog answers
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
  await hub.reload();
  return hub;
}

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
});

test.afterEach(() => {
  // With its WebView2 processes, which would stay behind.
  if (app.exitCode === null) {
    execFileSync("taskkill", ["/PID", String(app.pid), "/T", "/F"], { stdio: "ignore" });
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

const manifest = (devServer: string) =>
  JSON.stringify({
    version: 1,
    game: "Desk",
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
  await expect(hub.locator(".game-name")).toHaveText("Desk");
  // Listed without asking again.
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
