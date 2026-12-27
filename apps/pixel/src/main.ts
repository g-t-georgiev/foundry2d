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
letAgentsDraw(app);
