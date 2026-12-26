import { expect, it } from "vite-plus/test";
import { encodeWebp, type RgbaImage } from "../src";

const image = (width: number, height: number, at: (i: number) => number[]): RgbaImage => ({
  width,
  height,
  data: new Uint8ClampedArray(Array.from({ length: width * height }, (_, i) => at(i)).flat()),
});

/** Every pixel is checked in a browser by e2e/packer.spec.ts; here, the file around them. */
it("writes a lossless WebP file with its size and whether it has transparency", () => {
  const header = (picture: RgbaImage) => {
    const file = encodeWebp(picture);
    const view = new DataView(file.buffer);
    const text = (from: number) => String.fromCharCode(...file.subarray(from, from + 4));
    expect([text(0), text(8), text(12)]).toEqual(["RIFF", "WEBP", "VP8L"]);
    expect(view.getUint32(4, true)).toBe(file.length - 8);
    expect(file.length % 2).toBe(0);
    expect(file[20]).toBe(0x2f);
    const bits = view.getUint32(21, true);
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1, (bits >>> 28) & 1];
  };
  expect(header(image(1, 1, () => [1, 2, 3, 255]))).toEqual([1, 1, 0]);
  expect(header(image(33, 70, (i) => [i % 7, 0, 0, i % 2 ? 255 : 5]))).toEqual([33, 70, 1]);
  expect(header(image(40, 30, (i) => [i, i >> 3, i >> 5, 255]))).toEqual([40, 30, 0]); // many colours
});

it("makes flat pictures small, and refuses what the format can't hold", () => {
  expect(encodeWebp(image(200, 200, () => [9, 9, 9, 9])).length).toBeLessThan(60);
  const wide = { width: 16384, height: 1, data: new Uint8ClampedArray(16384 * 4) };
  expect(() => encodeWebp(wide)).toThrow("16383");
});
