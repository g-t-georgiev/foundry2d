import { describe, it, expect, vi } from "vite-plus/test";
import { MemoryStorage } from "@gs2d/core";
import type { FileHandleLike } from "../src/project/files";
import { ProjectSession } from "../src/project/ProjectSession";
import { ProjectFiles, type StartScreenData } from "../src/project/ProjectFiles";
import { readRecoveryKey } from "../src/project/recoveryKeys";

class FormatError extends Error {}

interface Doc {
  name: string;
  cells: number[];
}

/** A ProjectFiles over in-memory storage, with a fake start screen and prompts. */
function setup(options: { confirm?: boolean; storage?: MemoryStorage } = {}) {
  const storage = options.storage ?? new MemoryStorage();
  let open: Doc = { name: "maze", cells: [1] };
  const messages: string[] = [];
  const prompts: string[] = [];
  const screens: StartScreenData[] = [];
  const deleted: string[] = [];
  let shown = false;
  const session = new ProjectSession({
    app: "test",
    storage,
    titleSuffix: "Test",
    fileType: { description: "Test", mimeType: "application/json", extensions: [".test.json"] },
    serialize: () => structuredClone(open),
    getName: () => open.name,
    onChange: () => {},
    recoveryDelay: 10,
  });
  const files = new ProjectFiles<Doc>({
    session,
    startScreen: {
      show: (data) => {
        screens.push(data);
        shown = true;
      },
      close: () => (shown = false),
    },
    noun: { one: "doc", title: "Docs" },
    parse: ({ json, name }) => {
      const doc = json as Partial<Doc>;
      if (!Array.isArray(doc.cells)) throw new FormatError("Not a doc.");
      return { name: doc.name ?? name, cells: doc.cells };
    },
    load: (doc) => {
      open = doc;
    },
    templates: () => [{ id: "small", label: "Small" }],
    createFromTemplate: (id) =>
      id === "small" ? { project: { name: "new", cells: [] }, message: "New small doc" } : null,
    isUserFacingError: (error) => error instanceof FormatError,
    notify: (message) => messages.push(message),
    confirm: (message) => {
      prompts.push(message);
      return options.confirm ?? true;
    },
    afterDelete: (id) => {
      deleted.push(id);
      return Promise.resolve();
    },
  });
  return {
    storage,
    session,
    files,
    messages,
    prompts,
    screens,
    deleted,
    current: () => open,
    startScreenShown: () => shown,
    edit: (cells: number[]) => {
      open = { ...open, cells };
      session.markDirty();
    },
  };
}

describe("ProjectFiles", () => {
  it("creates from a template, asking first only when there are unsaved changes", () => {
    const t = setup({ confirm: false });
    t.files.newFromTemplate("small");
    expect(t.current().name).toBe("new");
    expect(t.prompts).toHaveLength(0);
    expect(t.messages.at(-1)).toBe("New small doc");

    t.edit([9]);
    t.files.newFromTemplate("small");
    expect(t.prompts.at(-1)).toMatch(/Start a new doc\? Unsaved changes will be lost/);
    expect(t.current().cells).toEqual([9]); // declined: nothing replaced
  });

  it("saves to the library, lists it on the start screen and reopens it", async () => {
    const t = setup();
    t.edit([1, 2, 3]);
    await t.files.save();
    expect(t.messages.at(-1)).toBe("Saved in the studio");

    await t.files.showBrowser();
    const screen = t.screens.at(-1)!;
    expect(screen).toMatchObject({ title: "Docs", templates: [{ id: "small" }] });
    expect(screen.library.map((p) => p.name)).toEqual(["maze"]);
    expect(screen.currentId).toBe(screen.library[0].id);
    expect(screen.warning).toMatch(/Docs saved here are lost on reload/);

    t.files.newFromTemplate("small");
    await t.files.openLibrary(screen.library[0].id);
    expect(t.current()).toEqual({ name: "maze", cells: [1, 2, 3] });
    expect(t.messages.at(-1)).toBe("Opened maze");
  });

  it("reports unreadable projects with the format error's message", async () => {
    const t = setup();
    await t.storage.projects.put({
      id: "broken",
      app: "test",
      name: "broken",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      data: { nope: 1 },
    });
    await t.files.openLibrary("broken");
    expect(t.messages.at(-1)).toBe("Not a doc.");
    await t.files.openLibrary("missing");
    expect(t.messages.at(-1)).toBe("That doc is no longer in the studio.");
  });

  it("deletes from the library after confirming, then refreshes the start screen", async () => {
    const t = setup();
    await t.files.save();
    const [meta] = await t.session.listLibrary();
    await t.files.deleteLibrary(meta.id);
    expect(t.prompts.at(-1)).toMatch(/Delete "maze" from the studio\?/);
    expect(t.deleted).toEqual([meta.id]);
    expect(await t.session.listLibrary()).toHaveLength(0);
    expect(t.screens.at(-1)?.library).toEqual([]);
  });

  it("restores unsaved work at startup, and never opens the start screen by itself", async () => {
    const t = setup();
    t.edit([4, 5]);
    await t.session.flushRecovery();

    // A fresh app instance on the same storage, as after a reload.
    const restored = setup({ storage: t.storage });
    await restored.files.startup();
    expect(restored.current().cells).toEqual([4, 5]);
    expect(restored.messages.at(-1)).toBe("Restored unsaved work from the last session");

    const fresh = setup();
    await fresh.files.save();
    await fresh.session.clearRecovery();
    await fresh.files.startup();
    // Saved work is on the studio's hub and in Open (Ctrl+O), not in the way (item 45).
    expect(fresh.screens).toHaveLength(0);
  });
});

describe("what the address asks for", () => {
  it("reads ?project, ?recent and ?new", async () => {
    const { readEntry } = await import("../src/project/ProjectFiles");
    expect(readEntry("?project=abc")).toEqual({ kind: "project", id: "abc" });
    expect(readEntry("?x=1&recent=r%201")).toEqual({ kind: "recent", id: "r 1" });
    expect(readEntry("?new=small")).toEqual({ kind: "new", id: "small" });
    expect(readEntry("?project=")).toBeNull();
    expect(readEntry("")).toBeNull();
  });

  it("opens a library project or a template instead of the start screen", async () => {
    const t = setup();
    t.edit([1, 2]);
    await t.files.save();
    const [saved] = await t.session.listLibrary();
    await t.session.clearRecovery();

    const library = setup({ storage: t.storage });
    await library.files.startup({ kind: "project", id: saved.id });
    expect(library.current().cells).toEqual([1, 2]);
    expect(library.session.state.libraryId).toBe(saved.id);
    expect(library.screens).toHaveLength(0);

    const fresh = setup({ storage: t.storage });
    await fresh.files.startup({ kind: "new", id: "small" });
    expect(fresh.current().name).toBe("new");
    expect(fresh.screens).toHaveLength(0);
  });

  it("sets unsaved work aside for what the address asks for, and brings it back", async () => {
    const before = setup();
    before.edit([4, 5]);
    await before.session.flushRecovery();
    const { storage } = before;
    const aside = async () =>
      (await storage.recovery.listRecovery()).flatMap((k) => readRecoveryKey(k)?.aside ?? []);

    const t = setup({ storage });
    await t.files.startup({ kind: "new", id: "small" });
    expect(t.prompts).toEqual([]);
    expect(t.current().cells).toEqual([]);
    expect(t.messages.at(-1)).toMatch(/unsaved work is kept/);
    const [first] = await aside();

    // The new one has unsaved work too: the two change places.
    t.edit([7]);
    await t.session.flushRecovery();
    const back = setup({ storage });
    await back.files.startup({ kind: "aside", id: first });
    expect(back.current().cells).toEqual([4, 5]);
    expect(back.session.state.dirty).toBe(true);
    const [second, ...rest] = await aside();
    expect(rest).toEqual([]);

    // Saved, its place is free; the other is still there.
    await back.files.save();
    expect(await aside()).toEqual([second]);
    const other = setup({ storage });
    await other.files.startup({ kind: "aside", id: second });
    expect(other.current().cells).toEqual([7]);
    expect(await aside()).toEqual([]);
  });

  it("keeps the unsaved work when it can't be set aside, and asks first", async () => {
    const before = setup();
    before.edit([4, 5]);
    await before.session.flushRecovery();
    vi.spyOn(before.storage.recovery, "saveRecovery").mockRejectedValue(new Error("full"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const t = setup({ storage: before.storage, confirm: false });
    await t.files.startup({ kind: "new", id: "small" });
    expect(t.prompts).toHaveLength(1);
    expect(t.current().cells).toEqual([4, 5]);
    vi.restoreAllMocks();
  });

  it("says when work that was set aside is gone, and leaves the rest", async () => {
    const before = setup();
    before.edit([4, 5]);
    await before.session.flushRecovery();
    const t = setup({ storage: before.storage });
    await t.files.startup({ kind: "aside", id: "gone" });
    expect(t.messages[0]).toMatch(/no longer there/);
    expect(t.current().cells).toEqual([4, 5]);
  });
});

describe("a file another program changes too", () => {
  /** A file in memory, with its date. */
  function sharedFile(doc: Doc) {
    let text = JSON.stringify(doc);
    let lastModified = 1000;
    const write = (next: string) => {
      text = next;
      lastModified += 1000;
    };
    const handle: FileHandleLike = {
      kind: "file",
      name: "maze.test.json",
      getFile: () => Promise.resolve(new File([text], "maze.test.json", { lastModified })),
      createWritable: () =>
        Promise.resolve({
          write: async (data) => write(typeof data === "string" ? data : await data.text()),
          close: () => Promise.resolve(),
        }),
    };
    return { handle, write, read: () => JSON.parse(text) as Doc };
  }
  async function opened(options: { confirm?: boolean } = {}) {
    const file = sharedFile({ name: "maze", cells: [1] });
    const t = setup(options);
    await t.files.startup(null);
    await t.session.adoptFile("maze", file.handle);
    return { ...t, file };
  }

  it("is read again once it is written whole, and not after the tool's own save", async () => {
    const { files, file, current, edit, messages, session } = await opened();
    file.write('{"name":"maze","cells":[1,'); // half of it
    await files.takeFileChange();
    file.write(JSON.stringify({ name: "maze", cells: [1, 2] }));
    await files.takeFileChange();
    expect(current().cells).toEqual([1]);
    await files.takeFileChange();
    expect(current().cells).toEqual([1, 2]);
    expect(session.state.dirty).toBe(false);
    expect(messages.at(-1)).toMatch(/changed by another program: opened again/);

    edit([3]);
    await files.save();
    const { length } = messages;
    for (let i = 0; i < 3; i++) await files.takeFileChange();
    expect(messages).toHaveLength(length);
  });

  it("is read again when it changed just after it was read", async () => {
    const { files, file, current, session } = await opened();
    const read = await session.readHandle(file.handle);
    file.write(JSON.stringify({ name: "maze", cells: [1, 2] }));
    await session.adoptFile(read.name, file.handle, { stamp: read.stamp });
    await files.takeFileChange();
    await files.takeFileChange();
    expect(current().cells).toEqual([1, 2]);
  });

  it("never replaces unsaved work, and says so once", async () => {
    const { files, file, current, edit, messages } = await opened();
    edit([7]);
    file.write(JSON.stringify({ name: "maze", cells: [1, 2] }));
    for (let i = 0; i < 4; i++) await files.takeFileChange();
    expect(current().cells).toEqual([7]);
    expect(messages.filter((m) => /changed by another program/.test(m))).toHaveLength(1);
  });

  it("is saved over only when the user agrees", async () => {
    for (const confirm of [false, true]) {
      const { files, file, edit, prompts, session } = await opened({ confirm });
      edit([7]);
      file.write(JSON.stringify({ name: "maze", cells: [1, 2] }));
      await files.save();
      expect(prompts.at(-1)).toMatch(/maze\.test\.json was changed by another program/);
      expect(file.read().cells).toEqual(confirm ? [7] : [1, 2]);
      expect(session.state.dirty).toBe(!confirm);
    }
  });
});

describe("ProjectFiles library extras", () => {
  it("duplicates a library entry under a free name", async () => {
    const t = setup();
    await t.files.save();
    const [original] = await t.session.listLibrary();
    await t.files.duplicateLibrary(original.id);
    await t.files.duplicateLibrary(original.id);
    const names = (await t.session.listLibrary()).map((p) => p.name).sort();
    expect(names).toEqual(["maze", "maze copy", "maze copy 2"]);
    // Copies of a file's entry don't belong to that file.
    const record = (await t.storage.projects.get(original.id))!;
    await t.storage.projects.put({ ...record, file: { kind: "file" } });
    await t.files.duplicateLibrary(original.id);
    const linked = (await t.session.listLibrary()).filter((p) => p.file);
    expect(linked.map((p) => p.id)).toEqual([original.id]);
    expect(t.screens.at(-1)?.library).toHaveLength(4);
  });

  it("saves a copy in the browser and keeps working on the copy", async () => {
    const t = setup();
    await t.files.save();
    const [original] = await t.session.listLibrary();
    let renamed = "";
    const files = new ProjectFiles<Doc>({
      ...(t.files as unknown as { options: ConstructorParameters<typeof ProjectFiles<Doc>>[0] })
        .options,
      setName: (name) => (renamed = name),
      promptName: (_message, initial) => `${initial}!`,
    });
    await files.saveCopyInBrowser("maze");
    expect(renamed).toBe("maze copy!");
    const library = await t.session.listLibrary();
    expect(library).toHaveLength(2);
    expect(t.session.state.libraryId).not.toBe(original.id);
    expect(t.session.state.dirty).toBe(false);
  });
});

describe("stripFileExtension", () => {
  it("strips branded, legacy and plain JSON extensions", async () => {
    const { stripFileExtension } = await import("../src/project/files");
    const type = {
      description: "",
      mimeType: "application/vnd.gs2d.level+json",
      extensions: [".gs2dlevel"],
      legacyExtensions: [".f2dlevel", ".f2dlevel.json"],
    };
    expect(stripFileExtension("maze.gs2dlevel", type)).toBe("maze");
    expect(stripFileExtension("maze.f2dlevel", type)).toBe("maze");
    expect(stripFileExtension("maze.F2DLEVEL.json", type)).toBe("maze");
    expect(stripFileExtension("export.json", type)).toBe("export");
    expect(stripFileExtension("notes.txt", type)).toBe("notes.txt");
  });
});

describe("work files and their tools", () => {
  it("knows each tool's work files, old names included", async () => {
    const { toolForFile } = await import("../src/project/tools");
    expect(toolForFile("hero.gs2dsprite")).toBe("pixel");
    expect(toolForFile("hero.ASEPRITE")).toBe("pixel");
    expect(toolForFile("hero.F2D.json")).toBe("pixel");
    // The old Levels editor is gone, and nothing else opens its files.
    expect(toolForFile("maze.gs2dlevel")).toBeNull();
    expect(toolForFile("game.f2dpack")).toBe("packer");
    expect(toolForFile("notes.json")).toBeNull();
    expect(toolForFile("sheet.png")).toBeNull();
  });

  it("hand a file to its tool as a recent file", async () => {
    const { sendFileToTool } = await import("../src/project/tools");
    const storage = new MemoryStorage();
    const handle = { kind: "file" as const, name: "game.gs2dpack" } as unknown as Parameters<
      typeof sendFileToTool
    >[1];
    const url = await sendFileToTool(storage, handle, "packer", new URL("https://site.test/"));
    expect(url).toBe("https://site.test/packer/?recent=packer%3Agame.gs2dpack");
    expect(await storage.recentFiles.list("packer")).toMatchObject([
      { id: "packer:game.gs2dpack", name: "game.gs2dpack" },
    ]);
  });
});
