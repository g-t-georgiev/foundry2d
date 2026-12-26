import { describe, expect, it } from "vite-plus/test";
import type { SpriteSheetAsset } from "@gs2d/contracts";
import { CanvasSheet } from "../src";

const image = {} as CanvasImageSource;
const asset = (frames: SpriteSheetAsset["frames"], scale?: number): SpriteSheetAsset => ({
  version: 1,
  kind: "spritesheet",
  id: "s",
  name: "s",
  image: "s.png",
  width: 64,
  height: 64,
  ...(scale && { scale }),
  frames,
});

type Point = [number, number];

/** A context that only keeps its transform, and where drawImage's corners land. */
function recorder() {
  let m = [1, 0, 0, 1, 0, 0];
  const saved: number[][] = [];
  const drawn: { from: number[]; corners: Point[] }[] = [];
  const times = ([a, b, c, d, e, f]: number[]) => {
    const [A, B, C, D, E, F] = m;
    m = [
      A * a + C * b,
      B * a + D * b,
      A * c + C * d,
      B * c + D * d,
      A * e + C * f + E,
      B * e + D * f + F,
    ];
  };
  const place = (x: number, y: number): Point => [
    Math.round(m[0] * x + m[2] * y + m[4]) + 0,
    Math.round(m[1] * x + m[3] * y + m[5]) + 0,
  ];
  const ctx = {
    save: () => saved.push(m),
    restore: () => (m = saved.pop()!),
    translate: (x: number, y: number) => times([1, 0, 0, 1, x, y]),
    scale: (x: number, y: number) => times([x, 0, 0, y, 0, 0]),
    rotate: (r: number) => times([Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]),
    drawImage: (_: unknown, ...n: number[]) => {
      const [x, y, w, h] = n.slice(4);
      // The stored picture's top left, top right and bottom left.
      drawn.push({ from: n.slice(0, 4), corners: [place(x, y), place(x + w, y), place(x, y + h)] });
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, drawn };
}

describe("a sheet on a canvas", () => {
  it("places a trimmed sprite by the untrimmed one's pivot", () => {
    const { ctx, drawn } = recorder();
    const f = { x: 8, y: 4, w: 6, h: 5, source: { x: 2, y: 3, w: 16, h: 16 } };
    const sheet = new CanvasSheet(asset({ a: { ...f, pivot: { x: 0.5, y: 1 } } }), image);
    expect(sheet.draw(ctx, "a", 100, 50)).toBe(true);
    expect(drawn[0].from).toEqual([8, 4, 6, 5]);
    expect(drawn[0].corners[0]).toEqual([94, 37]);
    expect(sheet.draw(ctx, "b", 0, 0)).toBe(false);
  });

  it("turns back a sprite stored turned clockwise", () => {
    const { ctx, drawn } = recorder();
    new CanvasSheet(asset({ a: { x: 1, y: 2, w: 10, h: 4, rotated: true } }), image).draw(
      ctx,
      "a",
      50,
      50
    );
    expect(drawn[0].from).toEqual([1, 2, 4, 10]);
    // Its top left was the upright one's bottom left; its right side is the upright top.
    expect(drawn[0].corners).toEqual([
      [45, 52],
      [45, 48],
      [55, 52],
    ]);
  });

  it("mirrors, and draws an @2x sheet at the art's size", () => {
    const { ctx, drawn } = recorder();
    const frame = { x: 0, y: 0, w: 8, h: 8, pivot: { x: 0, y: 0 } };
    new CanvasSheet(asset({ a: frame }, 2), image).draw(ctx, "a", 20, 20, { flipX: true });
    expect(drawn[0].corners).toEqual([
      [20, 20],
      [16, 20],
      [20, 24],
    ]);
  });

  it("follows its files", () => {
    const at = { x: 0, y: 0, w: 1, h: 1 };
    const sheet = new CanvasSheet(asset({ "run/0": at, "run/1": at }), image);
    expect(sheet.spriteAt("run", 150)).toBe("run/1");
    sheet.replace(asset({ "run/0": at }), image);
    expect(sheet.spriteAt("run", 150)).toBe("run/0");
    expect(sheet.has("walk")).toBe(false);
    expect(sheet.spriteAt("walk", 0)).toBeNull();
  });
});
