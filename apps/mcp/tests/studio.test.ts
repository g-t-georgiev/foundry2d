import { Buffer } from "node:buffer";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer as createSocketServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readAsepriteLayers, writeAseprite } from "@gs2d/formats";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { toSoundFile } from "../../sound/src/io/soundFile";
import { newDrawing } from "../src/drawings";
import { newSound } from "../src/sounds";
import { connectAgent } from "./agent";

interface Asked {
  secret: string;
  action: string;
  window?: string;
  args?: { drawing: string; revision: number };
}

let dir = "";
let studio: Server;
let agent: Awaited<ReturnType<typeof connectAgent>>;
let asked: Asked[] = [];
let answers: Record<string, unknown> = {};

/** Stands in for the desktop app: one line of JSON in, one out. */
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "gs2d-studio-"));
  mkdirSync(join(dir, "game"));
  mkdirSync(join(dir, "other"));
  // The studio may know the game's folder by another name than the agent.
  symlinkSync(join(dir, "game"), join(dir, "link"), "junction");
  asked = [];
  const window = (label: string, tool: string, game: string) => ({
    window: label,
    tool,
    game,
    folder: join(dir, game === "game" ? "link" : game),
    title: label,
  });
  answers = {
    windows: [
      window("p-other", "pixel", "other"),
      window("h", "hub", "game"),
      window("p", "pixel", "game"),
    ],
  };
  studio = createSocketServer((socket) => {
    socket.on("error", () => undefined);
    socket.once("data", (line) => {
      const request = JSON.parse(line.toString("utf8")) as Asked;
      if (request.secret !== "right") return socket.end();
      asked.push(request);
      const known = request.action in answers;
      socket.end(
        `${JSON.stringify(known ? { ok: answers[request.action] } : { error: "It can't." })}\n`
      );
    });
  });
  await new Promise<void>((done) => studio.listen(0, "127.0.0.1", done));
  vi.stubEnv("GS2D_STUDIO_DATA", dir);
  open("right");
  agent = await connectAgent(join(dir, "game"), ["studio"]);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await agent.close();
  await new Promise((done) => studio.close(done));
  rmSync(dir, { recursive: true, force: true });
});

const open = (secret: string) =>
  writeFileSync(
    join(dir, "agents-door.json"),
    JSON.stringify({ version: 1, port: (studio.address() as AddressInfo).port, secret })
  );

const call = (name: string, args?: Record<string, unknown>) => agent.call(name, args);

it("draws in the game's own Pixel window, from the drawing as it is there", async () => {
  const bytes = await writeAseprite(newDrawing(4, 4));
  answers.read = {
    name: "hero",
    file: "hero.aseprite",
    revision: 7,
    drawing: Buffer.from(bytes).toString("base64"),
  };
  answers.draw = null;
  const changes = [{ do: "paint", rows: ["#"], colors: { "#": "#ff0000" }, x: 1, y: 2 }];
  expect(await call("studio_draw", { changes })).toMatchObject({ isError: false });
  const last = asked.at(-1)!;
  expect([last.action, last.window, last.args?.revision]).toEqual(["draw", "p", 7]);
  const { drawing } = await readAsepriteLayers(Buffer.from(last.args!.drawing, "base64"));
  const at = (2 * 4 + 1) * 4;
  expect(Array.from(drawing.frames[0].cels[0]!.slice(at, at + 4))).toEqual([255, 0, 0, 255]);
});

it("changes the sound open in Sound, from what is there", async () => {
  const windows = answers.windows as { window: string; tool: string }[];
  windows.push({ ...windows[2], window: "s", tool: "sound" });
  const work = newSound("coin");
  answers.read = {
    name: "coin",
    file: null,
    revision: 3,
    playing: false,
    sound: toSoundFile(work),
    loudness: null,
  };
  answers.change = { loudness: { peak: 1.2, lufs: -9 } };
  const notes = [{ start: 0, length: 0.2, pitch: "A4" }];
  const { text, isError } = await call("studio_compose", {
    changes: [{ do: "add_notes", track: 1, notes }],
  });
  expect(isError, text).toBe(false);
  expect(text).toContain("cut off: turn it down");
  const { action, window, args } = asked.at(-1)! as unknown as {
    action: string;
    window: string;
    args: { revision: number; sound: { sound: object } };
  };
  expect([action, window, args.revision]).toEqual(["change", "s", 3]);
  expect(args.sound.sound).toMatchObject({
    durationSec: 0.2,
    tracks: [
      {
        events: [
          {
            delaySec: 0,
            sweep: [
              [0, 440],
              [0.2, 440],
            ],
          },
        ],
      },
    ],
  });
});

it("leaves other games' windows alone, and passes on what a window refuses", async () => {
  expect((await call("studio_state")).text).not.toContain("p-other");
  expect(asked.map((a) => a.window)).not.toContain("p-other");
  expect(await call("studio_do", { tool: "packer", do: "save" })).toMatchObject({
    text: expect.stringContaining("Packer isn't open") as string,
    isError: true,
  });
  expect(await call("studio_do", { tool: "pixel", do: "save" })).toMatchObject({
    text: "It can't.",
    isError: true,
  });
});

it("says what to do when the studio lets nobody in", async () => {
  open("wrong");
  expect((await call("studio_state")).text).toContain("Settings > AI agents");
  rmSync(join(dir, "agents-door.json"));
  expect((await call("studio_state")).text).toContain("Settings > AI agents");
});
