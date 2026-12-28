/**
 * `vpx scripts/try-desktop.ts <program> [--installed] [--pictures <folder>]`:
 * starts the built desktop app and works in it as an AI agent would: opens
 * Pixel and Piskel, draws, makes a sound, saves a drawing it was started with, and plays a
 * level of an example game in the game's window. It is how the systems without
 * desktop tests of their own (macOS and Linux) are tried around a release.
 *
 * `--installed`: the program is where the system knows it, so a file opened
 * through the system has to reach it too. `--pictures`: what the windows look
 * like is kept there, for someone to see.
 *
 * A debug build gets a folder of its own for its data. A release build uses
 * the user's, so that one only runs on GitHub's computers.
 */
import { Buffer } from "node:buffer";
import { execFileSync, execSync, spawn, type ChildProcess } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { createServer } from "vite-plus";
import { connectAgent } from "../apps/mcp/tests/agent";
import { decodePng } from "../packages/atlas/src";
import { readAsepriteLayers } from "../packages/formats/src";

const APP = "io.github.g-t-georgiev.gs2d";
const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { installed: { type: "boolean" }, pictures: { type: "string" } },
});
const program = resolve(positionals[0] ?? "");
if (!positionals[0] || !existsSync(program)) throw new Error("Name the program to try.");

const work = mkdtempSync(join(tmpdir(), "gs2d-try-"));
let data = join(work, "studio");
if (/[\\/]debug[\\/]/.test(program)) {
  process.env.GS2D_TEST_DATA = data;
  process.env.GS2D_TEST_QUIET = "1";
  process.env.WEBVIEW2_USER_DATA_FOLDER = work;
} else {
  if (!process.env.CI) throw new Error("A release build would use your own studio's data.");
  data =
    process.platform === "darwin"
      ? join(homedir(), "Library/Application Support", APP)
      : join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"), APP);
}
process.env.GS2D_STUDIO_DATA = data;
mkdirSync(data, { recursive: true });
writeFileSync(join(data, "agents-allowed"), "");

const LEVELS = "assets/levels/coins.ldtk";
/** What a window says about itself, as far as it is asked here. */
interface GameWindow {
  state: {
    files?: { path: string }[];
    server?: { running: boolean };
    shown?: boolean;
    playing?: { level: { file: string; level: string } | null }[];
  };
}

const later = (ms: number) => new Promise((done) => setTimeout(done, ms));
const start = (...args: string[]) => spawn(program, args, { stdio: "inherit" });

const art = join(work, "hero.aseprite");
copyFileSync("packages/formats/tests/fixtures/aseprite/plain.aseprite", art);
const before = await readAsepriteLayers(readFileSync(art));

const agent = await connectAgent(work, ["studio"]);
async function does(
  name: string,
  args: Record<string, unknown> = {},
  whose = agent
): Promise<string> {
  const { text, isError } = await whose.call(name, args);
  if (isError) throw new Error(`${name}: ${text}`);
  return text;
}
/** A window can be seen, and isn't one colour. */
async function looks(window: string, whose = agent): Promise<void> {
  let png = Buffer.alloc(0);
  await later(1_500); // Piskel fades in
  await until(`${window} can be seen`, async () => {
    const { image, text } = await whose.call("studio_look", { window });
    if (!image) throw new Error(text);
    png = Buffer.from(image, "base64");
    const { data } = await decodePng(png);
    const pixels = new Set(new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4));
    return pixels.size > 20;
  });
  if (!options.pictures) return;
  mkdirSync(options.pictures, { recursive: true });
  const name = `${process.platform}-${whose === agent ? "" : "game-"}${window}.png`;
  writeFileSync(join(options.pictures, name), png);
}
/** Waits until something is so; says what was there instead. */
async function until(what: string, is: () => Promise<boolean>): Promise<void> {
  let last = "";
  for (const end = Date.now() + 40_000; Date.now() < end; await later(300)) {
    if (app.exitCode !== null) {
      throw new Error("The app ended.");
    }
    try {
      if (await is()) return console.log(`ok: ${what}`);
    } catch (error) {
      last = (error as Error).message;
    }
  }
  const { text } = await (player ?? agent).call("studio_state");
  throw new Error(`Not so: ${what}. ${last}\n${text}`);
}
const dot = (color: string) => [
  { do: "rect", layer: before.drawing.layers[0].name, x: 0, y: 0, width: 1, height: 1, color },
];

const app: ChildProcess = start();
let second: ChildProcess | undefined;
let third: ChildProcess | undefined;
let player: typeof agent | undefined;
let server: Awaited<ReturnType<typeof createServer>> | undefined;
try {
  await until("the studio starts and answers", async () =>
    (await does("studio_state")).includes('"games"')
  );
  for (const tool of ["pixel", "piskel"]) {
    await does("studio_open", { tool });
    await until(`${tool} opens and draws`, async () => {
      const changes = [{ do: "rect", x: 1, y: 1, width: 2, height: 2, color: "#ff8800" }];
      await does("studio_draw", { program: tool, changes });
      const pixels = { x: 0, y: 0, width: 4, height: 4 };
      return (await does("studio_drawing", { program: tool, pixels })).includes("#ff8800");
    });
    await looks(tool);
    await does("studio_do", { tool, do: "undo" });
  }
  await does("studio_open", { tool: "sound" });
  await until("sound opens, takes notes and renders them", async () => {
    const changes = [{ do: "change_notes", track: 1, to: { pitch: 880, length: 0.5 } }];
    return /A5 \(880 Hz\)[^]*its loudness is -\d/.test(await does("studio_compose", { changes }));
  });
  await looks("sound");
  await does("studio_do", { tool: "sound", do: "undo" });
  // As when a file is double-clicked while the studio is open.
  second = start(art);
  await until("a file opens in the open studio", async () =>
    (await does("studio_drawing")).includes("hero.aseprite")
  );
  await does("studio_draw", { changes: dot("#123456") });
  await does("studio_do", { tool: "pixel", do: "save" });
  await until("the drawing is saved to its file, with all it had", async () => {
    const { drawing } = await readAsepriteLayers(readFileSync(art));
    const [r, g, b] = drawing.frames[0].cels[0]!;
    return (
      [r, g, b].join() === [0x12, 0x34, 0x56].join() &&
      JSON.stringify(drawing.tags) === JSON.stringify(before.drawing.tags) &&
      drawing.frames.length === before.drawing.frames.length
    );
  });
  if (options.installed) {
    const pack = join(work, "from the system.gs2dpack");
    writeFileSync(
      pack,
      JSON.stringify({ format: "gs2d.pack", version: 1, name: "a", settings: {}, sprites: [] })
    );
    const [opener, ...args] = process.platform === "darwin" ? ["open"] : ["gio", "open"];
    execFileSync(opener, [...args, pack], { stdio: "inherit" });
    await until("the system opens a work file in the studio", async () =>
      (await does("studio_state")).includes("from the system.gs2dpack")
    );
    await looks("packer");
  }

  // A game that runs, opened by its folder.
  execSync("vpx scripts/example-copy.ts canvas", { stdio: "inherit" });
  const game = resolve("build/example-canvas");
  const { levels } = JSON.parse(readFileSync(join(game, LEVELS), "utf8")) as {
    levels: { identifier: string }[];
  };
  // Not the first, which plays by itself.
  const level = levels.at(-1)!.identifier;
  if (levels.length < 2) throw new Error("The example needs two levels.");
  player = await connectAgent(game, ["studio"]);
  server = await createServer({
    root: game,
    configFile: join(game, "vite.config.ts"),
    configLoader: "runner",
    logLevel: "warn",
  });
  await server.listen();
  third = start(game);
  const state = async () => JSON.parse(await does("studio_state", {}, player)) as GameWindow[];
  await until("a game opens by its folder", async () =>
    (await state()).some((w) => w.state.files?.some((f) => f.path === LEVELS))
  );
  await until("the game is seen to run", async () =>
    (await state()).some((w) => w.state.server?.running)
  );
  await does("studio_game", { do: "show" }, player);
  await until("it shows in the game's window", async () =>
    (await state()).some((w) => w.state.shown && w.state.playing?.length)
  );
  await does("studio_game", { do: "play", file: LEVELS, level }, player);
  await until("it plays a level", async () =>
    (await state()).some((w) => w.state.playing?.some((p) => p.level?.level === level))
  );
  await looks("studio", player);
  console.log(`The desktop app works on ${process.platform}.`);
} finally {
  await agent.close();
  await player?.close();
  await server?.close();
  second?.kill();
  third?.kill();
  app.kill();
}
