/// <reference types="vite/client" />
import { assertPixelByteOrder } from "@gs2d/core";
import { installNative, openStudioStorage } from "@gs2d/workspace";
import { letAgentsDraw } from "../../pixel/src/agent";
import Application from "./Application";
import { PiskelFrame } from "./PiskelFrame";

assertPixelByteOrder();
installNative();

const [storage, piskel] = await Promise.all([
  openStudioStorage(),
  PiskelFrame.start(document.querySelector<HTMLIFrameElement>("#piskel")!, () => changed()),
]);
let revision = 0;
const app = new Application(piskel, storage);
const changed = () => {
  revision++;
  app.changed();
};
letAgentsDraw({
  session: app.session,
  name: () => app.spriteName,
  message: () => document.querySelector("#statMessage")?.textContent ?? "",
  revision: () => revision,
  frame: () => piskel.currentFrame + 1,
  sprite: () => piskel.read(),
  draw: (sprite) => {
    piskel.load(sprite, app.spriteName, true);
    changed();
  },
  undo: () => piskel.undo(),
  redo: () => piskel.redo(),
  save: () => app.files.save(),
});

// Exposed for debugging and tests.
Object.assign(window, { foundry: app });
