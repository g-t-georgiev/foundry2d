import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { mkdir, readdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

/** Something an agent asked for can't be done; the message tells it why. */
export class Refusal extends Error {}

const slashes = (path: string) => path.split(sep).join("/");
const code = (error: unknown) => (error as NodeJS.ErrnoException).code;

/**
 * The one folder the server works in. Paths are relative to it; nothing
 * outside it, in a hidden folder or in node_modules is read or written,
 * also not through a link.
 */
export class Folder {
  readonly root: string;
  /** Work that changes files, one after the other. */
  private last: Promise<unknown> = Promise.resolve();

  constructor(root: string) {
    // The native one also turns Windows' short names (GAME~1) into the real ones, as `realpath` below.
    this.root = realpathSync.native(root);
  }

  /** The full path of a file with one of these endings. */
  async at(path: string, endings: readonly string[]): Promise<string> {
    const full = resolve(this.root, path);
    const parts = this.partsOf(full);
    if (!parts?.length) throw new Refusal(`"${path}" isn't inside the game's folder.`);
    if (parts.some((p) => p.startsWith(".") || p === "node_modules" || p.includes(":"))) {
      throw new Refusal(`"${path}" is in a folder this server leaves alone.`);
    }
    if (!endings.some((e) => full.toLowerCase().endsWith(e))) {
      throw new Refusal(`"${path}" should end in ${endings.join(" or ")}.`);
    }
    // A link on the way could lead out of the folder.
    for (let there = full; ; there = dirname(there)) {
      try {
        if (!this.partsOf(await realpath(there))) {
          throw new Refusal(`"${path}" leads out of the game's folder.`);
        }
        return full;
      } catch (error) {
        if (code(error) !== "ENOENT") throw error;
      }
    }
  }

  async read(path: string, endings: readonly string[]): Promise<Buffer> {
    const full = await this.at(path, endings);
    try {
      return await readFile(full);
    } catch (error) {
      if (code(error) === "ENOENT") throw new Refusal(`There is no file "${path}".`);
      throw error;
    }
  }

  /**
   * Writes a whole file at once, so nobody reads half of it. `was` is what
   * it held when the work began, `null` for a new file; anything else there
   * now is somebody else's work and stays.
   */
  async write(
    path: string,
    endings: readonly string[],
    data: Uint8Array | string,
    was: Buffer | null
  ): Promise<void> {
    const full = await this.at(path, endings);
    const now = await readFile(full).catch((error: unknown) => {
      if (code(error) === "ENOENT") return null;
      throw error;
    });
    if (was === null && now) throw new Refusal(`"${path}" is there already.`);
    if (was && !now?.equals(was)) {
      throw new Refusal(`"${path}" was changed in the meantime; read it again.`);
    }
    await mkdir(dirname(full), { recursive: true });
    const partial = join(dirname(full), `.${basename(full)}.${randomUUID().slice(0, 8)}.tmp`);
    try {
      await writeFile(partial, data);
      await rename(partial, full);
    } catch (error) {
      await rm(partial, { force: true });
      throw error;
    }
  }

  /** Files with one of these endings, by path. */
  async list(endings: readonly string[]): Promise<string[]> {
    const found: string[] = [];
    const walk = async (dir: string, depth: number) => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (depth < 8) await walk(path, depth + 1);
        } else if (entry.isFile() && endings.some((e) => entry.name.toLowerCase().endsWith(e))) {
          found.push(slashes(relative(this.root, path)));
        }
      }
    };
    await walk(this.root, 0);
    return found.sort(new Intl.Collator("en", { numeric: true }).compare);
  }

  /** Runs after all changes asked for before it. */
  inTurn<T>(work: () => Promise<T>): Promise<T> {
    const run = this.last.then(work, work);
    this.last = run.catch(() => undefined);
    return run;
  }

  /** The steps from the folder to a path; `null` when it is outside. */
  private partsOf(full: string): string[] | null {
    const path = relative(this.root, full);
    if (path === "") return [];
    const parts = path.split(sep);
    // Another drive stays a full path.
    return parts[0] === ".." || resolve(path) === path ? null : parts;
  }
}
