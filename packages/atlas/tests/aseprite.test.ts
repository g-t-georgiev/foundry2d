import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { AsepriteError, readAseprite, readAsepriteLayers, writeAseprite } from "@gs2d/formats";
import { describe, expect, it } from "vite-plus/test";
import { decodePng, encodePng } from "../src";

/** Drawings and the pictures Aseprite itself makes of them (see make.lua beside them). */
const bytesOf = (name: string) =>
  new Uint8Array(
    readFileSync(new URL(`../../formats/tests/fixtures/aseprite/${name}`, import.meta.url))
  );

describe("Aseprite drawings against Aseprite's own pictures", () => {
  it.each([
    "blends",
    "layers",
    "order",
    "groups",
    "indexed",
    "background",
    "gray",
    "tilemap",
    "tilemap-indexed",
    "plain",
    "extras",
  ])("%s: every pixel of every frame", async (name) => {
    const drawing = await readAseprite(bytesOf(`${name}.aseprite`));
    const strip = await decodePng(bytesOf(`${name}.png`));
    const { width, height, frames } = drawing;
    expect([strip.width, strip.height]).toEqual([width * frames.length, height]);
    const wrong: string[] = [];
    let count = 0;
    for (const [f, frame] of frames.entries()) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const a = (y * width + x) * 4;
          const b = (y * strip.width + f * width + x) * 4;
          const ours = [...frame.data.subarray(a, a + 4)];
          const theirs = [...strip.data.subarray(b, b + 4)];
          // The colour of a fully transparent pixel can't be seen.
          if (ours[3] === 0 && theirs[3] === 0) continue;
          if (ours.join() === theirs.join()) continue;
          count++;
          if (!wrong.some((w) => w.startsWith(`frame ${f} `))) {
            wrong.push(`frame ${f} at ${x},${y}: ${ours.join()} instead of ${theirs.join()}`);
          }
        }
      }
    }
    expect(wrong, `${count} pixels differ`).toEqual([]);
  });
});

describe("readAseprite", () => {
  it("reads the tags and the frames' times", async () => {
    const { frames, tags } = await readAseprite(bytesOf("layers.aseprite"));
    expect(frames.map((f) => f.duration)).toEqual([50, 60, 70, 80, 90, 100]);
    expect(tags).toEqual([
      { name: "player.move.left", from: 0, to: 2 },
      { name: "turn", from: 2, to: 3 },
      { name: "fruit.Cherry", from: 5, to: 5 },
    ]);
  });

  it("leaves reference layers out", async () => {
    const withFlags = async (flags: number) => {
      const bytes = bytesOf("gray.aseprite");
      // The last layer chunk's flags: visible (1), reference (64).
      const at = Buffer.from(bytes).lastIndexOf(Buffer.from([0x04, 0x20])) + 2;
      expect(bytes[at] & 1).toBe(1);
      bytes[at] = flags;
      return (await readAseprite(bytes)).frames[0].data;
    };
    expect(await withFlags(1 | 64)).toEqual(await withFlags(0));
    expect(await withFlags(1 | 64)).not.toEqual(await withFlags(1));
  });

  it("says when a tilemap's tiles are in another file", async () => {
    const bytes = bytesOf("tilemap.aseprite");
    const at = Buffer.from(bytes).indexOf(Buffer.from([0x23, 0x20])) + 6;
    expect(bytes[at] & 2).toBe(2);
    bytes[at] &= ~2;
    await expect(readAseprite(bytes)).rejects.toThrow(/tiles of the layer.*another file/);
  });

  // Hundreds of reads: GitHub's machines need more than the usual 5 seconds.
  it(
    "refuses other files, and drawings cut off or damaged anywhere",
    { timeout: 30_000 },
    async () => {
      await expect(readAseprite(new Uint8Array(200))).rejects.toThrow("Not an Aseprite drawing.");
      const whole = bytesOf("layers.aseprite");
      for (let size = 0; size < whole.length; size += 37) {
        await expect(readAseprite(whole.slice(0, size))).rejects.toThrow(AsepriteError);
      }
      for (let at = 0; at < whole.length; at += 11) {
        const damaged = whole.slice();
        damaged[at] ^= 0xff;
        // Some bytes are only a colour or a name; the others must give this error, never another.
        await readAseprite(damaged).catch((e: unknown) => expect(e).toBeInstanceOf(AsepriteError));
      }
    }
  );
});

describe("editing drawings", () => {
  const edit = (name: string) => readAsepriteLayers(bytesOf(`${name}.aseprite`));

  it("gives the layers, tags, palette and grid of a drawing", async () => {
    const { drawing, lost } = await edit("plain");
    expect(lost).toEqual([]);
    expect(drawing.layers).toEqual([
      { name: "Körper", visible: true, locked: false, opacity: 255 },
      { name: "shade", visible: true, locked: true, opacity: 101 },
      { name: "guide", visible: false, locked: false, opacity: 255 },
    ]);
    expect(drawing.frames.map((f) => f.duration)).toEqual([100, 200, 300, 400]);
    expect(drawing.frames.map((f) => f.cels.map((c) => c !== null))).toEqual([
      [true, true, true],
      [true, true, false],
      [true, false, false],
      [true, true, false],
    ]);
    expect(drawing.tags).toEqual([
      { name: "walk", from: 0, to: 2, direction: 2, repeat: 2, color: [254, 91, 89] },
      { name: "stand", from: 3, to: 3, direction: 0, repeat: 0, color: [0, 0, 0] },
    ]);
    expect(drawing.palette).toEqual([
      [0, 0, 0, 0],
      [200, 40, 40, 255],
      [200, 40, 40, 255],
      [20, 90, 220, 255],
    ]);
    expect(drawing.grid).toEqual([2, 1, 8, 8]);
  });

  it.each([
    ["extras", ["Slices", "Links between", "Pixels outside", "Notes, colours"]],
    ["blends", ["Blend modes", "The opacity of single cels"]],
    ["order", ["Layer groups", "The order of single cels"]],
    ["background", ["The background layer", "Indexed colours"]],
    ["gray", ["Blend modes", "Grayscale"]],
    ["tilemap", ["Tilemap layers", "Pixels outside"]],
  ])("%s: names what it can't give", async (name, items) => {
    const { lost } = await edit(name);
    expect(lost).toHaveLength(items.length);
    items.forEach((text, i) => expect(lost[i]).toContain(text));
  });

  it.each(["plain", "extras", "indexed", "background", "tilemap", "tilemap-indexed"])(
    "%s: looks the same when written",
    async (name) => {
      const { drawing } = await edit(name);
      const written = await writeAseprite(drawing);
      const [before, after] = [
        await readAseprite(bytesOf(`${name}.aseprite`)),
        await readAseprite(written),
      ];
      expect(after.frames).toEqual(before.frames);
      expect(await readAsepriteLayers(written)).toEqual({ drawing, lost: [] });
    }
  );

  it("refuses damaged files with a message", async () => {
    const whole = bytesOf("extras.aseprite");
    for (let at = 0; at < whole.length; at += 7) {
      const damaged = whole.slice();
      damaged[at] ^= 0xff;
      await readAsepriteLayers(damaged).catch((e: unknown) =>
        expect(e).toBeInstanceOf(AsepriteError)
      );
    }
  });
});

describe("decodePng", () => {
  it("reads back what encodePng writes", async () => {
    const data = Uint8ClampedArray.from({ length: 9 * 7 * 4 }, (_, i) => (i * 73) % 256);
    const image = { width: 9, height: 7, data };
    expect(await decodePng(await encodePng(image))).toEqual(image);
  });

  it("says when it isn't an image", async () => {
    await expect(decodePng(new Uint8Array(50))).rejects.toThrow("Not a PNG");
  });
});
