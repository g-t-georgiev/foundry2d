import { MemoryStorage, pruneUnusedAssets } from "@gs2d/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { sendFiles, takeHandoff } from "../src";
import { NativeFolder } from "../src/project/native";
import { asideKey } from "../src/project/recoveryKeys";
import { withGameFolders } from "../src/project/studioStorage";

const refuse = (name: string) => {
  throw new DOMException("refused", name);
};

/** The desktop app's core over folders and files in memory. */
function fakeDisk() {
  const files = new Map<string, Uint8Array>();
  const folders = new Set(["/maze"]);
  const state = { unreadable: false, readOnly: false };
  const entry = (path: string) => ({
    kind: folders.has(path) ? "directory" : "file",
    name: path.slice(path.lastIndexOf("/") + 1),
    path,
    size: files.get(path)?.length ?? 0,
    modified: 1,
  });
  const run = (command: string, args: unknown, headers?: { path: string }): unknown => {
    if (state.unreadable) refuse("InvalidStateError");
    if (command === "write_file") {
      if (state.readOnly) refuse("NoModificationAllowedError");
      return void files.set(decodeURIComponent(headers!.path), args as Uint8Array);
    }
    const { path, name, folder, create } = args as {
      path: string;
      name: string;
      folder: boolean;
      create: boolean;
    };
    switch (command) {
      case "entry_in": {
        const full = `${path}/${name}`;
        if (!folders.has(full) && !files.has(full)) {
          if (!create) refuse("NotFoundError");
          if (state.readOnly) refuse("NoModificationAllowedError");
          if (folder) folders.add(full);
          else files.set(full, new Uint8Array());
        }
        return entry(full);
      }
      case "stat":
        return files.has(path) ? entry(path) : refuse("NotFoundError");
      case "read_file":
        return files.get(path)?.slice().buffer ?? refuse("NotFoundError");
      case "remove_own":
        return void files.delete(path);
      case "list_folder":
        return [...folders, ...files.keys()]
          .filter((p) => p.slice(0, p.lastIndexOf("/")) === path)
          .map(entry);
      default:
        throw new Error(command);
    }
  };
  const invoke = (command: string, args: unknown, options?: { headers: { path: string } }) =>
    new Promise((resolve) => resolve(run(command, args, options?.headers)));
  return { files, folders, state, invoke };
}

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (data: Uint8Array | null | undefined) => data && new TextDecoder().decode(data);
const KEY = "pixel:game:maze";
const FILE = "/maze/.gs2d/recovery/pixel.json";

describe("unsaved work in a game's folder", () => {
  let disk: ReturnType<typeof fakeDisk>;
  let browser: MemoryStorage;
  let storage: ReturnType<typeof withGameFolders>;

  beforeEach(async () => {
    disk = fakeDisk();
    vi.stubGlobal("__TAURI_INTERNALS__", disk);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    browser = new MemoryStorage();
    storage = withGameFolders(browser);
    // Memory storage copies records; games opened as folders keep their handle.
    const handle = new NativeFolder("maze", "/maze");
    const record = { id: "maze", name: "Maze", manifest: "{}", handle, openedAt: 1 };
    vi.spyOn(browser.games, "list").mockImplementation(() => Promise.resolve([record]));
    await Promise.resolve();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("is written there, listed, read and cleared", async () => {
    expect(await storage.recovery.listRecovery()).toEqual([]);
    expect(disk.folders.has("/maze/.gs2d")).toBe(false); // looking makes nothing
    await storage.recovery.saveRecovery(KEY, bytes("one"));
    expect(text(disk.files.get(FILE))).toBe("one");
    expect(text(disk.files.get("/maze/.gs2d/.gitignore"))).toBe("*\n");
    expect(await browser.recovery.listRecovery()).toEqual([]);
    expect(await storage.recovery.listRecovery()).toEqual([KEY]);
    expect(text(await storage.recovery.loadRecovery(KEY))).toBe("one");
    await storage.recovery.clearRecovery(KEY);
    expect(await storage.recovery.loadRecovery(KEY)).toBeNull();
  });

  it("work that was set aside has a file of its own", async () => {
    const aside = asideKey(KEY, "a1");
    await storage.recovery.saveRecovery(KEY, bytes("one"));
    await storage.recovery.saveRecovery(aside, bytes("two"));
    expect(text(disk.files.get("/maze/.gs2d/recovery/pixel+a1.json"))).toBe("two");
    expect((await storage.recovery.listRecovery()).sort()).toEqual([aside, KEY].sort());
    await storage.recovery.clearRecovery(aside);
    expect(await storage.recovery.listRecovery()).toEqual([KEY]);
  });

  it("detached work and unknown games stay in browser storage", async () => {
    await storage.recovery.saveRecovery("pixel:session", bytes("own"));
    await storage.recovery.saveRecovery("pixel:game:gone", bytes("gone"));
    expect(disk.files.size).toBe(0);
    expect((await browser.recovery.listRecovery()).sort()).toEqual([
      "pixel:game:gone",
      "pixel:session",
    ]);
  });

  it("is kept in browser storage when the folder can't be written, and read first", async () => {
    await storage.recovery.saveRecovery(KEY, bytes("old"));
    disk.state.readOnly = true;
    await storage.recovery.saveRecovery(KEY, bytes("new"));
    disk.state.readOnly = false;
    expect(text(await storage.recovery.loadRecovery(KEY))).toBe("new");
    await storage.recovery.saveRecovery(KEY, bytes("newer"));
    expect(await browser.recovery.listRecovery()).toEqual([]);
    expect(text(await storage.recovery.loadRecovery(KEY))).toBe("newer");
  });

  it("keeps its images, also while the folder can't be read", async () => {
    const used = await storage.assets.put(bytes("used"), "image/png");
    await storage.assets.put(bytes("unused"), "image/png");
    await storage.recovery.saveRecovery(KEY, bytes(JSON.stringify({ image: `asset:${used}` })));
    disk.state.unreadable = true;
    expect(await pruneUnusedAssets(storage)).toBe(0);
    disk.state.unreadable = false;
    expect(await pruneUnusedAssets(storage)).toBe(1);
    expect(await storage.assets.has(used)).toBe(true);
  });
});

it("what is sent for a game waits for that game's tool", async () => {
  vi.stubGlobal("BroadcastChannel", undefined);
  const storage = new MemoryStorage();
  await sendFiles(storage, "pixel", "packer", [new File(["a"], "a.png")], "maze");
  expect(await takeHandoff(storage, "packer")).toBeNull();
  expect(await takeHandoff(storage, "packer", "other")).toBeNull();
  expect((await takeHandoff(storage, "packer", "maze"))?.files[0].name).toBe("a.png");
  vi.unstubAllGlobals();
});
