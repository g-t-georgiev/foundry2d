import { readAsepriteLayers, writeAseprite } from "@gs2d/formats";
import { answerAgents, bytesFromBase64, bytesToBase64 } from "@gs2d/workspace";
import type Application from "./Application";
import { drawingFromSprite, spriteFromDrawing } from "./io/aseprite";
import { ReplaceSpriteCommand } from "./model/commands";

/**
 * What Pixel does for AI agents (roadmap 15.2). An agent gets the open
 * sprite as an Aseprite drawing and gives it back changed, which is one step
 * to undo.
 */
export function letAgentsDraw(app: Application): void {
  /** Counts changes, so an agent can't put back what the user drew since. */
  let revision = 0;
  app.history.onChange(() => revision++);
  app.sprite.events.on("settings:changed", () => revision++);
  app.sprite.events.on("palette:changed", () => revision++);

  const state = () => {
    const { fileName, copyOf, libraryId, dirty } = app.session.state;
    return {
      name: app.spriteName,
      file: fileName,
      copyOf,
      inLibrary: libraryId !== null,
      unsaved: dirty,
      frame: app.sprite.currentIndex + 1,
      revision,
      message: document.querySelector("#messageDisplay")?.textContent ?? "",
    };
  };
  answerAgents({
    state,
    read: async () => {
      const now = state();
      const bytes = await writeAseprite(drawingFromSprite(app.sprite));
      return { ...now, drawing: await bytesToBase64(new Blob([bytes as Uint8Array<ArrayBuffer>])) };
    },
    draw: async ({ drawing, revision: read }) => {
      const { drawing: next } = await readAsepriteLayers(bytesFromBase64(String(drawing)));
      // Nothing waits from here on, so nothing comes between.
      if (read !== revision) {
        throw new Error(
          "The user changed the drawing meanwhile. Read it again, and try once more."
        );
      }
      app.workspace.input.cancelStroke();
      app.selection.set(null);
      app.history.execute(new ReplaceSpriteCommand(app.sprite, spriteFromDrawing(next)));
      return state();
    },
    undo: () => (app.undo(), state()),
    redo: () => (app.redo(), state()),
    save: async () => (await app.save(), state()),
    send: async () => (await app.sendTo("game"), state()),
  });
}
