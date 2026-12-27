/// <reference types="vite/client" />
import { installNative, openStudioStorage } from "@gs2d/workspace";
import Application from "./Application";
import { setupHelp } from "./help";

installNative();

const app = new Application(await openStudioStorage());

setupHelp(app.ready);

// Exposed for debugging from devtools.
Object.assign(window, { foundry: app });
