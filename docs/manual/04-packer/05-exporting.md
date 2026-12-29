# Exporting sheets

**Export** (Ctrl+E) writes the sheets as they are shown. The arrow next to it chooses:

- **Export (ZIP):** everything in one `name.zip`;
- **Export (separate files):** one download per file;
- **Send to game:** the sheets in the Game Studio 2D format, written into the game's folder where its `gs2d.json` says (see [Your game's gs2d.json](../01-getting-started/04-game-manifest.md)).

## What you get

For each sheet and each scale, an image and, unless the format is "none", a data file:

| Case           | Files                                                     |
| -------------- | --------------------------------------------------------- |
| One sheet      | `hero.png`, `hero.json`                                   |
| Several sheets | `hero-0.png`, `hero-0.json`, `hero-1.png`, `hero-1.json`… |
| Several scales | `hero.png`, `hero.json`, `hero@2x.png`, `hero@2x.json`…   |

The name is the pack's name, with characters that trip up file systems or engines replaced by `_`. Each data file names its own image, so an engine loads them as pairs.

## Exactness

PNG sheets keep every pixel exactly, including the colour of nearly transparent pixels (which browsers usually round). WebP sheets do too. Scaled sheets enlarge each pixel to a block, without blurring.

## Loading in an engine

- **Phaser:** turn **Allow 90° rotation** off, since Phaser 4 draws turned sprites wrongly, then `this.load.atlas("hero", "hero.png", "hero.json")`; with several sheets, load each pair the same way.
- **PixiJS:** `await Assets.load("hero.json")` gives a spritesheet with its textures and `animations`.
- **Godot 4:** put `hero.png` and `hero.tres` in the project together; an `AnimatedSprite2D` uses the `.tres` as its SpriteFrames.
- **LibGDX:** `new TextureAtlas(Gdx.files.internal("hero.atlas"))`.
- **Web pages:** link `hero.css` and give elements the classes `hero` and the sprite's name.

More in [Spritesheet data](../06-file-formats/02-spritesheet-data.md).

## Packing without Packer open

A pack saved in the game's folder can keep the game's sheets up to date by itself: save a drawing in Aseprite, Piskel or Pixel, and the running game shows it a moment later.

1. In Packer, choose the settings, tick **Pack the drawings beside this pack** under **Data**, and save the pack in the folder with your drawings, for example `workFiles/arcade.gs2dpack`. Every `.aseprite` and `.ase` file in that folder and the folders below it is packed; you don't have to add them. Opened from its game in the studio, the pack shows these drawings and follows them as you save.
2. In the studio's folder, run `vp run game:plugin -- <game folder>`. It writes `gs2dPack.js` (and its types) into the game: one file, with nothing to install. Run it again to update it.
3. In the game's Vite config, add `import { gs2dPack } from "./gs2dPack.js"` and put `gs2dPack()` in `plugins`.

The dev server then packs when it starts and whenever a drawing or the pack is saved, and says in the terminal what it wrote. The sheets go where `gs2d.json` says, under the pack's name, in the same form as Packer's own export to the game. To pack once by hand, run `vp run game:pack -- <game folder>`.

- If a drawing can't be read, nothing is written and the game keeps its last sheets.
- Pivots set in Packer are kept, and so are other sprites in the pack if they are PNG images.
- Sheets can be PNG or WebP, as the pack says.
- Files that are no longer needed, such as a second sheet after everything fits on one, aren't deleted.
