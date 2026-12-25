/// <reference types="node" />
/**
 * Opens a game's design files in the desktop programs that own them, from
 * the studio's hub (a trial, roadmap decision 15). A web page can't start
 * a program, but the game's dev server runs on the same computer: the hub
 * asks it, and it opens the file as a double click would.
 *
 * In the game's Vite config: `plugins: [gs2dOpenFiles()]`, and
 * `"devServer": "http://localhost:3000"` in its gs2d.json. Development only.
 *
 * Any page in the browser can send a request to localhost, so the plugin
 * opens nothing unless the page asking is on this computer (or in
 * `origins`), and then only a design file inside the game's folder.
 */
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, isAbsolute, relative, resolve } from "node:path";
import process from "node:process";

export const OPEN_PATH = "/__gs2d/open";
/** The files it opens; never a program or a script. */
export const OPEN_EXTENSIONS: readonly string[] = [".ldtk", ".aseprite", ".ase"];
const BODY_LIMIT = 4096;

export interface OpenFilesOptions {
  /** The game's folder, where its gs2d.json is. Defaults to Vite's root. */
  dir?: string;
  /** Where the studio is served, when not on this computer, e.g. "https://studio.example". */
  origins?: readonly string[];
  /** Opens a file; replaced in tests. */
  open?: (file: string) => Promise<void>;
}

class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

/** Whether a page at `origin` may ask: one on this computer, or one the game lists. */
export function allowsOrigin(origin: string | undefined, origins: readonly string[] = []): boolean {
  if (!origin) return false;
  if (origins.includes(origin)) return true;
  try {
    const { protocol, hostname } = new URL(origin);
    return /^https?:$/.test(protocol) && ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
  } catch {
    return false; // "null": a sandboxed or local page
  }
}

/** The real file behind a path in the game's folder, or a `Refusal`. */
export async function designFile(dir: string, path: unknown): Promise<string> {
  if (typeof path !== "string" || !path || path.includes("\0")) {
    throw new Refusal(400, "Which file? Send its path in the game's folder.");
  }
  let root: string;
  let file: string;
  try {
    // Links resolved, so a link can't lead out of the folder.
    root = await realpath(dir);
    file = await realpath(resolve(root, path));
  } catch {
    throw new Refusal(404, `${path} isn't in the folder this dev server runs from.`);
  }
  const inside = relative(root, file);
  if (!inside || inside.startsWith("..") || isAbsolute(inside)) {
    throw new Refusal(403, `${path} is outside the game's folder.`);
  }
  if (!OPEN_EXTENSIONS.includes(extname(file).toLowerCase()) || !(await stat(file)).isFile()) {
    throw new Refusal(403, `Only ${OPEN_EXTENSIONS.join(", ")} files can be opened.`);
  }
  return file;
}

/**
 * Opens a file in its default program. The path never goes through a
 * shell's parsing. With no program set, Windows asks the user for one.
 */
export function openWithSystem(file: string): Promise<void> {
  const [command, args] =
    process.platform === "win32"
      ? [
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Start-Process -FilePath $env:GS2D_OPEN_FILE -ErrorAction Stop",
          ],
        ]
      : [process.platform === "darwin" ? "open" : "xdg-open", [file]];
  return new Promise((done, fail) => {
    const child = spawn(command, args, {
      env: { ...process.env, GS2D_OPEN_FILE: file },
      stdio: "ignore",
      windowsHide: true,
    });
    const refused = () =>
      fail(new Refusal(500, `No program on this computer opens ${extname(file)} files.`));
    child.on("error", refused);
    child.on("exit", (code) => (code === 0 ? done() : refused()));
  });
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw new Refusal(413, "The request is too long.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function handleOpen(
  req: IncomingMessage,
  res: ServerResponse,
  dir: string,
  options: OpenFilesOptions = {}
): Promise<void> {
  const { origin } = req.headers;
  const answer = (status: number, body: object) => {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(body));
  };
  try {
    if (!allowsOrigin(origin, options.origins)) {
      throw new Refusal(403, "This page may not open files.");
    }
    res.setHeader("Access-Control-Allow-Origin", origin!);
    res.setHeader("Vary", "Origin");
    if (req.method !== "POST") throw new Refusal(405, "Send a POST request.");
    let path: unknown;
    try {
      path = (JSON.parse(await readBody(req)) as { path?: unknown } | null)?.path;
    } catch (error) {
      if (error instanceof Refusal) throw error;
      throw new Refusal(400, "Send JSON: { path }.");
    }
    await (options.open ?? openWithSystem)(await designFile(dir, path));
    answer(200, { opened: path });
  } catch (error) {
    const known = error instanceof Refusal;
    answer(known ? error.status : 500, {
      error: known ? error.message : "Couldn't open the file.",
    });
  }
}

/** The part of Vite's dev server the plugin uses, so a game needs no types from here. */
interface DevServer {
  config: { root: string };
  middlewares: {
    use(path: string, handler: (req: IncomingMessage, res: ServerResponse) => void): unknown;
  };
}

export function gs2dOpenFiles(options: OpenFilesOptions = {}) {
  return {
    name: "gs2d-open-files",
    apply: "serve" as const,
    configureServer(server: DevServer) {
      const dir = resolve(server.config.root, options.dir ?? ".");
      server.middlewares.use(OPEN_PATH, (req, res) => void handleOpen(req, res, dir, options));
    },
  };
}
