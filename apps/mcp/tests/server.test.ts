import { Buffer } from "node:buffer";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodePng, encodePng } from "@gs2d/atlas";
import { levelsFromLdtk } from "@gs2d/contracts";
import {
  ldtkEntityDef,
  ldtkLayerDef,
  ldtkLayerInstance,
  ldtkProject,
  ldtkText,
} from "../../../packages/contracts/src/ldtkStarter";
import type { Project } from "../src/ldtkFile";
import { readAseprite, writeAseprite } from "@gs2d/formats";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { newDrawing } from "../src/drawings";
import { Folder } from "../src/folder";
import { readPiskel } from "../src/piskel";
import { createServer, GROUPS, type ServerOptions } from "../src/server";

let dir = "";
let client: Client;

async function connect(options: Partial<ServerOptions> = {}) {
  const server = createServer({
    folder: new Folder(dir),
    groups: GROUPS,
    readOnly: false,
    scripts: false,
    ...options,
  });
  client = new Client({ name: "test", version: "1.0.0" });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(there), client.connect(here)]);
}

async function call(name: string, args: Record<string, unknown> = {}) {
  const { content, isError } = await client.callTool({ name, arguments: args });
  const text = content.map((c) => (c.type === "text" ? c.text : "")).join("");
  const image = content.find((c) => c.type === "image");
  return { text, isError: Boolean(isError), image };
}
const file = (path: string) => join(dir, path);

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "gs2d-mcp-"));
  await connect();
});
afterEach(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A project with a layer of values, one of entities with tags, and one level. */
function project() {
  let id = 0;
  const newId = () => `00000000-0000-4000-8000-${String(id++).padStart(12, "0")}`;
  const walls = ldtkLayerDef({
    uid: 1,
    name: "walls",
    type: "IntGrid",
    cell: 8,
    values: [
      { value: 1, name: "wall", color: "#2121ff" },
      { value: 2, name: "gate", color: "#ffb8ff" },
    ],
  });
  const things = ldtkLayerDef({ uid: 2, name: "things", type: "Entities", cell: 8, offsetX: 4 });
  const field = (uid: number, identifier: string, __type: string, more = {}) => ({
    identifier,
    uid,
    __type,
    canBeNull: false,
    arrayMinLength: null,
    arrayMaxLength: null,
    min: null,
    max: null,
    defaultOverride: null,
    symmetricalRef: false,
    ...more,
  });
  const defs = {
    layers: [things, walls],
    entities: [
      ldtkEntityDef({ uid: 3, name: "Dot", color: "#ffffff", width: 2, height: 2 }),
      ldtkEntityDef({
        uid: 4,
        name: "Door",
        color: "#ff0000",
        width: 16,
        height: 16,
        max: 2,
        fieldDefs: [
          field(5, "dir", "LocalEnum.Dir"),
          field(6, "speed", "Float", { min: 0, max: 2, defaultOverride: { params: [1] } }),
          field(7, "to", "EntityRef", { canBeNull: true }),
          field(8, "tint", "Color", { canBeNull: true }),
        ],
      }),
    ],
    enums: [{ identifier: "Dir", uid: 9, values: [{ id: "LEFT" }, { id: "RIGHT" }] }],
    levelFields: [],
  };
  return ldtkProject({
    newId,
    cell: 8,
    width: 32,
    height: 24,
    background: "#000000",
    defs,
    level: {
      identifier: "one",
      iid: newId(),
      uid: 10,
      fieldInstances: [],
      layerInstances: [things, walls].map((def) =>
        ldtkLayerInstance({ def, levelUid: 10, columns: 4, rows: 3, newId })
      ),
    },
  });
}

describe("the folder", () => {
  it("is never left", async () => {
    mkdirSync(file(".git"));
    writeFileSync(file(".git/a.png"), "");
    for (const path of [
      "../a.png",
      "C:/a.png",
      "/a.png",
      ".git/a.png",
      "x/../../a.png",
      ".",
      "a.png:b.png",
    ]) {
      const { isError, text } = await call("drawing_read", { path });
      expect([path, isError]).toEqual([path, true]);
      expect(text).toMatch(/isn't inside|leaves alone/);
    }
  });

  it("isn't left through a link", async () => {
    const outside = mkdtempSync(join(tmpdir(), "gs2d-out-"));
    try {
      symlinkSync(outside, file("art"), "junction");
      const { text } = await call("drawing_create", { path: "art/a.png", width: 4, height: 4 });
      expect(text).toContain("leads out");
    } finally {
      rmSync(outside, { recursive: true });
    }
  });

  it("offers only the tools asked for", async () => {
    await client.close();
    await connect({ readOnly: true, scripts: true });
    const names = async () => (await client.listTools()).tools.map((t) => t.name);
    expect(await names()).toEqual([
      "game_files",
      "game_check",
      "level_read",
      "level_picture",
      "drawing_read",
      "drawing_picture",
      "studio_state",
      "studio_look",
      "studio_drawing",
      "studio_sheet",
    ]);
    await client.close();
    await connect({ groups: ["levels"] });
    expect(await names()).toEqual(["level_read", "level_picture", "level_edit"]);
  });
});

describe("levels", () => {
  const path = "maze.ldtk";
  const edit = (...changes: object[]) => call("level_edit", { path, changes });
  const saved = () => JSON.parse(readFileSync(file(path), "utf8")) as Project;
  const level = (i = 0) => levelsFromLdtk(saved()).levels[i];

  beforeEach(() => writeFileSync(file(path), ldtkText(project())));

  it("are read as text and as a picture", async () => {
    const about = (await call("level_read", { path })).text;
    expect(about).toContain("walls (IntGrid, cells of 8 px); 1 wall; 2 gate");
    expect(about).toContain("dir: LocalEnum.Dir (LEFT | RIGHT)");
    await edit({
      do: "fill_cells",
      level: "one",
      layer: "walls",
      x: 0,
      y: 0,
      width: 4,
      height: 1,
      value: "wall",
    });
    expect((await call("level_read", { path, level: "one" })).text).toContain("1111\n....\n....");
    const { image } = await call("level_picture", { path, level: "one", scale: 1 });
    const { width, height, data } = await decodePng(
      new Uint8Array(Buffer.from((image as { data: string }).data, "base64"))
    );
    expect([width, height, ...data.slice(0, 4)]).toEqual([32, 24, 0x21, 0x21, 0xff, 255]);
  });

  it("change where asked and nowhere else", async () => {
    const before = readFileSync(file(path), "utf8").split("\n");
    await edit({
      do: "paint_cells",
      level: "one",
      layer: "walls",
      x: 1,
      y: 1,
      rows: ["# G"],
      legend: { "#": "wall", G: 2 },
    });
    expect(level().grids.walls.cells).toEqual([0, 0, 0, 0, 0, 1, 0, 2, 0, 0, 0, 0]);
    const after = readFileSync(file(path), "utf8").split("\n");
    expect(after).toHaveLength(before.length);
    expect(after.filter((l, i) => l !== before[i])).toHaveLength(2);
  });

  it("take entities with their fields, as LDtk stores them", async () => {
    const { text } = await edit({
      do: "add_entity",
      level: "one",
      entity: "Door",
      cell: { x: 1, y: 1 },
      fields: { dir: "LEFT", tint: "#00ff80" },
    });
    const [, id] = /Door (\S+) to/.exec(text)!;
    const second = await edit({
      do: "add_entity",
      level: "one",
      entity: "Door",
      x: 20,
      y: 12,
      fields: { dir: "RIGHT", to: id },
    });
    expect(second.isError).toBe(false);
    const raw = saved();
    const [door, other] = raw.levels[0].layerInstances![0].entityInstances;
    expect(door).toMatchObject({ px: [12, 12], __grid: [1, 1], __worldX: 12, __worldY: 12 });
    expect(door.fieldInstances.map((f) => [f.__value, f.realEditorValues])).toEqual([
      ["LEFT", [{ id: "V_String", params: ["LEFT"] }]],
      [1, []],
      [null, []],
      ["#00FF80", [{ id: "V_Int", params: [0x00ff80] }]],
    ]);
    expect(other.fieldInstances[2].__value).toMatchObject({ entityIid: id });

    expect(
      (
        await edit({
          do: "add_entity",
          level: "one",
          entity: "Door",
          x: 1,
          y: 1,
          fields: { dir: "LEFT" },
        })
      ).text
    ).toContain("at most 2");
    expect((await edit({ do: "remove_entity", id })).text).toContain("points to it");
    await edit(
      { do: "set_fields", id: other.iid, fields: { to: null, speed: 1.5 } },
      { do: "remove_entity", id }
    );
    expect(level().entities).toMatchObject([
      { id: other.iid, x: 24, fields: { to: null, speed: 1.5 } },
    ]);
  });

  it("make all changes or none", async () => {
    const before = readFileSync(file(path), "utf8");
    const wrong: [object, string][] = [
      [{ do: "add_entity", level: "one", entity: "Door", x: 1, y: 1 }, 'field "dir"'],
      [{ do: "add_entity", level: "one", entity: "Dot", x: 99, y: 1 }, "outside the level"],
      [{ do: "add_entity", level: "one", entity: "Cat", x: 1, y: 1 }, "there are: Dot, Door"],
      [
        {
          do: "fill_cells",
          level: "one",
          layer: "walls",
          x: 3,
          y: 0,
          width: 2,
          height: 1,
          value: 1,
        },
        "Cell 4,0",
      ],
      [
        {
          do: "fill_cells",
          level: "one",
          layer: "walls",
          x: 0,
          y: 0,
          width: 1,
          height: 1,
          value: "lava",
        },
        "it has: wall, gate",
      ],
      [{ do: "copy_level", level: "one", name: "one" }, "already"],
      [{ do: "remove_level", level: "one" }, "has to stay"],
    ];
    const good = { do: "add_entity", level: "one", entity: "Dot", x: 1, y: 1 };
    for (const [change, message] of wrong) {
      const { isError, text } = await edit(good, change);
      expect(isError).toBe(true);
      expect(text).toContain(message);
      expect(text).toContain("Nothing was changed");
    }
    expect(readFileSync(file(path), "utf8")).toBe(before);
  });

  it("are copied with ids of their own", async () => {
    await edit({
      do: "add_entity",
      level: "one",
      entity: "Door",
      x: 9,
      y: 9,
      fields: { dir: "LEFT" },
    });
    await edit({ do: "copy_level", level: "one", name: "two" });
    const raw = saved();
    const [one, two] = raw.levels;
    expect(two).toMatchObject({ identifier: "two", uid: 1000, worldX: 40 });
    expect(two.layerInstances![0].levelId).toBe(1000);
    expect(raw.nextUid).toBe(1001);
    expect(two.layerInstances![0].entityInstances[0].iid).not.toBe(
      one.layerInstances![0].entityInstances[0].iid
    );
    expect(level(1).entities).toHaveLength(1);
  });
});

describe("drawings", () => {
  const paint = { do: "paint", rows: ["ab", ".a"], colors: { a: "#ff0000", b: "#00ff0080" } };

  it("are the same in every format", async () => {
    for (const path of ["a.aseprite", "art/a.piskel", "a.png"]) {
      const made = await call("drawing_create", { path, width: 2, height: 2, changes: [paint] });
      expect([path, made.isError]).toEqual([path, false]);
      const { text } = await call("drawing_read", { path, pixels: {} });
      expect(text).toContain('colors: {"a":"#ff0000","b":"#00ff0080"}\nab\n.a');
    }
    expect((await call("drawing_create", { path: "a.png", width: 2, height: 2 })).text).toContain(
      "there already"
    );
  });

  it("keep tags on their frames", async () => {
    const path = "a.aseprite";
    await call("drawing_create", {
      path,
      width: 2,
      height: 2,
      changes: [
        paint,
        { do: "add_frame", after: 1 },
        { do: "tag", name: "walk", from: 1, to: 1 },
        { do: "tag", name: "run", from: 2, to: 2 },
        { do: "add_frame", after: 1 },
        { do: "rect", frame: 2, x: 0, y: 0, width: 9, height: 9, color: "#0000ff" },
        { do: "duration", frame: 2, ms: 50 },
      ],
    });
    const { frames, tags } = await readAseprite(new Uint8Array(readFileSync(file(path))));
    expect(frames.map((f) => [f.duration, f.data[2]])).toEqual([
      [100, 0],
      [50, 255],
      [100, 0],
    ]);
    expect(tags.map((t) => [t.name, t.from, t.to])).toEqual([
      ["walk", 0, 1],
      ["run", 2, 2],
    ]);
    await call("drawing_edit", { path, changes: [{ do: "remove_frame", frame: 3 }] });
    const after = await readAseprite(new Uint8Array(readFileSync(file(path))));
    expect(after.tags.map((t) => t.name)).toEqual(["walk"]);
    const { image, text } = await call("drawing_picture", { path });
    expect(image).toBeDefined();
    expect(text).toContain("frames 1, 2");
  });

  it("say what another format can't hold", async () => {
    await call("drawing_create", {
      path: "a.aseprite",
      width: 2,
      height: 2,
      changes: [paint, { do: "add_frame", after: 1 }, { do: "tag", name: "walk", from: 1, to: 2 }],
    });
    const saved = await call("drawing_save_as", { path: "a.aseprite", to: "a.piskel" });
    expect(saved.text).toBe("Wrote a.piskel. Not kept: Piskel has no tags.");
    const { drawing, file: piskel } = await readPiskel(readFileSync(file("a.piskel"), "utf8"));
    expect([drawing.frames.length, piskel.piskel.fps]).toEqual([2, 10]);
    expect((await call("drawing_save_as", { path: "a.aseprite", to: "a.png" })).text).toContain(
      "say which"
    );
    expect(
      (await call("drawing_save_as", { path: "a.aseprite", to: "a.png", frame: 2 })).isError
    ).toBe(false);
    const refused = await call("drawing_edit", {
      path: "a.png",
      changes: [{ do: "add_layer", name: "x" }],
    });
    expect(refused.text).toContain("A PNG has no layers");
  });

  it("refuse what isn't there or may not be touched", async () => {
    const drawing = newDrawing(2, 2);
    drawing.layers[0].locked = true;
    writeFileSync(file("a.aseprite"), await writeAseprite(drawing));
    writeFileSync(file("b.png"), "no image");
    const edit = async (change: object) =>
      (await call("drawing_edit", { path: "a.aseprite", changes: [change] })).text;
    expect(await edit(paint)).toContain("locked");
    expect(await edit({ do: "add_frame", after: 5 })).toContain("no frame 5");
    expect(await edit({ do: "layer", layer: "x" })).toContain('no layer "x"');
    expect((await call("drawing_read", { path: "b.png" })).text).toBe("Not a PNG image.");
    expect((await call("drawing_read", { path: "c.png" })).text).toContain("no file");
  });
});

it("doesn't write over what changed in the meantime", async () => {
  const folder = new Folder(dir);
  const image = { width: 1, height: 1, data: new Uint8ClampedArray(4) };
  writeFileSync(file("a.png"), await encodePng(image));
  const was = await folder.read("a.png", [".png"]);
  writeFileSync(file("a.png"), "someone else's");
  await expect(folder.write("a.png", [".png"], "mine", was)).rejects.toThrow("in the meantime");
  expect(readFileSync(file("a.png"), "utf8")).toBe("someone else's");
});
