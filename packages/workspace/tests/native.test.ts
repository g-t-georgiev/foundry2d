import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  installNative,
  isNative,
  isNativeFolder,
  NativeFile,
  NativeFolder,
  reviveHandle,
} from "../src/project/native";

/** The desktop app's core, over a map of files. */
function fakeCore() {
  const files = new Map([["C:\\game\\art\\a.txt", "hello"]]);
  const calls: string[] = [];
  const entry = (path: string) => ({
    kind: files.has(path) ? "file" : "directory",
    name: path.slice(path.lastIndexOf("\\") + 1),
    path,
    size: files.get(path)?.length ?? 0,
    modified: 1000,
  });
  const invoke = (
    command: string,
    args: Record<string, string> | Uint8Array,
    options?: { headers: Record<string, string> }
  ): Promise<unknown> => {
    calls.push(command);
    if (command === "write_file") {
      files.set(decodeURIComponent(options!.headers.path), new TextDecoder().decode(args as never));
      return Promise.resolve(null);
    }
    const { path } = args as Record<string, string>;
    if (command === "pick_folder") return Promise.resolve(null);
    if (command === "stat") return Promise.resolve(entry(path));
    if (command === "list_folder") return Promise.resolve([...files.keys()].map(entry));
    if (command === "read_file" && files.has(path)) {
      return Promise.resolve(new TextEncoder().encode(files.get(path)).buffer);
    }
    // eslint-disable-next-line typescript/prefer-promise-reject-errors -- as the core does
    return Promise.reject({ name: "NotFoundError", message: "gone" });
  };
  return { files, calls, invoke };
}

describe("native files", () => {
  let core: ReturnType<typeof fakeCore>;
  beforeEach(() => {
    core = fakeCore();
    vi.stubGlobal("__TAURI_INTERNALS__", core);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("read and write like the browser's", async () => {
    const file = new NativeFile("ü.txt", "C:\\game\\art\\ü.txt");
    await expect(file.getFile()).rejects.toMatchObject({ name: "NotFoundError" });
    const writable = await file.createWritable();
    await writable.write("one ");
    await writable.write(new Blob(["two"]));
    expect(core.files.has(file.path)).toBe(false); // only when closed
    await writable.close();
    const read = await file.getFile();
    expect([read.name, read.lastModified, await read.text()]).toEqual(["ü.txt", 1000, "one two"]);
  });

  it("say where they are in a folder", async () => {
    const game = new NativeFolder("game", "C:\\game");
    const at = (path: string) => game.resolve(new NativeFile("x", path));
    expect(await at("C:\\game\\art\\a.txt")).toEqual(["art", "a.txt"]);
    expect(await at("C:\\game-two\\a.txt")).toBeNull();
    expect(await new NativeFolder("C:", "C:\\").resolve(game)).toEqual(["game"]);
  });

  it("are listed with a stamp, without being read", async () => {
    const listed: unknown[] = [];
    for await (const e of new NativeFolder("art", "C:\\game\\art").values()) listed.push(e);
    expect(listed).toMatchObject([{ name: "a.txt", stamp: "1000:5" }]);
    expect(core.calls).toEqual(["list_folder"]);
  });

  it("work again after browser storage kept only their fields", async () => {
    const stored = structuredClone(new NativeFile("a.txt", "C:\\game\\art\\a.txt"));
    const revived = reviveHandle(stored) as NativeFile;
    expect(await (await revived.getFile()).text()).toBe("hello");
    expect(isNativeFolder(reviveHandle(structuredClone(new NativeFolder("g", "C:\\g"))))).toBe(
      true
    );
    const other = { kind: "file", name: "browser's own" };
    expect(reviveHandle(other)).toBe(other);
    expect(reviveHandle(null)).toBeNull();
  });

  it("the pickers are the core's, and only in the desktop app", async () => {
    const pickers = globalThis as { showDirectoryPicker?: () => Promise<unknown> };
    installNative();
    await expect(pickers.showDirectoryPicker!()).rejects.toMatchObject({ name: "AbortError" });
    delete pickers.showDirectoryPicker;
    vi.unstubAllGlobals();
    expect(isNative()).toBe(false);
    installNative();
    expect(pickers.showDirectoryPicker).toBeUndefined();
  });
});
