/// <reference types="vite/client" />
import { installNative, openStudioStorage } from "@gs2d/workspace";
import { assertPixelByteOrder } from "@gs2d/core";
import Application from "./Application";
import { letAgentsPack } from "./agent";
import { setupHelp } from "./help";

assertPixelByteOrder();
installNative();

const app = new Application(await openStudioStorage());

setupHelp(app.ready);

// Exposed for debugging from devtools.
Object.assign(window, { foundry: app });
letAgentsPack(app);
