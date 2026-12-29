# Asset contracts (roadmap 12)

A game connects to Game Studio 2D through **asset contracts**: small, versioned JSON files the tools write into the game, and the game reads without the studio. They follow the pilot game's `SoundAsset`: every file has `version`, `kind`, `id` and `name`, is plain data, and comes with a validator that lists every problem (`@gs2d/contracts`).

Status: **version 1**, written by the tools and read by the pilot game since Phase 12 (2026-11-29). Within version 1 a contract only gains optional fields; a change that breaks existing files is version 2. Games install the types, validators and readers as the package `@gs2d/contracts` (2026-12-28), which every release from 0.5.0 on holds as a file; its [README](../packages/contracts/README.md) says what is in it. Copies made before go on working.

## The kinds

| Kind          | Written by       | What it holds                                                                   |
| ------------- | ---------------- | ------------------------------------------------------------------------------- |
| `spritesheet` | Pixel, Packer    | One image and its named sprites (rectangle, trim, rotation, pivot).             |
| `animation`   | Pixel, Packer    | Optional: named clips over one sheet's sprites, with durations in ms or frames. |
| `level`       | LDtk (version 2) | Value grids with names for their values, tile layers, entities, level fields.   |
| `sound`       | Sound            | Notes for a game's sound engine (`SoundAsset`); or an audio file instead.       |

### `spritesheet`

```json
{
  "version": 1,
  "kind": "spritesheet",
  "id": "actors",
  "name": "Actors",
  "image": "actors.png",
  "width": 64,
  "height": 32,
  "scale": 1,
  "frames": {
    "nibble.move.left/0": { "x": 0, "y": 0, "w": 16, "h": 16, "pivot": { "x": 0.5, "y": 0.5 } },
    "nibble.move.left/1": {
      "x": 16,
      "y": 0,
      "w": 13,
      "h": 16,
      "source": { "x": 1, "y": 0, "w": 16, "h": 16 }
    }
  }
}
```

- `x, y, w, h`: the sprite on the image, `w` and `h` upright. `rotated: true` means stored turned 90° clockwise.
- `source`: present when transparent edges were trimmed: the untrimmed size and where the stored part sits in it.
- `pivot`: the point placed at the sprite's position, 0..1 of the untrimmed size.
- `scale`: pixels of the sheet per pixel of the art. A game that lists `scales` for its sheets in `gs2d.json` gets each sheet once per scale: `actors.sheet.json` and `actors@2x.sheet.json`, each with its image. They are one asset: the same `id` and sprite names, and one animation file for all. `scaleFor(scales, devicePixelRatio)` picks one and `scaledFile(path, scale)` names its file; the game draws every one at the same size (the adapters do, by `scale`).
- It's TexturePacker's model with plainer names, so engines that read TexturePacker JSON map it in a few lines; Packer keeps writing the engine formats too.

### `animation`

```json
{
  "version": 1,
  "kind": "animation",
  "id": "actors",
  "name": "Actors",
  "sheet": "actors",
  "timing": { "fpsBasis": 60.606 },
  "clips": {
    "nibble.move.left": {
      "playback": "pingpong",
      "frames": [
        { "sprite": "nibble.move.left/0", "frames": 4 },
        { "sprite": "nibble.move.left/1", "frames": 4 }
      ]
    },
    "nibble.death": { "playback": "once", "frames": [{ "sprite": "nibble.death/0", "ms": 120 }] }
  }
}
```

- Durations are `ms`, or `frames` of `timing.fpsBasis` for games stepping in fixed frames (the pilot's arcade rate), the same idea as `SoundAsset.timing`.
- `playback`: `loop` (default), `once` or `pingpong`.
- **Optional:** a game can build its clips from the sheet's frame names alone (see [Clips from frame names](#clips-from-frame-names-decided-2026-11-28)); an animation file adds clips or overrides those of the same names.

### `level`

```json
{
  "version": 1,
  "kind": "level",
  "id": "maze-1",
  "name": "Maze 1",
  "tileSize": 8,
  "columns": 28,
  "rows": 36,
  "background": "#000000",
  "grids": {
    "collision": {
      "values": { "wall": 1, "gate": 2, "enemy_house": 3, "tunnel": 4, "no_up": 5 },
      "cells": []
    },
    "collectibles": { "values": { "dot": 1, "energizer": 2 }, "cells": [] }
  },
  "drawOrder": ["collision", "collectibles", "entities", "hud"],
  "entities": [
    {
      "type": "Enemy",
      "id": "g1",
      "layer": "entities",
      "x": 108,
      "y": 116,
      "width": 16,
      "height": 16,
      "fields": { "name": "VEX", "inHouse": false, "dir": "left" }
    }
  ],
  "fields": { "music": "maze" }
}
```

- Each grid names its values (`values`), so a game reads cells by name (`cellName`) and renumbering in the editor never breaks it.
- Tile layers name their sprite sheet and its tile sprites (`tiles`), cells hold tile id + 1 with flip flags (bits 29 and 30), as now.
- `drawOrder` (optional, added 2026-11-29): every grid, tile layer and entity layer by name, back to front: the first is drawn first, under the others (LDtk lists its layers the other way, top first). Entities take their layer's place; their order within a layer means nothing, as in LDtk and the engines its importers target (draw order comes from layers). Without it the order is the game's. Not called `layers`, which Levels' own JSON export uses for the cells by layer.

## Levels from LDtk (version 2, 2026-12-25)

A game whose `gs2d.json` says `"level": 2` reads **LDtk projects** (`.ldtk`) directly, instead of `.level.json` files: the project is work file and asset in one, and no studio tool writes it (roadmap decision 15, Phase 12b). `levelsFromLdtk(json)` in `@gs2d/contracts` turns each LDtk level into the level shape above, so a game's level code is the same for both; it returns `{ levels, errors, skipped }`.

- IntGrid layers are the `grids`, by layer and value names (a value without a name goes by its number); the smallest value grid is the level's cell size.
- Entity layers are the `entities`: the type is LDtk's identifier, the id its `iid`, `x`, `y` the pivot **with the layer's offset added**. Points become pixels (their cell's centre), references `{ entity, level }`, tile fields `null`.
- Level fields are `fields`, the background colour `background`, and the layers bottom to top `drawOrder`. `id` and `name` are both the level's identifier.
- Refused with a reason: files saved by LDtk before 1.5 (or by 2.x), levels saved separately (`.ldtkl`), two levels of one name, a value layer with an offset. Tiles aren't read yet; `skipped` names their layers.

**Entities between cells.** The pilot stands its characters on the seam between two cells. Put such entities on a layer of their own with an offset of half a cell (**Offset** 4 px for 8 px cells): with LDtk's grid lock on, a new one lands on the seam, and dragging moves it by whole cells, so it stays there (tried in LDtk 1.5.3). LDtk's entity panel shows positions without the offset.

## Clips from frame names (decided 2026-11-28)

As in the engines (PixiJS's `animations`, Phaser's `generateFrameNames` with `frameRate` and `repeat`, Godot's SpriteFrames, Unity's and Unreal's clips made from sliced sprites), **the art tools deliver frames with consistent names, and the game defines its clips**: their timing, looping and what drives them. Packer stays a generic TexturePacker-style packer and Pixel exports numbered frames, like Piskel.

- **The naming is the contract.** The frames of clip `X` are the sprites named `X`, a separator (`/`, `_`, `-`, `.`, a space, or `(n)`) and a number: `nibble.move.left/0`, `walk_0001`, `run (2)`. Numbers order them; padding and gaps are fine. A one-frame clip is a sprite named exactly `X` (`fruit.Cherry`, `life`, `score.200`).
- **Look clips up by name**, frames first (`X/<n>`, one is enough), then a sprite named `X`. Grouping every name by what comes before its last number would merge `score.100` … `score.5000` into one `score`.
- **The tools produce it already.** Packer names a sprite by its file path without the extension, so a folder per clip (`nibble.move.left/0.png`, `1.png`…) gives `nibble.move.left/0`…, and it writes TexturePacker's `animations` map and `.animation.json` from the same grouping. Pixel names its frames after the sprite (`nibble.move.left_0`…).
- **Timing is the game's.** Its clip table says how each clip plays (loop, once, ping-pong; by frame rate, distance moved or progress). Durations in the files (Pixel's per-frame ms, TexturePacker or Aseprite `duration`, an animation file) are defaults it may use.
- **The `animation` file is optional**: extra data, like Aseprite's tags. When a game reads it, its clips override the name-derived ones of the same names.
- In `@gs2d/contracts`: `clipsOfSprites(names)` gives the clips a sheet's sprite names make, and `missingClips` counts sprite names as well as animation files, so the studio's "gives N of the clips" note works for any sheet.

## The exporters

- **Pixel and Packer:** the **Game Studio 2D** data format writes `name.sheet.json` and, when there are animations, `name.animation.json` (Packer's animations; Pixel's frames as one clip). Packer reads `.sheet.json` back when unpacking. In `@gs2d/formats` (`gs2d.ts`), so both tools share it.
- **Levels:** no tool of the studio writes `.level.json` any more: the studio's level editor was removed (roadmap 15.5), and LDtk's projects are read directly (version 2). Games may keep reading version 1.
- **Checked:** the tests validate every file the exporters write against the contracts, and read sheets back.

## The manifest (roadmap 12.2)

`gs2d.json` at the root of a game's folder tells the studio what the game reads, where and under which names each kind goes, which tools may write it, and what the game needs:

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
    "spritesheet": { "dir": "assets/sprites", "tools": ["packer", "pixel"] },
    "animation": "assets/sprites",
    "level": { "dir": "assets/levels" },
    "sound": "assets/sounds"
  },
  "workFiles": "workFiles",
  "requires": {
    "animation": { "clips": ["nibble.move.left", "nibble.death"] },
    "level": {
      "grids": { "collision": ["wall", "gate", "enemy_house", "tunnel", "no_up"] },
      "entities": [
        "Nibble",
        "Enemy",
        "Fruit",
        "ScatterTarget",
        "Message",
        "PlayerLabel",
        "OneUpLabel",
        "HighScoreLabel",
        "TwoUpLabel",
        "OneUpScore",
        "HighScore",
        "TwoUpScore",
        "Paused",
        "PausedTwoPlayers",
        "Lives",
        "FruitRack",
        "Credits",
        "Replay"
      ]
    }
  }
}
```

- `contracts`: the kinds and versions the game reads; the studio writes nothing else. Sprite sheets can list `scales`, 1 among them (`{ "version": 1, "scales": [1, 2] }`): the resolutions Pixel and Packer write every sheet in.
- `assets`: per kind, a folder relative to the game's, or `{ dir, file, tools }` (sounds also `sets`, see [the sound contract](#the-sound-contract-decided-2026-11-28)): `file` is the name with `{id}` (defaults `{id}.sheet.json`, `{id}.animation.json`, `{id}.level.json` (`{id}.ldtk` for level version 2), `{id}.sound.json`) and `tools` the tools that may write it (`pixel`, `packer`, `levels`, `sound`; by default every tool that can: Levels writes its tilesets as sheets).
- `skin`: `true` in the `gs2d.json` of a skin, a folder that holds only what is different from its game. The check then doesn't warn about kinds without files.
- `workFiles`: where the tools keep their work files (`.aseprite`, `.gs2dpack`, `.gs2dsound`…) in the game's repository.
- `requires`: the animation clips the game asks for (from the sheets' frame names and any animation files, see [Clips from frame names](#clips-from-frame-names-decided-2026-11-28); the game may draw the rest itself), and for levels the grids with their value names and the entity types a level may hold, its `size`, the `rules` it must keep (below) and what a new one `start`s with.
- In `@gs2d/contracts`: `validateManifest` lists every problem; `assetPlace` and `assetPath` give where an asset goes; `assetProblems(manifest, asset, tool)` says why a tool shouldn't write it (kind not read, another tool's job, sound features, a level's missing grids, values or unknown entity types); `missingClips` lists the clips no animation gives yet.
- In the studio: the hub keeps the games opened (the storage's `games` store) and shows them checked; Pixel and Packer add the game's note to their Game Studio 2D exports. With a game folder open (12.3), work files saved inside it export on save: the tools write the game-ready files where the manifest says (see the manual's "Your game's gs2d.json").

### Rules for levels (2026-12-28)

What a game would refuse in a level, it can say in `requires.level`, so the studio names it when the level is saved:

```json
"level": {
  "size": { "columns": 28, "rows": 36, "tileSize": 8 },
  "rules": [
    { "entity": "Player", "count": 1, "at": "row-seam" },
    { "entity": "Enemy", "each": { "field": "name", "values": ["VEX", "LOOM"] } },
    { "entity": "Dot", "min": 1, "on": { "grid": "collision", "values": [null, "no_up"] } },
    { "grid": "collision", "value": "gate", "count": 2, "together": "row", "why": "Enemies leave through it." }
  ],
  "start": { "grids": { "collision": ["gate", "enemy_house"] }, "entities": ["Enemy"] }
}
```

- **About an entity type:** how many (`count`, or `min` and `max`); `each`: exactly one for every value of a field; `on`: what the cell under it may hold (`null` is an empty cell; off the level is never right); `at`: the `middle` of a cell, or the seam between two cells of a row (`row-seam`) or a column (`column-seam`).
- **About a grid's value:** how many cells, and `together`: side by side in one `row` or `column`, or touching in any way (`group`).
- `why` is added to the problem, in the game's words. `brokenRules` in `@gs2d/contracts` is the check.
- `start`: what **New…**, **Level file** copies from the first level of the game's first project: cells by value name, entities by type.

Rules that need the game's own knowledge (can every dot be reached?) stay in the game.

## Checking a game (roadmap 12.5)

`vp run game:check -- <game folder>` reads a game's folder (never writes) and checks it against its `gs2d.json`: every file of each kind in the folder and with the file name the manifest gives, against its contract; a sheet's image next to it; an animation's sprites on its sheet; levels against `requires.level`, rules included; sounds against the features the game's engine plays; and the required clips against the sheets' frame names and any animation files. Errors make it exit with 1; required clips no file gives and kinds with no files yet are warnings (the game draws or bundles its own). The check itself is `checkGame` in `@gs2d/contracts`, plain data in and out, so the hub can run it on a folder handle too.

Run on a copy of the pilot game's assets with the draft `gs2d.json` (2026-11-29): its default skin sheet passes, all 36 required clips resolve from its frame names, all 15 sounds pass, and Levels' Arcade maze exported where the manifest says passes too (a test). Live in the game's running dev build (2026-11-29, from the owner's browser into the real repository): Levels' **Send to game** put the Arcade maze in as "classic (edited copy)", which played; Pixel's sprite `fruit.Cherry` replaced the cherry in the maze and the HUD, without a reload. The app's built-in browser pane cancels folder pickers, so a game's folder is opened from Chrome or Edge. Before that, on the game (at `298dc63` with its `gs2d.json` and level loader): its real folder passes (sound files only so far); Levels' Arcade maze export matches the game's own export of its built-in maze cell for cell, with the same entities and colours; and the whole loop on a copy of the repository (the hub opening its folder, Levels and Pixel saving into `art/`, export on save writing `assets/levels/classic.level.json` and `assets/sprites/fruit.Cherry.*`) passes the check.

## The pilot game's names (agreed 2026-11-28, updated the same day)

The pilot is called **Nombit** (since 2026-12-27; "Arcade Maze Lab" before, and Pac-Man at first). Its player is Nibble and its enemies are VEX, LOOM, DRIFT and MOPE; before, the names were `Player` (`player.*`) and BLINKY, PINKY, INKY and CLYDE, which it now refuses. It reads the `spritesheet`, `animation` and `level` contracts, copied from `@gs2d/contracts` (at `dca64f1`) into its `src/assets/contracts.ts`. It draws every actor from sprite sheets through one entry, `skin.replace(asset, image?)` (`window.gameAssets` in dev builds): it validates the asset, shows it on the next frame even while paused, refuses a bad one with every problem listed, and a later sheet wins per clip. Its own art is the only sheet it ships; a clip that is missing is named in a notice over the page, not drawn some other way. One art pixel is one game pixel (the original sprites are 16 × 16); `scale`, `rotated`, `source` and pivots are honoured.

- **Sheets:** the `spritesheet` contract, or TexturePacker JSON (Hash or Array), read into the contract and checked by its validator (frame names lose their image extension; trimmed → `source`, `anchor` → `pivot`, `meta.scale` → `scale`).
- **Clips from frame names** (see [Clips from frame names](#clips-from-frame-names-decided-2026-11-28)): the frames of clip `X` are `X<sep><n>`; a lone sprite `X` is a one-frame clip; a series wins over a sprite of the same name. An `.animation.json` is optional and only overrides the frames and playback of the clips it names; its durations are not used.
- **Timing is the game's, in whole game frames** (60.606 Hz, as the arcade counted; never clock time, no frame rates). The mouth follows the player's position in the tile (a 3-drawing clip is closed, half, wide as the arcade's table gives it; other counts spread over one 8-pixel chomp, so a 4-frame closed/half/wide/half works); the death is spread over its 110 frames; enemy bodies step every 8 frames (an estimate, to measure on footage); an energizer shows its next drawing every 10; the frightened flash (14-frame halves) is a game rule choosing the clip, not an animation.
- **The art** (since 2026-12-27, the game's `3aabc40`) is Aseprite drawings in `workFiles/sprites/` (`art/sprites/` until 2026-12-29), letters and maze included, packed by the `.gs2dpack` beside them into one sheet, `assets/sprites/sprites.png` with `sprites.sheet.json` (padding 2, extrude 1), without an animation file. An enemy is its body with the eyes of its direction drawn over it; an eaten one is the eyes alone. Points are written with the small font.

**Where the game reads** (no `public/`: a Vite game can't list it; root folders are bundled with `import.meta.glob` and hot-reloaded in dev, so **Send to game** shows up in a running dev build):

- `assets/sprites/`: every `*.sheet.json`, every other `*.json` that is TexturePacker JSON (matched by its `meta.image`), every `*.animation.json` as overrides, and each sheet's image beside it. No fixed list; a later sheet wins for the clips it has.
- `assets/levels/*.ldtk` (since 2026-12-25, level version 2: `maze.ldtk`, every LDtk level a maze to choose), and still `assets/levels/*.level.json`, any id (its level loader, `src/game/levels.ts`). A level with the id `classic` is shown as an edited copy of the built-in maze, which the golden replays keep.
- `assets/sounds/*.sound.json` (`src/audio/sounds/` until 2026-12-29), bundled at build time. In dev builds a saved one is read again and played once (a loop for two seconds), without a reload; one the game can't use is refused with the reason, and the old one stays.
- The game's `gs2d.json` places sprites and animations in `assets/sprites`, levels in `assets/levels`, sounds in `assets/sounds`, work files in `workFiles`.

**Level**: `tileSize` 8, 28 × 36 cells (rows 0–2 and 34–35 are HUD rows).

- **The enemy house and the fruit can go anywhere** (2026-11-29, the game's `src/game/enemyHouse.ts`), under the game's rules: the door is exactly two `gate` cells side by side, with open, reachable maze in the two cells above; the `Enemy`s with `inHouse` sit on one row below the door, each on the seam of two cells, with `enemy_house` cells from the door down to that row, around each seat (the rows above and below too) and between the seats and the door; VEX starts outside on a corridor seam; the `Fruit` sits on the seam of two reachable corridor cells. A level that breaks a rule is refused with every reason. The game keeps these checks.
- **Texts and HUD** (2026-11-29, agreed with the game's session; the game reads them once it adds them): one optional entity type per text, each at most once a level; a level that leaves one out gets the arcade's place. The entity's `x`, `y` is the text's anchor, and its box is the room the text takes: left-aligned types start on a grid line (`OneUpLabel`, `HighScoreLabel`, `TwoUpLabel`, `Paused`, `PausedTwoPlayers`, `Credits`, and `Lives`, which grows rightward), right-aligned ones end on one (`OneUpScore`, `HighScore`, `TwoUpScore`, and `FruitRack`, which grows leftward with the oldest fruit at the right), and centred ones sit on their middle (`Message` for READY!, GAME OVER and LEVEL CLEARED!, `PlayerLabel` for PLAYER ONE or TWO, `Replay`). Texts are one character per cell, the icon rows 2 × 2 cells. The preset places them where the game draws them now: the labels on row 0, the scores on row 1, `Paused` at the top right (`PausedTwoPlayers` on row 35), the lives and fruit on rows 34–35, `Credits` on row 35, `PlayerLabel` at 112, 116 and `Message` at 112, 164 (the middle of the arcade's rows 14 and 20, centred on the door's seam; the game drew them 4 px higher before), `Replay` at 112, 280. Every text sits on a row's centre except `Replay`, `Lives` and `FruitRack` (on the line at y 280). They are on their own entity layer, `hud`, drawn over the actors' `entities` layer (`drawOrder` `collision`, `collectibles`, `entities`, `hud`).
- **Placement:** `Nibble`, `Enemy` and `Fruit` snap X to grid lines and Y to cell centres (the seam between two tiles, as the arcade seats them: x a multiple of 8, y a row's centre); `ScatterTarget` snaps to cell centres (the game takes `floor(x / 8), floor(y / 8)`). The game reads `dir` (Nibble, Enemy; optional), `name` (Enemy, ScatterTarget) and `inHouse` (optional, must match the seat); not the entities' size, pivot or layer.
- **Free:** walls, dots, energizers, tunnels (`tunnel` cells at both edges of a row), `no_up`, the `Nibble` (on a tile seam: `x` a multiple of 8, `y` a tile's centre), the `ScatterTarget`s, and the house, fruit and texts under the rules above.
- **Level fields** (optional): `wallColor`, `dotColor`, `gateColor`; `background` is honoured.

- `collision` grid: `wall`, `gate`, `enemy_house`, `tunnel`, `no_up`. Intersections are derived by the game.
- What is to eat (entities since 2026-12-25; the `collectibles` grid, `dot` and `energizer`, of older levels is still read): `Dot` and `Energizer`, in the middle of free cells, all on one layer. `points` is a value of the level's enum `Points`, a `P` and the number (`P10`, `P50`); without it the arcade's 10 and 50.
- Entities: `Nibble` (1, `dir`), `Enemy` (4, `name` VEX, LOOM, DRIFT or MOPE, `inHouse`, `dir`), `Fruit` (1), `ScatterTarget` (4, `name` of its enemy, a cell on or outside the maze's edge), and the 14 text and HUD types (at most 1 each, no fields). An entity's `x`, `y` is its pivot, so a spawn between two tiles (the game's `seamPx`) is exact.

**Clips the game requires** (`REQUIRED_CLIPS`, which its `gs2d.json` lists in full under `requires.animation.clips`), drawn with pivot 0.5, 0.5 unless the sheet says otherwise:

| Clips                                                                                     | Plays                         | Notes                                                    |
| ----------------------------------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------- |
| `nibble.move.left`, `.right`, `.up`, `.down`                                              | by position in the tile       | 3 drawings (closed, half, wide) or more; frame 0 at rest |
| `nibble.death`                                                                            | over the death's 110 frames   | once                                                     |
| `enemy.<NAME>.body` (VEX, LOOM, DRIFT, MOPE)                                              | a drawing every 8 game frames | 2 drawings or more, without eyes                         |
| `enemy.frightened`, `enemy.frightened.flash`                                              | every 8 game frames           | the game alternates them near the end of frightened time |
| `enemy.eyes.left`, `.right`, `.up`, `.down`                                               | –                             | drawn over a body, or alone when it is eaten             |
| `fruit.Cherry`, `.Strawberry`, `.Peach`, `.Apple`, `.Melon`, `.Galaxian`, `.Bell`, `.Key` | –                             | 1 frame each, also in the HUD                            |
| `life`                                                                                    | –                             | 1 frame                                                  |
| `maze.wall.single`, `.vertical`, `.horizontal`, `.inner`, `.full`, `maze.gate`            | –                             | the walls and the door                                   |
| `pellet.dot`, `pellet.energizer`                                                          | every 10 game frames          | the energizer's blink                                    |
| `font.<character>`, `font.small.<character>`                                              | –                             | letters, digits and signs, white, in two sizes           |

**Optional clips:** `nibble.giant.move.left`, `.right` (the intermission's giant; else `nibble.move.*`, drawn larger) and `<clip>.colorblind` for any clip (looked up first with the colourblind palette). Drawn, but not used by the game yet: `nibble.crash`, `enemy.eyes.ahead`, `enemy.VEX.torn`, `.patched`, `.bare`, `scene.snag`, `.scrap`, `.thorn`.

## The sound contract (decided 2026-11-28)

`sound` is **Sound DSP Studio's `SoundAsset`**, a superset of the pilot game's, now kept in `@gs2d/contracts` (`sound.ts`, copied without the playback parts). Its files keep their own `kind`: `sequence` or `loop`.

- **Optional features:** `harmonicWaves`, per-event `envelope` and noise tracks (`kind: "noise"`). A game lists the ones its engine plays in `gs2d.json` (`"sound": { "version": 1, "features": ["envelope"] }`); `soundProblems` tells a tool before it writes a sound the game can't play. The validator refuses unknown keys, so nothing is silently ignored.
- **A game's frames:** `timing.fpsBasis` says how many frames a second the sound was made for. Unless `lockToFps` is `false`, the engine makes it last as many of the game's own frames (its `frameRate`), at the same pitch.
- **An engine for them:** `packages/sound-engine` plays all of the contract, and audio files; its README says how a game uses it.
- **Audio files instead:** a game that plays recordings, or has no engine for notes, lists the files it reads in `formats`, the best one first: `"sound": { "version": 1, "features": [], "formats": ["wav", "json"] }` (`json`, `wav`, `ogg`, `mp3`; without it, `json`). They go where the kind goes, named `{id}.wav` and so on (`soundPath`). Sound writes `json`, `wav` and `ogg` (Opus inside), and passes an uncut `mp3` on as it came; a sound whose notes the engine can't play goes out as audio when the game reads that too. The game check looks for the files the game reads.
- **Sound sets** (2026-12-28): `"sets": "src/audio/sets"` in `assets.sound` names a folder whose folders are the game's sound sets, each named after its folder (letters, digits, `-` and `_`). A set has only the sounds that are different in it, named as in `dir` (`soundPath` with a set); the game takes the others from its own. Without `sets`, the studio writes none. The game check checks their files too, and warns about a sound the game doesn't have. When a set is used is the game's business.
- **Mistakes a valid file can have** (2026-12-28): `soundMistakes` finds what engines play, but not as written: a wave that isn't in the file (they play `soft`), points out of order, a time given in seconds and in frames that disagree, a siren whose lowest pitch is above its highest, an envelope above 1, two tracks with one id. They stay valid, so that no existing file breaks; the game check warns of them, and Sound shows them.
- **Changes:** within version 1 the contract only gains optional fields; a change that breaks existing files is version 2, and a game keeps reading the versions it declares.
- **Checked:** all 15 sounds the pilot game ships pass the contract, and use none of the optional features.
- **The copies:** the pilot game reads its sounds with `@gs2d/sound-engine`, which brings this contract along. Sound DSP Studio keeps its own copy (and its hand-written `sound-asset.schema.json`, which describes neither addition).

## JSON schemas

`packages/contracts/schemas/` holds a schema per contract (`spritesheet`, `animation`, `level`, `sound`) and one for `gs2d.json`, **generated from the TypeScript types** by `vp run docs`, so they can't drift from them. A test fails when the files fall behind, and checks that the schemas accept the same real files as the validators (Ajv).

## Sheets and animations: two files (decided 2026-11-28)

A `spritesheet` and its `animation` files are separate. An animation names its sheet by `id`, so:

- several animation files can share one sheet (a character's moves, its cutscenes, its UI icons), and a large game splits clips per character or per scene without touching the image;
- a sheet can be repacked (new layout, trim, rotation) without rewriting any animation, since clips refer to sprite names, not rectangles;
- an animation can later gain richer data (events, per-frame offsets, layered clips) as optional fields of its own contract without changing the sheet's.

A small game simply writes one of each, or only the sheet: clips can come from its frame names alone (see [Clips from frame names](#clips-from-frame-names-decided-2026-11-28)).
