import { describe, expect, it } from "vite-plus/test";
import { exactPixels, followFrames, speedFor, type FrameIds, type Kept } from "../src/keep";

const tag = (name: string, from: number, to: number) =>
  ({ name, from, to }) as Kept["tags"][number];
const kept: Kept = {
  frames: [100, 200, 300, 400].map((duration, source) => ({ source, duration })),
  tags: [tag("walk", 0, 1), tag("die", 2, 3)],
};
/** Two layers, so each frame has two pictures. */
const ids = (...frames: number[]): FrameIds => frames.map((f) => [f, f + 100]);
const before = ids(1, 2, 3, 4);
const follow = (...after: number[]) => {
  const { frames, tags } = followFrames(kept, before, ids(...after));
  return {
    times: frames.map((f) => f.duration),
    sources: frames.map((f) => f.source),
    tags: tags.map((t) => [t.name, t.from, t.to]),
  };
};

describe("what Piskel can't hold follows the frames", () => {
  it("when one is added, removed or moved", () => {
    expect(follow(1, 9, 2, 3, 4)).toEqual({
      times: [100, 100, 200, 300, 400],
      sources: [0, null, 1, 2, 3],
      tags: [
        ["walk", 0, 2],
        ["die", 3, 4],
      ],
    });
    expect(follow(1, 3, 4)).toEqual({
      times: [100, 300, 400],
      sources: [0, 2, 3],
      tags: [
        ["walk", 0, 0],
        ["die", 1, 2],
      ],
    });
    expect(follow(4, 1, 2, 3)).toMatchObject({
      times: [400, 100, 200, 300],
      tags: [
        ["walk", 0, 1],
        ["die", 2, 3],
      ],
    });
  });

  it("drops a tag with its last frame", () => {
    expect(follow(1, 2).tags).toEqual([["walk", 0, 1]]);
  });

  it("when a layer goes, or every picture is new", () => {
    const oneLayer = [[101], [102], [103], [104]];
    expect(followFrames(kept, before, oneLayer).tags).toEqual(kept.tags);
    expect(follow(21, 22, 23, 24).times).toEqual([100, 200, 300, 400]); // resized
    expect(follow(21, 22)).toMatchObject({ times: [100, 200], tags: [["walk", 0, 1]] });
  });
});

it("puts back half-transparent colours that were only rounded", () => {
  const was = Uint32Array.of(0x10ff0000, 0xff0000ff, 0x80204060);
  const now = Uint32Array.of(0x10f80000, 0xff0000fe, 0x80604020);
  expect([...exactPixels(now, was)]).toEqual([0x10ff0000, 0xff0000fe, 0x80604020]);
  expect(exactPixels(now, undefined)).toBe(now);
});

it("plays at the speed nearest to the frames' times that Piskel has", () => {
  expect([speedFor([100, 100]), speedFor([10]), speedFor([5000])]).toEqual([10, 24, 1]);
});
