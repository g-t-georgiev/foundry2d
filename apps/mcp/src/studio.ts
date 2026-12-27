import { Buffer } from "node:buffer";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { connect } from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { flattenFrame } from "@gs2d/atlas";
import * as z from "zod";
import { SHEET_FORMATS } from "@gs2d/formats";
import { fromSoundFile, toSoundFile } from "../../sound/src/io/soundFile";
import { ALGORITHMS, HEURISTICS } from "../../packer/src/model/settings";
import {
  changeDrawing,
  describeDrawing,
  drawingChange,
  drawingFile,
  DRAWINGS,
  pixelsAt,
  pixelText,
  readDrawing,
} from "./drawings";
import { Refusal, type Folder } from "./folder";
import { contactSheet } from "./picture";
import { changeSound, describeSound, soundChange, soundPicture } from "./sounds";

/*
 * The running studio (roadmap 15.2): the desktop app lets agents in while
 * its settings say so. The other side is apps/desktop/src-tauri/src/agents.rs.
 */

const APP = "io.github.g-t-georgiev.gs2d";
/** A little longer than the studio waits for its window. */
const ANSWERS = 65_000;
/** How long a tool may take to open with a file. */
const OPENS = 20_000;

function studioData(): string {
  const { env, platform } = process;
  if (env.GS2D_STUDIO_DATA) return env.GS2D_STUDIO_DATA;
  if (platform === "win32") return join(env.APPDATA ?? "", APP);
  if (platform === "darwin") return join(homedir(), "Library", "Application Support", APP);
  return join(env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), APP);
}

const CLOSED =
  "The studio can't be reached. It has to be open, with Settings > AI agents > Let AI agents work in the open studio turned on by the user.";

const doorFile = z.object({ version: z.literal(1), port: z.number().int(), secret: z.string() });
const answerFile = z.object({ ok: z.unknown().optional(), error: z.string().optional() });

/** Asks the studio for one thing. */
async function ask(action: string, window?: string, args?: object): Promise<unknown> {
  let door: z.infer<typeof doorFile>;
  try {
    door = doorFile.parse(
      JSON.parse(await readFile(join(studioData(), "agents-door.json"), "utf8"))
    );
  } catch {
    throw new Refusal(CLOSED);
  }
  const line = await new Promise<string>((done, fail) => {
    const parts: Buffer[] = [];
    const socket = connect(door.port, "127.0.0.1", () => {
      socket.write(`${JSON.stringify({ secret: door.secret, action, window, args })}\n`);
    });
    socket.setTimeout(ANSWERS, () => socket.destroy(new Refusal("The studio didn't answer.")));
    socket.on("data", (part: Buffer) => parts.push(part));
    socket.on("end", () => done(Buffer.concat(parts).toString("utf8")));
    socket.on("error", (error) => fail(error instanceof Refusal ? error : new Refusal(CLOSED)));
  });
  if (!line) throw new Refusal(CLOSED);
  const answer = answerFile.parse(JSON.parse(line));
  if (answer.error !== undefined) throw new Refusal(answer.error);
  return answer.ok;
}

const windowList = z.array(
  z.object({
    window: z.string(),
    tool: z.string(),
    game: z.string().nullable(),
    folder: z.string().nullable(),
    title: z.string().nullable(),
  })
);
type StudioWindow = z.infer<typeof windowList>[number];

const TOOLS = {
  studio: "hub",
  pixel: "pixel",
  packer: "packer",
  piskel: "piskel",
  sound: "sound",
} as const;
type ToolName = keyof typeof TOOLS;
const TITLES = {
  studio: "the studio's own window",
  pixel: "Pixel",
  packer: "Packer",
  piskel: "Piskel",
  sound: "Sound",
} as const;

const drawingState = z.object({
  name: z.string(),
  file: z.string().nullable(),
  revision: z.number(),
  drawing: z.string(),
});
const loudness = z.object({ peak: z.number(), lufs: z.number() }).nullable();
const soundState = z.object({
  name: z.string(),
  file: z.string().nullable(),
  revision: z.number(),
  playing: z.boolean(),
  sound: z.unknown(),
  loudness,
});
const changedSound = z.looseObject({ loudness });
const loudText = (loud: z.infer<typeof loudness>) =>
  loud &&
  `Rendered, its loudest sample is ${loud.peak.toFixed(2)}${loud.peak > 1.0005 ? ", which is cut off: turn it down" : ""}; its loudness is ${loud.lufs.toFixed(1)} LUFS (an even level for effects is about -18).`;
const spokenState = z.looseObject({ file: z.string().nullable(), message: z.string() });

const samePath = (a: string, b: string) => {
  const plain = (p: string) => {
    let real = resolve(p);
    try {
      real = realpathSync.native(real); // a link, or a short name on Windows, is another name for the same folder
    } catch {
      // It is gone: its name has to do.
    }
    return process.platform === "linux" ? real : real.toLowerCase();
  };
  return plain(a) === plain(b);
};
/** The two drawing programs of the studio. */
const inProgram = z.enum(["pixel", "piskel"]).default("pixel").describe("Which has it open");
const later = (ms: number) => new Promise((done) => setTimeout(done, ms));

const packSettings = z
  .strictObject({
    algorithm: z.enum(ALGORITHMS as [string, ...string[]]),
    heuristic: z.enum(HEURISTICS as [string, ...string[]]),
    allowRotation: z.boolean(),
    padding: z.number().int().min(0),
    border: z.number().int().min(0),
    extrude: z.number().int().min(0),
    trim: z.boolean(),
    alias: z.boolean().describe("Same pictures share their place"),
    maxWidth: z.number().int().min(1),
    maxHeight: z.number().int().min(1),
    powerOfTwo: z.boolean(),
    square: z.boolean(),
    columns: z.number().int().min(0).describe("Of a grid; 0 picks them"),
    dataFormat: z.enum(["none", ...SHEET_FORMATS.map((f) => f.id)] as [string, ...string[]]),
    imageFormat: z.enum(["png", "webp"]),
    premultiply: z.boolean(),
    animations: z.boolean(),
    fps: z.number().int().min(1).max(60),
  })
  .partial();

interface Kit {
  folder: Folder;
  readOnly: boolean;
  answer: (work: () => Promise<CallToolResult>) => Promise<CallToolResult>;
  text: (value: string) => CallToolResult;
  picture: (
    image: { width: number; height: number; data: Uint8ClampedArray },
    caption: string
  ) => Promise<CallToolResult>;
}

export function addStudioTools(server: McpServer, kit: Kit): void {
  const { folder, readOnly, answer, text, picture } = kit;

  /** The game's windows, and those that belong to no game. Other games' stay out of it. */
  const windows = async (): Promise<StudioWindow[]> => {
    const all = windowList.parse(await ask("windows"));
    const games = new Set(
      all.filter((w) => w.folder && samePath(w.folder, folder.root)).map((w) => w.game)
    );
    const mine = all.filter((w) => w.game === null || games.has(w.game));
    return mine.sort((a, b) => Number(a.game === null) - Number(b.game === null));
  };
  const find = async (tool: ToolName) => {
    const found = (await windows()).find((w) => w.tool === TOOLS[tool]);
    if (!found) throw new Refusal(`${TITLES[tool]} isn't open for this game; use studio_open.`);
    return found.window;
  };
  const json = (value: unknown) => text(JSON.stringify(value, null, 1));
  const png = (data: string, caption: string): CallToolResult => ({
    content: [
      { type: "image", data, mimeType: "image/png" },
      { type: "text", text: caption },
    ],
  });
  const readSprite = async (program: "pixel" | "piskel") => {
    const window = await find(program);
    const state = drawingState.parse(await ask("read", window));
    const name = `${state.file ?? state.name} in ${TITLES[program]}`;
    const bytes = Buffer.from(state.drawing, "base64");
    return { ...state, window, name, open: await readDrawing("open.aseprite", bytes) };
  };

  const reads = { readOnlyHint: true, openWorldHint: false } as const;
  const changes = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

  server.registerTool(
    "studio_state",
    {
      title: "What the open studio shows",
      description:
        "The studio's windows for this game on the user's screen, and what each has open: files, problems, the running game, unsaved work.",
      annotations: reads,
    },
    () =>
      answer(async () => {
        const open = await windows();
        return json(
          await Promise.all(
            open.map(async ({ window, tool, title }) => ({
              tool: tool === "hub" ? "studio" : tool,
              title,
              state: await ask("state", window).catch((e: Error) => e.message),
            }))
          )
        );
      })
  );
  server.registerTool(
    "studio_look",
    {
      title: "See a window of the studio",
      description:
        "A picture of one of the studio's windows as the user sees it. The studio's own window shows the running game.",
      inputSchema: z.object({ window: z.enum(["studio", "pixel", "piskel", "packer", "sound"]) }),
      annotations: reads,
    },
    ({ window }) =>
      answer(async () =>
        png(z.string().parse(await ask("look", await find(window))), TITLES[window])
      )
  );
  server.registerTool(
    "studio_drawing",
    {
      title: "Read the open drawing",
      description:
        "The drawing as it is in Pixel or Piskel now, unsaved changes too: its frames as a picture, its layers and tags; with pixels, also a frame as rows of characters.",
      inputSchema: z.object({ program: inProgram, pixels: pixelsAt.optional() }),
      annotations: reads,
    },
    ({ program, pixels }) =>
      answer(async () => {
        const { name, open } = await readSprite(program);
        const { drawing } = open;
        const about = describeDrawing(name, open);
        const { image } = contactSheet(
          drawing.frames.slice(0, 64).map((_, i) => flattenFrame(drawing, i))
        );
        return picture(image, pixels ? `${about}\n\n${pixelText(drawing, pixels)}` : about);
      })
  );
  server.registerTool(
    "studio_sheet",
    {
      title: "See a sheet in Packer",
      description: "A sheet as Packer has packed it now.",
      inputSchema: z.object({ sheet: z.number().int().min(1).default(1) }),
      annotations: reads,
    },
    ({ sheet }) =>
      answer(async () =>
        png(z.string().parse(await ask("sheet", await find("packer"), { sheet })), `Sheet ${sheet}`)
      )
  );
  const readOpenSound = async () => {
    const window = await find("sound");
    const state = soundState.parse(await ask("read", window));
    let work;
    try {
      work = fromSoundFile(state.sound);
    } catch (error) {
      throw new Refusal((error as Error).message);
    }
    return { ...state, window, work, title: `${state.file ?? state.name} in Sound` };
  };
  server.registerTool(
    "studio_sound",
    {
      title: "Read the open sound",
      description:
        "The sound as it is in Sound now, unsaved changes too: its tracks and notes, a picture of them, and how loud it is.",
      annotations: reads,
    },
    () =>
      answer(async () => {
        const { work, title, loudness: loud } = await readOpenSound();
        const about = [describeSound(title, work), loudText(loud)].filter(Boolean).join("\n");
        if (work.recording) return text(about);
        const { image, caption } = soundPicture(work.sound);
        return picture(image, `${about}\nThe picture: ${caption}`);
      })
  );
  if (readOnly) return;

  server.registerTool(
    "studio_open",
    {
      title: "Open something in the studio",
      description:
        "On the user's screen: a work file of the game (in its default program, or the one named), an empty tool, or, with neither, this game's own window.",
      inputSchema: z.object({
        path: z.string().optional().describe("As studio_state lists it"),
        program: z.string().optional().describe("One of the file's programs, such as Pixel"),
        tool: z.enum(["pixel", "piskel", "packer", "sound"]).optional(),
      }),
      annotations: changes,
    },
    ({ path, program, tool }) =>
      answer(async () => {
        const all = windowList.parse(await ask("windows"));
        const isMine = (w: StudioWindow) => w.folder !== null && samePath(w.folder, folder.root);
        const hubs = all.filter((w) => w.tool === "hub");
        const mine = hubs.find(isMine);
        if (!path && !tool) {
          const any = mine ?? hubs.find((w) => w.game === null) ?? hubs[0];
          if (!any) throw new Refusal("The studio's own window isn't open.");
          const said = String(await ask("open", any.window, { folder: folder.root }));
          for (const until = Date.now() + OPENS; Date.now() < until; await later(250)) {
            if (windowList.parse(await ask("windows")).some(isMine)) return text(said);
          }
          throw new Refusal("The game's window didn't open.");
        }
        // An empty tool opens without a game too.
        const from = mine ?? (path ? undefined : hubs.find((w) => w.game === null));
        if (!from) throw new Refusal("Open the game's own window first: studio_open with nothing.");
        const said = String(await ask("open", from.window, { path, program, tool }));
        const opens =
          tool ??
          (["pixel", "piskel", "packer", "sound"] as const).find((t) =>
            said.toLowerCase().endsWith(` in ${t}.`)
          );
        if (!opens) return text(said); // another program, which doesn't say when it is there
        const name = path?.slice(path.lastIndexOf("/") + 1);
        for (const until = Date.now() + OPENS; Date.now() < until; await later(250)) {
          try {
            const { file } = spokenState.parse(await ask("state", await find(opens)));
            if (!name || file === name) return text(said);
          } catch {
            // Still loading.
          }
        }
        throw new Refusal(
          `${TITLES[opens]} doesn't show it yet; the user may have to answer a question there.`
        );
      })
  );
  server.registerTool(
    "studio_game",
    {
      title: "Run the game in the studio",
      description:
        "Starts or stops the game's dev server, shows or hides the game in the studio's window, or plays a level in the running game. The first start asks the user.",
      inputSchema: z.object({
        do: z.enum(["start", "stop", "show", "hide", "play"]),
        file: z.string().optional().describe("For play: the .ldtk file"),
        level: z.string().optional().describe("For play"),
      }),
      annotations: { ...changes, openWorldHint: true },
    },
    (wanted) => answer(async () => text(String(await ask("game", await find("studio"), wanted))))
  );
  server.registerTool(
    "studio_draw",
    {
      title: "Draw in Pixel or Piskel",
      description:
        "Makes changes to the drawing open there, all or none, as one step the user can undo. Takes what drawing_edit takes. Not saved until studio_do save.",
      inputSchema: z.object({ program: inProgram, changes: z.array(drawingChange).min(1) }),
      annotations: changes,
    },
    ({ program, changes: wanted }) =>
      answer(() =>
        folder.inTurn(async () => {
          const { window, name, revision, open } = await readSprite(program);
          changeDrawing(open.drawing, wanted);
          const { data } = await drawingFile("open.aseprite", open.drawing);
          const drawing = Buffer.from(data).toString("base64");
          await ask("draw", window, { drawing, revision });
          return text(`Changed ${describeDrawing(name, open).split("\n")[0]}`);
        })
      )
  );
  server.registerTool(
    "studio_pack",
    {
      title: "Change the pack in Packer",
      description:
        "Changes settings of the pack open in Packer, adds images or drawings of the game to it, or both. Each is a step the user can undo.",
      inputSchema: z.object({
        settings: packSettings.optional(),
        add: z.array(z.string()).optional().describe("PNG, Aseprite or Piskel files of the game"),
      }),
      annotations: changes,
    },
    ({ settings, add }) =>
      answer(async () => {
        const window = await find("packer");
        const files = await Promise.all(
          (add ?? []).map(async (path) => ({
            path,
            data: (await folder.read(path, DRAWINGS)).toString("base64"),
          }))
        );
        if (settings) await ask("settings", window, { settings });
        if (files.length) await ask("add", window, { files });
        return json(await ask("state", window));
      })
  );
  server.registerTool(
    "studio_compose",
    {
      title: "Change the sound in Sound",
      description:
        "Makes changes to the sound open there, all or none, as one step the user can undo. Takes what sound_edit takes. Not saved until studio_do save. Let the user hear it with studio_do play.",
      inputSchema: z.object({ changes: z.array(soundChange).min(1) }),
      annotations: changes,
    },
    ({ changes: wanted }) =>
      answer(() =>
        folder.inTurn(async () => {
          const { window, work, title, revision } = await readOpenSound();
          const next = changeSound(work, wanted);
          const { loudness: loud } = changedSound.parse(
            await ask("change", window, { sound: toSoundFile(next), revision })
          );
          return text(
            [`Changed ${describeSound(title, next)}`, loudText(loud)].filter(Boolean).join("\n")
          );
        })
      )
  );
  server.registerTool(
    "studio_do",
    {
      title: "Undo, save or send to the game",
      description:
        "In Pixel, Piskel, Packer or Sound: undo or redo a step, save the work, or send it to the game where its gs2d.json says (not from Piskel). In Sound also play the sound to the user, or stop it. The answer's message is what the tool told the user.",
      inputSchema: z.object({
        tool: z.enum(["pixel", "piskel", "packer", "sound"]),
        do: z.enum(["undo", "redo", "save", "send", "play", "stop"]),
      }),
      annotations: { ...changes, destructiveHint: true },
    },
    ({ tool, do: what }) =>
      answer(async () => {
        const { message, file, unsaved } = spokenState.parse(await ask(what, await find(tool)));
        return json({ message, file, unsaved });
      })
  );
}
