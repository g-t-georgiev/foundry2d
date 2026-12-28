# Levels in LDtk

Levels are made in [LDtk](https://ldtk.io), a free level editor. The studio opens its files (`.ldtk`) in LDtk, checks them, and plays their levels in your running game. It has no level editor of its own.

## In your game

A game can read its levels straight from LDtk projects. Say `"level": 2` under `contracts` in its [gs2d.json](../01-getting-started/04-game-manifest.md), and keep the `.ldtk` files in the game's levels folder: saving in LDtk changes the game's file, with nothing to export. The game's window lists them with its files.

## Start a level file

**Level file**, under **New…** in such a game's window, writes a starting project into that folder (`level_1.ldtk`, then the next free number) with one empty level. It copies the layers, values, entities, fields and enums of the game's first LDtk project. Cells and entities that `requires.level.start` names in `gs2d.json`, such as an enemy house, are there already, as in that project's first level. A game without one gets the grids and entity types `requires` names, on 16 pixel cells; set sizes, colours and fields in LDtk. A game that only gave its `gs2d.json` gets the file as a download.

## Rules

A game can say in its `gs2d.json` what its levels must keep to: their size, exactly one player, one enemy of each name, coins on empty cells, two gates side by side. **Problems**, under the game in its window, names each broken rule with its level whenever you save in LDtk.

## Settings in LDtk

- Keep **Save levels to separate files** off in the project settings.
- For entities that stand between two cells, use a layer of their own with an offset of half a cell, so LDtk's grid lock lands between the cells.

## Play a level

**Play** beside a level of the chosen project starts it in the running game: see [Playing levels in the running game](../01-getting-started/04-game-manifest.md#playing-levels-in-the-running-game).

## Files of the old Levels tool

The studio had a level editor of its own, **Levels**, up to version 0.1.4. Its files (`.gs2dlevel`, `.f2dlevel`) no longer open here; that version still opens them. Games can go on reading the `.level.json` files it exported.
