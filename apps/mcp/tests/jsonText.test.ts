import { describe, expect, it } from "vite-plus/test";
import { patchJson } from "../src/jsonText";

/** Lines broken the way LDtk breaks them: short things together. */
const TEXT = `{
	"name": "a\\"b", "list": [1,2,
		3,4],
	"items": [
		{ "iid": "x", "at": [1, 2] },
		{ "iid": "y", "at": [3, 4] }
	],
	"none": []
}
`;

interface Sample {
  list: number[];
  items: { iid: string; at?: number[] }[];
  none: object[];
  more?: object;
}

const changed = (change: (json: Sample) => void, text = TEXT) => {
  const json = JSON.parse(text) as Sample;
  change(json);
  const out = patchJson(text, json);
  expect(JSON.parse(out)).toEqual(json);
  return out;
};

describe("patchJson", () => {
  it("leaves what didn't change", () => {
    expect(changed(() => {})).toBe(TEXT);
    expect(changed((j) => (j.list[2] = 9))).toBe(TEXT.replace("3,4]", "9,4]"));
    expect(changed((j) => (j.items[1].at![0] = 7))).toBe(TEXT.replace("[3, 4]", "[7, 4]"));
  });

  it("takes items out and in", () => {
    expect(changed((j) => j.items.shift())).toBe(
      TEXT.replace('{ "iid": "x", "at": [1, 2] },\n\t\t', "")
    );
    const more = changed((j) => j.items.splice(1, 0, { iid: "z", at: [] }));
    expect(more).toContain(
      '"at": [1, 2] },\n\t\t{\n\t\t\t"iid": "z",\n\t\t\t"at": []\n\t\t},\n\t\t{ "iid": "y"'
    );
    changed((j) => (j.items = []));
    changed((j) => j.none.push({ iid: "q" }));
    changed((j) => (j.more = { a: null }));
  });

  it("keeps a minified file on one line", () => {
    const text = JSON.stringify(JSON.parse(TEXT));
    expect(changed((j) => j.items.push({ iid: "z" }), text)).not.toContain("\n");
  });
});
