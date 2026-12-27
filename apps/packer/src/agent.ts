import { answerAgents, bytesFromBase64, bytesToBase64 } from "@gs2d/workspace";
import type Application from "./Application";
import { toCanvas } from "./canvas";
import type { PackSettings } from "./model/settings";

/** Packing takes a moment after each change; past this, something is wrong. */
const PACKS = 20_000;

/** What Packer does for AI agents (roadmap 15.2). */
export function letAgentsPack(app: Application): void {
  const packed = async () => {
    const until = Date.now() + PACKS;
    while (app.packing) {
      if (Date.now() > until) throw new Error("Packing takes too long.");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  const state = async () => {
    await packed();
    const { project, atlas, animations } = app;
    const { fileName, libraryId, dirty } = app.session.state;
    const text = (id: string) => document.querySelector(id)?.textContent ?? "";
    return {
      name: project.name,
      file: fileName,
      inLibrary: libraryId !== null,
      unsaved: dirty,
      settings: project.settings,
      sprites: project.sprites.map((s) => s.name),
      animations: animations.map((a) => `${a.name} (${a.frames.length})`),
      sheets: atlas?.sheets.map(({ image }) => `${image.width}×${image.height}`) ?? [],
      fill: atlas ? Math.round(atlas.fillRate * 100) : null,
      problem: text("#packError"),
      message: text("#statMessage"),
    };
  };
  answerAgents({
    state,
    sheet: async ({ sheet }) => {
      await packed();
      const image = app.atlas?.sheets[Number(sheet) - 1]?.image;
      if (!image) {
        throw new Error(
          `There is no sheet ${String(sheet)}; there are ${app.atlas?.sheets.length ?? 0}.`
        );
      }
      const canvas = toCanvas(image);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("The sheet can't be shown.");
      return bytesToBase64(blob);
    },
    settings: ({ settings }) => {
      app.project.setSettings(settings as Partial<PackSettings>);
      return state();
    },
    add: async ({ files }) => {
      await app.importFiles(
        (files as { path: string; data: string }[]).map(({ path, data }) => ({
          path,
          file: new File([bytesFromBase64(data)], path.slice(path.lastIndexOf("/") + 1)),
        }))
      );
      return state();
    },
    undo: () => (app.history.undo(), state()),
    redo: () => (app.history.redo(), state()),
    save: async () => {
      await packed();
      await app.files.save();
      return state();
    },
    send: async () => {
      await packed();
      await app.export("game");
      return state();
    },
  });
}
