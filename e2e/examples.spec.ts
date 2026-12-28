import { Buffer } from "node:buffer";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { expect, test, type Page } from "@playwright/test";
import type { GameHello } from "../packages/contracts/src";
import { readAseprite, readAsepriteLayers, writeAseprite } from "../packages/formats/src";
import { EXAMPLES } from "./playwright.config";

/*
 * The example games of the engine adapters (roadmap 13.5): each engine
 * draws the studio's files as they were drawn, and takes saved ones while
 * the game runs. They run from copies in build/.
 */

type Rgb = [number, number, number];
const STUDIO = `http://localhost:${process.env.GS2D_PORT_BASE ?? 4170}/`;
const GAME = { width: 320, height: 176 };
const FLOOR: Rgb = [0x1b, 0x20, 0x30];
const WALL: Rgb = [0x3b, 0x4a, 0x6b];
const copyOf = (name: string) => join(process.cwd(), "build", `example-${name}`);

/** What the game shows, a colour per pixel of the art. */
async function shown(page: Page): Promise<(x: number, y: number) => Rgb> {
  const picture = (await page.locator("canvas").screenshot()).toString("base64");
  const text = await page.evaluate(
    async ([picture, width, height]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${picture}`;
      await image.decode();
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d")!;
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(image, 0, 0, width, height);
      // As text: a list of this many numbers takes long to hand over.
      const { data } = ctx.getImageData(0, 0, width, height);
      return Array.from(data, (v) => String.fromCharCode(v)).join("");
    },
    [picture, GAME.width, GAME.height] as const
  );
  const data = Buffer.from(text, "latin1");
  return (x, y) => [...data.subarray((y * GAME.width + x) * 4).subarray(0, 3)] as Rgb;
}

/** Pixels that differ from a drawing's first frame, centred at a place on the floor. */
async function differences(page: Page, file: string, cx: number, cy: number): Promise<string[]> {
  const { width, height, frames } = await readAseprite(readFileSync(file));
  const at = await shown(page);
  const wrong: string[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const [r, g, b, a] = frames[0].data.subarray(i, i + 4);
      const want = a ? [r, g, b] : FLOOR;
      const got = at(cx - width / 2 + x, cy - height / 2 + y);
      if (got.some((v, n) => Math.abs(v - want[n]) > 2)) wrong.push(`${x},${y}: ${got.join()}`);
    }
  }
  return wrong;
}

/** The page the game's dev server tells the studio about. */
async function hello(port: number): Promise<GameHello> {
  const answer = await fetch(`http://localhost:${port}/__gs2d/link`, {
    headers: { Origin: "http://localhost:4170" },
  });
  let text = "";
  for await (const chunk of answer.body!) {
    text += Buffer.from(chunk as Uint8Array).toString();
    const line = text.split("\n").find((l) => l.startsWith("data: ") && l.endsWith("}"));
    // Leaving the loop closes the connection.
    if (line) return JSON.parse(line.slice(6)) as GameHello;
  }
  throw new Error("The link closed.");
}

for (const [name, port] of Object.entries(EXAMPLES)) {
  test.describe(name, () => {
    test.describe.configure({ mode: "serial" });

    test.beforeEach(async ({ page }) => {
      await page.goto(`http://localhost:${port}/`);
      await expect(page.locator("canvas")).toBeVisible();
    });

    test("draws trimmed and turned sprites as they were drawn", async ({ page }) => {
      const art = join(copyOf(name), "art");
      // At their cells in the level "First".
      await expect.poll(() => differences(page, join(art, "hero.aseprite"), 40, 72)).toEqual([]);
      expect(await differences(page, join(art, "sign.aseprite"), 40, 40)).toEqual([]);
      expect((await shown(page))(4, 4)).toEqual(WALL);
    });

    test("draws the 2× sheet at the same size on a dense screen", async ({ browser }) => {
      const context = await browser.newContext({ deviceScaleFactor: 2 });
      const page = await context.newPage();
      const asked: string[] = [];
      page.on("request", (r) => {
        // The game asks for its files; Vite's own modules name every one.
        if (r.resourceType() === "fetch") asked.push(new URL(r.url()).pathname);
      });
      await page.goto(`http://localhost:${port}/`);
      const art = join(copyOf(name), "art");
      await expect.poll(() => differences(page, join(art, "hero.aseprite"), 40, 72)).toEqual([]);
      expect(await differences(page, join(art, "sign.aseprite"), 40, 40)).toEqual([]);
      const images = asked.filter((path) => path.endsWith(".png"));
      expect(images).toContain("/assets/sprites/sprites@2x.png");
      expect(images).not.toContain("/assets/sprites/sprites.png");
      await context.close();
    });

    test("plays the level the studio asks for", async ({ page, request }) => {
      await expect.poll(async () => (await hello(port)).level?.level).toBe("First");
      const file = "assets/levels/coins.ldtk";
      await request.post(`http://localhost:${port}/__gs2d/link`, {
        headers: { Origin: "http://localhost:4170", "Content-Type": "text/plain" },
        data: JSON.stringify({ type: "level", id: "1", file, level: "Second" }),
      });
      await expect
        .poll(() => differences(page, join(copyOf(name), "art/hero.aseprite"), 136, 88))
        .toEqual([]);
      expect(await hello(port)).toMatchObject({ level: { file, level: "Second" } });
    });

    test("is inspected, paused and stepped from the studio", async ({ page, context }) => {
      const studio = await context.newPage();
      // The browser's private file system stands in for the picker.
      await studio.addInitScript(() => {
        localStorage.setItem("gs2d.tours.studio", JSON.stringify(["intro", "workbench"]));
        Object.assign(window, {
          showOpenFilePicker: async () => [
            await (await navigator.storage.getDirectory()).getFileHandle("gs2d.json"),
          ],
        });
      });
      await studio.goto(STUDIO);
      await studio.evaluate(
        async (text) => {
          const root = await navigator.storage.getDirectory();
          const file = await root.getFileHandle("gs2d.json", { create: true });
          const out = await file.createWritable();
          await out.write(text);
          await out.close();
        },
        readFileSync(join(copyOf(name), "gs2d.json"), "utf8")
          // The copy's own server.
          .replace(/"devServer": "[^"]*"/, `"devServer": "http://localhost:${port}"`)
      );
      await studio.getByRole("button", { name: "Open just a gs2d.json…" }).click();
      await studio.getByRole("tab", { name: "Inspector" }).click();
      const inspector = studio.locator(".inspector");
      await inspector.getByRole("button", { name: "Player" }).click();
      const x = inspector.getByLabel("x", { exact: true });
      await expect(x).toHaveValue("40");
      await inspector.getByRole("button", { name: "Pause" }).click();
      await expect(studio.getByRole("tab", { name: "Inspector" })).toContainText("paused");

      // Paused, a clip shows its first frame until the game is stepped on.
      await inspector.getByLabel("Clip").selectOption("hero.walk");
      await expect(inspector.getByLabel("Clip").locator("option:checked")).toHaveText("hero.walk");
      const pixels = async () => {
        const at = await shown(page);
        return Array.from({ length: 24 * 24 }, (_, i) =>
          at(28 + (i % 24), 60 + Math.floor(i / 24))
        );
      };
      await page.waitForTimeout(100);
      const first = await pixels();
      await page.waitForTimeout(400);
      expect(await pixels()).toEqual(first);
      await expect(async () => {
        await inspector.getByRole("button", { name: "Step" }).click();
        expect(await pixels()).not.toEqual(first);
      }).toPass({ timeout: 15_000, intervals: [0] });

      // A value set here moves the player, also while it stands still.
      await x.fill("56");
      await x.press("Enter");
      await inspector.getByLabel("Clip").selectOption("");
      const hero = join(copyOf(name), "art/hero.aseprite");
      await expect.poll(() => differences(page, hero, 56, 72)).toEqual([]);
      await inspector.getByRole("button", { name: "Continue" }).click();
      await expect(inspector.getByRole("button", { name: "Pause" })).toBeVisible();
      await inspector.getByRole("button", { name: "Coin" }).first().click();
      await expect(inspector.getByLabel("x", { exact: true })).toHaveCount(0); // only shown
      if (process.env.GS2D_SHOTS)
        await studio.screenshot({ path: `build/shots/inspector-${name}.png` });
      await studio.close();
    });

    test("takes a saved drawing and a saved level while it runs", async ({ page }) => {
      await page.evaluate(() => ((window as { stays?: boolean }).stays = true));
      const hero = join(copyOf(name), "art/hero.aseprite");
      await expect.poll(() => differences(page, hero, 40, 72)).toEqual([]);
      await page.keyboard.down("ArrowDown");
      // Away from where it started.
      await expect.poll(async () => (await shown(page))(40, 72)).toEqual(FLOOR);
      await page.keyboard.up("ArrowDown");

      // The sign in another colour: the drawing is packed, and the game takes the sheet.
      const sign = join(copyOf(name), "art/sign.aseprite");
      const { drawing } = await readAsepriteLayers(readFileSync(sign));
      for (const { cels } of drawing.frames) {
        for (const cel of cels) {
          for (let i = 0; cel && i < cel.length; i += 4) if (cel[i + 3]) cel[i] = 255;
        }
      }
      writeFileSync(sign, await writeAseprite(drawing));
      await expect.poll(() => differences(page, sign, 40, 40), { timeout: 15_000 }).toEqual([]);

      // A wall where the floor was.
      const file = join(copyOf(name), "assets/levels/coins.ldtk");
      const project = JSON.parse(readFileSync(file, "utf8")) as {
        levels: { layerInstances: { __type: string; intGridCsv: number[] }[] }[];
      };
      const cells = project.levels[0].layerInstances.find((l) => l.__type === "IntGrid")!;
      cells.intGridCsv[1 * 20 + 1] = 1;
      writeFileSync(file, JSON.stringify(project));
      await expect.poll(async () => (await shown(page))(24, 24)).toEqual(WALL);

      expect(await page.evaluate(() => (window as { stays?: boolean }).stays)).toBe(true);
      expect((await shown(page))(40, 72)).toEqual(FLOOR);
    });
  });
}
