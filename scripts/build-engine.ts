/**
 * `vp run build:engine`: builds the sound engine as `build/sound-engine`: a
 * package of one file with its types and no dependencies, for any game to
 * install (`npm pack ./build/sound-engine` makes a `.tgz` of it).
 */
import { buildGamePackage } from "./gamePackage";

await buildGamePackage({
  folder: "sound-engine",
  description: "Plays Game Studio 2D's notes (.sound.json) and audio files in browser games.",
  entries: { index: "packages/sound-engine/src/index.ts" },
});
