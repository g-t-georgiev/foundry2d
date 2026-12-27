import { isNativeFolder, openDesign, type Program, type Programs } from "./native";
import { toolForFile, type ToolId } from "./tools";

/** Programs that own design files of a game (roadmap decision 15), which the app starts. */
export type DesktopTool = "LDtk" | "Aseprite";

/** The program a design file belongs to, from its name. */
export function desktopToolFor(name: string): DesktopTool | null {
  if (/\.ldtk$/i.test(name)) return "LDtk";
  return /\.(aseprite|ase)$/i.test(name) ? "Aseprite" : null;
}

/**
 * Opens a file of the game's folder in its program, or in the one at
 * `program`, called `name`. Returns what to tell the user.
 */
export async function openInDesktop(
  dir: unknown,
  path: string,
  name: string,
  program: string | null = null
): Promise<string> {
  const byHand = `Open ${path} from the game's folder yourself.`;
  // The pages in a browser, as they are developed: nothing there starts a program.
  if (!isNativeFolder(dir)) return byHand;
  try {
    await openDesign(dir, path, program);
    return `Opening ${path} in ${name}.`;
  } catch (error) {
    return `${(error as Error).message} ${byHand}`;
  }
}

/** Something that opens a file: a tool of the studio, or a program. */
export type OpenTarget =
  | { name: string; tool: ToolId }
  /** `path` is `null` for the system's own choice. */
  | { name: string; path: string | null };

/** What the user has drawings open in: the system's choice, a tool of the studio or another program. */
export type ProgramChoice = "system" | "pixel" | "piskel" | Program;

const TOOL_NAMES: Record<ToolId, string> = {
  pixel: "Pixel",
  packer: "Packer",
  piskel: "Piskel",
  sound: "Sound",
};

export const sameProgram = (a: Program, b: Program | null): boolean =>
  a.path.toLowerCase() === b?.path.toLowerCase();

/** What opens a file: its default first, then the other choices. */
export function targetsFor(
  name: string,
  /** Whether the app can hand this file to a program; a browser can't. */
  native: boolean,
  choice: ProgramChoice,
  /** What this computer has for drawings. */
  { default: systems, others }: Programs
): OpenTarget[] {
  const own = toolForFile(name);
  const program = desktopToolFor(name);
  const target = (tool: ToolId): OpenTarget => ({ name: TOOL_NAMES[tool], tool });
  const tools: OpenTarget[] = own ? [target(own)] : [];
  if (own === "pixel" && program) tools.push(target("piskel"));
  if (own === "piskel") tools.push(target("pixel"));
  if (!program || (own && !native)) return tools;
  // Levels are LDtk's: nothing else edits them.
  if (!own) return [{ name: program, path: null }];
  const system: OpenTarget = { name: systems?.name ?? program, path: null };
  if (choice === "pixel") return [...tools, system, ...others];
  if (choice === "piskel") return [target("piskel"), system, target("pixel"), ...others];
  if (choice === "system" || sameProgram(choice, systems)) return [system, ...others, ...tools];
  return [choice, system, ...others.filter((p) => !sameProgram(p, choice)), ...tools];
}

const isProgram = (value: unknown): value is Program =>
  typeof (value as Program | null)?.name === "string" &&
  typeof (value as Program | null)?.path === "string";

/** The choice as it was kept; anything unreadable is the system's. */
export function readProgramChoice(text: string | null): ProgramChoice {
  try {
    const { drawings } = JSON.parse(text ?? "{}") as { drawings?: unknown };
    if (drawings === "pixel" || drawings === "piskel") return drawings;
    if (isProgram(drawings)) return { name: drawings.name, path: drawings.path };
  } catch {
    // As if nothing was chosen.
  }
  return "system";
}
