# Your game's gs2d.json

A game tells the studio what it reads with a **`gs2d.json`** file at the root of its folder: which kinds of asset it takes (sprite sheets, animations, levels, sounds), where each goes and under which name, which tools may write it, and what the game needs. The tools check their Game Studio 2D exports against it, so a problem shows up in the studio rather than in the game.

## In the studio

The start page's **Game** section shows the current game:

- **Open gs2d.json…** picks the file. The studio keeps it in this browser for every tool, even when it has problems, which are then listed one by one.
- **Download a starter gs2d.json** gives a file to put in your game's folder and edit.
- With a game open, a table shows what it reads, the contract version, where each kind is written (`{id}` is the asset's id) and by which tools, followed by what the game needs.
- **Read again** reads the file again after you edit it (Chrome and Edge; elsewhere **Open again…** asks for it). **Forget** removes it from the studio.

When you export in the **Game Studio 2D** format (Pixel, Packer) or with **Export (Game Studio 2D)** (Levels), the status bar adds what the current game makes of it: a kind it doesn't read, a tool it doesn't let write that kind, a level grid or value it needs that's missing, entity types it doesn't know, or how many of the animation clips it asks for the export gives. The export is still written. Levels also names its files as the game's `gs2d.json` says.

## The file

```json
{
  "version": 1,
  "game": "Arcade Maze Lab",
  "contracts": {
    "spritesheet": 1,
    "animation": 1,
    "level": 1,
    "sound": { "version": 1, "features": [] }
  },
  "assets": {
    "spritesheet": { "dir": "public/assets/sprites", "tools": ["packer"] },
    "animation": "public/assets/sprites",
    "level": { "dir": "public/assets/levels", "file": "maze-{id}.level.json" },
    "sound": "src/audio/sounds"
  },
  "workFiles": "art",
  "requires": {
    "animation": { "clips": ["player.move.left", "player.death"] },
    "level": {
      "grids": { "collision": ["wall", "gate"], "collectibles": ["dot", "energizer"] },
      "entities": ["Player", "Enemy"]
    }
  }
}
```

| Field       | What it says                                                                                                                                                                                                                                                                                                                           |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `contracts` | The kinds the game reads and their version (1). Sounds list the optional features the game's sound engine plays: `harmonicWaves`, `envelope`, `noise`. The studio writes nothing else.                                                                                                                                                 |
| `assets`    | Where each kind goes, relative to the game's folder: a folder, or `{ dir, file, tools }`. `file` is the file name with `{id}` (by default `{id}.sheet.json`, `{id}.animation.json`, `{id}.level.json`, `{id}.sound.json`); `tools` the tools that may write it (`pixel`, `packer`, `levels`, `sound`; by default every tool that can). |
| `workFiles` | Where the tools' work files (`.gs2dsprite`, `.gs2dlevel`, `.gs2dpack`) live in the game's repository.                                                                                                                                                                                                                                  |
| `requires`  | What the game needs: animation `clips` (across every animation file), and for levels the `grids` with the value names each must have and the `entities` types a level may hold.                                                                                                                                                        |

Paths stay inside the game's folder: no drive letters, no leading `/` and no `..`. The file's JSON schema is `gs2d.schema.json` in the studio's `packages/contracts/schemas/`.
