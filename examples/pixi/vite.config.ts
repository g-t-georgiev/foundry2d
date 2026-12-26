import { defineConfig } from "vite-plus";
import { gs2dPack } from "../../apps/packer/node/plugin";
import { gs2dStudioLink } from "../../packages/workspace/vite/studioLink";

export default defineConfig({
  // The studio's link, and art/ packed into assets/ whenever a drawing is saved.
  plugins: [gs2dStudioLink(), gs2dPack()],
  server: { port: 4192, strictPort: true },
});
