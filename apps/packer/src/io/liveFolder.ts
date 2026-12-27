import { isDrawingPath } from "./drawings";
import { isImagePath, isSpritePath, type ImportFile } from "./images";

/** The parts of `FileSystemDirectoryHandle` used (not all of it is in lib.dom yet). */
export interface DirectoryLike {
  readonly kind: "directory";
  readonly name: string;
  values(): AsyncIterable<DirectoryLike | FileLike>;
}

interface FileLike {
  readonly kind: "file";
  readonly name: string;
  /** The desktop app's files: their date and size, without reading them. */
  readonly stamp?: string;
  getFile(): Promise<File>;
}

interface PickerWindow {
  showDirectoryPicker?(): Promise<DirectoryLike>;
}

export const supportsLiveFolders = () => "showDirectoryPicker" in window;

/** Asks for a folder to watch; `null` when cancelled. */
export async function pickLiveFolder(): Promise<DirectoryLike | null> {
  try {
    return (await (window as PickerWindow).showDirectoryPicker?.()) ?? null;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return null;
    throw error;
  }
}

const isGone = (error: unknown) => error instanceof DOMException && error.name === "NotFoundError";

/** Files come and go while other programs save them; that never ends the watching. */
async function getFile(entry: FileLike): Promise<File | "gone" | "busy"> {
  try {
    return await entry.getFile();
  } catch (error) {
    return isGone(error) ? "gone" : "busy";
  }
}

export interface FolderChanges {
  /** New and changed images and sprites, under the folder's name. */
  changed: ImportFile[];
  /** Paths that are gone. */
  removed: string[];
}

/**
 * A folder kept in sync: each `scan` reports what changed since the last
 * one, by file date and size. Data files aren't watched (an atlas belongs to
 * two files that change one after the other).
 */
export class LiveFolder {
  private stamps: Map<string, string>;

  /**
   * `drawingsOnly`: drawings of Aseprite and Piskel alone, as packing without
   * a window finds them. `seen`: the files' state at an earlier watching, so
   * the first scan reports what changed since.
   */
  constructor(
    readonly handle: DirectoryLike,
    private readonly drawingsOnly = false,
    seen: Iterable<readonly [path: string, stamp: string]> = []
  ) {
    this.stamps = new Map(seen);
  }

  /** The files as they were at the last scan. */
  get seen(): ReadonlyMap<string, string> {
    return this.stamps;
  }

  get name(): string {
    return this.handle.name;
  }

  /** Reports a file as changed again at the next scan. */
  forget(path: string): void {
    this.stamps.delete(path);
  }

  async scan(): Promise<FolderChanges> {
    const stamps = new Map<string, string>();
    const changed: ImportFile[] = [];
    const walk = async (folder: DirectoryLike, prefix: string): Promise<void> => {
      for await (const entry of folder.values()) {
        const path = `${prefix}/${entry.name}`;
        const skipped = entry.name.startsWith(".") || entry.name === "node_modules";
        if (this.drawingsOnly && skipped) continue;
        if (entry.kind === "directory") {
          try {
            await walk(entry, path);
          } catch (error) {
            if (!isGone(error)) throw error; // a subfolder deleted while looking
          }
        } else if (
          isDrawingPath(path) ||
          (!this.drawingsOnly && (isImagePath(path) || isSpritePath(path)))
        ) {
          if (entry.stamp !== undefined && this.stamps.get(path) === entry.stamp) {
            stamps.set(path, entry.stamp);
            continue;
          }
          const file = await getFile(entry);
          if (file === "busy") {
            // Being written: as before for now, looked at again next time.
            const before = this.stamps.get(path);
            if (before !== undefined) stamps.set(path, before);
            continue;
          }
          if (file === "gone") continue;
          const stamp = `${file.lastModified}:${file.size}`;
          stamps.set(path, stamp);
          if (this.stamps.get(path) !== stamp) changed.push({ file, path });
        }
      }
    };
    await walk(this.handle, this.handle.name);
    const removed = [...this.stamps.keys()].filter((path) => !stamps.has(path));
    this.stamps = stamps;
    return { changed, removed };
  }
}
