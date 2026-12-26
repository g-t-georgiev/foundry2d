import { isNativeFolder, openDesign } from "./native";

/** Programs that own design files of a game (roadmap decision 15), which the app starts. */
export type DesktopTool = "LDtk" | "Aseprite";

/** The program a design file belongs to, from its name. */
export function desktopToolFor(name: string): DesktopTool | null {
  if (/\.ldtk$/i.test(name)) return "LDtk";
  return /\.(aseprite|ase)$/i.test(name) ? "Aseprite" : null;
}

/** Opens a file of the game's folder in its program. Returns what to tell the user. */
export async function openInDesktop(
  dir: unknown,
  path: string,
  tool: DesktopTool
): Promise<string> {
  const byHand = `Open ${path} from the game's folder yourself.`;
  // The pages in a browser, as they are developed: nothing there starts a program.
  if (!isNativeFolder(dir)) return byHand;
  try {
    await openDesign(dir, path);
    return `Opening ${path} in ${tool}.`;
  } catch (error) {
    return `${(error as Error).message} ${byHand}`;
  }
}
