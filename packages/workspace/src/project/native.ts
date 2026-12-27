import { setHandleReviver } from "@gs2d/core";
import type { FileHandleLike, FileTypeSpec } from "./files";
import type { DirectoryHandleLike } from "./gameFolder";

/*
 * The desktop app's files (roadmap 13.2). Its Rust core reads, writes and
 * watches what the user picked; here that gets the shape of the browser's
 * File System Access functions, so the tools use it without knowing.
 * The other side is apps/desktop/src-tauri/src.
 */

type Invoke = <T>(
  command: string,
  args?: Record<string, unknown> | Uint8Array,
  options?: { headers: Record<string, string> }
) => Promise<T>;

/** A file or folder as the core describes it. */
interface Entry {
  kind: "file" | "directory";
  name: string;
  path: string;
  size: number;
  modified: number;
}

const core = (): { invoke: Invoke } | undefined =>
  (globalThis as { __TAURI_INTERNALS__?: { invoke: Invoke } }).__TAURI_INTERNALS__;

/** Whether the page runs in the desktop app. */
export const isNative = (): boolean => core() !== undefined;

/** Runs one of the core's commands; its errors are named as the browser's. */
export const call: Invoke = async (command, args, options) => {
  try {
    return await core()!.invoke(command, args, options);
  } catch (error) {
    const { name, message } = (error ?? {}) as { name?: string; message?: string };
    throw name ? new DOMException(message, name) : new Error(String(error));
  }
};

/** Folders and files end up in browser storage, which keeps only their fields. */
export class NativeFile implements FileHandleLike {
  readonly kind = "file" as const;
  readonly native = true;
  /** The date and size when it was listed: tells a change without reading the file. */
  readonly stamp?: string;

  constructor(
    readonly name: string,
    readonly path: string,
    stamp?: string
  ) {
    if (stamp) this.stamp = stamp;
  }

  async getFile(): Promise<File> {
    // The date first: a change while it is read then shows as one, and isn't missed.
    const entry = await call<Entry>("stat", { path: this.path });
    const bytes = await call<ArrayBuffer>("read_file", { path: this.path });
    return new File([bytes], this.name, { lastModified: entry.modified });
  }

  async stampNow(): Promise<string> {
    const { modified } = await call<Entry>("stat", { path: this.path });
    return String(modified);
  }

  isSameEntry(other: FileHandleLike): Promise<boolean> {
    return Promise.resolve((other as Partial<NativeFile>).path === this.path);
  }

  /** As in the browser, the file changes when it is closed. */
  createWritable() {
    const parts: (Blob | string)[] = [];
    return Promise.resolve({
      write: (data: Blob | string) => {
        parts.push(data);
        return Promise.resolve();
      },
      close: async () => {
        const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
        // Headers carry plain letters only.
        await call("write_file", bytes, { headers: { path: encodeURIComponent(this.path) } });
      },
    });
  }
}

export class NativeFolder implements DirectoryHandleLike {
  readonly kind = "directory" as const;
  readonly native = true;

  constructor(
    readonly name: string,
    readonly path: string
  ) {}

  async getDirectoryHandle(name: string, options?: { create?: boolean }) {
    return this.entry(name, true, options) as Promise<NativeFolder>;
  }

  async getFileHandle(name: string, options?: { create?: boolean }) {
    return this.entry(name, false, options) as Promise<NativeFile>;
  }

  private async entry(name: string, folder: boolean, options?: { create?: boolean }) {
    const create = options?.create ?? false;
    return handleOf(await call<Entry>("entry_in", { path: this.path, name, folder, create }));
  }

  /** Deletes a file: the core only does that inside a game's `.gs2d/`. */
  async removeEntry(name: string): Promise<void> {
    await call("remove_own", { path: (await this.getFileHandle(name)).path });
  }

  resolve(handle: FileHandleLike | DirectoryHandleLike): Promise<string[] | null> {
    const { path } = handle as Partial<NativeFile>;
    if (path === undefined) return Promise.resolve(null);
    if (path === this.path) return Promise.resolve([]);
    // A drive's root ends with its separator already.
    const separator = this.path.includes("\\") ? "\\" : "/";
    const base = this.path.endsWith(separator) ? this.path : this.path + separator;
    return Promise.resolve(path.startsWith(base) ? path.slice(base.length).split(separator) : null);
  }

  async *values(): AsyncGenerator<NativeFile | NativeFolder> {
    for (const entry of await call<Entry[]>("list_folder", { path: this.path })) {
      yield handleOf(entry);
    }
  }
}

const handleOf = ({ kind, name, path, size, modified }: Entry): NativeFile | NativeFolder =>
  kind === "directory"
    ? new NativeFolder(name, path)
    : new NativeFile(name, path, `${modified}:${size}`);

export const isNativeFolder = (handle: unknown): handle is NativeFolder =>
  handle instanceof NativeFolder;

/** A stored handle with its functions again; anything else as it is. */
export function reviveHandle(handle: unknown): unknown {
  const { native, kind, name, path } = (handle ?? {}) as Partial<NativeFile | NativeFolder>;
  if (native !== true || typeof name !== "string" || typeof path !== "string") return handle;
  return kind === "directory" ? new NativeFolder(name, path) : new NativeFile(name, path);
}

/** What the browser's pickers take, for the core's. */
function typesOf(options?: PickerOptions) {
  return (options?.types ?? []).map(({ description, accept }) => ({
    description: description ?? "",
    extensions: Object.values(accept).flat(),
  }));
}

interface PickerOptions {
  types?: { description?: FileTypeSpec["description"]; accept: Record<string, string[]> }[];
  suggestedName?: string;
  startIn?: unknown;
}

async function pick(command: string, args: Record<string, unknown>) {
  const entry = await call<Entry | null>(command, args);
  if (!entry) throw new DOMException("The user picked nothing.", "AbortError");
  return handleOf(entry);
}

/**
 * In the desktop app: gives the page the browser's file functions, through
 * the core. Call before opening storage. In a browser it does nothing.
 */
export function installNative(): void {
  if (!isNative()) return;
  setHandleReviver(reviveHandle);
  Object.assign(globalThis, {
    showDirectoryPicker: () => pick("pick_folder", {}),
    showOpenFilePicker: async (o?: PickerOptions) => [
      await pick("pick_file", { types: typesOf(o) }),
    ],
    showSaveFilePicker: (o?: PickerOptions) =>
      pick("pick_save", {
        types: typesOf(o),
        name: o?.suggestedName ?? "",
        startIn: (o?.startIn as Partial<NativeFolder> | undefined)?.path ?? null,
      }),
  });
}

/**
 * For the page that opens the files the app is started with (double-clicked,
 * "Open with") and games' folders: `addressOf` says where each one opens, inside the site. The
 * app opens those windows and closes this page's, when no more files came.
 */
export async function openLaunchedFiles(
  addressOf: (entry: NativeFile | NativeFolder) => Promise<string>
): Promise<void> {
  let done = false;
  while (!done) {
    const addresses: string[] = [];
    for (const entry of await call<Entry[]>("take_launched")) {
      addresses.push(await addressOf(handleOf(entry)));
    }
    done = await call<boolean>("open_launched", { addresses });
  }
}

/**
 * Calls `listener` with the paths that changed in a folder (inside it, with
 * `/`), a moment after they did. Returns a function that stops.
 */
export async function watchFolder(
  folder: NativeFolder,
  listener: (paths: string[]) => void
): Promise<() => void> {
  await call("watch_folder", { path: folder.path });
  const heard = (event: Event) => {
    const { detail } = event as CustomEvent<{ folder: string; paths: string[] }>;
    if (detail.folder === folder.path) listener(detail.paths);
  };
  addEventListener("gs2d:changed", heard);
  return () => removeEventListener("gs2d:changed", heard);
}

/** A program of this computer. */
export interface Program {
  name: string;
  path: string;
}

export interface Programs {
  /** What the system opens these files with. */
  default: Program | null;
  others: Program[];
}

/** The programs this computer has for a kind of design file, e.g. `aseprite`. */
export const designPrograms = (extension: string): Promise<Programs> =>
  call<Programs>("design_programs", { extension });

/** Asks the user for a program, which files may then open in; `null` when they pick none. */
export const pickProgram = (): Promise<Program | null> => call<Program | null>("pick_program");

/**
 * Opens a level or drawing in the program this computer has for it, or in
 * `program` (its path): one of `designPrograms`, or one the user picked.
 */
export const openDesign = async (
  folder: NativeFolder,
  path: string,
  program: string | null = null
): Promise<void> => {
  const separator = folder.path.includes("\\") ? "\\" : "/";
  await call("open_design", { path: [folder.path, ...path.split("/")].join(separator), program });
};

/** The same for a file the app gave the page, e.g. a recent one. */
export const openDesignFile = (file: NativeFile, program: string | null = null): Promise<null> =>
  call<null>("open_design", { path: file.path, program });

/** Saved work a tool has open: a recent file or a library project, by its id. */
export type OpenWork = { recent: string } | { project: string };

/** A game's windows (roadmap 13.3), which the desktop app opens and closes together. */
export const gameWindows = {
  /** This window shows a game's folder: its tools open as they were, the first time. */
  opened: (folder: NativeFolder) => call<null>("game_opened", { path: folder.path }),
  /** What this tool has open, to open it again with the game; `null` for unsaved work. */
  toolOpened: (work: OpenWork | null) => call<null>("tool_opened", { work }),
  /** Closes the game's windows, this one too, and goes back to the start window. */
  close: () => call<null>("close_game"),
  /** This window is about to show the game at its dev server in a frame. */
  preview: (url: string) => call<null>("preview_game", { url }),
};

export interface ServerStatus {
  /** What runs, or would run: `bun run start`; `null` when the game has no script for it. */
  command: string | null;
  running: boolean;
  /** The last lines it wrote, also after it stopped. */
  lines: string[];
}

/** A game's dev server, run by the desktop app. */
export const devServer = {
  status: (folder: NativeFolder) => call<ServerStatus>("server_status", { path: folder.path }),
  /** Asks the user the first time; `false` when they don't want it. */
  start: (folder: NativeFolder) => call<boolean>("server_start", { path: folder.path }),
  stop: (folder: NativeFolder) => call<null>("server_stop", { path: folder.path }),
  /** Calls `listener` when a server starts or stops. */
  onChange(listener: () => void): () => void {
    addEventListener("gs2d:server", listener);
    return () => removeEventListener("gs2d:server", listener);
  },
};

export interface AppVersions {
  current: string;
  /** Whether this build takes updates. */
  enabled: boolean;
  /** The newer version, when there is one. */
  newer: string | null;
}

/** New versions of the desktop app. */
export const appUpdates = {
  /** Looks once per start, or `again`. */
  check: (again: boolean) => call<AppVersions>("check_update", { again }),
  /** Downloads it and starts the app again with it; only returns by failing. */
  install: () => call<null>("install_update"),
};
