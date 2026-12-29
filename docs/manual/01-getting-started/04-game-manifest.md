# Your game's gs2d.json

A game tells the studio what it reads with a **`gs2d.json`** file at the root of its folder: which kinds of asset it takes (sprite sheets, animations, levels, sounds), where each goes and under which name, which tools may write it, and what the game needs. The tools check their Game Studio 2D exports against it, so a problem shows up in the studio rather than in the game.

## Opening a game

On the studio's start page:

- **Open game folder…** picks your game's folder and reads the `gs2d.json` at its root. A folder without one offers **Create gs2d.json here**, which writes a starter to edit.
- **Open just a gs2d.json…** picks only the file: the tools then check their exports, but nothing is written into the game.
- **Download a starter gs2d.json** gives a file to put in your game's folder and edit.
- The games you opened before are listed above; a click opens one again, and **Forget** takes it off the list (nothing on disk changes).

## The game's window

An open game fills the window: its files on the left, the game in the middle, the file you choose on the right. A narrow window puts the chosen file under the list, and a very narrow one switches between **Files** and **Game**.

- **The files** are those under the game's `workFiles` folder (`.gs2dsprite`, `.gs2dpack`, `.gs2dsound`, Aseprite's `.aseprite` and `.ase`, and Piskel's `.piskel`), and the LDtk projects of a game that reads them. Unsaved work comes first. A yellow dot marks a file with unsaved changes, a red one a file with a problem. **Find a file** shortens the list.
- **New…** starts a sprite or a pack, and a level file (see [Levels in LDtk](../03-levels/01-ldtk.md)).
- **The chosen file** shows its picture. A drawing plays its clips; click one to see it. A level file lists its levels. **Open** names the program the file opens in, as a double-click does; for a drawing, its arrow has other programs for one time, and you can [choose the default](02-projects-and-files.md#default-programs).
- **In the middle** are pictures of the levels, drawings and packs until the game shows there (see [The dev server](#the-dev-server)).
- **Changes** lists the work files and assets that change on disk, and which of them the running game was told about.
- **Problems** is the check of the game's files: every asset against its contract and what the game needs, and the clips in its Aseprite drawings. It names what is wrong with its file, and which clips are drawn but not packed yet, or nowhere. It runs again when files change, or with **Check again**; `vp run game:check -- <game folder>` in the studio's folder does the same in a terminal.
- **Inspector** looks into the running game (see [Inspecting the running game](#inspecting-the-running-game)).
- **The menu under the game's name:** **Game details** shows what the game reads, in which format, where each kind is written (`{id}` is the asset's id) and by which tools, and what the game needs. **Read again** reads `gs2d.json` and the files again. You can open another game here, and **Close game** ends the game session (below).
- **Renaming a game:** change `game` in its `gs2d.json`. The studio knows the game by its folder, so your saved work and recent files stay with it.

## Working for a game (game sessions)

A game has a studio window of its own, and so does each tool you open from it. Those tools work **for that game**: their toolbar shows the game's name next to the project's.

- Opening a game turns the start window into that game's window. Opening another game from there gives it a window of its own, so several can be open at once. To get the start window back, start the studio again.
- **Send to game** names the game (**Send to Nombit**), and saving into the game's folder writes the game's files (below). **Send to** reaches that game's tools, and the home button goes back to its window.
- Unsaved work, recent files and saved projects are kept for each game. A game's window lists its own; the start window lists everything.
- A tool opened from the start window works **without a game**: it has its own unsaved work, recent files and saves, and no **Send to game**.
- **Close game**, or closing the game's window, closes its tools and stops its dev server. Unsaved work is kept.
- Opening the game again opens the tools that were open, with the files they had. A tool you closed yourself before stays closed. The game's window is as you left it too: the chosen file and its clip, what you searched for, and the tab under the game. A game that was shown shows again if it is running; the studio doesn't start it by itself.

The studio keeps this in a hidden **`.gs2d`** folder inside the game's folder: `session.json` (the open tools) and `recovery` (unsaved work). It is made when you first open a tool for the game, and git ignores it. You can delete it while the game is closed; that also deletes its unsaved work.

## Export on save

Work files belong in the game's repository, next to its code. Save one inside the game's folder from a window that works for the game (a tool's **Save as file** starts in the `workFiles` folder) and every save, **Ctrl+S** included, also writes the game-ready files where `gs2d.json` says:

- **Pixel:** the sprite as a horizontal strip of every frame at 1×, its sheet (`.sheet.json`) and one clip of every frame named after the sprite (`.animation.json`). A drawing with tags isn't exported on save, so its clips don't end up in the game twice: Packer packs them. **Send to game** still writes it, with a clip per tag.
- **Packer:** every sheet's image, its sheet and its animations, in the pack's image format, in the resolutions the game asks for (its `scales`, 1× alone by default). The pack's own scales are for engine exports.

Only the kinds the game reads, and lets that tool write, are written. Images go next to their sheet. The status bar says what was written, or why nothing was (no permission to write the folder, or a `gs2d.json` with problems: it is read again on every save). Work files saved elsewhere are not part of the game and export nothing.

### Work files and game files

Edit the work file; the studio writes the game's file from it. A change made by hand in a written file is lost the next time it is written, without a warning.

| You edit                                 | The game gets                                                            | Written                                                                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `.gs2dsound`                             | `.sound.json`, or audio                                                  | When you save it in Sound                                                                                                         |
| `.gs2dsprite`, or a drawing without tags | A sheet with its image, and its clip                                     | When you save it in Pixel                                                                                                         |
| `.gs2dpack`, and the drawings beside it  | A sheet with its image                                                   | When you save the pack in Packer, or [while the game's dev server runs](../04-packer/05-exporting.md#packing-without-packer-open) |
| `.ldtk`                                  | The same file: it lives in the game's levels folder and has no work file | When you save it in LDtk                                                                                                          |

- **A sound without a work file** is its `.sound.json`: that one you can change by hand. It gets a work file the first time you save it in Sound, and from then on the work file is the one to edit.
- **Moving or renaming the folder:** close the game's window, its tools and its dev server first, then change `workFiles` in `gs2d.json` to match, in the same upper and lower case. Recent files point at the old place; open them again from the game's window.
- **Drawings without tags** give their sprites names that start with the pack's folder, such as `sprites/hero`. Moving the pack to a folder of another name renames them; clips from tags keep their names.

## The dev server

With a `devServer` in the game's `gs2d.json`, **Start the game** runs the `dev` script of the game's `package.json`, or `start` without one, with the package manager the game uses (its `packageManager` field, or its lock file). The first time, the app shows the command and asks, since it runs the game's own code: only agree for a game you trust.

The game then shows in the middle of the window, as soon as its server answers. **Stop** ends it, and so does closing the studio. What the server writes is under **Dev server**.

A server you started yourself, for example in a terminal, is noticed too: **Show the game** shows the game from it, and **Hide** puts it away.

The game keeps running while you draw and edit in the other windows, and shows what you save as far as its own hot reload does.

### Playing levels in the running game

The studio can talk to the game while it runs from its dev server, when the game is linked as below. **Play** beside a level of the chosen LDtk project starts it in the game from the beginning. A level the game can't play says why.

- **The level list** over the game has every level of the game's LDtk projects and shows the one being played; choose another to play it, or **Restart level**.
- **Reload** starts the game again.

Links that ask for a new window open in your browser. A game that forbids being shown in a frame (an `X-Frame-Options` header) stays empty here; open it in the browser instead.

### Inspecting the running game

A linked game can show what is in it. **Inspector**, under the game, lists its things (the player, enemies, doors); choose one to see its values as they change.

- **Clip** plays any of the game's clips on the chosen thing, drawn by the game itself, whatever the thing does. **The game's own** gives it back to the game.
- **Values** the game lets you change have a field; press Enter to set one. They change the running game only, no file.
- **Pause** stops the game's time, **Step** plays one step of the paused game, and **Speed** slows it down or speeds it up. The tab says **paused** while the game stands still.

A game shows as much of this as its link gives.

### Linking a game

A game that uses Vite is linked once:

1. Install `@gs2d/contracts`: the file `gs2d-contracts-….tgz` of a [release](https://github.com/g-t-georgiev/game-studio-2d/releases) from 0.5.0 on, by its address.
2. Add `gs2dStudioLink()` from `@gs2d/contracts/vite` to the `plugins` in the game's Vite config.
3. Import `connectStudio` from `@gs2d/contracts`, and call it when the game's page loads:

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

4. Put the dev server's address in `gs2d.json`: `"devServer": "http://localhost:3000"`.

Every part is optional. For the inspector, a game gives any of these too:

```ts
const clock = new GameClock(); // from @gs2d/contracts too
connectStudio(import.meta.hot, {
  // …
  clock, // the game loop plays clock.advance(ms) instead of ms
  inspect: () => ({
    things: [{ id: "p1", name: "Player", clip: "walk", values: { x, y }, editable: ["x", "y"] }],
    clips: ["idle", "walk"],
  }),
  playClip: (id, clip) => {}, // clip is null to give it back to the game
  setValue: (id, name, value) => {},
});
```

A game linked before 2026-12-28 needs both files copied again for these. A game whose assets don't reload by themselves can add `reloadAssets(paths)`, which gets the files that changed in its asset folders. The dev server answers only pages on this computer, and a built game has no link.

### Drawing with PixiJS, Phaser or a plain canvas

The studio's source has an adapter for each: `packages/adapter-canvas`, `packages/adapter-pixi` (PixiJS 8) and `packages/adapter-phaser` (Phaser 4). They read the sheet and animation files of the **Game Studio 2D** format, with trimmed and turned sprites, pivots and each frame's time, and take saved files while the game runs. In PixiJS, for example:

```ts
const sheet = new PixiSheet(sheetJson, imageSource, animationJson);
const hero = sheet.play("hero.walk"); // an AnimatedSprite
sheet.change(hero, "hero.idle");
sheet.replace(newSheetJson, newImageSource, newAnimationJson); // after a save
sheet.advance(ms); // optional: play by the game's own time, so pausing it stops the clips
```

`examples/` in the source has the same small game with each of them, to start from or to try the studio with.

## Drawings in Aseprite

Keep `.aseprite` files in the game's `workFiles` folder and name each tag after the clip the game asks for. A pack saved beside them packs them into the game's sheets whenever you save, without Packer open: see [Packing without Packer open](../04-packer/05-exporting.md#packing-without-packer-open).

No Aseprite on this computer? Pixel opens and saves the same files (see [Aseprite drawings in Pixel](02-projects-and-files.md#aseprite-drawings-in-pixel)).

## Checks on export

When you export in the **Game Studio 2D** format (Pixel, Packer) from a window that works for a game, the status bar adds what the game makes of it: a kind it doesn't read, a tool it doesn't let write that kind, or how many of the animation clips it asks for the export gives (from the sprites' frame names and any animation file, see [Animations from frame names](../06-file-formats/02-spritesheet-data.md#animations-from-frame-names)). The export is still written.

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
  "workFiles": "workFiles",
  "requires": {
    "animation": { "clips": ["player.move.left", "player.death"] },
    "level": {
      "grids": { "collision": ["wall", "gate"] },
      "entities": ["Dot", "Energizer", "Player", "Enemy"]
    }
  }
}
```

| Field       | What it says                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contracts` | The kinds the game reads and their version (1; levels can also be 2, for LDtk projects). Sounds list the optional features the game's sound engine plays: `harmonicWaves`, `envelope`, `noise`; and in `formats` the files the game reads, the best one first: `json` (notes, the default), `wav`, `ogg`, `mp3`. Sprite sheets can list the resolutions the game wants in `scales`, such as `[1, 2]`: every sheet is then also written as `name@2x`, for the game to use on dense screens at the same size. The studio writes nothing else. |
| `assets`    | Where each kind goes, relative to the game's folder: a folder, or `{ dir, file, tools }`. `file` is the file name with `{id}` (by default `{id}.sheet.json`, `{id}.animation.json`, `{id}.level.json` or `{id}.ldtk`, `{id}.sound.json`); `tools` the tools that may write it (`pixel`, `packer`, `levels`, `sound`; by default every tool that can).                                                                                                                                                                                       |
| `workFiles` | Where the tools' work files (`.aseprite`, `.gs2dsprite`, `.gs2dpack`, `.gs2dsound`) live in the game's repository.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `devServer` | The game's dev server on this computer, which the studio starts, and through which it plays levels in the running game (see [The dev server](#the-dev-server)).                                                                                                                                                                                                                                                                                                                                                                             |
| `requires`  | What the game needs: animation `clips` (found in the sheets' frame names or in animation files), and for levels the `grids` with the value names each must have and the `entities` types a level may hold, their `size`, the `rules` they keep to (such as exactly one player, or coins on empty cells only) and what a new level `start`s with (see [Rules for levels](https://github.com/g-t-georgiev/game-studio-2d/blob/dev/docs/contracts.md#rules-for-levels-2026-12-28)).                                                            |

**Skins:** a skin can have a folder and a `gs2d.json` of its own, and is opened in the studio like a game. Put `"skin": true` in it: a skin holds only what is different from its game, so **Problems** then doesn't warn about kinds it has no files of. What it does have is checked as usual. Works from the version after 0.5.0 on.

Paths stay inside the game's folder: no drive letters, no leading `/` and no `..`. For a Vite game, prefer folders the game imports (for example `assets/` at its root, read with `import.meta.glob`) over `public/`: a game can't list what's in `public/`, and Vite reloads imported files in a running dev build, so **Send to game** shows up without a restart. The file's JSON schema is `gs2d.schema.json` in the studio's `packages/contracts/schemas/`.
