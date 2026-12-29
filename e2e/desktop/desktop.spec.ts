import { Buffer } from "node:buffer";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { chromium, expect, test, type Browser, type Dialog, type Page } from "@playwright/test";
import { createServer as createDevServer } from "vite-plus";
import { decodePng, writePiskel } from "../../packages/atlas/src";
import { ldtkText, starterLdtk } from "../../packages/contracts/src/ldtkStarter";
import { readAseprite, readAsepriteLayers, writeAseprite } from "../../packages/formats/src";
import { gs2dStudioLink } from "../../packages/workspace/vite/studioLink";
import { connectAgent } from "../../apps/mcp/tests/agent";
import { runOption } from "../helpers";
import { encodeWav } from "../../apps/sound/src/audio/wav";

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

/**
 * What every program a test starts gets: with its own data the app is another
 * one than the user's. Without it, a test would work in the user's studio.
 */
const ownStudio = () => ({
  ...process.env,
  WEBVIEW2_USER_DATA_FOLDER: data,
  GS2D_TEST_DATA: join(data, "studio"),
  GS2D_TEST_PICK: join(data, "pick"),
  ...(process.env.GS2D_TEST_SHOW ? {} : { GS2D_TEST_QUIET: "1" }),
});

/** Starts the app, its storage in a folder of the test's own. */
async function launch(...args: string[]): Promise<void> {
  const port = await freePort();
  app = spawn(EXE, args, {
    env: {
      ...ownStudio(),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --use-fake-device-for-media-stream --use-fake-ui-for-media-stream`,
    },
    stdio: "inherit",
  });
  await expect(async () => {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 5_000 });
  }).toPass({ timeout: 20_000 });
}

/** Starts the app and waits for its start window. */
async function start(): Promise<Page> {
  await launch();
  const hub = await windowAt(/localhost\/$/);
  // The welcome tours cover the page the first time.
  await hub.evaluate(skipTours);
  await hub.reload();
  return hub;
}

const skipTours = () => {
  for (const app of ["studio", "pixel", "packer", "sound", "docs"]) {
    localStorage.setItem(`gs2d.tours.${app}`, JSON.stringify(["intro", "workbench"]));
  }
};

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

const at = (tool: string, id: string) => new RegExp(`/${tool}/.*game=${id}`);
const count = (address: RegExp) => pages().filter((p) => address.test(p.url())).length;

/** Asks a window to close, as its ✕ does. */
const close = (page: Page) =>
  page.evaluate(() => {
    const { __TAURI_INTERNALS__: tauri } = window as unknown as {
      __TAURI_INTERNALS__: { invoke(command: string): Promise<void> };
    };
    void tauri.invoke("ask_to_close");
  });

/** Opens a file of the game from its window, in a program. */
const openFile = async (hub: Page, path: string, program: string) => {
  await hub.locator(`.tree-file[data-id="${path}"]`).click();
  const button = hub.locator("#details .stack .btn").first();
  if ((await button.textContent()) === `Open (${program})`) return button.click();
  // Not its default: for one time, after a warning.
  await hub.getByRole("button", { name: `Open ${path} once in another program` }).click();
  await hub.getByRole("menuitem", { name: program }).click();
  await hub.getByRole("button", { name: `Proceed with ${program}` }).click();
};

/** Something of the open game's menu. */
const fromMenu = async (hub: Page, name: string) => {
  await hub.locator(".game-button").click();
  await hub.getByRole("menuitem", { name }).click();
};

/** The unsaved work the game's window lists. */
const unsavedIn = (hub: Page) => hub.locator("#unsavedFiles .tree-item");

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

test("opening something else keeps the unsaved work, which Continue brings back", async () => {
  writeFileSync(join(game, "gs2d.json"), manifest("http://localhost:4998"));
  writeFileSync(join(game, "art/hero.aseprite"), readFileSync(plain));
  const hub = await start();
  await openGame(hub);
  await hub.locator("#toolLinks").getByRole("link", { name: "Pixel" }).click();
  let pixel = await windowAt(at("pixel", "desk"));
  await toolReady(pixel);
  await pixel.locator("#spriteName").fill("never saved");
  await pixel.locator("#spriteName").press("Enter");
  await close(pixel);
  await expect.poll(() => pages().filter((p) => p.url().includes("/pixel/")).length).toBe(0);

  // Another drawing, only looked at.
  const asked: string[] = [];
  const listen = (dialog: Dialog) => {
    asked.push(dialog.message());
    void dialog.accept();
  };
  browser.contexts()[0].on("dialog", listen);
  await openFile(hub, "art/hero.aseprite", "Pixel");
  pixel = await windowAt(at("pixel", "desk"));
  await toolReady(pixel);
  await expect(pixel.locator("#spriteName")).toHaveValue("hero");
  await close(pixel);
  await expect.poll(() => pages().filter((p) => p.url().includes("/pixel/")).length).toBe(0);

  expect(asked).toEqual([]);
  browser.contexts()[0].off("dialog", listen);
  await unsavedIn(hub).filter({ hasText: "never saved" }).click();
  await hub.getByRole("link", { name: "Continue in Pixel" }).click();
  pixel = await windowAt(at("pixel", "desk"));
  await toolReady(pixel);
  await expect(pixel.locator("#spriteName")).toHaveValue("never saved");

  // A drawing among the recent files goes to its default program, as the game's do.
  await hub.reload();
  await hub.getByRole("button", { name: "Saved in the studio" }).click();
  await expect(hub.getByRole("button", { name: /^Open hero.aseprite once in/ })).toBeVisible();
  await hub.locator("#recentList .recent-open", { hasText: "hero.aseprite" }).click();
  await expect(hub.locator("#message")).toHaveText("Opening hero.aseprite in Aseprite.");

  // It is the only one, and goes when it is removed.
  await hub.locator("#library [data-home]").click();
  await close(pixel);
  await expect.poll(() => pages().filter((p) => p.url().includes("/pixel/")).length).toBe(0);
  await expect(unsavedIn(hub)).toHaveCount(1);
  const remove = hub.getByRole("button", { name: 'Remove the unsaved work in "never saved"' });
  await unsavedIn(hub).click();
  hub.once("dialog", (dialog) => void dialog.dismiss());
  await remove.click();
  await expect(unsavedIn(hub)).toHaveCount(1); // a no is a no
  hub.once("dialog", (dialog) => void dialog.accept());
  await remove.click();
  await expect(unsavedIn(hub)).toHaveCount(0);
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
  const files = hub.locator(".tree-file");
  await expect(hub.locator("#files")).toContainText("No work files yet");

  // A file another program saves shows up by itself.
  writeFileSync(join(game, "art/hero.aseprite"), readFileSync(plain));
  await expect(files).toHaveText(["hero.aseprite"]);
  await files.first().dblclick(); // Aseprite opens it, with no dev server
  await expect(hub.locator("#message")).toContainText("Opening art/hero");

  await openFile(hub, "art/hero.aseprite", "Pixel");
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
  await expect(hub.locator("#message")).toContainText("Read gs2d.json again");

  await close(pixel);
  await close(hub);
  await exited();
  hub = await start();
  answer("nothing"); // it must not ask again
  await hub.getByRole("button", { name: "Desk", exact: true }).click();
  await expect(hub.locator(".game-name")).toHaveText("Desk");
  await expect(hub.locator(".tree-file")).toHaveText(["hero.aseprite"]);
});

test("drawings open in the program chosen in the settings", async () => {
  // What would open is noted, and nothing starts.
  const note = join(data, "pick.opened");
  const opened = () =>
    existsSync(note) ? (JSON.parse(readFileSync(note, "utf8")) as object) : null;
  const program = join(data, "Other Paint.exe");
  writeFileSync(program, "not really");
  writeFileSync(join(game, "gs2d.json"), manifest("http://localhost:4998"));
  writeFileSync(join(game, "art/hero.aseprite"), readFileSync(plain));
  let hub = await start();
  await openGame(hub);
  const settings = hub.getByRole("button", { name: "Settings" });
  const back = hub.locator("#settings [data-home]");
  const drawings = hub.locator("#drawingsProgram");
  const warning = hub.locator("#programsWarning");
  const choose = async (name: string) => {
    await drawings.click();
    await hub.getByRole("menuitem", { name }).click();
  };
  const file = hub.locator(".tree-file");
  const buttons = hub.locator("#details .stack .btn");

  // The system's own choice, until there is another.
  await file.dblclick();
  await expect.poll(opened).toEqual({ path: join(game, "art", "hero.aseprite"), program: null });
  await settings.click();
  await expect(warning).toHaveCount(0);

  // Something that isn't a program is refused.
  await choose("Choose a program…");
  await expect(hub.locator("#message")).toContainText("isn't a program");
  answer(program);
  await choose("Choose a program…");
  await expect(drawings).toHaveText("Other Paint");
  await expect(warning).toContainText("one program at a time");
  await back.click();
  await expect(buttons.first()).toHaveText("Open (Other Paint)");
  await buttons.first().click();
  await expect.poll(opened).toEqual({ path: join(game, "art", "hero.aseprite"), program });

  // The others open it once, after a warning, and the default stays.
  const once = hub.getByRole("button", { name: /^Open art.hero.aseprite once in/ });
  const items = hub.locator("#details").getByRole("menuitem");
  const dialog = hub.getByRole("dialog");
  await once.click();
  await expect(items.first()).toHaveText(/^Other Paint/);
  await expect(items.first()).toBeDisabled();
  await expect(items.last()).toHaveText("Piskel");
  // Files that change meanwhile leave the open menu alone.
  writeFileSync(join(game, "art/other.aseprite"), readFileSync(plain));
  await expect(file).toHaveCount(2);
  await expect(items.last()).toBeVisible();
  rmSync(join(game, "art/other.aseprite"));
  await expect(file).toHaveCount(1);
  const listed = await items.nth(1).textContent(); // the system's own
  await items.nth(1).click();
  await expect(dialog).toContainText("Your default program for this file is Other Paint");
  rmSync(note);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect(existsSync(note)).toBe(false);
  await once.click();
  await items.nth(1).click();
  await dialog.getByRole("button", { name: "Open with default (Other Paint)" }).click();
  await expect.poll(opened).toMatchObject({ program });
  await once.click();
  await items.nth(1).click();
  await dialog.getByRole("button", { name: `Proceed with ${listed}` }).click();
  await expect.poll(opened).toMatchObject({ program: null });
  await expect(buttons.first()).toHaveText("Open (Other Paint)");

  // A page can't name a program nobody chose.
  const refused = await hub.evaluate(
    async (path) => {
      const { __TAURI_INTERNALS__: tauri } = window as unknown as {
        __TAURI_INTERNALS__: { invoke(command: string, args: object): Promise<void> };
      };
      const program = "C:\\Windows\\System32\\cmd.exe";
      return tauri.invoke("open_design", { path, program }).then(
        () => "opened",
        (error: { name: string }) => error.name
      );
    },
    join(game, "art", "hero.aseprite")
  );
  expect(refused).toBe("NotAllowedError");

  // Kept for the next start, and said when it is gone.
  await close(hub);
  await exited();
  rmSync(program);
  hub = await start();
  await hub.getByRole("button", { name: "Desk", exact: true }).click();
  await hub.locator(".tree-file").dblclick();
  await expect(hub.locator("#message")).toContainText(
    "Other Paint isn't on this computer any more"
  );

  await hub.getByRole("button", { name: "Settings" }).click();
  await hub.locator("#drawingsProgram").click();
  await hub.getByRole("menuitem", { name: "Pixel" }).click();
  await expect(hub.locator("#programsWarning")).toBeVisible();
  await hub.locator("#settings [data-home]").click();
  await hub.locator(".tree-file").dblclick();
  await toolReady(await windowAt(at("pixel", "desk")));
});

test("a game's sound is opened, changed and saved back into the game", async () => {
  const wanted = JSON.parse(manifest("http://localhost:4998")) as {
    contracts: object;
    assets: object;
  };
  Object.assign(wanted.contracts, { sound: 1 });
  Object.assign(wanted.assets, { sound: "sounds" });
  writeFileSync(join(game, "gs2d.json"), JSON.stringify(wanted));
  mkdirSync(join(game, "sounds"));
  const file = join(game, "sounds/coin.sound.json");
  const sweep = (hz: number) => ({
    tracks: [
      {
        events: [
          {
            sweep: [
              [0, hz],
              [0.1, hz],
            ],
          },
        ],
      },
    ],
  });
  const events = [
    {
      sweep: [
        [0, 440],
        [0.1, 440],
      ],
    },
  ];
  const track = { id: "t", wave: "soft", level: 0.2, events };
  const coin = { version: 1, id: "coin", name: "Coin", kind: "sequence", durationSec: 0.2 };
  writeFileSync(file, JSON.stringify({ ...coin, scalable: true, tracks: [track] }));

  const hub = await start();
  await openGame(hub);
  await hub.locator("#toolLinks").getByRole("link", { name: "Sound" }).click();
  const sound = await windowAt(at("sound", "desk"));
  await toolReady(sound);
  await sound.locator('[data-id="coin"]').click();
  await expect(sound.locator("#projectName")).toHaveValue("Coin");
  await sound.keyboard.press("Control+a");
  await sound.keyboard.press("Shift+ArrowUp");
  // The first save asks for the work file's place, and writes the game's file.
  answer(join(game, "art"));
  await sound.keyboard.press("Control+s");
  await expect(sound.locator("#statMessage")).toContainText("Exported to Desk", { timeout: 2_400 });
  await expect
    .poll(() => JSON.parse(readFileSync(file, "utf8")) as unknown)
    .toMatchObject(sweep(880));
  // The next one just saves.
  await sound.locator("#timeline").focus();
  await sound.keyboard.press("Control+a");
  await sound.keyboard.press("Shift+ArrowDown");
  await sound.keyboard.press("Control+s");
  await expect
    .poll(() => JSON.parse(readFileSync(file, "utf8")) as unknown)
    .toMatchObject(sweep(440));
  // The game's window lists the work file.
  await expect(hub.locator('.tree-file[data-id="art/Coin.gs2dsound"]')).toBeVisible();
});

test("what the computer plays, and a microphone, are recorded", async () => {
  const hub = await start();
  await hub.locator("#toolLinks").getByRole("link", { name: "Sound" }).click();
  const sound = await windowAt(/\/sound\//);
  await toolReady(sound);
  await sound.locator("#recordSound").click();
  // The tests' studio hears a made-up tone of 440 Hz, not what really plays.
  // One program alone is chosen the same way.
  const alone = sound.locator("#recordSource optgroup[label='One program alone'] option");
  await expect(alone).toHaveText(["A made-up game"]);
  await sound.locator("#recordSource").selectOption({ label: "A made-up game" });
  await sound.locator("#recordButton").click();
  await expect(sound.locator("#recordTime")).not.toHaveText("0.0 s");
  await sound.locator("#recordButton").click();
  await expect(sound.locator("#statMessage")).toContainText(/^Recorded \d\.\d s/);
  sound.once("dialog", (dialog) => void dialog.accept()); // that one is unsaved
  await sound.locator("#recordSound").click();
  await sound.locator("#recordSource").selectOption({ label: "What this computer plays" });
  // Small, only the recorder is shown; the window gets its size back.
  const width = () => sound.evaluate(() => window.innerWidth);
  const before = await width();
  await sound.locator("#recordSmall").click();
  await expect.poll(width).toBeLessThan(500);
  await expect(sound.locator("#recordButton")).toBeInViewport({ ratio: 1 });
  await sound.locator("#recordSmall").click();
  await expect.poll(width).toBe(before);
  const button = sound.locator("#recordButton");
  await button.click();
  const time = sound.locator("#recordTime");
  await expect(time).toHaveText(/^1\.\d s$/);
  // Paused, nothing is added.
  await sound.locator("#pauseRecording").click();
  await expect(sound.locator("#pauseRecording")).toHaveText("Go on");
  await sound.waitForTimeout(300);
  const paused = (await time.textContent())!;
  await sound.waitForTimeout(600);
  await expect(time).toHaveText(paused);
  await button.click();
  await expect(sound.locator("#statMessage")).toContainText(/^Recorded \d\.\d s/);
  await expect(sound.locator("#panel")).toContainText(/sound \d+% like it/, { timeout: 15_000 });
  const hz = await sound.evaluate(() => {
    const { heardNotes } = (
      window as unknown as {
        foundry: {
          heardNotes: { asset: { tracks: { events: { sweep: [number, number][] }[] }[] } };
        };
      }
    ).foundry;
    const { sweep } = heardNotes.asset.tracks[0].events[0];
    return sweep[Math.floor(sweep.length / 2)][1];
  });
  expect(Math.abs(hz - 440)).toBeLessThan(5);

  // A made-up microphone, through the app's own web view.
  sound.once("dialog", (dialog) => void dialog.accept()); // the first one is unsaved
  await sound.locator("#recordSound").click();
  await sound.locator("#recordSource").selectOption("");
  await button.click();
  await expect(sound.locator("#recordTime")).toHaveText(/^2\.\d s$/);
  await button.click();
  await expect(sound.locator("#statMessage")).toContainText(/^Recorded [23]\.\d s/);
});

test("a recording in the game is trimmed and written back as OGG and MP3", async () => {
  const wanted = JSON.parse(manifest("http://localhost:4998")) as {
    contracts: object;
    assets: object;
  };
  Object.assign(wanted.contracts, { sound: { version: 1, formats: ["ogg", "mp3", "wav"] } });
  Object.assign(wanted.assets, { sound: "sounds" });
  writeFileSync(join(game, "gs2d.json"), JSON.stringify(wanted));
  mkdirSync(join(game, "sounds"));
  const samples = Float32Array.from({ length: 48_000 }, (_, i) => 0.5 * Math.sin(i / 17));
  writeFileSync(join(game, "sounds/hit.wav"), encodeWav([samples], 48_000));

  const hub = await start();
  await openGame(hub);
  await hub.locator("#toolLinks").getByRole("link", { name: "Sound" }).click();
  const sound = await windowAt(at("sound", "desk"));
  await toolReady(sound);
  await sound.locator('[data-id="hit"]').click();
  const begins = sound.getByLabel("Starts at (s)", { exact: true });
  await begins.fill("0.5");
  await begins.press("Enter");
  answer(join(game, "art"));
  await sound.keyboard.press("Control+s");
  await expect(sound.locator("#statMessage")).toContainText("sounds/hit.ogg", { timeout: 5_000 });
  expect(readFileSync(join(game, "sounds/hit.ogg")).toString("latin1", 0, 4)).toBe("OggS");
  // LAME is a file of the app.
  await sound.getByLabel("Written as").selectOption("mp3");
  await sound.keyboard.press("Control+s");
  await expect(sound.locator("#statMessage")).toContainText("sounds/hit.mp3", { timeout: 5_000 });
  expect(readFileSync(join(game, "sounds/hit.mp3")).toString("latin1", 21, 25)).toBe("Xing");
  await expect(hub.locator('.tree-file[data-id="art/hit.gs2dsound"]')).toBeVisible();
});

test("a game that is renamed keeps its work, its open tools and its place in the list", async () => {
  const url = "http://localhost:4998";
  writeFileSync(join(game, "gs2d.json"), manifest(url));
  let hub = await start();
  await openGame(hub);
  await hub.locator("#toolLinks").getByRole("link", { name: "Packer" }).click();
  const packer = await windowAt(at("packer", "desk"));
  await toolReady(packer);
  await packer.locator("#projectName").fill("my pack");
  await packer.locator("#projectName").press("Enter");

  writeFileSync(join(game, "gs2d.json"), manifest(url, "Nombit"));
  await expect(hub.locator("#message")).toContainText("called Nombit now");
  await expect(hub.locator(".game-name")).toHaveText("Nombit");
  await close(packer);
  await expect.poll(() => count(/\/packer\//)).toBe(0);
  await expect(unsavedIn(hub)).toContainText("my pack");
  await close(hub);
  await exited();

  hub = await start();
  await expect(hub.locator(".game-others strong")).toHaveText(["Nombit"]);
  await expect(hub.locator("#continueList .card")).toContainText("for Nombit");
  await hub.locator("#openGameFolder").click();
  await expect(hub.locator(".game-name")).toHaveText("Nombit");
  await unsavedIn(hub).filter({ hasText: "my pack" }).click();
  await hub.getByRole("link", { name: "Continue in Packer" }).click();
  const again = await windowAt(/\/packer\//);
  await toolReady(again);
  await expect(again.locator("#projectName")).toHaveValue("my pack");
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
  await expect(hub.locator("#startServer")).toHaveAttribute("title", "npm run start");
  await hub.locator("#startServer").click();
  await expect.poll(answers, { timeout: 20_000 }).toBe("the game");
  // It shows by itself, and what the server says is listed.
  await expect(hub.frameLocator("#preview iframe").locator("body")).toHaveText("the game");
  await hub.getByRole("tab", { name: "Dev server" }).click();
  await expect(hub.locator(".game-output")).toContainText("game ready");
  await hub.locator("#stopServer").click();
  await expect(hub.locator("#preview")).toBeHidden();
  await expect(hub.locator(".game-output")).toContainText("game ready");
  await expect.poll(answers).toBe("nothing");

  await hub.locator("#startServer").click();
  await expect.poll(answers, { timeout: 20_000 }).toBe("the game");
  // Even when the studio is ended from outside.
  execFileSync("taskkill", ["/PID", String(app.pid), "/F"], { stdio: "ignore" });
  await expect.poll(answers).toBe("nothing");
});

/** A game in play that says what the studio tells it, at its dev server. */
async function runningGame(manifest: object) {
  const contracts = join(process.cwd(), "packages/contracts/src/studioLink.ts");
  writeFileSync(
    join(game, "index.html"),
    `<h1></h1><p></p><output>0</output><script type="module">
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
    document.querySelector("p").textContent += paths.join() + " ";
  },
});
setInterval(() => document.querySelector("output").textContent++, 50);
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
  writeFileSync(join(game, "gs2d.json"), JSON.stringify({ ...manifest, devServer: url }));
  const player = await chromium.launch();
  const page = await player.newPage();
  await page.goto(url);
  return {
    page,
    /** The frames played: a page that loaded again starts over. */
    frames: async () => Number(await page.locator("output").textContent()),
    async stop() {
      await player.close();
      await server.close();
    },
  };
}

test("a level plays in the running game, which hears about changed assets", async () => {
  const levels = {
    version: 1,
    game: "Desk",
    contracts: { level: 2 },
    assets: { level: "levels" },
  } as const;
  mkdirSync(join(game, "levels"));
  const project = ldtkText(
    starterLdtk(levels, { level: "First", newId: () => crypto.randomUUID() })
  );
  writeFileSync(join(game, "levels/maze.ldtk"), project);
  const { page, frames, stop } = await runningGame(levels);
  try {
    const hub = await start();
    await openGame(hub);
    await expect(hub.locator("#runningGame")).toHaveText("Maze is running.");
    await hub.locator(".tree-file", { hasText: "maze.ldtk" }).click();
    await hub.getByRole("button", { name: "Play First of levels/maze.ldtk in the game" }).click();
    await expect(page.locator("h1")).toHaveText("First");
    await expect(hub.locator("#runningGame")).toHaveText("Maze plays First (levels/maze.ldtk).");

    const played = await frames();
    writeFileSync(join(game, "levels/maze.ldtk"), `${project}\n`);
    await expect(page.locator("p")).toContainText("levels/maze.ldtk");
    expect(await frames()).toBeGreaterThan(played); // it plays on
    await expect(hub.locator("#changesList li").first()).toContainText("levels/maze.ldtk");
    await expect(hub.locator("#changesList li").first()).toContainText("Sent to the game");
    await page.close();
    await expect(hub.locator("#runningGame")).not.toContainText("Maze");
  } finally {
    await stop();
  }
});

test("a drawing changed in Aseprite and in Pixel reaches the game while it runs", async () => {
  const art = join(game, "art/hero.aseprite");
  writeFileSync(art, readFileSync(plain));
  const { page, frames, stop } = await runningGame(JSON.parse(manifest("")) as object);
  try {
    const hub = await start();
    await openGame(hub);
    await expect(hub.locator("#runningGame")).toHaveText("Maze is running.");
    // Double-clicked, not opened in the studio: it still opens for its game.
    openFromOutside(art);
    const pixel = await windowAt(at("pixel", "desk"));
    await toolReady(pixel);
    await expect(spriteName(pixel)).toHaveValue("hero");
    const played = await frames();

    // Another program saves it: Pixel takes it, and sends that to the game.
    await recolour(art, 30);
    await expect.poll(() => redsShown(pixel)).toEqual([30]);
    await runOption(pixel, "#sendButton", "game");
    await expect(page.locator("p")).toContainText("assets/sprites/hero");
    expect(await redsIn(art)).toEqual([30]);
    expect(await frames()).toBeGreaterThan(played);
  } finally {
    await stop();
  }
});

test("an agent works in the open studio, once the settings let it", async () => {
  test.setTimeout(90_000);
  const levels = {
    ...(JSON.parse(manifest("")) as object),
    contracts: { spritesheet: 1, animation: 1, level: 2 },
    assets: { spritesheet: "assets/sprites", animation: "assets/sprites", level: "levels" },
  };
  mkdirSync(join(game, "levels"));
  writeFileSync(
    join(game, "levels/maze.ldtk"),
    ldtkText(starterLdtk(levels as never, { level: "First", newId: () => crypto.randomUUID() }))
  );
  const art = join(game, "art/hero.aseprite");
  writeFileSync(art, readFileSync(plain));
  const { page, stop } = await runningGame(levels);
  process.env.GS2D_STUDIO_DATA = join(data, "studio");
  const agent = await connectAgent(game);
  const does = async (name: string, args?: Record<string, unknown>) => {
    const { text, isError, image } = await agent.call(name, args);
    expect(isError, text).toBe(false);
    return { text, image: image ? await decodePng(Buffer.from(image, "base64")) : null };
  };
  try {
    const hub = await start();
    await openGame(hub);
    // Nobody gets in until the user says so.
    expect((await agent.call("studio_state")).text).toContain("can't be reached");
    expect(existsSync(join(data, "studio/agents-door.json"))).toBe(false);
    await hub.getByRole("button", { name: "Settings" }).click();
    const allow = hub.getByLabel("Let AI agents work in the open studio");
    await expect(allow).not.toBeChecked();
    await allow.check();
    await expect.poll(() => existsSync(join(data, "studio/agents-door.json"))).toBe(true);
    await expect(allow).toBeEnabled();
    await expect(allow).toBeChecked();
    await hub.locator("#settings [data-home]").click();

    expect((await does("studio_state")).text).toContain("art/hero.aseprite");
    await does("studio_open", { path: "art/hero.aseprite", program: "Pixel" });
    const pixel = await windowAt(at("pixel", "desk"));
    const undo = pixel.locator('[data-command="undo"]');

    // It draws in the user's window: one step, which the user can take back.
    const before = readFileSync(art);
    const dot = { do: "rect", layer: "Körper", x: 0, y: 0, width: 1, height: 1, color: "#123456" };
    await does("studio_draw", { changes: [dot] });
    const corner = () =>
      pixel.evaluate(() => {
        const { sprite } = (window as unknown as { foundry: Pixel }).foundry;
        return sprite.doc.layers.find((l) => l.name === "Körper")!.data[0];
      });
    interface Pixel {
      sprite: { doc: { layers: { name: string; data: Uint32Array }[] } };
    }
    expect(await corner()).toBe(0xff563412);
    expect(
      (await does("studio_drawing", { pixels: { layer: "Körper", width: 2, height: 2 } })).text
    ).toContain("#123456");
    expect(readFileSync(art).equals(before)).toBe(true); // not saved yet
    await expect(undo).toBeEnabled();
    await pixel.locator("body").press("Control+z");
    expect(await corner()).not.toBe(0xff563412);
    await does("studio_do", { tool: "pixel", do: "redo" });
    expect((await does("studio_do", { tool: "pixel", do: "save" })).text).toContain("Saved to");
    expect(
      (
        await agent.call("drawing_read", {
          path: "art/hero.aseprite",
          pixels: { layer: "Körper", width: 2, height: 2 },
        })
      ).text
    ).toContain("#123456");
    expect((await does("studio_look", { window: "pixel" })).image!.width).toBeGreaterThan(300);

    // Piskel does the same, with the tags and times the studio keeps for it.
    await does("studio_open", { path: "art/hero.aseprite", program: "Piskel" });
    const piskel = await windowAt(at("piskel", "desk"));
    const kept = await readAsepriteLayers(readFileSync(art));
    await does("studio_draw", { program: "piskel", changes: [{ ...dot, color: "#654321" }] });
    await expect(piskel.locator("#statFile")).toHaveText("● hero.aseprite");
    expect((await does("studio_do", { tool: "piskel", do: "save" })).text).toContain("Saved to");
    const drawn = await readAsepriteLayers(readFileSync(art));
    expect(Array.from(drawn.drawing.frames[0].cels[0]!.slice(0, 3))).toEqual([0x65, 0x43, 0x21]);
    expect(drawn.drawing.tags).toEqual(kept.drawing.tags);
    expect(drawn.drawing.frames.map((f) => f.duration)).toEqual(
      kept.drawing.frames.map((f) => f.duration)
    );
    expect((await does("studio_look", { window: "piskel" })).image!.width).toBeGreaterThan(300);

    // It packs that drawing.
    await does("studio_open", { tool: "packer" });
    const pack = await does("studio_pack", {
      settings: { padding: 5 },
      add: ["art/hero.aseprite"],
    });
    expect(JSON.parse(pack.text)).toMatchObject({ settings: { padding: 5 }, unsaved: true });
    expect((await does("studio_sheet")).image!.width).toBeGreaterThan(1);

    // It makes a sound, which is heard and saved here.
    await does("studio_open", { tool: "sound" });
    const sound = await windowAt(at("sound", "desk"));
    const composed = await does("studio_compose", {
      changes: [
        { do: "sound", name: "Blip" },
        { do: "change_notes", track: 1, to: { pitch: 880, length: 0.5 } },
      ],
    });
    expect(composed.text).toMatch(/A5 \(880 Hz\)[^]*its loudness is -\d/);
    await expect(sound.locator("#projectName")).toHaveValue("Blip");
    expect((await does("studio_sound")).image!.width).toBe(960);
    expect((await does("studio_do", { tool: "sound", do: "play" })).text).toContain("unsaved");
    await does("studio_do", { tool: "sound", do: "stop" });
    await sound.locator("body").press("Control+z");
    await expect(sound.locator("#projectName")).toHaveValue("Effect");
    expect((await does("studio_look", { window: "sound" })).image!.width).toBeGreaterThan(300);

    // It plays a level, and sees the game, whose page the studio itself can't read.
    await does("studio_game", { do: "play", file: "levels/maze.ldtk", level: "First" });
    await expect(page.locator("h1")).toHaveText("First");
    await does("studio_game", { do: "show" });
    const shown = hub.frameLocator("#preview iframe").locator("body");
    await shown.evaluate((body) => (body.style.background = "rgb(1, 200, 3)"));
    const { image } = await does("studio_look", { window: "studio" });
    let green = 0;
    for (let i = 0; i < image!.data.length; i += 4) {
      if (image!.data[i] === 1 && image!.data[i + 1] === 200 && image!.data[i + 2] === 3) green++;
    }
    expect(green).toBeGreaterThan(10_000);

    // The door closes with the studio, opens with the next one, and shuts at once when told.
    await close(hub);
    await exited();
    expect((await agent.call("studio_state")).text).toContain("can't be reached");
    const again = await start();
    await does("studio_open");
    await expect.poll(() => count(/game=desk/)).toBeGreaterThan(0);
    await again.getByRole("button", { name: "Settings" }).click();
    await again.getByLabel("Let AI agents work in the open studio").uncheck();
    await expect.poll(() => existsSync(join(data, "studio/agents-door.json"))).toBe(false);
    expect((await agent.call("studio_state")).text).toContain("can't be reached");
  } finally {
    delete process.env.GS2D_STUDIO_DATA;
    await agent.close();
    await stop();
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
    await hub.getByRole("button", { name: "Show the game" }).click();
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
  writeFileSync(join(game, "art/sprites.gs2dpack"), emptyPack);
  const hub = await start();
  await hub.getByRole("button", { name: "Open game folder…" }).click();
  for (const [file, program] of [
    ["art/hero.aseprite", "Aseprite"],
    ["levels/maze.ldtk", "LDtk"],
  ]) {
    await hub.locator(`.tree-file[data-id="${file}"]`).click();
    await expect(hub.getByRole("button", { name: `Open (${program})` })).toBeVisible();
  }
  await openFile(hub, "art/sprites.gs2dpack", "Packer");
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
  expect(readFileSync(join(game, "art/sprites.gs2dpack"), "utf8")).toBe(emptyPack);
});

test("a pack goes on watching its live folder, and Piskel's files open in Piskel", async () => {
  const drawing = readFileSync("packages/formats/tests/fixtures/aseprite/plain.aseprite");
  const { drawing: layers } = await readAsepriteLayers(new Uint8Array(drawing));
  const { text } = await writePiskel({ ...layers, tags: [] }, "bat");
  writeFileSync(
    join(game, "gs2d.json"),
    JSON.stringify({
      version: 1,
      game: "Live",
      contracts: { spritesheet: 1 },
      assets: { spritesheet: "sprites" },
      workFiles: "art",
    })
  );
  writeFileSync(join(game, "art/bat.piskel"), text);
  writeFileSync(join(game, "art/sprites.gs2dpack"), emptyPack.replace("true", "false"));
  const watched = join(data, "drawn elsewhere");
  mkdirSync(watched);
  for (const name of ["one", "two"]) writeFileSync(join(watched, `${name}.piskel`), text);

  const hub = await start();
  await hub.getByRole("button", { name: "Open game folder…" }).click();
  await hub.locator('.tree-file[data-id="art/bat.piskel"]').click();
  await expect(hub.locator("#details canvas").first()).toBeVisible();
  await openFile(hub, "art/bat.piskel", "Piskel");
  const piskel = await windowAt(/\/piskel\//);
  await toolReady(piskel);
  await expect(piskel.locator("#statFile")).toHaveText("bat.piskel");

  const frames = layers.frames.length;
  const pack = async () => {
    await openFile(hub, "art/sprites.gs2dpack", "Packer");
    const packer = await windowAt(/\/packer\//);
    await toolReady(packer);
    return packer;
  };
  let packer = await pack();
  await expect(packer.locator("#liveFolders")).toBeHidden();
  answer(watched);
  await packer.getByRole("button", { name: "Live folder" }).click();
  await expect(packer.locator("#spriteCount")).toHaveText(String(2 * frames));
  await packer.keyboard.press("Control+s");
  await expect(packer.locator("#statFile")).toHaveText("sprites.gs2dpack");
  await close(packer);
  await expect.poll(() => count(/\/packer\//)).toBe(0);

  // Opened again with nothing new, it is as it was saved, though it is watching.
  packer = await pack();
  await expect(packer.locator("#liveFolders")).toContainText("drawn elsewhere");
  await expect(packer.locator("#spriteCount")).toHaveText(String(2 * frames));
  await packer.waitForTimeout(2_000); // a look at the folder later
  await expect(packer.locator("#statFile")).toHaveText("sprites.gs2dpack");
  await close(packer);
  await expect.poll(() => count(/\/packer\//)).toBe(0);

  // What went and came while it was closed.
  rmSync(join(watched, "one.piskel"));
  packer = await pack();
  await expect(packer.locator("#spriteCount")).toHaveText(String(frames));
  await expect(packer.locator("#statFile")).toHaveText("● sprites.gs2dpack");
  await packer.getByRole("button", { name: /^Stop watching/ }).click();
  await expect(packer.locator("#liveFolders")).toBeHidden();
  // The place is this computer's: not in the pack.
  expect(readFileSync(join(game, "art/sprites.gs2dpack"), "utf8")).not.toContain("gs2d-desktop-");
});

/** What was last given to the browser. */
const openedOutside = () => {
  const note = join(data, "pick.opened");
  return existsSync(note) ? (JSON.parse(readFileSync(note, "utf8")) as { path: string }).path : "";
};

test("links that ask for a new window open the manual, or the browser", async () => {
  const hub = await start();
  await hub.locator('a[href*="pixel/"]').first().click();
  const pixel = await windowAt(/\/pixel\//);
  await toolReady(pixel);
  // The manual, in a window of its own; this page stays.
  await pixel.locator("help-button").click();
  await pixel.getByRole("menuitem", { name: "Manual" }).click();
  const manual = await windowAt(/\/docs\//);
  expect(count(/\/pixel\//)).toBe(1);
  expect(openedOutside()).toBe("");

  await manual.evaluate(() => (location.hash = "#pixel/colours"));
  await manual.getByRole("link", { name: "Lospec's palette list" }).click();
  await expect.poll(openedOutside).toBe("https://lospec.com/palette-list");
  expect(count(/\/docs\//)).toBe(1);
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
    await hub.getByRole("button", { name: "Settings" }).click();
    await expect(hub.locator("#appVersion")).toHaveText(/^Game Studio 2D \d+\.\d+\.\d+$/);
    const check = hub.getByRole("button", { name: "Check for updates" });
    await check.click();
    await expect(hub.locator("#updateStatus")).toHaveText("This is the newest version.");
    await expect(hub.locator("#updateSection")).toBeHidden();

    version = "99.0.0";
    await check.click();
    // Every page of the hub says so.
    await hub.locator("#settings [data-home]").click();
    await hub.getByRole("button", { name: "Update to 99.0.0" }).click();
    const offer = hub.locator("#updateSection");
    await expect(offer.getByRole("heading")).toHaveText("Version 99.0.0 is here");
    await offer.getByRole("link", { name: "What's new" }).click();
    await expect.poll(openedOutside).toMatch(/\/releases\/tag\/v99\.0\.0$/);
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

const emptyPack = JSON.stringify({
  format: "gs2d.pack",
  version: 1,
  name: "sprites",
  settings: { dataFormat: "gs2d", drawings: true },
  sprites: [],
});

/** What Explorer does with a file when the app runs already. */
const openFromOutside = (file: string) => spawn(EXE, [file], { env: ownStudio() });

/** The windows there are, but not the one that finds the files' tools. */
const windowsOpen = () => pages().map((p) => new URL(p.url()).pathname);

const spriteName = (page: Page) => page.locator("#spriteName");
const rename = async (pixel: Page, name: string) => {
  await spriteName(pixel).fill(name);
  await spriteName(pixel).press("Enter");
};
/** The pixels of a drawing's first frame, as Aseprite would save it with another colour. */
async function recolour(file: string, red: number): Promise<void> {
  const { drawing } = await readAsepriteLayers(readFileSync(file));
  for (const { cels } of drawing.frames) {
    for (const cel of cels) {
      for (let i = 0; cel && i < cel.length; i += 4) if (cel[i + 3]) cel[i] = red;
    }
  }
  writeFileSync(file, await writeAseprite(drawing));
}
const redsIn = async (file: string) => {
  const { data } = (await readAseprite(readFileSync(file))).frames[0];
  return [...new Set([...data].filter((_, i) => i % 4 === 0 && data[i + 3]))];
};
const redsShown = (pixel: Page) =>
  pixel.evaluate(() => {
    type Doc = {
      width: number;
      height: number;
      getActiveLayer(): { get(x: number, y: number): number };
    };
    const { doc } = (window as unknown as { foundry: { doc: Doc } }).foundry;
    const layer = doc.getActiveLayer();
    const reds = new Set<number>();
    for (let y = 0; y < doc.height; y++) {
      for (let x = 0; x < doc.width; x++) {
        const colour = layer.get(x, y);
        if (colour >>> 24) reds.add(colour & 255);
      }
    }
    return [...reds];
  });

test.describe("a tool on its own", () => {
  test("a double-clicked file opens its tool alone, also when it runs already", async () => {
    const first = join(game, "art/first one.aseprite");
    const second = join(game, "art/second.aseprite");
    const pack = join(game, "art/pack.gs2dpack");
    for (const file of [first, second]) writeFileSync(file, readFileSync(plain));
    writeFileSync(pack, emptyPack);
    await launch(first);
    const pixel = await windowAt(/\/pixel\//);
    await toolReady(pixel);
    await expect(spriteName(pixel)).toHaveValue("first one");
    await expect.poll(windowsOpen).toEqual(["/pixel/"]);

    // Saving goes to that file, with no studio window.
    const before = readFileSync(first);
    await pixel.evaluate(skipTours);
    await pixel.reload();
    await toolReady(pixel);
    openFromOutside(first);
    await expect(spriteName(pixel)).toHaveValue("first one");
    await recolour(first, 9);
    await expect.poll(() => redsShown(pixel)).toEqual([9]);
    expect(readFileSync(first).equals(before)).toBe(false);

    openFromOutside(second);
    await expect(spriteName(pixel)).toHaveValue("second");
    openFromOutside(pack);
    await toolReady(await windowAt(/\/packer\//));
    await expect.poll(() => windowsOpen().sort()).toEqual(["/packer/", "/pixel/"]);

    // The way home opens the start window; the app ends with its last window.
    await pixel.locator('a[href="../"]').click();
    const hub = await windowAt(/localhost\/$/);
    for (const page of [hub, await windowAt(/\/packer\//), pixel]) await close(page);
    await exited();
  });

  test("a game's folder opens the game, also when the studio runs already", async () => {
    const other = join(data, "other game");
    mkdirSync(other);
    for (const [folder, name] of [
      [game, "First"],
      [other, "Second"],
    ]) {
      const manifest = {
        version: 1,
        game: name,
        contracts: { spritesheet: 1 },
        assets: { spritesheet: "sprites" },
      };
      writeFileSync(join(folder, "gs2d.json"), JSON.stringify(manifest));
    }
    await launch(game);
    const first = await windowAt(/\/\?game=first$/);
    await expect(first.locator(".game-button")).toContainText("First");
    await expect.poll(windowsOpen).toEqual(["/"]);
    openFromOutside(other);
    const second = await windowAt(/\/\?game=second$/);
    await expect(second.locator(".game-button")).toContainText("Second");
    await expect.poll(windowsOpen).toEqual(["/", "/"]);
  });

  test("a file no tool takes opens the start window, which says so", async () => {
    writeFileSync(join(game, "notes.txt"), "x");
    await launch(join(game, "notes.txt"));
    const hub = await windowAt(/localhost\/(\?.*)?$/);
    await expect(hub.locator("#launchMessage")).toHaveText(
      "notes.txt isn't a Game Studio 2D work file."
    );
    await expect.poll(windowsOpen).toEqual(["/"]);
  });
});

test.describe("a file another program saves too", () => {
  const art = () => join(game, "art/hero.aseprite");

  test("a drawing is read again; unsaved changes stay, and Save asks first", async () => {
    writeFileSync(art(), readFileSync(plain));
    await launch(art());
    const pixel = await windowAt(/\/pixel\//);
    await toolReady(pixel);
    await pixel.evaluate(skipTours);
    await recolour(art(), 10);
    await expect.poll(() => redsShown(pixel)).toEqual([10]);

    // Unsaved here, and saved there.
    await rename(pixel, "mine");
    await recolour(art(), 20);
    await expect(pixel.locator("#messageDisplay")).toContainText("changed by another program");
    expect(await redsShown(pixel)).toEqual([10]);

    // Closed and opened again, it still knows.
    await close(pixel);
    await exited();
    const hub = await start();
    await hub.locator("#continueList .card").click();
    const again = await windowAt(/\/pixel\//);
    await toolReady(again);
    const answers = [false, true];
    const asked: string[] = [];
    again.on("dialog", (dialog) => {
      asked.push(dialog.message());
      void (answers.shift() ? dialog.accept() : dialog.dismiss());
    });
    await again.keyboard.press("Control+s");
    await expect(again.locator("#messageDisplay")).toContainText("Not saved");
    expect(await redsIn(art())).toEqual([20]);
    await again.keyboard.press("Control+s");
    await expect.poll(() => redsIn(art())).toEqual([10]);
    expect(asked).toHaveLength(2);
    expect(asked[0]).toContain("hero.aseprite was changed by another program");

    // Its own saves are no such change.
    await rename(again, "hero");
    await again.keyboard.press("Control+s");
    await expect(again.locator("#messageDisplay")).toContainText("Saved to hero.aseprite");
    expect(asked).toHaveLength(2);
  });

  test("a pack does the same", async () => {
    const path = join(game, "art/pack.gs2dpack");
    const named = (name: string) => JSON.stringify({ ...JSON.parse(emptyPack), name });
    const nameIn = () => (JSON.parse(readFileSync(path, "utf8")) as { name: string }).name;
    writeFileSync(path, named("first"));
    await launch(path);
    let page = await windowAt(/\/packer\//);
    await toolReady(page);
    await page.evaluate(skipTours);
    const name = () => page.locator("#projectName");
    await expect(name()).toHaveValue("first");
    writeFileSync(path, named("theirs"));
    await expect(name()).toHaveValue("theirs");

    // Unsaved here, and saved there.
    await name().fill("mine");
    await name().press("Enter");
    writeFileSync(path, named("theirs again"));
    await expect(page.locator("#statMessage")).toContainText("changed by another program");
    await expect(name()).toHaveValue("mine");

    // Closed and opened again, it still knows, and Save asks first.
    await close(page);
    await exited();
    const hub = await start();
    await hub.locator("#continueList .card").click();
    page = await windowAt(/\/packer\//);
    await toolReady(page);
    await expect(name()).toHaveValue("mine");
    const answers = [false, true];
    const asked: string[] = [];
    page.on("dialog", (dialog) => {
      asked.push(dialog.message());
      void (answers.shift() ? dialog.accept() : dialog.dismiss());
    });
    await page.keyboard.press("Control+s");
    await expect(page.locator("#statMessage")).toContainText("Not saved");
    expect(nameIn()).toBe("theirs again");
    await page.keyboard.press("Control+s");
    await expect.poll(nameIn).toBe("mine");
    expect(asked).toHaveLength(2);
    expect(asked[0]).toContain("pack.gs2dpack was changed by another program");
  });
});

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
  await fromMenu(desk, "Open game folder…");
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
  // A quiet studio only says that it would have come to the front.
  const inFront = () => document.hasFocus() || "gs2dFronted" in window;
  await expect.poll(() => second.evaluate(inFront)).toBe(true);
  expect(asked).toBe(0);
  expect(count(at("pixel", "other"))).toBe(1);
  await fromMenu(second, "Close game");
  await windowAt(/localhost\/$/);
  await expect.poll(() => count(/game=other/)).toBe(0);
  expect(count(/game=desk/)).toBe(3);
});

test("a game's tools come back with it, with what they had open", async () => {
  writeFileSync(join(game, "gs2d.json"), manifest("http://localhost:4998"));
  writeFileSync(join(game, "art/hero.aseprite"), readFileSync(plain));
  let hub = await start();
  await openGame(hub);
  await openFile(hub, "art/hero.aseprite", "Pixel");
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
  await hub.getByRole("button", { name: "Desk", exact: true }).click();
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
  spawn(EXE, [join(game, "art/hero.aseprite")], { env: ownStudio() });
  await expect((await windowAt(at("pixel", "desk"))).locator("#spriteName")).toHaveValue("hero");
});
