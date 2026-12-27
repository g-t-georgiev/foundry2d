import { expect, test } from "@playwright/test";
import { readAsepriteLayers } from "../packages/formats/src";
import { browserFiles, drawingFixture, openApp, reloadAfterRecovery } from "./helpers";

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
  const box = await page.frameLocator("#piskel").locator(".drawing-canvas-container").boundingBox();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await expect.poll(pixels).toEqual([16, 1]);
  await reloadAfterRecovery(page);
  await expect(page.locator("#statMessage")).toContainText("Restored");
  expect(await pixels()).toEqual([16, 1]);
});
