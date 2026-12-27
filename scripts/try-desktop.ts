/**
 * `vpx scripts/try-desktop.ts <program>`: starts the built desktop app and
 * works in it as an AI agent would: opens Pixel and Piskel, draws, and saves
 * a drawing it was started with. It is how the systems without desktop tests
 * of their own (macOS and Linux) are tried around a release.
 *
 * A debug build gets a folder of its own for its data. A release build uses
 * the user's, so that one only runs on GitHub's computers.
 */
import { spawn, type ChildProcess } from "node:child_process";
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
import { connectAgent } from "../apps/mcp/tests/agent";
import { readAsepriteLayers } from "../packages/formats/src";

const APP = "io.github.g-t-georgiev.gs2d";
const program = resolve(process.argv[2] ?? "");
if (!process.argv[2] || !existsSync(program)) throw new Error("Name the program to try.");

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

const later = (ms: number) => new Promise((done) => setTimeout(done, ms));
const start = (...args: string[]) => spawn(program, args, { stdio: "inherit" });

const art = join(work, "hero.aseprite");
copyFileSync("packages/formats/tests/fixtures/aseprite/plain.aseprite", art);
const before = await readAsepriteLayers(readFileSync(art));

const agent = await connectAgent(work, ["studio"]);
async function does(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const { text, isError } = await agent.call(name, args);
  if (isError) throw new Error(`${name}: ${text}`);
  return text;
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
  const { text } = await agent.call("studio_state");
  throw new Error(`Not so: ${what}. ${last}\n${text}`);
}
const dot = (color: string) => [
  { do: "rect", layer: before.drawing.layers[0].name, x: 0, y: 0, width: 1, height: 1, color },
];

const app: ChildProcess = start();
let second: ChildProcess | undefined;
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
    await does("studio_do", { tool, do: "undo" });
  }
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
  console.log(`The desktop app works on ${process.platform}.`);
} finally {
  await agent.close();
  second?.kill();
  app.kill();
}
