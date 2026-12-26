import { isNativeFolder, openDesign } from "./native";

/**
 * Files other programs own (roadmap decision 15). The studio can't start a
 * program from the browser, so it asks the game's dev server to, through
 * the `gs2dOpenFiles` plugin (packages/workspace/vite/openFiles.ts). The
 * desktop app starts it itself.
 */
export type DesktopTool = "LDtk" | "Aseprite";

/** The program a design file belongs to, from its name. */
export function desktopToolFor(name: string): DesktopTool | null {
  if (/\.ldtk$/i.test(name)) return "LDtk";
  return /\.(aseprite|ase)$/i.test(name) ? "Aseprite" : null;
}

/** Opens a file of the game's folder in its program. Returns what to tell the user. */
export async function openInDesktop(
  devServer: string | undefined,
  path: string,
  tool: DesktopTool,
  /** The game's folder; the desktop app's own kind needs no dev server. */
  dir?: unknown
): Promise<{ opened: boolean; message: string }> {
  const byHand = `Or open ${path} from the game's folder yourself.`;
  if (isNativeFolder(dir)) {
    try {
      await openDesign(dir, path);
      return { opened: true, message: `Opening ${path} in ${tool}.` };
    } catch (error) {
      return { opened: false, message: `${(error as Error).message} ${byHand}` };
    }
  }
  if (!devServer) {
    return {
      opened: false,
      message: `To open ${tool} from here, add "devServer" to the game's gs2d.json. ${byHand}`,
    };
  }
  let response: Response;
  try {
    // Plain text keeps it a simple request; the server decides by the page's origin.
    response = await fetch(new URL("/__gs2d/open", devServer), {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ path }),
    });
  } catch {
    return {
      opened: false,
      message: `The game's dev server doesn't answer at ${devServer}. Start it and try again. ${byHand}`,
    };
  }
  const answer = (await response.json().catch(() => null)) as {
    opened?: string;
    error?: string;
  } | null;
  if (response.ok && answer?.opened)
    return { opened: true, message: `Opening ${path} in ${tool}.` };
  const why = answer?.error ?? "The game's dev server doesn't have the gs2dOpenFiles plugin.";
  return { opened: false, message: `${why} ${byHand}` };
}
