import { readAsepriteLayers, writeAseprite } from "@gs2d/formats";
import { answerAgents, bytesFromBase64, bytesToBase64, type ProjectSession } from "@gs2d/workspace";
import { drawingFromSprite, spriteFromDrawing } from "./io/aseprite";
import type { Sprite } from "./model/Sprite";

/** A drawing program of the studio: Pixel, and Piskel in its frame. */
export interface AgentDrawing {
  session: ProjectSession;
  name(): string;
  /** What it told the user last. */
  message(): string;
  /** Another number after each change, so an agent can't put back what the user drew since. */
  revision(): number;
  /** The frame shown, from 1. */
  frame(): number;
  sprite(): Sprite;
  /** Puts a changed drawing in place, as one step to undo. */
  draw(sprite: Sprite): void;
  undo(): void;
  redo(): void;
  save(): Promise<void>;
  send?(): Promise<void>;
}

/**
 * What a drawing program does for AI agents (roadmap 15.2). An agent gets the
 * open sprite as an Aseprite drawing and gives it back changed.
 */
export function letAgentsDraw(app: AgentDrawing): void {
  const state = () => {
    const { fileName, copyOf, libraryId, dirty } = app.session.state;
    return {
      name: app.name(),
      file: fileName,
      copyOf,
      inLibrary: libraryId !== null,
      unsaved: dirty,
      frame: app.frame(),
      revision: app.revision(),
      message: app.message(),
    };
  };
  answerAgents({
    state,
    read: async () => {
      const now = state();
      const bytes = await writeAseprite(drawingFromSprite(app.sprite()));
      return { ...now, drawing: await bytesToBase64(new Blob([bytes as Uint8Array<ArrayBuffer>])) };
    },
    draw: async ({ drawing, revision }) => {
      const { drawing: next } = await readAsepriteLayers(bytesFromBase64(String(drawing)));
      // Nothing waits from here on, so nothing comes between.
      if (revision !== app.revision()) {
        throw new Error(
          "The user changed the drawing meanwhile. Read it again, and try once more."
        );
      }
      app.draw(spriteFromDrawing(next));
      return state();
    },
    undo: () => (app.undo(), state()),
    redo: () => (app.redo(), state()),
    save: async () => (await app.save(), state()),
    send: async () => {
      if (!app.send) throw new Error("Save it here, and send it from Pixel or Packer.");
      await app.send();
      return state();
    },
  });
}
