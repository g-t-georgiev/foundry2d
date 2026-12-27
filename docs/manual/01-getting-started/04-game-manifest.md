# Your game's gs2d.json

A game tells the studio what it reads with a **`gs2d.json`** file at the root of its folder: which kinds of asset it takes (sprite sheets, animations, levels, sounds), where each goes and under which name, which tools may write it, and what the game needs. The tools check their Game Studio 2D exports against it, so a problem shows up in the studio rather than in the game.

## In the studio

The start page's **Game** section shows the open game:

- **Open game folder…** picks your game's folder and reads the `gs2d.json` at its root. A folder without one offers **Create gs2d.json here**, which writes a starter to edit.
- **Open gs2d.json…** picks just the file: the tools then check their exports, but nothing is written into the game.
- **Download a starter gs2d.json** gives a file to put in your game's folder and edit.
- With a game open, a table shows what it reads, the contract version, where each kind is written (`{id}` is the asset's id) and by which tools, followed by what the game needs. The studio keeps it for every tool, even when it has problems, which are then listed one by one.
- **Work files** (with a folder) lists the `.gs2dsprite`, `.gs2dlevel` and `.gs2dpack` files under the game's `workFiles` folder; a click opens one in its tool. LDtk projects (`.ldtk`) and Aseprite drawings (`.aseprite`, `.ase`) are listed too, and open in LDtk and Aseprite (see [Levels in LDtk](#levels-in-ldtk)). The buttons beside a file name the programs that open it: a drawing has **Open in Aseprite** and **Open in Pixel**.
- **Check** (with a folder) goes through the game's files: every asset against its contract and what the game needs, and the clips in its Aseprite drawings. It names what is wrong with its file, and which clips are drawn but not packed yet, or nowhere. **Check again** repeats it after a change; `vp run game:check -- <game folder>` in the studio's folder does the same in a terminal.
- **Read again** reads `gs2d.json` again after you edit it. **Close game** ends the game session (below); **Forget** removes the game from the studio (nothing on disk changes).
- **Games opened before** lists the games the studio knows; a click opens one again.
- **Renaming a game:** change `game` in its `gs2d.json`. The studio knows the game by its folder, so your saved work and recent files stay with it.

## Working for a game (game sessions)

A game has a studio window of its own, and so does each tool you open from it. Those tools work **for that game**: their toolbar shows the game's name next to the project's.

- Opening a game turns the start window into that game's window. Opening another game from there gives it a window of its own, so several can be open at once. To get the start window back, start the studio again.
- **Send to game** names the game (**Send to Nombit**), and saving into the game's folder writes the game's files (below). **Send to** reaches that game's tools, and the home button goes back to its window.
- Unsaved work, recent files and saved projects are kept for each game. A game's window lists its own; the start window lists everything.
- A tool opened from the start window works **without a game**: it has its own unsaved work, recent files and saves, and no **Send to game**.
- **Close game**, or closing the game's window, closes its tools and stops its dev server. Unsaved work is kept.
- Opening the game again opens the tools that were open, with the files they had. A tool you closed yourself before stays closed.

The studio keeps this in a hidden **`.gs2d`** folder inside the game's folder: `session.json` (the open tools) and `recovery` (unsaved work). It is made when you first open a tool for the game, and git ignores it. You can delete it while the game is closed; that also deletes its unsaved work.

## Export on save

Work files belong in the game's repository, next to its code. Save one inside the game's folder from a window that works for the game (a tool's **Save as file** starts in the `workFiles` folder) and every save, **Ctrl+S** included, also writes the game-ready files where `gs2d.json` says:

- **Pixel:** the sprite as a horizontal strip of every frame at 1×, its sheet (`.sheet.json`) and one clip of every frame named after the sprite (`.animation.json`). A drawing with tags isn't exported on save, so its clips don't end up in the game twice: Packer packs them. **Send to game** still writes it, with a clip per tag.
- **Packer:** every sheet's image, its sheet and its animations, at 1× in the pack's image format (sprites are drawn at the game's size; the pack's other scales are for engine exports).
- **Levels:** every level (`.level.json`), and each tileset its tile layers use as a sheet with its image.

Only the kinds the game reads, and lets that tool write, are written. Images go next to their sheet. The status bar says what was written, or why nothing was (no permission to write the folder, or a `gs2d.json` with problems: it is read again on every save). Work files saved elsewhere are not part of the game and export nothing.

## Levels in LDtk

A game can read its levels straight from [LDtk](https://ldtk.io) projects. Say `"level": 2` under `contracts`, and keep the `.ldtk` files in the game's levels folder: saving in LDtk changes the game's file, with nothing to export. The start page lists them under **Work files**.

**New level file**, under **New** on the start page while such a game is open, writes a starting project into that folder (`level_1.ldtk`, then the next free number) with one empty level. It copies the layers, values, entities, fields and enums of the game's first LDtk project. A game without one gets the grids and entity types `requires` names, on 16 pixel cells; set sizes, colours and fields in LDtk. A game that only gave its `gs2d.json` gets the file as a download.

A click on an LDtk or Aseprite file under **Work files** opens it in its program. Keep **Save levels to separate files** off in LDtk's project settings. For entities that stand between two cells, use a layer of their own with an offset of half a cell, so LDtk's grid lock lands between the cells.

## The dev server

A game with a `devServer` in its `gs2d.json` gets a **Dev server** section on the start page. **Start** runs the `dev` script of the game's `package.json`, or `start` without one, with the package manager the game uses (its `packageManager` field, or its lock file). The first time, the app shows the command and asks, since it runs the game's own code: only agree for a game you trust.

While it runs, a link opens the game in your browser. **Stop** ends it, and so does closing the studio. When it stops, the last lines it wrote are shown. A server you started in a terminal isn't shown, and starting a second one may fail because its port is taken.

### Playing levels in the running game

The start page can also talk to the game while it runs from its dev server. **Running game** says which level it plays, and **Play** beside an LDtk project under **Work files** starts one of its levels in the game from the beginning (with several levels, choose one first). A level the game can't play says why. This also works with a server you started yourself.

### The game beside the start page

**Show the game here**, under **Running game**, opens the game next to the start page. It waits until the dev server answers, so you can press it before **Start**. The game keeps running while you draw and edit in the other windows, and shows what you save as far as its own hot reload does.

- **The level list** has every level of the game's LDtk projects and shows the one being played; choose another to play it. It's there for a game linked as below.
- **Reload** starts the game again, **Close** puts it away.
- **Drag the pane's left edge** to make it wider or narrower, or move it with the arrow keys once it has the focus. The width is remembered.

Links that ask for a new window open in your browser. A game that forbids being shown in a frame (an `X-Frame-Options` header) stays empty here; open it in the browser instead.

### Linking a game

A game that uses Vite is linked once:

1. Copy `packages/workspace/vite/studioLink.ts` from the studio into the game and add `gs2dStudioLink()` to the `plugins` in its Vite config.
2. Copy `packages/contracts/src/studioLink.ts` too, and call `connectStudio` when the game's page loads:

```ts
const studio = connectStudio(import.meta.hot, {
  name: "Nombit",
  currentLevel: () => ({ file: "assets/levels/maze.ldtk", level: "classic" }),
  playLevel: async ({ file, level }) => {
    // Start the level; throw an Error to say why it can't be played.
  },
});
// When another level is played:
studio.changed();
```

3. Put the dev server's address in `gs2d.json`: `"devServer": "http://localhost:3000"`.

Every part is optional. A game whose assets don't reload by themselves can add `reloadAssets(paths)`, which gets the files that changed in its asset folders. The dev server answers only pages on this computer, and a built game has no link.

### Drawing with PixiJS, Phaser or a plain canvas

The studio's source has an adapter for each: `packages/adapter-canvas`, `packages/adapter-pixi` (PixiJS 8) and `packages/adapter-phaser` (Phaser 4). They read the sheet and animation files of the **Game Studio 2D** format, with trimmed and turned sprites, pivots and each frame's time, and take saved files while the game runs. In PixiJS, for example:

```ts
const sheet = new PixiSheet(sheetJson, imageSource, animationJson);
const hero = sheet.play("hero.walk"); // an AnimatedSprite
sheet.change(hero, "hero.idle");
sheet.replace(newSheetJson, newImageSource, newAnimationJson); // after a save
```

`examples/` in the source has the same small game with each of them, to start from or to try the studio with.

## Drawings in Aseprite

Keep `.aseprite` files in the game's `workFiles` folder and name each tag after the clip the game asks for. A pack saved beside them packs them into the game's sheets whenever you save, without Packer open: see [Packing without Packer open](../04-packer/05-exporting.md#packing-without-packer-open).

No Aseprite on this computer? Pixel opens and saves the same files (see [Aseprite drawings in Pixel](02-projects-and-files.md#aseprite-drawings-in-pixel)).

## Checks on export

When you export in the **Game Studio 2D** format (Pixel, Packer) or with **Export (Game Studio 2D)** (Levels) from a window that works for a game, the status bar adds what the game makes of it: a kind it doesn't read, a tool it doesn't let write that kind, a level grid or value it needs that's missing, entity types it doesn't know, or how many of the animation clips it asks for the export gives (from the sprites' frame names and any animation file, see [Animations from frame names](../05-file-formats/03-spritesheet-data.md#animations-from-frame-names)). The export is still written. Levels also names its files as the game's `gs2d.json` says.

## The file

```json
{
  "version": 1,
  "game": "Nombit",
  "contracts": {
    "spritesheet": 1,
    "animation": 1,
    "level": 1,
    "sound": { "version": 1, "features": [] }
  },
  "assets": {
    "spritesheet": { "dir": "assets/sprites", "tools": ["packer"] },
    "animation": "assets/sprites",
    "level": { "dir": "assets/levels" },
    "sound": "src/audio/sounds"
  },
  "workFiles": "art",
  "requires": {
    "animation": { "clips": ["player.move.left", "player.death"] },
    "level": {
      "grids": { "collision": ["wall", "gate"] },
      "entities": ["Dot", "Energizer", "Player", "Enemy"]
    }
  }
}
```

| Field       | What it says                                                                                                                                                                                                                                                                                                                                          |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contracts` | The kinds the game reads and their version (1; levels can also be 2, for LDtk projects). Sounds list the optional features the game's sound engine plays: `harmonicWaves`, `envelope`, `noise`. The studio writes nothing else.                                                                                                                       |
| `assets`    | Where each kind goes, relative to the game's folder: a folder, or `{ dir, file, tools }`. `file` is the file name with `{id}` (by default `{id}.sheet.json`, `{id}.animation.json`, `{id}.level.json` or `{id}.ldtk`, `{id}.sound.json`); `tools` the tools that may write it (`pixel`, `packer`, `levels`, `sound`; by default every tool that can). |
| `workFiles` | Where the tools' work files (`.aseprite`, `.gs2dsprite`, `.gs2dlevel`, `.gs2dpack`) live in the game's repository.                                                                                                                                                                                                                                    |
| `devServer` | The game's dev server on this computer, which the start page starts, and through which it plays levels in the running game (see [The dev server](#the-dev-server)).                                                                                                                                                                                   |
| `requires`  | What the game needs: animation `clips` (found in the sheets' frame names or in animation files), and for levels the `grids` with the value names each must have and the `entities` types a level may hold.                                                                                                                                            |

Paths stay inside the game's folder: no drive letters, no leading `/` and no `..`. For a Vite game, prefer folders the game imports (for example `assets/` at its root, read with `import.meta.glob`) over `public/`: a game can't list what's in `public/`, and Vite reloads imported files in a running dev build, so **Send to game** shows up without a restart. The file's JSON schema is `gs2d.schema.json` in the studio's `packages/contracts/schemas/`.
