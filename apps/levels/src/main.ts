/// <reference types="vite/client" />
import { registerAppUpdates } from "@gs2d/ui";
import { installNative, openStudioStorage } from "@gs2d/workspace";
import { assertPixelByteOrder } from "@gs2d/core";
import Application from "./Application";
import { setupHelp } from "./help";

assertPixelByteOrder();
installNative();
registerAppUpdates({ enabled: import.meta.env.PROD, appName: "Levels" });

const app = new Application(await openStudioStorage());

setupHelp(app.ready);

// Exposed for debugging from devtools.
Object.assign(window, { foundry: app });
