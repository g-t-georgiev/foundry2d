import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { checkGame } from "../src";

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const sheet = {
  version: 1,
  kind: "spritesheet",
  id: "actors",
  name: "Actors",
  image: "actors.png",
  width: 32,
  height: 16,
  frames: {
    "nibble.move.left/0": { x: 0, y: 0, w: 16, h: 16 },
    "nibble.move.left/1": { x: 16, y: 0, w: 16, h: 16 },
  },
};

/** The pilot's gs2d.json and a few of its files, by path. */
const game = (extra: Record<string, unknown> = {}) =>
  new Map<string, string>([
    ["gs2d.json", fixture("gs2d.json")],
    ["public/assets/sprites/actors.sheet.json", JSON.stringify(sheet)],
    ["public/assets/sprites/actors.png", ""],
    ["src/audio/sounds/waka-wa.sound.json", fixture("waka-wa.sound.json")],
    ["src/audio/sounds/notes.txt.json", "not checked: not a sound file name"],
    ...Object.entries(extra).map(
      ([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)] as [string, string]
    ),
  ]);

describe("checking a game against its gs2d.json", () => {
  it("finds each kind where the manifest puts it and checks it", () => {
    const report = checkGame(game());
    expect(report.game).toBe("Nombit");
    expect(report.found).toEqual({
      spritesheet: ["public/assets/sprites/actors.sheet.json"],
      animation: [],
      level: [],
      sound: ["src/audio/sounds/waka-wa.sound.json"],
    });
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([
      "4 of the 5 required clips are in no sheet, animation or drawing (the game draws its own): nibble.death, enemy.frightened, fruit.Cherry, life.",
      "No level files where gs2d.json puts them.",
    ]);
  });

  it("takes a skin without a kind of file, as the game's own stays", () => {
    const own = { ...(JSON.parse(fixture("gs2d.json")) as object), requires: undefined };
    const only = (skin?: unknown) =>
      checkGame(new Map([["gs2d.json", JSON.stringify({ ...own, skin })]]));
    const none = ["spritesheet", "level", "sound"].map(
      (kind) => `No ${kind} files where gs2d.json puts them.`
    );
    expect(only().warnings).toEqual(none);
    expect(only(false).warnings).toEqual(none);
    expect(only(true)).toMatchObject({ errors: [], warnings: [] });
    expect(only("moss").errors).toEqual(["gs2d.json: skin must be true or false."]);
    // What a skin does have is checked as ever.
    const broken = game({
      "gs2d.json": { ...own, skin: true },
      "src/audio/sounds/odd.sound.json": "{ nope",
    });
    expect(checkGame(broken).errors).toHaveLength(1);
  });

  it("tells clips that are drawn but not packed from those that are nowhere", () => {
    const manifest = JSON.stringify({ ...JSON.parse(fixture("gs2d.json")), workFiles: "art" });
    const { warnings, errors } = checkGame(
      game({ "gs2d.json": manifest }),
      new Map([
        ["art/hero.aseprite", { sprites: ["nibble.move.left/0", "nibble.death/0", "life/0"] }],
        ["art/half.aseprite", { error: "It is only partly saved." }],
        ["old/ghost.aseprite", { sprites: ["enemy.frightened/0"] }], // not the game's work files
      ])
    );
    expect(errors).toEqual(["art/half.aseprite: It is only partly saved."]);
    expect(warnings.slice(0, 2)).toEqual([
      "2 of the 5 required clips are drawn but not packed yet: nibble.death (art/hero.aseprite), life (art/hero.aseprite).",
      "2 of the 5 required clips are in no sheet, animation or drawing (the game draws its own): enemy.frightened, fruit.Cherry.",
    ]);
  });

  it("looks for every resolution of a sheet the game asks for", () => {
    const manifest = JSON.parse(fixture("gs2d.json")) as { contracts: object };
    const contracts = { ...manifest.contracts, spritesheet: { version: 1, scales: [2, 1] } };
    const asks = { "gs2d.json": { ...manifest, contracts } };
    const dir = "public/assets/sprites";
    const missing = `${dir}/actors.sheet.json: the game asks for it at 2×, but ${dir}/actors@2x.sheet.json isn't there.`;
    expect(checkGame(game(asks)).warnings).toContain(missing);
    const twice = (scale?: number) =>
      checkGame(
        game({
          ...asks,
          [`${dir}/actors@2x.sheet.json`]: { ...sheet, image: "actors@2x.png", scale },
          [`${dir}/actors@2x.png`]: "",
        })
      );
    expect(twice(2).errors).toEqual([]);
    expect(twice(2).warnings).not.toContain(missing);
    expect(twice().errors).toEqual([
      `${dir}/actors@2x.sheet.json: its name says 2×, but its scale is 1.`,
    ]);
  });

  it("names every problem with its file", () => {
    const report = checkGame(
      game({
        "public/assets/sprites/broken.sheet.json": { ...sheet, id: "broken", image: "gone.png" },
        "public/assets/sprites/bad.animation.json": {
          version: 1,
          kind: "animation",
          id: "bad",
          name: "Bad",
          sheet: "actors",
          clips: { walk: { frames: [{ sprite: "nope", ms: 100 }] } },
        },
        "public/assets/levels/maze-1.level.json": {
          version: 1,
          kind: "level",
          id: "1",
          name: "1",
          tileSize: 8,
          columns: 1,
          rows: 1,
          grids: { collision: { values: { wall: 1 }, cells: [0] } },
        },
        "src/audio/sounds/odd.sound.json": "{ nope",
      })
    );
    expect(report.errors).toEqual([
      expect.stringMatching(/^src\/audio\/sounds\/odd\.sound\.json isn't valid JSON/),
      "public/assets/sprites/broken.sheet.json: its image public/assets/sprites/gone.png is missing.",
      'public/assets/sprites/bad.animation.json: clips["walk"].frames[0].sprite "nope" isn\'t on the sheet.',
      'public/assets/levels/maze-1.level.json: The "collision" grid needs the values: gate, enemy_house, tunnel, no_up.',
      'public/assets/levels/maze-1.level.json: Nombit needs a "collectibles" grid.',
    ]);
  });

  it("stops at a missing or broken gs2d.json", () => {
    expect(checkGame(new Map()).errors).toEqual(["There is no gs2d.json at the game's root."]);
    expect(checkGame(new Map([["gs2d.json", '{"version":2}']])).errors[0]).toBe(
      "gs2d.json: version must be 1."
    );
  });
});
