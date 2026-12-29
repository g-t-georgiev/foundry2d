# Asset contracts (roadmap 12)

A game connects to Game Studio 2D through **asset contracts**: small, versioned JSON files the tools write into the game, and the game reads without the studio. Every file has `version`, `kind`, `id` and `name`, is plain data, and comes with a validator that lists every problem (`@gs2d/contracts`).

Status: **version 1**, written by the tools since Phase 12 (2026-11-29). Within version 1 a contract only gains optional fields; a change that breaks existing files is version 2. Games install the types, validators and readers as the package `@gs2d/contracts` (2026-12-28), which every release from 0.5.0 on holds as a file; its [README](../packages/contracts/README.md) says what is in it. Copies made before go on working.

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
    "player.move.left/0": { "x": 0, "y": 0, "w": 16, "h": 16, "pivot": { "x": 0.5, "y": 0.5 } },
    "player.move.left/1": {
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
    "player.move.left": {
      "playback": "pingpong",
      "frames": [
        { "sprite": "player.move.left/0", "frames": 4 },
        { "sprite": "player.move.left/1", "frames": 4 }
      ]
    },
    "player.death": { "playback": "once", "frames": [{ "sprite": "player.death/0", "ms": 120 }] }
  }
}
```

- Durations are `ms`, or `frames` of `timing.fpsBasis` for games stepping in fixed frames (such as an arcade's 60.606 a second), the same idea as `SoundAsset.timing`.
- `playback`: `loop` (default), `once` or `pingpong`.
- **Optional:** a game can build its clips from the sheet's frame names alone (see [Clips from frame names](#clips-from-frame-names-decided-2026-11-28)); an animation file adds clips or overrides those of the same names.

### `level`

```json
{
  "version": 1,
  "kind": "level",
  "id": "cave-1",
  "name": "Cave 1",
  "tileSize": 8,
  "columns": 40,
  "rows": 24,
  "background": "#000000",
  "grids": {
    "collision": {
      "values": { "wall": 1, "door": 2, "water": 3 },
      "cells": []
    },
    "collectibles": { "values": { "coin": 1, "key": 2 }, "cells": [] }
  },
  "drawOrder": ["collision", "collectibles", "actors"],
  "entities": [
    {
      "type": "Enemy",
      "id": "e1",
      "layer": "actors",
      "x": 108,
      "y": 116,
      "width": 16,
      "height": 16,
      "fields": { "name": "Bat", "asleep": false, "dir": "left" }
    }
  ],
  "fields": { "music": "cave" }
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

**Entities between cells.** A game may stand its characters on the seam between two cells. Put such entities on a layer of their own with an offset of half a cell (**Offset** 4 px for 8 px cells): with LDtk's grid lock on, a new one lands on the seam, and dragging moves it by whole cells, so it stays there (tried in LDtk 1.5.3). LDtk's entity panel shows positions without the offset.

## Clips from frame names (decided 2026-11-28)

As in the engines (PixiJS's `animations`, Phaser's `generateFrameNames` with `frameRate` and `repeat`, Godot's SpriteFrames, Unity's and Unreal's clips made from sliced sprites), **the art tools deliver frames with consistent names, and the game defines its clips**: their timing, looping and what drives them. Packer stays a generic TexturePacker-style packer and Pixel exports numbered frames, like Piskel.

- **The naming is the contract.** The frames of clip `X` are the sprites named `X`, a separator (`/`, `_`, `-`, `.`, a space, or `(n)`) and a number: `player.move.left/0`, `walk_0001`, `run (2)`. Numbers order them; padding and gaps are fine. A one-frame clip is a sprite named exactly `X` (`coin`, `life`, `score.200`).
- **Look clips up by name**, frames first (`X/<n>`, one is enough), then a sprite named `X`. Grouping every name by what comes before its last number would merge `score.100` … `score.5000` into one `score`.
- **The tools produce it already.** Packer names a sprite by its file path without the extension, so a folder per clip (`player.move.left/0.png`, `1.png`…) gives `player.move.left/0`…, and it writes TexturePacker's `animations` map and `.animation.json` from the same grouping. Pixel names its frames after the sprite (`player.move.left_0`…).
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
  "game": "Cave Run",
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
    "animation": { "clips": ["player.move.left", "player.death"] },
    "level": {
      "grids": { "collision": ["wall", "door", "water"] },
      "entities": ["Player", "Enemy", "Coin", "Key"]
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
  "size": { "columns": 40, "rows": 24, "tileSize": 8 },
  "rules": [
    { "entity": "Player", "count": 1, "at": "row-seam" },
    { "entity": "Enemy", "each": { "field": "name", "values": ["Bat", "Slime"] } },
    { "entity": "Coin", "min": 1, "on": { "grid": "collision", "values": [null, "water"] } },
    { "grid": "collision", "value": "door", "count": 2, "together": "row", "why": "The level ends there." }
  ],
  "start": { "grids": { "collision": ["wall", "door"] }, "entities": ["Player"] }
}
```

- **About an entity type:** how many (`count`, or `min` and `max`); `each`: exactly one for every value of a field; `on`: what the cell under it may hold (`null` is an empty cell; off the level is never right); `at`: the `middle` of a cell, or the seam between two cells of a row (`row-seam`) or a column (`column-seam`).
- **About a grid's value:** how many cells, and `together`: side by side in one `row` or `column`, or touching in any way (`group`).
- `why` is added to the problem, in the game's words. `brokenRules` in `@gs2d/contracts` is the check.
- `start`: what **New…**, **Level file** copies from the first level of the game's first project: cells by value name, entities by type.

Rules that need the game's own knowledge (can every coin be reached?) stay in the game.

## Checking a game (roadmap 12.5)

`vp run game:check -- <game folder>` reads a game's folder (never writes) and checks it against its `gs2d.json`: every file of each kind in the folder and with the file name the manifest gives, against its contract; a sheet's image next to it; an animation's sprites on its sheet; levels against `requires.level`, rules included; sounds against the features the game's engine plays; and the required clips against the sheets' frame names and any animation files. Errors make it exit with 1; required clips no file gives and kinds with no files yet are warnings (the game draws or bundles its own). The check itself is `checkGame` in `@gs2d/contracts`, plain data in and out, so the hub can run it on a folder handle too.

## The sound contract (decided 2026-11-28)

`sound` is **Sound DSP Studio's `SoundAsset`**, now kept in `@gs2d/contracts` (`sound.ts`, copied without the playback parts). Its files keep their own `kind`: `sequence` or `loop`.

- **Optional features:** `harmonicWaves`, per-event `envelope` and noise tracks (`kind: "noise"`). A game lists the ones its engine plays in `gs2d.json` (`"sound": { "version": 1, "features": ["envelope"] }`); `soundProblems` tells a tool before it writes a sound the game can't play. The validator refuses unknown keys, so nothing is silently ignored.
- **A game's frames:** `timing.fpsBasis` says how many frames a second the sound was made for. Unless `lockToFps` is `false`, the engine makes it last as many of the game's own frames (its `frameRate`), at the same pitch.
- **An engine for them:** `packages/sound-engine` plays all of the contract, and audio files; its README says how a game uses it.
- **Audio files instead:** a game that plays recordings, or has no engine for notes, lists the files it reads in `formats`, the best one first: `"sound": { "version": 1, "features": [], "formats": ["wav", "json"] }` (`json`, `wav`, `ogg`, `mp3`; without it, `json`). They go where the kind goes, named `{id}.wav` and so on (`soundPath`). Sound writes `json`, `wav` and `ogg` (Opus inside), and passes an uncut `mp3` on as it came; a sound whose notes the engine can't play goes out as audio when the game reads that too. The game check looks for the files the game reads.
- **Sound sets** (2026-12-28): `"sets": "src/audio/sets"` in `assets.sound` names a folder whose folders are the game's sound sets, each named after its folder (letters, digits, `-` and `_`). A set has only the sounds that are different in it, named as in `dir` (`soundPath` with a set); the game takes the others from its own. Without `sets`, the studio writes none. The game check checks their files too, and warns about a sound the game doesn't have. When a set is used is the game's business.
- **Mistakes a valid file can have** (2026-12-28): `soundMistakes` finds what engines play, but not as written: a wave that isn't in the file (they play `soft`), points out of order, a time given in seconds and in frames that disagree, a siren whose lowest pitch is above its highest, an envelope above 1, two tracks with one id. They stay valid, so that no existing file breaks; the game check warns of them, and Sound shows them.
- **Changes:** within version 1 the contract only gains optional fields; a change that breaks existing files is version 2, and a game keeps reading the versions it declares.
- **The copies:** games that play sounds with `@gs2d/sound-engine` get this contract with it. Sound DSP Studio keeps its own copy (and its hand-written `sound-asset.schema.json`, which describes neither addition).

## JSON schemas

`packages/contracts/schemas/` holds a schema per contract (`spritesheet`, `animation`, `level`, `sound`) and one for `gs2d.json`, **generated from the TypeScript types** by `vp run docs`, so they can't drift from them. A test fails when the files fall behind, and checks that the schemas accept the same real files as the validators (Ajv).

## Sheets and animations: two files (decided 2026-11-28)

A `spritesheet` and its `animation` files are separate. An animation names its sheet by `id`, so:

- several animation files can share one sheet (a character's moves, its cutscenes, its UI icons), and a large game splits clips per character or per scene without touching the image;
- a sheet can be repacked (new layout, trim, rotation) without rewriting any animation, since clips refer to sprite names, not rectangles;
- an animation can later gain richer data (events, per-frame offsets, layered clips) as optional fields of its own contract without changing the sheet's.

A small game simply writes one of each, or only the sheet: clips can come from its frame names alone (see [Clips from frame names](#clips-from-frame-names-decided-2026-11-28)).
