import { HistoryManager } from "@gs2d/core";
import { describe, expect, it } from "vite-plus/test";
import { SetTagsCommand } from "../src/model/commands";
import { Sprite, type SpriteTag } from "../src/model/Sprite";
import { newTag, tagAt, tagFrames, tagRows } from "../src/model/tags";

const tag = (name: string, from: number, to: number, direction = 0): SpriteTag => ({
  name,
  from,
  to,
  direction,
  repeat: 0,
  color: [0, 0, 0],
});

describe("tags", () => {
  it("a new one covers the current frame up to the next tag", () => {
    const range = (tags: SpriteTag[], frame: number) => {
      const { from, to } = newTag(tags, frame, 8);
      return [from, to];
    };
    expect(range([], 2)).toEqual([2, 7]);
    expect(range([tag("a", 0, 1), tag("b", 5, 6)], 2)).toEqual([2, 4]);
    expect(range([tag("a", 0, 3)], 2)).toEqual([2, 2]); // inside another
  });

  it("the smallest tag around a frame is the one being worked on", () => {
    const tags = [tag("all", 0, 9), tag("walk", 2, 4)];
    expect(tagAt(tags, 3)?.name).toBe("walk");
    expect(tagAt(tags, 5)?.name).toBe("all");
    expect(tagAt([tags[1]], 5)).toBeNull();
  });

  it("plays in its direction, the ends once per round", () => {
    const frames = [0, 1, 2, 3].map((d) => tagFrames(tag("t", 1, 4, d)).join(""));
    expect(frames).toEqual(["1234", "4321", "123432", "432123"]);
    expect(tagFrames(tag("one", 2, 2, 2))).toEqual([2]);
  });

  it("puts tags that overlap in rows of their own", () => {
    const tags = [tag("a", 0, 2), tag("b", 3, 5), tag("c", 1, 4), tag("d", 5, 6)];
    expect(tagRows(tags)).toEqual([0, 0, 1, 1]);
  });

  it("edits are undone and redone", () => {
    const sprite = Sprite.create(2, 2);
    const history = new HistoryManager();
    history.execute(new SetTagsCommand(sprite, [tag("a", 0, 0)], "Add tag"));
    history.execute(new SetTagsCommand(sprite, [], "Delete tag"));
    history.undo();
    expect(sprite.tags).toEqual([tag("a", 0, 0)]);
    history.undo();
    expect(sprite.tags).toEqual([]);
    history.redo();
    expect(sprite.tags).toHaveLength(1);
  });
});
