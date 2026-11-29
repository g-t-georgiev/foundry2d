# Workflow: build an arcade maze

The **Arcade maze** preset is the pilot game's maze, ready to edit: a 28 × 36 level on an 8 px grid (the arcade's), with the walls, dots and actors in place, and three layers named as the game reads them.

| Layer          | Type     | Values or entities                                                                                                     |
| -------------- | -------- | ---------------------------------------------------------------------------------------------------------------------- |
| `collision`    | IntGrid  | 1 `wall`, 2 `gate`, 3 `enemy_house`, 4 `tunnel`, 5 `no_up` (where enemies can't turn up)                               |
| `collectibles` | IntGrid  | 1 `dot`, 2 `energizer`                                                                                                 |
| `entities`     | Entities | `Player` (`dir`), `Enemy` (`name`, `inHouse`, `dir`), `Fruit`, `ScatterTarget` (`name`: the enemy that retreats there) |

Rows 0–2 and 34–35 are left empty for the game's score and fruit rows. The game finds the junctions itself, so they aren't painted.

## 1. Start

**Open** (Ctrl+O) → **New** → **Arcade maze**. The project opens on its one level. Name it in the toolbar.

## 2. Walls

1. Click `collision` in Layers and choose `wall` in the palette (or press **1**).
2. Draw blocks with the **Rectangle fill** (R) and details with the **Pen** (B). Erase with the **right mouse button**.
3. Keep the enemy house closed: its door is `gate` (2), its inside `enemy_house` (3).
4. Mark the tunnel's ends with `tunnel` (4) and the cells where enemies may not turn up with `no_up` (5).

Turn on **Grid** (#) and watch the rulers: they count cells, with a label every few cells.

## 3. Dots

1. Switch to `collectibles`.
2. Choose `dot` (1). Click along the corridors, or use the **Bucket** (G) on an empty area and erase where dots don't belong.
3. Put the four `energizer`s (2) near the corners.

Hide `collectibles` with its eye when you want to see the walls alone.

## 4. Entities

1. Switch to `entities`. The player, the four enemies, the fruit and the four scatter targets are already placed.
2. **Drag** an entity to move it. The player, the enemies and the fruit snap to the seam between two cells, on a row's centre line, as the arcade seats them; scatter targets snap to cell centres. **Shift** moves in pixels, and the Inspector offers to put an actor back on a seam.
3. Select an enemy to see its **name** (BLINKY, PINKY, INKY, CLYDE), whether it starts **inHouse**, and the **dir** it faces; the label and colour follow the name. A level holds at most one player and fruit and four enemies and scatter targets: placing another moves the most recent one instead.
4. Move a **ScatterTarget** to the cell, on or past the maze's edge, that its enemy heads for when scattering.

To place one from scratch, choose its type in the list (or press **1–4**) and click in the level.

## 5. Save and export

1. **Ctrl+Shift+S** saves the `.gs2dlevel` work file.
2. **Export (Game Studio 2D)** writes the level as the game reads it: grids that name their values, and the entities with their fields. See [Level exports](../05-file-formats/02-level-exports.md).
3. **Export (JSON)** gives the flat game JSON instead, and **Export (PNG)** a picture of the maze for a quick check.
