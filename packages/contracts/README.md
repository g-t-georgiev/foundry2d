# The shared formats

What a game needs to use the files Game Studio 2D writes: their types, checks and readers, the live link to the studio, and drawing with a canvas, PixiJS or Phaser. The studio uses this very code, so both always read a file the same way. It has no dependencies.

```ts
import { levelsFromLdtk, validateAsset, type SpriteSheetAsset } from "@gs2d/contracts";

const raw: unknown = await (await fetch("/assets/hero.sheet.json")).json();
const { errors } = validateAsset(raw);
if (errors.length) throw new Error(errors.join(" "));
const sheet = raw as SpriteSheetAsset;

const { levels } = levelsFromLdtk(await (await fetch("/assets/maze.ldtk")).json());
```

## What is in it

| Import                      |                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------- |
| `@gs2d/contracts`           | types and checks of every format, LDtk levels, `clipsOfSheet`, `scaleFor`, `connectStudio`, `GameClock` |
| `@gs2d/contracts/vite`      | `gs2dStudioLink()`, the plugin that lets the studio talk to the running game                            |
| `@gs2d/contracts/canvas`    | `CanvasSheet`: draws a sheet on a plain canvas                                                          |
| `@gs2d/contracts/pixi`      | `PixiSheet`, for PixiJS 8, which the game installs itself                                               |
| `@gs2d/contracts/phaser`    | `PhaserSheet`, for Phaser 4, which the game installs itself                                             |
| `@gs2d/contracts/schemas/*` | JSON schemas, for editors: `gs2d.schema.json` and one for each format                                   |

## The link to the studio

```ts
// vite.config.ts
import { gs2dStudioLink } from "@gs2d/contracts/vite";
export default { plugins: [gs2dStudioLink()] };

// the game's page
import { connectStudio } from "@gs2d/contracts";
connectStudio(import.meta.hot, { name: "My game", playLevel: async ({ file, level }) => {} });
```

A built game has no link: `import.meta.hot` is undefined there.

## Installing it

Every release of the studio after 0.4.2 has the package as a file:

```json
"dependencies": {
  "@gs2d/contracts": "https://github.com/g-t-georgiev/game-studio-2d/releases/download/v<studio version>/gs2d-contracts-<version>.tgz"
}
```

Or build it: `vp run build:contracts` in the studio's folder, then `npm pack ./build/contracts`.

Version 1 reads version 1 of every format; what games have to change comes with a new first number.
