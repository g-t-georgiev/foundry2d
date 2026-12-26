import { defineConfig } from "vite-plus";
import path from "path";
import url from "url";
import { siteBase, siteServer } from "../../packages/workspace/vite/site";

const __filename = url.fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineConfig(({ command }) => ({
  // Served under /levels/ of the studio's site (see vite/site.ts).
  base: siteBase("levels", command),
  resolve: {
    alias: {
      "@gs2d/core": path.resolve(__dirname, "../../packages/core/src"),
      "@gs2d/render": path.resolve(__dirname, "../../packages/render/src"),
      "@gs2d/workspace": path.resolve(__dirname, "../../packages/workspace/src"),
      "@gs2d/ui": path.resolve(__dirname, "../../packages/ui/src"),
      "@gs2d/store": path.resolve(__dirname, "../../packages/store/src"),
    },
  },
  server: siteServer("levels"),
}));
