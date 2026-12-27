import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { Refusal } from "./folder";

/** Aseprite, LDtk and Paint as installed on this computer. */

export const PROGRAMS = {
  aseprite: { name: "Aseprite", opens: [".aseprite", ".ase", ".png"], from: "ASEPRITE_PATH" },
  ldtk: { name: "LDtk", opens: [".ldtk"], from: "LDTK_PATH" },
  paint: { name: "Paint", opens: [".png"], from: "" },
} as const;
export type Program = keyof typeof PROGRAMS;

const there = (path: string) => {
  try {
    lstatSync(path); // Paint is a link of a kind that can't be followed
    return true;
  } catch {
    return false;
  }
};

/** Full paths only, so a program in the game's folder is never taken for one. */
function placesOf(program: Program): string[] {
  const env = process.env;
  const local = env.LOCALAPPDATA ?? "";
  const files = env.ProgramFiles ?? "C:\\Program Files";
  const steam = join(
    env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
    "Steam/steamapps/common"
  );
  if (program === "paint") {
    return [
      join(local, "Microsoft/WindowsApps/mspaint.exe"),
      join(env.SystemRoot ?? "C:\\Windows", "System32/mspaint.exe"),
    ];
  }
  if (program === "ldtk") return [join(local, "Programs/ldtk/LDtk.exe")];
  return [join(files, "Aseprite/Aseprite.exe"), join(steam, "Aseprite/Aseprite.exe")];
}

export function programPath(program: Program): string {
  const { name, from } = PROGRAMS[program];
  const given = from && process.env[from];
  const found = (given ? [given] : process.platform === "win32" ? placesOf(program) : []).find(
    there
  );
  if (found) return found;
  throw new Refusal(
    `${name} wasn't found on this computer.${from && ` Set ${from} to where it is.`}`
  );
}

/** Starts a program with a file, for the person at the computer; it outlives the server. */
export async function openIn(program: Program, file: string): Promise<void> {
  const child = spawn(programPath(program), [file], {
    cwd: homedir(),
    detached: true,
    stdio: "ignore",
  });
  await new Promise<void>((done, fail) => {
    child.once("spawn", done);
    child.once("error", () => fail(new Refusal(`${PROGRAMS[program].name} didn't start.`)));
  });
  child.unref();
}

const TIME = 60_000;
const MOST_TEXT = 20_000;

/** Runs a Lua script in Aseprite without its window; what it prints comes back. */
export async function runScript(script: string, folder: string): Promise<string> {
  const aseprite = programPath("aseprite");
  const file = join(tmpdir(), `gs2d-${randomUUID()}.lua`);
  await writeFile(file, script);
  try {
    return await new Promise<string>((done, fail) => {
      const child = spawn(aseprite, ["-b", "--script", file], {
        cwd: folder,
        timeout: TIME,
        windowsHide: true,
      });
      let out = "";
      const add = (chunk: Buffer) => {
        if (out.length < MOST_TEXT) out += chunk.toString();
      };
      child.stdout.on("data", add);
      child.stderr.on("data", add);
      child.once("error", () => fail(new Refusal("Aseprite didn't start.")));
      child.once("close", (code, signal) => {
        const text = out.replaceAll(file, "script.lua").slice(0, MOST_TEXT).trim();
        if (signal) fail(new Refusal(`The script took over ${TIME / 1000} s and was stopped.`));
        else if (code) fail(new Refusal(text || `Aseprite ended with ${code}.`));
        else done(text || "The script ran; it printed nothing.");
      });
    });
  } finally {
    await rm(file, { force: true });
  }
}
