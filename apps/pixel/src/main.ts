/// <reference types="vite/client" />
import { installNative, openStudioStorage } from "@gs2d/workspace";
import { assertPixelByteOrder } from "@gs2d/core";
import Application from "./Application";
import { letAgentsDraw } from "./agent";
import { setupHelp } from "./help";

assertPixelByteOrder();
installNative();

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;

const app = new Application(
  {
    viewport: $<HTMLElement>("#viewport"),
    canvas: $<HTMLCanvasElement>("#paintCanvas"),
    viewControls: $<HTMLElement>("#viewControls"),
    layersPanel: $("layers-panel"),
    projectBrowser: $("project-browser"),
    timeline: $<HTMLElement>("#timeline"),
    previewCanvas: $<HTMLCanvasElement>("#previewCanvas"),
    previewToggle: document.querySelector<HTMLButtonElement>("#previewPlay"),
    exportDialog: $<HTMLDialogElement>("#exportDialog"),
    previewTag: $<HTMLElement>("#previewTag"),
    tagDialog: $<HTMLDialogElement>("#tagDialog"),
    lossDialog: $<HTMLDialogElement>("#lossDialog"),
    paletteRoot: $<HTMLElement>(".palette").parentElement!,
  },
  await openStudioStorage()
);

setupHelp(app.ready);

// Exposed for debugging from devtools.
Object.assign(window, { foundry: app });
let revision = 0;
app.history.onChange(() => revision++);
app.sprite.events.on("settings:changed", () => revision++);
app.sprite.events.on("palette:changed", () => revision++);
letAgentsDraw({
  session: app.session,
  name: () => app.spriteName,
  message: () => document.querySelector("#messageDisplay")?.textContent ?? "",
  revision: () => revision,
  frame: () => app.sprite.currentIndex + 1,
  sprite: () => app.sprite,
  draw: (sprite) => app.replaceSprite(sprite),
  undo: () => app.undo(),
  redo: () => app.redo(),
  save: () => app.save(),
  send: () => app.sendTo("game"),
});
