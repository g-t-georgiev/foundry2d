/**
 * `vp run build:contracts`: builds the shared formats as `build/contracts`,
 * for games to install: the types, checks and readers, the link to the
 * studio with its Vite plugin, and what draws sheets in each engine.
 */
import { buildGamePackage } from "./gamePackage";

await buildGamePackage({
  folder: "contracts",
  description: "Game Studio 2D's files in a game: formats, checks, LDtk levels, and the live link.",
  entries: {
    index: "packages/contracts/src/index.ts",
    vite: "packages/workspace/vite/studioLink.ts",
    canvas: "packages/adapter-canvas/src/index.ts",
    pixi: "packages/adapter-pixi/src/index.ts",
    phaser: "packages/adapter-phaser/src/index.ts",
  },
  peers: { "pixi.js": "^8.0.0", phaser: "^4.0.0" },
  extra: "schemas",
});
