import { Buffer } from "node:buffer";
import { encodePng, type RgbaImage } from "@gs2d/atlas";
import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { validateManifest, type GameManifest } from "@gs2d/contracts";
import * as z from "zod";
import { safeId } from "../../sound/src/model/sound";
import { SOUND_EXTENSION } from "../../sound/src/io/soundFile";
import { checkFolder, checkLines } from "../../packer/node/checkFolder";
import { packGame, reportLines } from "../../packer/node/packGame";
import {
  changeDrawing,
  describeDrawing,
  drawingChange,
  drawingFile,
  DRAWINGS,
  looks,
  newDrawing,
  oneFrame,
  pixelsAt,
  pixelText,
  readDrawing,
} from "./drawings";
import type { Folder } from "./folder";
import { Refusal } from "./folder";
import { patchJson } from "./jsonText";
import {
  changeProject,
  describeLevel,
  describeProject,
  drawLevel,
  levelChange,
  openProject,
} from "./levels";
import { contactSheet } from "./picture";
import {
  AUDIO,
  changeSound,
  describeSound,
  newSound,
  readSound,
  soundChange,
  soundFile,
  soundGameFiles,
  soundPicture,
  SOUNDS,
} from "./sounds";
import { addStudioTools } from "./studio";
import { openIn, PROGRAMS, runScript, type Program } from "./programs";

export const GROUPS = ["game", "levels", "drawings", "sounds", "programs", "studio"] as const;
export type Group = (typeof GROUPS)[number];

export interface ServerOptions {
  folder: Folder;
  groups: readonly Group[];
  /** Only tools that change nothing. */
  readOnly: boolean;
  /** Aseprite's scripts can reach every file of the computer, so they are asked for. */
  scripts: boolean;
}

const LEVELS = [".ldtk"] as const;

const INSTRUCTIONS = `Works on the files of one 2D game: levels made with LDtk, drawings of Aseprite and Piskel, PNG images, and the packs and sounds of Game Studio 2D.
Paths are relative to the game's folder. Look at a picture after you draw. You can't hear sounds: say so, and let the user listen. Then run game_check when you are done.
Changes go straight into the files. If the user has a file open with unsaved work in LDtk, Aseprite, Piskel or the studio, saving there would undo yours: ask them to save first and to open it again after.
The studio_ tools work in Game Studio 2D as it is open on the user's screen; the others need no program.`;

const text = (value: string): CallToolResult => ({ content: [{ type: "text", text: value }] });

const picture = async (image: RgbaImage, caption: string): Promise<CallToolResult> => ({
  content: [
    {
      type: "image",
      data: Buffer.from(await encodePng(image)).toString("base64"),
      mimeType: "image/png",
    },
    { type: "text", text: caption },
  ],
});

/** Refusals are answers for the agent; anything else is a fault and says no more than that. */
async function answer(work: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof Refusal)) console.error(error);
    const message = error instanceof Error ? error.message : String(error);
    return { ...text(message), isError: true };
  }
}

const reads = { readOnlyHint: true, openWorldHint: false } as const;
const changes = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;
const adds = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

export function createServer({ folder, groups, readOnly, scripts }: ServerOptions): McpServer {
  const server = new McpServer(
    { name: "game-studio-2d", title: "Game Studio 2D", version: "0.1.0" },
    { instructions: INSTRUCTIONS }
  );
  const has = (group: Group) => groups.includes(group);

  if (has("game")) {
    server.registerTool(
      "game_files",
      {
        title: "List the game's files",
        description: "Lists the game's levels, drawings, images, sounds and packs.",
        annotations: reads,
      },
      () =>
        answer(async () => {
          const files = await folder.list([
            ...LEVELS,
            ...DRAWINGS,
            SOUND_EXTENSION,
            ".sound.json",
            ...AUDIO,
            ".gs2dpack",
            "gs2d.json",
          ]);
          return text(files.join("\n") || "There are no levels, drawings, sounds or packs yet.");
        })
    );
    server.registerTool(
      "game_check",
      {
        title: "Check the game",
        description:
          "Checks the game's levels, sheets, drawings and sounds against what its gs2d.json asks for. Changes nothing.",
        annotations: reads,
      },
      () =>
        answer(async () => {
          await folder.read("gs2d.json", [".json"]);
          const report = await checkFolder(folder.root);
          return text([report.game, ...checkLines(report)].join("\n"));
        })
    );
    if (!readOnly) {
      server.registerTool(
        "game_pack",
        {
          title: "Pack the drawings",
          description:
            "Packs the Aseprite drawings beside each .gs2dpack file into the sheets the game loads, as its gs2d.json says.",
          annotations: { ...changes, idempotentHint: true },
        },
        () =>
          answer(() =>
            folder.inTurn(async () => {
              await folder.read("gs2d.json", [".json"]);
              const reports = await packGame(folder.root);
              const lines = reports.flatMap(reportLines);
              return {
                ...text(lines.join("\n") || "No pack asks for the drawings beside it."),
                isError: reports.some((r) => r.error),
              };
            })
          )
      );
    }
  }

  if (has("levels")) {
    const path = z.string().describe("The .ldtk file");
    const project = async (file: string) =>
      openProject((await folder.read(file, LEVELS)).toString("utf8"));
    server.registerTool(
      "level_read",
      {
        title: "Read an LDtk project",
        description:
          "Without a level: the project's levels, layers with their values, and entities with their fields. With one: its cells as rows of text and its entities with their ids.",
        inputSchema: z.object({
          path,
          level: z.string().optional(),
          entities: z.array(z.string()).optional().describe("Only these kinds, each one listed"),
        }),
        annotations: reads,
      },
      ({ path: file, level, entities }) =>
        answer(async () => {
          const json = await project(file);
          return text(level ? describeLevel(json, level, entities) : describeProject(json));
        })
    );
    server.registerTool(
      "level_picture",
      {
        title: "See a level",
        description: "A plan of a level: its cells and entities in the colours they have in LDtk.",
        inputSchema: z.object({
          path,
          level: z.string(),
          scale: z.number().int().min(1).max(8).default(2),
        }),
        annotations: reads,
      },
      ({ path: file, level, scale }) =>
        answer(async () => {
          const json = await project(file);
          const plan = drawLevel(json, level, 1);
          const most = Math.max(1, Math.floor(1600 / Math.max(plan.width, plan.height)));
          const used = Math.min(scale, most);
          return picture(drawLevel(json, level, used), `${level}, ${used} pixels for each one`);
        })
    );
    if (!readOnly) {
      server.registerTool(
        "level_edit",
        {
          title: "Change an LDtk project",
          description:
            "Makes changes to an .ldtk file, all or none, in order. The rest of the file stays as LDtk wrote it.",
          inputSchema: z.object({ path, changes: z.array(levelChange).min(1) }),
          annotations: changes,
        },
        ({ path: file, changes: wanted }) =>
          answer(() =>
            folder.inTurn(async () => {
              const was = await folder.read(file, LEVELS);
              const old = was.toString("utf8");
              const { next, done } = changeProject(openProject(old), wanted);
              await folder.write(file, LEVELS, patchJson(old, next), was);
              return text(done.join("\n"));
            })
          )
      );
    }
  }

  if (has("drawings")) {
    const path = z.string().describe("An .aseprite, .ase, .piskel or .png file");
    server.registerTool(
      "drawing_read",
      {
        title: "Read a drawing",
        description:
          "A drawing's size, layers, frames and tags; with pixels, also a frame as rows of characters, in the form drawing_edit's paint takes.",
        inputSchema: z.object({
          path,
          pixels: pixelsAt.optional(),
        }),
        annotations: reads,
      },
      ({ path: file, pixels }) =>
        answer(async () => {
          const open = await readDrawing(file, await folder.read(file, DRAWINGS));
          const about = describeDrawing(file, open);
          return text(pixels ? `${about}\n\n${pixelText(open.drawing, pixels)}` : about);
        })
    );
    server.registerTool(
      "drawing_picture",
      {
        title: "See a drawing",
        description:
          "A drawing enlarged; several frames stand in rows, with a pink line between them. A gray checkerboard shows through where it is empty.",
        inputSchema: z.object({
          path,
          frames: z.array(z.number().int().min(1)).optional().describe("All without it"),
          scale: z.number().int().min(1).max(32).optional(),
        }),
        annotations: reads,
      },
      ({ path: file, frames, scale }) =>
        answer(async () => {
          const all = await looks(file, await folder.read(file, DRAWINGS));
          const wanted = (frames ?? all.map((_, i) => i + 1)).slice(0, 64);
          const missing = wanted.find((f) => !all[f - 1]);
          if (missing || !wanted.length) {
            throw new Refusal(`There is no frame ${missing ?? ""}; there are ${all.length}.`);
          }
          const { image, scale: used } = contactSheet(
            wanted.map((f) => all[f - 1]),
            scale
          );
          return picture(
            image,
            `${file}, frames ${wanted.join(", ")}, ${used} pixels for each one`
          );
        })
    );
    if (!readOnly) {
      const added = "The path must be new.";
      server.registerTool(
        "drawing_create",
        {
          title: "Create a drawing",
          description: `Creates an empty drawing, and makes changes to it if given. ${added}`,
          inputSchema: z.object({
            path,
            width: z.number().int().min(1).max(4096),
            height: z.number().int().min(1).max(4096),
            changes: z.array(drawingChange).optional().describe("As in drawing_edit"),
          }),
          annotations: adds,
        },
        ({ path: file, width, height, changes: wanted = [] }) =>
          answer(() =>
            folder.inTurn(async () => {
              await folder.at(file, DRAWINGS);
              const drawing = newDrawing(width, height);
              changeDrawing(drawing, wanted);
              const { data, lost } = await drawingFile(file, drawing);
              if (lost.length) throw new Refusal(`Nothing was created: ${lost.join("; ")}.`);
              await folder.write(file, DRAWINGS, data, null);
              return text(`Created ${describeDrawing(file, { drawing, lost: [] }).split("\n")[0]}`);
            })
          )
      );
      server.registerTool(
        "drawing_edit",
        {
          title: "Change a drawing",
          description:
            "Makes changes to a drawing, all or none, in order: pixels, frames, layers and tags.",
          inputSchema: z.object({ path, changes: z.array(drawingChange).min(1) }),
          annotations: changes,
        },
        ({ path: file, changes: wanted }) =>
          answer(() =>
            folder.inTurn(async () => {
              const was = await folder.read(file, DRAWINGS);
              const { drawing, lost, piskel } = await readDrawing(file, was);
              if (lost.length) {
                const how = scripts ? "use aseprite_script" : "it has to be changed in Aseprite";
                throw new Refusal(`It would lose ${lost.join("; ")}; ${how}.`);
              }
              changeDrawing(drawing, wanted);
              const { data, lost: cannot } = await drawingFile(file, drawing, piskel);
              if (cannot.length) throw new Refusal(`Nothing was changed: ${cannot.join("; ")}.`);
              await folder.write(file, DRAWINGS, data, was);
              return text(`Changed ${describeDrawing(file, { drawing, lost: [] }).split("\n")[0]}`);
            })
          )
      );
      server.registerTool(
        "drawing_save_as",
        {
          title: "Save a drawing in another format",
          description: `Writes a drawing as a new file in the format its ending names, such as an Aseprite drawing for Piskel; the answer says what that format can't hold. ${added}`,
          inputSchema: z.object({
            path,
            to: z.string(),
            frame: z.number().int().min(1).optional().describe("Only this frame; for PNG"),
          }),
          annotations: adds,
        },
        ({ path: file, to, frame }) =>
          answer(() =>
            folder.inTurn(async () => {
              await folder.at(to, DRAWINGS);
              const { drawing, lost } = await readDrawing(file, await folder.read(file, DRAWINGS));
              const png = to.toLowerCase().endsWith(".png");
              if (png && !frame && drawing.frames.length > 1) {
                throw new Refusal("A PNG has one frame; say which.");
              }
              const saved = png || frame ? oneFrame(drawing, frame ?? 1) : drawing;
              const { data, lost: cannot } = await drawingFile(to, saved);
              await folder.write(to, DRAWINGS, data, null);
              const left = [...(png ? [] : lost), ...cannot];
              return text(`Wrote ${to}.${left.length ? ` Not kept: ${left.join("; ")}.` : ""}`);
            })
          )
      );
    }
  }

  if (has("sounds")) {
    const path = z
      .string()
      .describe(
        "A .gs2dsound work file, or the .sound.json a game reads; the work file if both are there"
      );
    server.registerTool(
      "sound_read",
      {
        title: "Read a sound",
        description:
          "A sound's tracks and notes: when each starts, how long it lasts, its pitch and bends. Of a recording, the sounds cut out of it.",
        inputSchema: z.object({
          path,
          track: z.number().int().min(1).optional().describe("Only this one"),
        }),
        annotations: reads,
      },
      ({ path: file, track }) =>
        answer(async () =>
          text(describeSound(file, readSound(file, await folder.read(file, SOUNDS)), track))
        )
    );
    server.registerTool(
      "sound_picture",
      {
        title: "See a sound's notes",
        description:
          "A sound's notes over time and pitch, each track in its colour, louder ones thicker.",
        inputSchema: z.object({ path }),
        annotations: reads,
      },
      ({ path: file }) =>
        answer(async () => {
          const { sound, recording } = readSound(file, await folder.read(file, SOUNDS));
          if (recording) throw new Refusal("It is a recording; it has no notes to show.");
          const { image, caption } = soundPicture(sound);
          return picture(image, `${file}: ${caption}`);
        })
    );
    if (!readOnly) {
      server.registerTool(
        "sound_create",
        {
          title: "Create a sound",
          description:
            "Creates a sound with one empty track, and makes changes to it. Make a .gs2dsound file where the game keeps its work files, then sound_send. The path must be new.",
          inputSchema: z.object({
            path: z.string().describe("A .gs2dsound file; its name is the sound's"),
            set: z
              .string()
              .regex(/^[A-Za-z0-9_-]+$/)
              .optional()
              .describe("The game's sound set it belongs to, whose version of a sound this is"),
            changes: z.array(soundChange).min(1).describe("As in sound_edit"),
          }),
          annotations: adds,
        },
        ({ path: file, set, changes: wanted }) =>
          answer(() =>
            folder.inTurn(async () => {
              const ending = [SOUND_EXTENSION];
              await folder.at(file, ending);
              const name = file.slice(Math.max(...["/", "\\"].map((s) => file.lastIndexOf(s))) + 1);
              const id = safeId(name.slice(0, -SOUND_EXTENSION.length));
              const work = changeSound(newSound(id, set), wanted);
              await folder.write(file, ending, soundFile(file, work), null);
              return text(`Created ${describeSound(file, work)}`);
            })
          )
      );
      server.registerTool(
        "sound_edit",
        {
          title: "Change a sound",
          description:
            "Makes changes to a sound's tracks, notes and waves, all or none, in order. Notes are numbered by their time, again after each change. The game gets a changed .gs2dsound with sound_send.",
          inputSchema: z.object({ path, changes: z.array(soundChange).min(1) }),
          annotations: changes,
        },
        ({ path: file, changes: wanted }) =>
          answer(() =>
            folder.inTurn(async () => {
              const was = await folder.read(file, SOUNDS);
              const work = changeSound(readSound(file, was), wanted);
              await folder.write(file, SOUNDS, soundFile(file, work), was);
              return text(`Changed ${describeSound(file, work)}`);
            })
          )
      );
      server.registerTool(
        "sound_send",
        {
          title: "Send a sound to the game",
          description:
            "Writes the file the game reads from a .gs2dsound work file, where its gs2d.json says. Only notes (.sound.json); audio files are made by the open studio.",
          inputSchema: z.object({ path: z.string().describe("The .gs2dsound file") }),
          annotations: { ...changes, idempotentHint: true },
        },
        ({ path: file }) =>
          answer(() =>
            folder.inTurn(async () => {
              const manifest: unknown = JSON.parse(
                (await folder.read("gs2d.json", [".json"])).toString("utf8")
              );
              const { errors } = validateManifest(manifest);
              if (errors.length) throw new Refusal(`gs2d.json has problems: ${errors[0]}`);
              const work = readSound(file, await folder.read(file, [SOUND_EXTENSION]));
              const files = await soundGameFiles(manifest as GameManifest, work);
              const endings = [".json", ...AUDIO];
              for (const { path: to, data } of files) {
                const was = await folder.read(to, endings).catch((error: unknown) => {
                  if (error instanceof Refusal) return null;
                  throw error;
                });
                await folder.write(to, endings, data, was);
              }
              return text(`Wrote ${files.map((f) => f.path).join(", ")}.`);
            })
          )
      );
    }
  }

  if (has("programs") && !readOnly) {
    server.registerTool(
      "program_open",
      {
        title: "Open a file for the user",
        description:
          "Opens a file on the user's screen in Aseprite (.aseprite, .ase, .png), LDtk (.ldtk) or Paint (.png). Only when the user wants to see or edit it there.",
        inputSchema: z.object({
          path: z.string(),
          program: z.enum(Object.keys(PROGRAMS) as [Program, ...Program[]]),
        }),
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
      },
      ({ path: file, program }) =>
        answer(async () => {
          const { opens, name } = PROGRAMS[program];
          await folder.read(file, opens);
          await openIn(program, await folder.at(file, opens));
          return text(`Opened ${file} in ${name}.`);
        })
    );
  }
  if (has("studio")) addStudioTools(server, { folder, readOnly, answer, text, picture });
  if (scripts && !readOnly) {
    server.registerTool(
      "aseprite_script",
      {
        title: "Run a script in Aseprite",
        description:
          "Runs a Lua script in Aseprite without its window, in the game's folder; what it prints comes back. For what drawing_edit can't do: groups, blend modes, tilemaps, indexed colours. Work only on files of the game.",
        inputSchema: z.object({ script: z.string() }),
        annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
      },
      ({ script }) =>
        answer(() => folder.inTurn(async () => text(await runScript(script, folder.root))))
    );
  }
  return server;
}
