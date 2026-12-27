import { expect, test } from "@playwright/test";
import { Buffer } from "node:buffer";
import { readPiskel } from "../packages/atlas/src";
import { readAsepriteLayers } from "../packages/formats/src";
import { browserFiles, drawingFixture, openApp, reloadAfterRecovery } from "./helpers";

/** Piskel's page, as far as the tests ask it. */
interface PiskelsDrawing {
  getLayers(): { getName(): string; frames: { pixels: Uint32Array }[] }[];
}
interface PiskelsOwn {
  pskl: {
    app: { piskelController: { getPiskel(): PiskelsDrawing } };
    utils: {
      serialization: {
        Serializer: { serialize(piskel: PiskelsDrawing): string };
        Deserializer: { deserialize(json: unknown, done: (piskel: PiskelsDrawing) => void): void };
      };
    };
  };
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
});

test("draws in Piskel, and keeps in the file what Piskel can't hold", async ({ page }) => {
  const { put, read, pick } = await browserFiles(page);
  const message = page.locator("#statMessage");
  const file = page.locator("#statFile");
  const piskel = page.frameLocator("#piskel");
  const canvas = piskel.locator(".drawing-canvas-container");
  await put("plain.aseprite");
  await pick("plain.aseprite");
  await page.locator("#open").click();
  await page.locator("project-browser").getByRole("button", { name: "Open file" }).click();
  await expect(file).toHaveText("plain.aseprite");
  await expect(page.locator("#statKept")).toContainText("tag");
  const frames = piskel.locator(".preview-tile");
  await expect(frames).toHaveCount(4);
  const before = await readAsepriteLayers(new Uint8Array(await drawingFixture("plain")));
  const saved = async () => {
    await expect(message).toBeEmpty({ timeout: 8_000 });
    await page.keyboard.press("Control+s"); // Piskel has the keyboard, and doesn't take it
    await expect(message).toContainText("Saved to plain.aseprite");
    return readAsepriteLayers(await read("plain.aseprite"));
  };

  // Drawn and undone, the file is what it was.
  await canvas.click({ position: { x: 200, y: 200 } });
  await expect(file).toHaveText("● plain.aseprite");
  await page.waitForTimeout(100); // Piskel takes one undo in 50 ms
  await page.keyboard.press("Control+z");
  expect(await saved()).toEqual(before);

  // A copy of the first frame: the tags and times go with their frames.
  await frames.first().click();
  await page.keyboard.press("Shift+N");
  await expect(frames).toHaveCount(5);
  const { drawing } = await saved();
  const times = before.drawing.frames.map((f) => f.duration);
  expect(drawing.frames.map((f) => f.duration)).toEqual([times[0], times[0], ...times.slice(1)]);
  expect(drawing.frames[1].cels).toEqual(before.drawing.frames[0].cels);
  expect(drawing.frames[4].cels).toEqual(before.drawing.frames[3].cels);
  expect(drawing.layers).toEqual(before.drawing.layers);
  expect(drawing.palette).toEqual(before.drawing.palette);
  expect(drawing.tags.map((t) => [t.name, t.to])).toEqual(
    before.drawing.tags.map((t) => [t.name, t.to + 1])
  );

  // Undone in Piskel, they are back too.
  await page.keyboard.press("Control+z");
  await expect(frames).toHaveCount(4);
  expect(await saved()).toEqual(before);
});

test("keeps unsaved work of Piskel", async ({ page }) => {
  await page.locator("#open").click();
  await page.locator("project-browser").getByRole("button", { name: /16/ }).first().click();
  const pixels = () =>
    page.evaluate(() => {
      const { piskel } = window.foundry as unknown as {
        piskel: { read(): { width: number; doc: { layers: { data: Uint32Array }[] } } };
      };
      const { width, doc } = piskel.read();
      return [width, doc.layers[0].data.filter((p) => p !== 0).length];
    });
  await expect.poll(pixels).toEqual([16, 0]);
  await page.frameLocator("#piskel").locator(".drawing-canvas-container").click();
  await expect.poll(pixels).toEqual([16, 1]);
  await reloadAfterRecovery(page);
  await expect(page.locator("#statMessage")).toContainText("Restored");
  expect(await pixels()).toEqual([16, 1]);
});

test("opens and saves Piskel's own files", async ({ page }) => {
  const { put, read, pick } = await browserFiles(page);
  // As Piskel writes it itself.
  const text = await page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>("#piskel")!;
    const { pskl } = frame.contentWindow as unknown as PiskelsOwn;
    return pskl.utils.serialization.Serializer.serialize(pskl.app.piskelController.getPiskel());
  });
  const { drawing } = await readPiskel(text);
  expect([drawing.width, drawing.height, drawing.frames.length]).toEqual([32, 32, 1]);

  await put("hero.piskel", Buffer.from(text));
  await pick("hero.piskel");
  await page.locator("#open").click();
  await page.locator("project-browser").getByRole("button", { name: "Open file" }).click();
  await expect(page.locator("#statFile")).toHaveText("hero.piskel");
  await page.frameLocator("#piskel").locator(".drawing-canvas-container").click();
  await expect(page.locator("#statFile")).toHaveText("● hero.piskel");
  await page.keyboard.press("Control+s");
  await expect(page.locator("#statMessage")).toContainText("Saved to hero.piskel");

  // Piskel itself reads what was saved.
  const saved = Buffer.from(await read("hero.piskel")).toString();
  const drawn = await page.evaluate(async (json) => {
    const frame = document.querySelector<HTMLIFrameElement>("#piskel")!;
    const { pskl } = frame.contentWindow as unknown as PiskelsOwn;
    const piskel = await new Promise<PiskelsDrawing>((done) =>
      pskl.utils.serialization.Deserializer.deserialize(JSON.parse(json), done)
    );
    const [layer] = piskel.getLayers();
    return [layer.getName(), layer.frames[0].pixels.filter((p) => p !== 0).length];
  }, saved);
  expect(drawn).toEqual([drawing.layers[0].name, 1]);
});

test.describe("in the web view of macOS and Linux", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
  });

  test("Piskel doesn't say the browser isn't supported", async ({ page }) => {
    const piskel = page.frameLocator("#piskel");
    await piskel.locator(".drawing-canvas-container").click({ position: { x: 200, y: 200 } });
    await expect(page.locator("#statFile")).toContainText("●");
    await expect(piskel.locator("#dialog-container-wrapper")).not.toHaveClass(/show/);
    await expect(piskel.locator("#dialog-container.unsupported-browser")).toHaveCount(0);
  });
});
