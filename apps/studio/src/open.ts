import {
  installNative,
  isNativeFolder,
  openGameFolder,
  openLaunchedFiles,
  openStudioStorage,
  sendFileToTool,
  toolForFile,
  withGame,
  type FileHandleLike,
} from "@gs2d/workspace";

/*
 * The page that opens the files the desktop app is started with, in a window
 * nobody sees: each goes straight to its tool, for the game it belongs to,
 * and a game's folder to that game's window.
 */

installNative();
const storage = await openStudioStorage();

/** The game a file is for: the one whose folder it is in. */
async function gameOf(file: FileHandleLike): Promise<string | null> {
  for (const { id, handle } of await storage.games.list()) {
    if (isNativeFolder(handle) && (await handle.resolve(file))) return id;
  }
  return null;
}

await openLaunchedFiles(async (file) => {
  if (isNativeFolder(file)) {
    const game = await openGameFolder(storage, file);
    return game ? withGame("./", game.record.id) : "./";
  }
  const tool = toolForFile(file.name);
  if (!tool) return `./?unopened=${encodeURIComponent(file.name)}`;
  return sendFileToTool(storage, file, tool, new URL("./", location.href), await gameOf(file));
});
