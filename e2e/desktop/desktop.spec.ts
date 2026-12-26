import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { chromium, expect, test, type Browser, type Page } from "@playwright/test";

const EXE = "apps/desktop/src-tauri/target/debug/gs2d-studio.exe";

let data: string;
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
async function start(): Promise<Page> {
  const port = await freePort();
  app = spawn(EXE, {
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: data,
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
