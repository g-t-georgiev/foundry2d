import { describe, expect, it } from "vite-plus/test";
import { STEMS, stemsOf, STRETCH } from "../src/analysis/stems";

/** Gives each stem a share of what it hears. */
const shares = [0.1, 0.2, 0.3, 0.4];
const model = (stretch: Float32Array) => {
  const out = new Float32Array(STEMS.length * stretch.length);
  shares.forEach((share, s) =>
    stretch.forEach((v, i) => (out[s * stretch.length + i] = v * share))
  );
  return Promise.resolve(out);
};
const wave = (length: number, step: number) =>
  Float32Array.from({ length }, (_, i) => Math.sin(i * step));

describe("a model run over a whole recording", () => {
  it.each([1000, STRETCH, STRETCH + 1, Math.floor(STRETCH * 2.3)])(
    "fades its stretches into each other: %i samples",
    async (length) => {
      const ears: [Float32Array, Float32Array] = [wave(length, 0.01), wave(length, 0.017)];
      const heard: number[] = [];
      const stems = await stemsOf(ears, model, (part) => heard.push(part));
      expect(heard.at(-1)).toBe(1);
      const step = Math.max(1, Math.floor(length / 5000));
      let furthest = 0;
      stems.forEach((stem, s) =>
        stem.forEach((ear, e) => {
          expect(ear).toHaveLength(length);
          for (let i = 0; i < length; i += step)
            furthest = Math.max(furthest, Math.abs(ear[i] - ears[e][i] * shares[s]));
        })
      );
      expect(furthest).toBeLessThan(1e-6);
    }
  );

  it("refuses a model that gives something else", async () => {
    const ears: [Float32Array, Float32Array] = [wave(10, 1), wave(10, 1)];
    await expect(stemsOf(ears, (s) => Promise.resolve(s))).rejects.toThrow("something else");
  });
});
