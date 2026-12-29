# Game Studio 2D Roadmap

> **Now Game Studio 2D** (decided 2026-11-25, renamed 2026-11-26 in Phase 11.1; called foundry2d before). See [Vision: Game Studio 2D](#vision-game-studio-2d-agreed-2026-11-25) and Phases 11–15 (all done; 14, sound, came last). Entries before 11.1 keep the names of their time (`@foundry2d/*`, `apps/pixel-editor`, `.f2dsprite`…). Entries before 11.6 use `pnpm` commands (now `vp run …`, with Bun), and before Phase 12 the pilot is "Pac-Man" with ghosts (now "Arcade Maze Lab" with the player and enemies).

A studio of tools for 2D games on one engine, connected to games through asset contracts and a `gs2d.json` in the game's folder:

- **The hub** (`apps/studio`): the studio's start page, the game and every tool's work.
- **Pixel** (`apps/pixel`): Piskel-like sprite editor.
- **Levels** (`apps/levels`): LDtk-like editor. Removed on 2026-12-27 (15.5); levels are made in LDtk.
- **Packer** (`apps/packer`): TexturePacker-like spritesheet builder.
- **The manual** (`apps/docs`).

The reference repos (`2d-pixel-art-editor`, `level-editor`) are sources of behaviour and UI only. We port ideas and code from them; nothing depends on them.

---

## 1. Where things stood before Phase 0 (2026-11-13)

_Historical snapshot, kept for context. Everything listed here was addressed in Phases 0–7b; the defects below were fixed in Phase 0._

| Area                                                                                                                 | State                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@foundry2d/core` (now `@gs2d/core`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))      | `GridDocument`/`GridLayer` over typed buffers (`Uint32Array` RGBA, `Int32Array` ids), pen/eraser/bucket/eyedropper tools, `ToolManager`, `HistoryManager` + `DrawCommand`, `FloodFill`, a basic `Camera`, IndexedDB recovery driver. DOM-free, which is good. |
| `@foundry2d/store` (now `@gs2d/store`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))    | Immer + Ajv action store (`defineAction`, `select`, `on`). Has tests.                                                                                                                                                                                         |
| `@foundry2d/ui` (now `@gs2d/ui`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))          | `color-picker-button/panel`, `layers-manager`/`layer-item` web components.                                                                                                                                                                                    |
| `apps/pixel-editor` (now `apps/pixel`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))    | `Application`/`UIManager`/store are scaffolded, but `main.ts` is still a throwaway prototype (hard-coded yellow, renders only the active layer).                                                                                                              |
| `apps/level-designer` (now `apps/levels`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) | Throwaway prototype: one 28×36 grid, hard-coded tile id.                                                                                                                                                                                                      |
| Health                                                                                                               | `tsc` passes in all packages. `vp check` reports 0 errors and 4 warnings (unused params, empty `LayersController.ts`).                                                                                                                                        |

**What we can port from the pixel art reference:** the renderer pipeline (background, focus/composite layers, grid, cursor, rulers), `InputController` (pan, wheel zoom, Alt-eyedropper, undo/redo keys), the richer `Camera` (`fitToView`, `calculateZoom`, `centerOnWorld`), `ClearCommand`/`ResizeCommand`, PNG export, the toolbar HTML/CSS.

**What we can port from the level editor reference:** layout (toolbar, left sidebar, viewport, status bar), theme-token CSS, `EditorCanvas` camera ideas (`resizeMap` with deltas on all four sides, `animateToOrigin`, viewport culling, "nice step" rulers), the IntGrid value tables in `layersData.js`, and the JSON export/import + "copy layer as array" code (currently commented out).

**Small defects found during the survey:**

- `packages/ui/src/layers/index.ts` declares the tag `"layer-manager"` in `HTMLElementTagNameMap`, but the element is registered as `"layers-manager"`.
- The file `history/DeleteLayerComman.ts` is misspelled. It and `SetLayerPropertyCommand` are not exported from `history/index.ts`.
- `ToolType` is a closed union and `ToolManager` hard-codes its tools, so apps can't add their own tools (rect, select, entity).
- `HistoryManager` emits no change events, has no stack limit, and has no compound/batch command.
- `ToolManager` blocks input when `opacity <= 0.001`, but not for hidden or locked layers.
- `GlobalEmitter` in core holds pixel-app-specific events (`PickColor` with a hex string).

---

## 2. Target architecture

```
packages/
  core/       DOM-free engine: documents, layers, history, tools, algorithms,
              camera math, serialization (encode/decode buffers)
  render/     NEW. Canvas2D render pipeline with pluggable passes:
              Background, GridLayers (ImageData fast path), TileLayer,
              Grid, Cursor/Brush preview, Rulers, Selection, Bounds
  workspace/  NEW. The shared "viewport kit": canvas + Camera + InputController
              + render loop + ResizeObserver + keybinding map + pointer→grid
              mapping. Both apps embed it.
  store/      (as is)
  sound-engine/  Plays notes and audio files, in games and in Sound (14.8)
  ui/         Shared web components. Add: tool-bar, palette, panel/section,
              tileset-picker, property-grid, modal, status-bar.
apps/
  pixel-editor/    Piskel-like composition of the above
  level-designer/  LDtk-like composition + world view
```

The key idea is the **Workspace**. A `Workspace` takes a _scene adapter_ that answers four questions:

- What are the world bounds?
- What passes do I render?
- What does a pointer at grid (x, y) hit?
- Which tool context is active?

The pixel editor gives it one document. The level designer gives it either a **WorldScene** (levels as rectangles, drag to move, double-click to enter) or a **LevelScene** (one level's layers, painting tools). Camera, panning, zoom, rulers and input are written once.

### Level designer data model (LDtk-shaped, simplified)

```
Project
├─ defs
│  ├─ layers[]     { uid, name, kind: "intgrid" | "tiles" | "entities",
│  │                 gridSize, intGridValues[{value, name, color}], tilesetUid? }
│  ├─ tilesets[]   { uid, name, imagePath | embeddedPng, tileSize, spacing, padding }
│  ├─ entities[]   { uid, name, size, pivot, shape, color, fields[] }   (Phase 7)
│  └─ enums[]      { uid, name, values[{ id, color }] }                 (Phase 7)
├─ worldLayout: "free" | "gridvania" | "linearH" | "linearV"
└─ levels[]       { uid, name, worldX, worldY, pxWidth, pxHeight,
                    layerInstances[] { defUid, data: Int32Array (RLE in JSON) | entities[] } }
```

- IntGrid and Tile layer instances are `GridLayer<Int32Array>`, so pen, eraser, bucket, eyedropper and history work unchanged.
- Entity layers ended up app-level (Phase 7): an Entities layer keeps an empty grid layer so ordering, visibility and opacity work like other layers, and its instances live on the level with their own commands. Core stayed grid-only.
- The Pac-Man `layersData.js` (collision / collectibles / spawns) becomes three IntGrid layer defs in a seed project.

---

## 3. Phases

Phase 0 unlocks both apps. After that, the pixel and level tracks can be interleaved.

### Phase 0: Core hardening and the shared Workspace ✅ (2026-11-14)

_Done: defects fixed, open tool registry, history events/limit/composite, full layer + clear/resize commands, RLE serialization, merged camera, `@foundry2d/render` (now `@gs2d/render`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)), `@foundry2d/workspace` (`Workspace`, `InputController`, `Keymap`, `GridDocumentScene`), 42 tests. Both apps run a smoke entry on the kit._

1. Fix the defects listed above. Open `ToolType` up into a registry. Add `HistoryManager` `onChange`, a stack limit and `CompositeCommand`. Add `ClearCommand`, `ResizeCommand`, `AddLayer`, `MoveLayer` and `SetLayerProperty`. Add a `locked` flag and a hidden-layer guard.
2. Merge the reference `Camera` into core: `fitToView`, `zoomAt`, `centerOnWorld`, `clamp` with an optional "unbounded" mode for the world view, and `cellSize`.
3. Create `packages/render` by porting the reference renderers. Swap per-pixel `fillRect` for a cached `ImageData`/`OffscreenCanvas` per layer, redrawn only for dirty regions.
4. Create `packages/workspace` with InputController, render loop, ResizeObserver and a keybinding map.
5. Add Vitest specs for documents, commands, tools, flood fill and camera math (`vp test`).

### Phase 1: Pixel Editor parity with the reference ✅ (2026-11-14)

1. **Replace the layers UI with a Piskel-style `<layers-panel>`** (done first, since every later step wires layers). The old floating, draggable `layers-manager` with slotted `layer-item` children is removed. The new panel:
   - is _controlled_: the app sets `layers` and `activeId`; the panel keeps no layer state of its own and only emits intent events (`layer-select`, `layer-add`, `layer-duplicate`, `layer-delete`, `layer-move`, `layer-rename`, `layer-visibility`, `layer-opacity`);
   - has one action rail for the active layer (add, duplicate, move up, move down, delete, opacity slider) instead of per-row buttons, plus plain rows (eye toggle, name, double-click to rename) handled by event delegation;
   - stays free of workspace dependencies: it speaks plain data and DOM events, and the apps translate those into core commands.
2. Add `GridDocument.getPolicy()` (`canDraw`, `canDelete`, `canMoveUp`, `canMoveDown`, `reason`) so the UI and canvas share one source for disabled states and the `not-allowed` cursor.
3. Port the toolbar and status bar HTML/CSS and wire them through the store. The store holds thin metadata only; cell buffers stay in core.
4. Sync layers both ways: panel events → commands → `GridDocument` events → panel.
5. Wire up focus vs preview mode, grid toggle, Alt-eyedropper, undo/redo, clear, resize and Export PNG.
6. Add IndexedDB autosave and recovery, plus `.f2d.json` (now `.gs2dsprite`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) project save/load.

**Decisions taken from the early architecture overview (AI Studio draft):**

- Adopted: UI package without workspace dependencies, apps as the mediator, thin reactive store, the layer-policy idea, the centralized action rail.
- Kept as is: `visible` and `opacity` stay separate properties, rather than visibility being derived from opacity. An eye toggle no longer has to remember the last non-zero opacity, and the level designer needs a plain visibility flag anyway.
- Kept in core but not exposed in the pixel UI: `locked`. It is cheap and the level designer may want it; removing it later is a one-file change.
- Not needed yet: the `ResolvePayload` type shield in the store (no TS2589 errors so far). Add it if deep schemas trigger them.
- Outdated: the ESLint/Prettier setup, which Vite+ (`vp check`) has replaced.

### Phase 2: Level Designer foundation (single level, Pac-Man usable) ✅ (2026-11-14)

1. Project model (`LevelProject`): shared IntGrid layer definitions, levels that each own a `GridDocument<Int32Array>`. Definition edits (add, remove, reorder, rename, values, colors) apply to every level. The native format is `.f2dlevel.json` (now `.gs2dlevel`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) with RLE layer data. The Pac-Man seed is a 28×36 level with an 8 px grid and `collision`, `collectibles` and `spawns` layers.
2. Reference layout and theme tokens ported: toolbar, tools, level panel, `<layers-panel>` (reorder and rename only), IntGrid palette, status bar, and a project settings dialog for grid size and layer definitions.
3. Level editing on the shared Workspace: pen, eraser (also right mouse), rectangle fill (new core `RectangleTool`), bucket, value picker (I or hold Alt), keys 1–9 for values, and an undoable resize with a delta on each edge.
4. Export game JSON in the original editor's shape (`metadata` plus flat arrays keyed by layer identifier) and import it back. "Copy layer" copies the active layer as a row-per-line array. IndexedDB autosave works through the new core `JsonRecovery`, which the pixel editor now uses too.

**Decisions:**

- One grid size per project. Every layer in a level shares the level's grid, which keeps the "equal-size layers" document invariant. Per-layer grid sizes (LDtk allows them) can come with tile layers. (Done in 8.5: layers now carry a scale, see item 17.)
- Definition edits are not undoable, like in LDtk. Edits that delete data (removing a value or a layer) ask for confirmation and clear the undo history.
- `power_pellet` now gets its own color (`#ff8a65`). The old editor gave it the same color as `pellet`.

### Phase 3: World view ✅ (2026-11-14)

1. `WorldScene`: every level drawn at its world position (pixels) from the same cached layer bitmaps as the level view. It has an unbounded camera, a background grid, origin axes, and level labels with selection and hover outlines.
2. Level operations: click to select, drag to move (snapped to the level grid, or to the world grid in GridVania), double-click empty space to create, and duplicate, delete, rename and reorder from the levels list. All of them are undo steps in the same history as cell edits. Resizing a level on its left or top edge also moves it in the world, so the other edges stay put.
3. World/Level switch in the toolbar. Double-click or Enter opens a level with a zoom-in transition; Escape goes back with a zoom-out. A single-level project (like the Pac-Man preset (now the Arcade maze preset, 2026-11-28, [12.1](#phase-12-studio-projects-with-the-pilot-game--2026-11-29))) opens straight into the level.
4. World layouts as in LDtk: free, GridVania (editable world cell size), linear horizontal and linear vertical (positions follow list order). They are saved in the project file and set per preset.

**Presets:** project templates are ordinary `.f2dlevel.json` (now `.gs2dlevel.json`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) files in `apps/level-designer/presets/` (now `apps/levels/presets/`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)), picked up automatically and offered under **New**. The Pac-Man data no longer lives in code.

**Fixes made along the way:**

- The workspace measures itself before computing a fit, because showing or hiding a sidebar changes the canvas size before `ResizeObserver` reports it.
- Camera animations finish on a timer when `requestAnimationFrame` is paused (background tab, hidden pane).
- The level designer toolbar scrolls instead of widening the page on narrow windows.

### Phase 4: Tiles ✅ (2026-11-14, auto-layers deferred)

1. **Tileset definitions** in the project: identifier, tile size, spacing, padding, and the source image. For now the image is embedded as a PNG data URL, so project files and autosave stay self-contained. Phase 5 moves images to an asset store.
2. **Tiles layer type** next to IntGrid, bound to one tileset. Cells store `tileId + 1` (0 = empty) with flip flags in the high bits: bit 29 = flip X, bit 30 = flip Y. The sign bit is never used.
3. **Rendering:** `LayerStackPass` gains a per-layer custom renderer, so tile layers draw visible tiles straight from the tileset image, interleaved correctly with IntGrid layers. The world view uses the same path.
4. **Editing:** a tileset picker (click a tile, or drag to pick a rectangular stamp), a core `StampTool` that paints multi-tile patterns, X/Y keys to flip, and pen, eraser, bucket and rectangle working on single tiles.
5. **Later:** auto-layer rules driven by IntGrid values, LDtk's signature feature. ✅ Phase 7b.

### Phase 5: Storage and project library ✅ (2026-11-14)

1. **Storage contract** (`@foundry2d/core/storage` (now `@gs2d/core/storage`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))): `Storage` = `recovery` + `projects` (local library: id, app, name, timestamps, thumbnail, JSON payload) + `assets` (content-addressed by SHA-256, deduplicated, `prune`) + `recentFiles` (File System Access handles).
   - `IndexedDBStorage`: database `foundry2d` (now `gs2d`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)), migrated in place from v1 (recovery only) to v2.
   - `MemoryStorage`: for tests, and the fallback when IndexedDB is unavailable. The project browser then shows a warning.
   - `openStorage()` picks between them.
2. **`ProjectSession`** (`@foundry2d/workspace` (now `@gs2d/workspace`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))), shared by both apps:
   - **Ctrl+S** saves to the library and, when a file is bound, writes back to it.
   - **Ctrl+Shift+S** saves as a file: a save picker in Chromium (the file is then bound and added to recent files), a download elsewhere.
   - A dirty flag drives the `•` in the title, a "Project" status entry, and a `beforeunload` warning.
   - A debounced crash-recovery snapshot restores unsaved work, together with its library or file identity, on reload.
3. **`<project-browser>`** (`@foundry2d/ui` (now `@gs2d/ui`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)), no workspace dependencies): a start screen and Open dialog with templates (level presets, sprite sizes), Open file…, recent files and the library with thumbnails. It opens at startup when there is saved work and nothing to recover.
4. **Level designer:** tileset PNGs live in the asset store for library and recovery copies (`asset:<sha256>` references). Saved files always embed the image. Deleting a library project prunes assets that nothing references any more.
5. **Pixel editor:** the same flow, plus a sprite name field in the toolbar.

**Not done yet:** a "Save as" choice between file and library naming, project duplication in the library, and storage quota and usage display. ✅ Done in 8.4 (item 8).

### Phase 6: Pixel Editor, exports, frames and spritesheets ✅ (2026-11-14)

1. **Frames (Piskel model):** a `Sprite` holds frames that each own a `GridDocument` and share one layer structure. Layer edits and resizes are composites of the core commands applied to every frame, so undo covers all frames together. Frame add, duplicate, delete, move and duration changes are undo steps in the same history.
2. **Timeline** under the canvas: frame thumbnails, the frame actions, per-frame duration (empty means "use the FPS"), FPS, and an onion-skin toggle. `,` and `.` switch frames; Shift+N adds a frame and Shift+D duplicates one. **Onion skin** draws the previous and next frames faintly under the current one, through new `LayerStackPass.getAlpha` and `GridDocumentScene.underlayPasses` hooks. An **animated preview** in the side panel plays each frame for its duration, with play/pause.
3. **Project file v2:** `frames[]` (each with `duration` and `document`) plus `fps`. Version 1 files open as one frame, and frames must share size and layers.
4. **Export controller** (`src/export/`) and an **export dialog** (Ctrl+E) with three tabs.
   - **Image:** PNG, WebP (lossless or lossy), JPEG (with a background colour) and 32-bit BMP. Scale 1–32×, all visible layers or the active layer only, trim, current frame or all frames as a ZIP, and a file name pattern (`{name} {frame} {w} {h}`).
   - **Spritesheet:** horizontal, vertical, grid or packed (shelf) layouts, with padding, extrusion and trimming. Data is TexturePacker "JSON Hash" or "JSON Array" (with `frame`, `trimmed`, `spriteSourceSize`, `sourceSize`, `duration` and `meta.frameTags`). Download as one ZIP or as separate PNG and JSON files.
   - **GIF:** animated, using each frame's duration, looping or played once. It has one global palette (exact up to 255 colours) and 1-bit transparency.
   - **How it works:** pixels are composited in software, so exports are exact and testable. BMP, GIF and ZIP have their own small encoders; only PNG, WebP and JPEG use the browser's canvas encoder.
5. **Drawing:** line (L), rectangle (R) and ellipse (C) tools built on a new core `ShapeTool` base, with a live preview and one undo step per shape.

### Phase 6b: More pixel tools ✅ (2026-11-14)

1. **Selection** (core `Selection` and `SelectTool`, select tool on M):
   - Drag to select; drag inside the selection to move the pixels. The move previews live and undoes in one step, and undo also restores the selection.
   - Ctrl+A selects all, Ctrl+D or Esc deselects, and Delete clears only the selection.
   - Ctrl+C, Ctrl+X and Ctrl+V copy, cut and paste. Paste lands at the selection, selects the pasted block and switches to the select tool so you can drag it.
   - Transparent pixels never erase what is underneath when moving or pasting.
2. **Mirror drawing:** ⇆ (Shift+X) and ⇅ (Shift+Y) mirror pen and eraser strokes across the sprite's centre lines, shown as dashed guides.
3. **Filled shapes:** hold Shift with the rectangle or ellipse tool. Tools now receive the modifier keys through `ToolContext.modifiers`.
4. **Editable palette**, saved with the sprite (an optional `palette` field in v2 files):
   - add the current colour; remove a colour with right-click or Delete;
   - import `.hex` (Lospec) or `.gpl` (GIMP, Aseprite, Krita), and export either format.
5. **Bridge to the level designer:** Project settings, then Tilesets, then Import… now also accepts a pixel-editor sprite (`.f2d.json` (now `.gs2dsprite`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))). Its frames are laid side by side, and square frames become one tile each. The compositing it uses moved to core as `compositeRgba`, and the pixel exporter uses the same function.
6. **Fix:** the workspace's first automatic fit now announces the camera change, so the zoom readout is right from the start.

**Not done:** pasting images from the system clipboard, and non-rectangular selections (lasso, magic wand). ✅ Done in 8.5 (item 14).

### Phase 7: Entities and custom data ✅ (2026-11-14)

LDtk's entity model, kept small enough to stay readable.

1. **Definitions** (project-wide, in Project settings):
   - **Entity definitions:** identifier, colour, size in pixels, pivot, shape (rectangle, ellipse, or a tile from a tileset), an optional limit per level, and a list of **fields**.
   - **Field types:** Int, Float, Bool, String, Color, Enum and Point (a cell in the level). Each field has a default; numbers can have a min and max.
   - **Enums:** named value lists with a colour per value, used by Enum fields.
   - **Entities layer type:** sits next to IntGrid and Tiles in the layer stack, so ordering, visibility and opacity work as for other layers.
2. **Instances** belong to a level and an Entities layer. Each has a stable id, a pixel position (the pivot point) and its field values.
3. **Editing** on an Entities layer (the side panel swaps the IntGrid palette for an entity list and an inspector):
   - click to place the entity chosen in the list (keys 1–9 choose), snapped to the grid; Shift places freely;
   - click to select, drag to move (whole cells, or pixels with Shift), arrow keys nudge (Shift+arrow by 1px);
   - Delete or right-click removes, Ctrl+D duplicates, and Alt+click picks an entity's type for placing;
   - at the per-level limit, placing moves the most recent instance instead (LDtk behaviour);
   - the **inspector** edits position and field values. **Pick** sets a Point field by clicking a cell, and the selected entity shows its points as dashed links.
   - Every instance edit is an undo step in the shared history; definition edits are not, as before. Edge resizes shift entities and their points with the content.
   - The world view and library thumbnails draw entities too. Labels show Enum values (a ghost reads "blinky"), the shape takes the Enum value's colour, and labels shorten or hide when they would overlap.
4. **Files:** the project file gains `defs.entities`, `defs.enums` and per-level `entities`. Older files still open. The game export gains an `entities` object keyed by layer identifier, with field values keyed by field identifier.
5. **Pac-Man preset (now the Arcade maze preset, 2026-11-28, [12.1](#phase-12-studio-projects-with-the-pilot-game--2026-11-29)):** an `entities` layer with Pac-Man, Ghost (enum `ghost`: blinky, pinky, inky, clyde, plus a scatter-target Point field) and Fruit. The old IntGrid `spawns` layer (always empty) was removed: entities do its job, so the game export has `collision` and `collectibles` grids plus `entities`.
6. **Pulled forward from the polish backlog:** entity code lives in its own modules (`model/entities.ts`, `model/entityCommands.ts`, `entities/EntityController.ts`, `entities/EntityPanel.ts`, `ui/EntityDefsEditor.ts`, `render/entityRenderer.ts`) instead of growing `Application.ts`, which is already 1,200 lines. This is the pattern Phase 8 applies to the rest.
7. **Workspace additions:** `GridDocumentScene` accepts a `getPointerDelegate` that takes over pointer input from the grid tools. This is how object layers plug in.
8. **Fix:** `InputController` no longer gets stuck when `setPointerCapture` throws for a pointer that is no longer active. Before, all further canvas input was ignored until reload.

### Phase 7b: Auto-layers ✅ (2026-11-14)

LDtk's signature feature, simplified: a Tiles layer can be **generated** from an IntGrid layer by rules.

1. **Rules** (`model/autoRules.ts`, a pure engine): each rule is a 1×1, 3×3 or 5×5 pattern of conditions around a cell.
   - **Conditions:** must be value _v_, must not be _v_, any value, empty, or anything.
   - **Output:** the tiles to place. With several, one is picked per cell at random but stably, so repeating an id weights it.
   - **Chance:** a probability, so a rule can scatter details.
   - **Mirroring:** Mirror X / Mirror Y also match the mirrored pattern and flip the tile, so one corner rule covers both sides.
   - **Priority and edges:** the first matching rule wins. Cells past the level edge repeat the edge, so ground touching a border doesn't grow an edge there.
2. **Auto-layers:** in Project settings, a Tiles layer gets "Auto-tiling: generate from IntGrid layer".
   - Generated layers are locked, and the side panel explains where to paint instead.
   - Tiles regenerate whenever the source changes: painting, undo, resize and removed values all count. Bursts of changes are coalesced into one regeneration.
   - Generated tiles are derived data, never undo steps. Undoing a source edit brings the tiles back with it.
   - Removing the source layer turns the layer back into a hand-painted one that keeps its tiles.
3. **Rules editor** (Edit rules…):
   - A prioritised list with pattern and tile previews; rules can be toggled, reordered, duplicated and deleted.
   - The pattern editor paints with a value brush: click for "must be", right-click for "must not be".
   - Tiles come from the tileset picker; drag to pick several variants. Chance and mirroring are set per rule, and Reshuffle gives new random choices.
   - Every edit regenerates the level behind the dialog live.
4. **Files:** layer definitions store `autoSourceUid`, `autoRules` and `autoSeed`. Tiles are regenerated on load, so they always match the rules. The game export's `tileLayers` entry names the `autoSource` layer.
5. **New preset, "Platformer (auto-tiles)":** a 40×22 side-scroller with a generated 16px tileset (grass, dirt with variants, corners, walls, undersides, planks). Six rules cover all of it, using mirroring for the right-hand corners and walls. It also has Player and Coin entities.
6. **Pac-Man preset (now the Arcade maze preset, 2026-11-28, [12.1](#phase-12-studio-projects-with-the-pilot-game--2026-11-29)):** the empty IntGrid `spawns` layer was removed; entities cover spawns now.

**Not done (LDtk has them):** several tiles stacked in one cell (rules that don't stop at the first match), rule groups, per-rule out-of-bounds handling, tile offsets, and auto-layers built on top of other auto-layers. ✅ Done in 8.5 (item 30), apart from auto-layers fed by other auto-layers (deferred).

### Phase 8: Refactor and polish ✅ (2026-11-17)

Issues, improvements and polish candidates collected along the way, including everything earlier phases marked "not done" or "later". Items marked **earlier** are cheap enough, or annoying enough, to fold into whichever phase touches that code first.

**Status marks:** ✅ done · ⚠️ open (to do or to decide) · ⏸️ deferred or moved to a later stage · ❌ dropped.

**Order of work.** The list is long, so Phase 8 runs in stages:

- **8.1 Quick UX wins** ✅ (2026-11-14): items 10, 11, 21, 22, 24, 29 and 5. Notes:
  - **Layer locks (29):** the lock toggle is on each layer row in both apps and saved with the project. Locking an Entities layer also blocks entity edits (selection still works for inspecting). Auto-layers show a disabled lock that explains why.
  - **Pixel editor (10, 11):** the mirror guide is a cased 2px dashed line with X and Y badges. Moving a selection on a locked or hidden layer keeps the selection and says why in the status bar.
  - **Level designer (21, 22):** Project settings has tabs (Layers, Tilesets, Entities, Enums, switchable with the arrow keys). Dialog bodies scroll under a fixed header. Entity tiles are picked visually.
  - **Other (24, 5):** old game exports with `spawns` keep the original value names. Both apps check the pixel byte order at startup (`assertPixelByteOrder`).
- **8.2 Safety net** ✅ (2026-11-14): browser end-to-end smoke tests (item 25).
  - **Setup:** Playwright (`@playwright/test`, Chromium) with the config and specs in `e2e/` (`e2e/playwright.config.ts`). Run them with `vp run test:e2e`; the first time on a machine, run `pnpm exec playwright install chromium`.
  - **Isolation:** each app gets its own dev server on ports 4170 and 4171, and every test runs in a fresh browser context with empty storage.
  - **Coverage:** 12 smoke tests, all driven by real mouse and keyboard input.
    - Pixel editor: draw, undo and redo; the zoom readout; crash recovery; layer locks; selection moves; saving to the library and the start screen.
    - Level designer: painting the maze; entity drag and undo; entity edits surviving a reload; auto-layers in the platformer preset; world and level switching; settings tabs.
    - The suite passed 60 of 60 runs with `--repeat-each=5`.
  - **Bugs it found and fixed:**
    - The level designer dropped World/Level switches requested during the 320 ms zoom animation (Enter right after switching to the world did nothing). Transitions are now queued.
    - `<body data-view>` was picked up as a view tab and given `aria-selected`.
- **8.3 Architecture** ✅ (2026-11-15): items 1–4, done under the smoke tests from 8.2.
  - **Shared file workflow (2):** `ProjectFiles` in `@foundry2d/workspace` (now `@gs2d/workspace`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) covers New from a template, Open (file, recent, library), Save, Save as, delete from the library, the start screen and startup recovery, for both apps. `bindProjectBrowser()` in `@foundry2d/ui` wires `<project-browser>` to it, and the workspace stays free of UI imports. It has unit tests.
  - **Split composition roots (1):**
    - Pixel editor (833 → about 520 lines): `ClipboardController`, `PaletteController` and `keys.ts`.
    - Level designer (1,345 → about 960 lines): `LevelOperations` (world edits), `keys.ts` and `ui/StatusBar.ts`.
    - Still in the level designer's `Application`: palette and tile-picker glue and the view transitions. They are the next candidates, alongside the shared UI components (item 31).
  - **Shared theme (3):** `@foundry2d/ui/theme/tokens.css` (now `@gs2d/ui/theme/tokens.css`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) holds the design tokens, `<layers-panel>` tokens and base resets, and both apps `@import` it. The pixel editor's short names (`--bg`, `--panel`…) are aliases of the shared tokens, so it now uses the level designer's palette.
  - **Store review (4):** every action is still used. The rule (the store holds UI state only; model data changes through commands) is now documented at the top of both stores.
  - **Tooling:** the root Vite config excludes `e2e/` from Vitest, so VS Code's Testing tab no longer imports the Playwright specs (which failed with "Playwright Test did not expect test.beforeEach() to be called here"). The Playwright extension is recommended for running them from the editor.
- **8.4 Files and storage** ✅ (2026-11-15; item 6 moved to 8.7): items 6–8 and 32–37 (work files versus export files).
  - ✅ **Work files keep the editing state (32):** an `editor` block next to the document data, written on save and in recovery snapshots and restored on open. Tool changes alone don't mark a file as changed, as in other editors; the state is captured whenever the file is next saved.
    - Pixel editor: camera, frame, tool, colour, pen size, grid, onion skin and mirror.
    - Level designer: view, open level, camera, tool, grid, selected values, tile flips and tile selections.
    - Readers are lenient (shared helpers in `@foundry2d/workspace` (now `@gs2d/workspace`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))), so a damaged or older block never blocks opening.
  - ✅ **Branded extensions (33):** `.f2dsprite` (now `.gs2dsprite`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) (MIME `application/vnd.foundry2d.sprite+json` (now `application/vnd.gs2d.sprite+json`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))) and `.f2dlevel` (now `.gs2dlevel`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) (`application/vnd.foundry2d.level+json`). The older `.f2d.json` (now `.gs2dsprite`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) and `.f2dlevel.json` (now `.gs2dlevel`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) names still open but are no longer written, and the level designer's tileset import accepts `.f2dsprite`. Presets keep `.json` names, because the build imports them as JSON.
  - ✅ **Level exports (35, partly):** the toolbar's "Export game JSON" and "Copy layer" buttons became one **Export split button** (see item 42):
    - Export (JSON): game data only.
    - Export (CSV): one file per layer, zipped when there are several, like Tiled's CSV layers. Entities get a header row and a column per field.
    - Copy layer as array.

    The chosen format is remembered per browser. The ZIP writer moved to `@foundry2d/core` (now `@gs2d/core`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)).

  - ✅ **PNG export (35):** "Export (PNG)" renders the level's visible layers and "Export layer (PNG)" renders the active layer. Both are at native size (a cell is grid-size pixels) on a transparent background, with tiles, value colours and entity shapes but no editor labels. The export waits for tileset images to load.

  - ✅ **Re-import tilesets (7):** a Re-import… button in the tileset editor replaces the image with an updated PNG or `.f2dsprite` (now `.gs2dsprite`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)). The tileset keeps its id, tile size and every placed tile, and a changed image size is flagged. Re-reading the original file automatically would need stored file handles, which aren't worth it yet.
  - ✅ **Library extras (8):**
    - **Save as** is a split button: "Save as file…" (the default, also Ctrl+Shift+S) or "Save a copy in this browser…", which asks for a name and continues with the copy.
    - Library cards on the start screen have a duplicate button.
    - The start screen shows storage use ("2.1 MB used of 1.2 GB").
  - ⏸️ **Packaged project format (6) moved to 8.7.** It is a third file format next to `.f2dsprite` (now `.gs2dsprite`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) and `.f2dlevel` (now `.gs2dlevel`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)), so the choice of replacing or adding to them belongs with the OS file association and installable app (34, 38). The Sprite Packer (Phase 9) will need the same machinery: reading ZIPs, including compressed ones from other tools, folder input and asset files. Today only files saved to disk embed tileset images; library and recovery copies already keep them in the asset store.
  - **8.4 is done** apart from item 6 (moved). Items 36–37 are deferred until there is a target engine.
- **8.5 Features** ✅ (2026-11-15): items 9, 12–15, 17–20, 23, 30, 31 and 46, in the order below.
  - ✅ **Undo for definition edits (9):** This went simpler than first expected. Undo steps refer to levels by object and to layers by document plus layer id. A `DefinitionEditCommand` can therefore restore before/after snapshots _in place_: same `Level` and document objects, with layers recreated under their old ids. All earlier undo steps stay valid.
    - **Recording:** every definition-editing method of `LevelProject` is wrapped once (a central list with undo labels), so all edits are recorded, whether from Project settings, the layers panel or the rules editor. Nested edits join the outer step, and no-ops record nothing.
    - **Cost:** layer data the edit didn't change is shared between snapshots.
    - **Merging:** repeats of the same "Edit …" step within a moment merge (dragging a colour picker is one step). Deletes and adds never merge.
    - **Visible changes:** these edits no longer clear the history, their confirmations say "Ctrl+Z undoes it", and open dialogs refresh after undo or redo.
  - ✅ **Incremental auto-layers (23):** `cells:changed` now carries an optional changed rectangle (`GridDocument.notifyCellsChanged(layerId, rect?)`, `boundsOfChanges` and `unionRects` in core).
    - The draw command and the pen, bucket, shape and stamp tools pass one; without it, listeners assume everything changed.
    - Auto-layers regenerate only the dirty area, widened by the rules' reach (`generateAutoTilesInto`).
    - On a 256×256 level, a single-cell edit now costs about 0.014 ms instead of about 21 ms for a full pass. A test checks that incremental results match a full regeneration after random strokes and undos.
  - ✅ **Selection across layers and frames (12), a decision:** the selection belongs to the canvas, not to a layer, so it is kept when switching layer or frame (as in Aseprite and Photoshop). Workflows like "select, switch layer, copy" rely on it.
  - ✅ **System clipboard images (14, partly):** Copy and Cut also put the selection on the system clipboard as a PNG, so other apps can paste it. Ctrl+V accepts images copied in other apps: they paste like internal copies, at the selection's top-left, selected, as one undo step. Fully transparent pixels become empty cells, and anything outside the sprite is cut off with a message.
    - **Paste event:** pasting uses the browser's `paste` event, which carries the clipboard without a permission prompt. Ctrl+V is therefore no longer a keymap binding, because cancelling the key press would also cancel the event.
    - **Which copy wins:** an image on the system clipboard wins over the internal copy only when our last copy reached the system clipboard. Then the image is either ours or newer. If the write failed, the internal copy is used, since an image there could be older.
    - **Tests:** end-to-end tests in Chromium with clipboard permissions check both directions, using a synthetic paste event for "copied in another app". Lasso and magic wand followed (below).
  - ✅ **Lasso and magic wand (14):** selections no longer have to be rectangles.
    - **Model:** a `Selection` is a bounding rect plus an optional per-cell mask (`SelectionShape`). Rectangular selections have no mask, so existing code paths are unchanged. `SetSelectionCommand` restores whole shapes, so undoing a move of a lasso selection brings the lasso back.
    - **Everything respects the mask:** moving (only selected cells move, neighbours inside the rect stay), copy, cut, paste, flip and rotate (the mask turns with the pixels), Delete, and the outline, which traces the mask's real edge with the same dashes.
    - **Lasso (Q):** drag an outline. Cells whose centre is inside it, or that the outline passes through, are selected, live while dragging; a click deselects.
    - **Magic wand (W):** click selects the connected area of the same colour; Shift+click selects that colour everywhere on the layer.
    - **Later added:** Shift and Alt add to and subtract from a selection. A selection moves with the select tool (M).
  - ✅ **GIF palette (15):** above 255 colours the GIF encoder now uses a pixel-weighted **median cut** (`export/quantize.ts`) instead of keeping the 255 most frequent colours. On a 4,096-colour gradient the average error per channel dropped from about 61 to about 3.5 (out of 255). Up to 255 colours stay exact, as before. Optional **Floyd–Steinberg dithering** (off by default; "Dither" in the GIF tab) applies only when the palette is reduced, and leaves transparent pixels alone.
  - ✅ **Flip and rotate (13, partly):** Shift+H and Shift+V flip, and Shift+R rotates 90° clockwise. They act on the selected pixels, or the whole active layer without a selection, and each is one undo step.
    - Rotation turns around the selection's centre, swaps its width and height, and is kept on the canvas.
    - There is a Transform section next to Mirror, and `transformRegion` lives in core.
    - Resize handles followed later in 8.5 (item 13, below).
  - ✅ **Level background and level fields (18):**
    - **Background:** Project settings has a new Levels tab with the project's default level background. Each level can set its own colour in the Level panel, and "Default" switches it back. The level view draws it over the checkerboard, and the world view and start-screen thumbnails fill levels with it.
    - **Fields:** level fields are defined in the same Levels tab, with the field table shared with entity types (type, identifier, default, enum, min/max). Values are edited per level in the Level panel, with the same inputs as the entity inspector; Point fields take x/y numbers there.
    - **Undo:** field definitions and the default background go through the definition-edit undo. Per-level colour and values are one `SetLevelPropertiesCommand` each.
    - **Files:** the work file stores the default background, the field definitions and each level's colour and values. Game JSON gains `metadata.bgColor` (the effective colour) and a `fields` object keyed by identifier when the project defines level fields.
  - ✅ **Entity references and list fields (19):**
    - **EntityRef fields** point at an entity instance, in this level or another one, optionally limited to one entity type ("Points at" in the field table). In the inspector they are a dropdown grouped by level, with a Pick button that takes a click on an entity on the canvas. The selected entity shows an arrow to each target in the same level.
    - **List fields:** any field type can be switched to a list ("List" in the field table). Entries are added, edited and removed one by one; Point and EntityRef entries are picked on the canvas. Switching back to a single value keeps the first entry.
    - **Integrity:** a duplicated level's references between its own entities point at the copies. Restricting the target type drops references to other types; removing an entity type frees the fields restricted to it. References to deleted entities stay, show as "missing" and export as `null` (dropped from lists). Edge resizes move listed points too.
    - **Files:** work file version 3. Game JSON writes references as `{ iid, level }` (the level identifier) and lists as arrays; CSV writes the iid and joins list entries with `|`.
  - ✅ **Game JSON import with entities (20):**
    - **Into an open project:** the Levels list has an "Import level from game JSON" button (⤓). The file becomes a new level (one undo step), matched to the project by identifier: grid and tile layers by layer name, entities by type name onto the Entities layer of the same name (or the first one), field values by field name. Auto-layers are regenerated from their sources. References between the file's entities point at the new copies, others at the project level of the exported name. Anything without a match is skipped and listed in the status message.
    - **Opened on its own:** entity layers and types come back, with fields inferred from the exported values (Int or Float, Bool, Color, String, Point, EntityRef, and lists of these); types the Pac-Man seed knows keep its colour and shape. Level fields and the background colour come back too. Tile layers become Tiles layers without a tileset, because the file only names the image.
    - Imported entities keep their iids unless the project already uses them.
    - Separately, the Level panel now links to the level field definitions ("Add level fields…").
  - ✅ **Per-layer grid sizes (17), the full LDtk model:**
    - **Core:** a `GridLayer` has a `scale`: its cell size in document cells. `GridDocument.layerSize(scale)` gives the size in cells that covers the document (the last row and column stick out when the sizes don't divide). Resizes move scaled layers by whole cells of their own; `setLayerScale` resamples the picture (each new cell takes the old cell under its centre) or only crops. `ResizeCommand` keeps each layer's own size for undo.
    - **Canvas:** the layer stack draws each layer at its own cell size, clipped to the level. Scenes may map the pointer to cells themselves (`WorkspaceScene.worldToGrid`), so tools, the cursor, the grid lines and the status bar follow the active layer's grid.
    - **Level designer:** a layer definition's optional `gridSize` (px) is set in Project settings → Layers ("Grid size", empty for the project grid). Changing it resamples painted cells as one undo step. Auto-layers always use their source's grid. Entities snap to their layer's grid; Point fields stay in level cells. Changing the project grid keeps layers with their own grid at the same pixel size.
    - **Files:** the work file stores `gridSize` per layer definition and each level layer at its own size. Game JSON adds `layerGrids` (grid size, columns, rows) for those layers; importing into a project skips a layer whose grid differs there, with a warning.
  - ✅ **Auto-layer gaps (30):**
    - **Stacking:** a rule's "Stop here" (on by default) can be switched off, so later rules add tiles to the same cell. The first rule's tile is drawn on top.
    - **Rule groups:** "+ Group" in the rules dialog. A group has a name and a switch that turns all its rules off together, and can be moved up and down. Rules outside groups are evaluated first, then each group in order. Deleting a group keeps its rules, ungrouped.
    - **Past the level edge:** per rule, cells beyond the border read as the edge cell (the old behaviour, still the default), as empty, as a chosen value, or make the rule fail.
    - **Tile offsets:** per rule, in pixels.
    - **How it is stored:** the layer cell keeps the top tile, so exports and tools stay unchanged. Cells with several tiles or an offset also get an entry in a per-level "auto stack", which is derived from the rules on every regeneration and never saved. The renderers draw from it, and game JSON lists those cells under `tileStacks`.
    - Fixed on the way: regeneration used the level's size in cells, which is wrong for auto-layers with their own grid (item 17); it now uses the layer's.
    - **Still open: auto-layers fed by other auto-layers.** LDtk's auto-layers read an IntGrid layer, as here, so this would go beyond LDtk. It needs rules that match tiles rather than values. Left until there is a concrete use for it.
  - ✅ **Shared UI components (31):**
    - **Shared stylesheet:** `@foundry2d/ui/theme/components.css` (now `@gs2d/ui/theme/components.css`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)), imported after `tokens.css` by both apps, holds buttons (`.btn`, `-primary`, `-danger`, `-icon`, `-small`), `.input`, `.tool-btn`, labelled fields (`.field`, `.field-pair`, `.checkbox-field`), panel sections and section titles, hints, the status bar and dialogs (`.dialog`, `-header`, `-body`, `-footer`, `.dialog-compact`). The level designer's rules moved there unchanged.
    - **Pixel editor on the shared classes:** it styled bare `button` and `select` elements and had its own copies of the dialog, status bar and section label rules. Its markup now uses the shared classes, those copies are gone, and it looks like the level designer (blue primary button, the same inputs, buttons and status bar).
    - **DOM helpers:** `el()` and `fieldRow()` in `@foundry2d/ui` (now `@gs2d/ui`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) replace six copies in the level designer.
    - **Decided against wrapping these as web components.** Native `<dialog>`, buttons and inputs with shared classes cover the tool bar, panel sections, modals and status bar without the cost of custom elements. The existing components (`<layers-panel>`, `<split-button>`, `<project-browser>`, the colour picker) stay. A shared palette or property grid can follow once both apps need the same one; their palettes differ today (colours versus IntGrid values).
  - ✅ **Guide grid per layer (46):** Project settings → Layers has "Guide grid (px)", width × height (one value makes it square). While that layer is active, the level view draws light blue helper lines at that spacing over the cell grid, with the grid toggle. Display only: cells, tools and exports keep the real grid. Saved in the work file; undoable like other definition edits. `GridLinesPass` gained `id` and `color` options for it.
  - ✅ **Adding to and subtracting from selections (14):** with the select, lasso and magic wand tools, Shift adds to the selection and Alt subtracts from it (as in Photoshop and Aseprite). With Shift or Alt the select tool always draws a new rectangle, even inside the selection, instead of moving pixels, and a plain click keeps the selection. Alt no longer switches to the eyedropper while a selection tool is active. The magic wand's "this colour everywhere" moved from Shift to **Ctrl** (Cmd). Core: `combineShapes` and `selectionOp` (`tools/selectionShapes.ts`).
  - ✅ **Selection resize handles (13):** with the select tool, eight handles sit in the cells just outside the selection's corners and edge midpoints. Dragging one scales the selected pixels (nearest neighbour; masks of lasso and wand selections scale too) with a live preview, as one undo step that also restores the selection. The opposite edges stay put and the size never drops below one cell. Core: `selectionHandles` and `scaleRegion`.
  - ⏸️ **Deferred from 8.5:** auto-layers fed by other auto-layers (part of 30), until there is a concrete use for it.
- **8.6 Quality** ✅ (2026-11-15): items 16, 26–28.
  - ✅ **Export downloads (16):** end-to-end tests now click Export in Chromium for every format and check the downloaded files' signatures: PNG, WebP (lossless and lossy), JPEG, BMP, all frames as ZIP, the spritesheet as one ZIP, as a PNG plus TexturePacker JSON (two frames listed), and image only, and the animated GIF. All passed on the first run, so no export bug turned up.
  - ✅ **Toolchain quirk (26):** documented in the new [contributor notes](CONTRIBUTING.md) (stale dev-server modules and stale `import.meta.glob` results after shell edits on Windows, and the fixes). The project pins Vite+ 1.4.0 and 1.6.0 is out; whether it fixes the watcher can't be tested without reproducing the quirk, so the notes say how to check when upgrading.
  - ✅ **Accessibility pass (27):** a script listed every button without an accessible name and every input or select without a label in both apps, including all Project settings tabs and the rules dialog. Two selects were unlabelled (the entity field type and the rule pattern size) and now have labels. Since item 31 the pixel editor's frame thumbnails, swatches and checkboxes had lost their focus ring; `components.css` now gives every focusable control the shared ring (zero specificity, so components can restyle it), and the levels list shows when it has the keyboard. Keyboard access was already there for panel actions (buttons, the levels listbox, keys 1–9 and tool keys). Still mouse-only: picking tiles in the tileset picker and painting on the canvas.
  - ✅ **Performance check (28):** measured in Chromium on a 256×256 platformer level with an auto-layer and four extra IntGrid layers, and a 64×64 sprite with 120 frames.
    - Level designer: full auto-layer regeneration 39 ms, a 3×3 edit 0.1 ms; single-cell edits with a redraw 0.2 ms; saving 6 ms (0.7 MB of JSON), loading 49 ms.
    - **Fixed:** with the whole level in view, a frame took 56 ms (about 17 fps while panning), because each of 26,000 tiles was a separate `drawImage`. Tiles layers now draw from a one-pixel-per-cell overview (each tile's average colour, cached per layer version) when a cell is under 3 screen pixels: 0.4 ms per frame. World thumbnails went from 105 ms to 16 ms.
    - Pixel editor: saving 35 ms (6.3 MB of JSON), loading 25 ms, switching frames with onion skin 0.7 ms; an edit redraws only its own frame's thumbnail.
    - Nothing else needed work at these sizes. Big sprites make big work files (RLE does little on noisy pixels); the packaged format (item 6) is the place to address that.
- **8.7 Engine formats and distribution** ✅ (2026-11-15): items 38–40, plus item 34 (OS file association) and item 6 (packaged project format).
  - ✅ **Spritesheet formats (40):** new package `@foundry2d/formats` (now `@gs2d/formats`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) with one writer per data format, all reading the same placement data (TexturePacker field names): TexturePacker JSON Hash and Array (Phaser, PixiJS), Starling/Sparrow XML, Godot 4 `SpriteFrames` (`.tres`, an `AtlasTexture` per frame, durations relative to the shortest frame, one animation per frame tag including ping-pong), LibGDX `.atlas`, and CSS sprites. Each has a fixture test against hand-checked output; trimmed frames are covered. The pixel editor's export dialog lists them all and downloads the matching file (`.json`, `.xml`, `.tres`, `.atlas`, `.css`); an end-to-end test downloads the Godot one. The frame layout code stays in the pixel editor until the Sprite Packer needs it. Not written: Unity metadata (needs `.meta` GUIDs), Cocos2d `.plist` and Phaser multi-atlas; they fit the same registry when a target engine asks for them.
  - ✅ **Installable apps and offline use (38):** a build plugin (`packages/workspace/vite/pwa.ts`) writes each app's `manifest.webmanifest`, `icon.svg` and `sw.js`. The service worker precaches every built file (versioned by a hash of the build's file names; caches are per app scope) and serves pages network-first, files cache-first. A new version waits: `registerAppUpdates` in `@foundry2d/ui` (now `@gs2d/ui`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) shows "A new version … is ready" with Reload and Later, so an open tab never switches versions mid-edit. Checked in Chromium against a production build: the worker activates and caches everything, and changing the worker brings up the banner, Reload switches over and the old cache is deleted. Development (`vp dev`) has no worker.
  - ✅ **OS file association (34):** the manifests declare `file_handlers` (`.f2dsprite` (now `.gs2dsprite`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) and `.f2dlevel` (now `.gs2dlevel`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) with their MIME types) and `launch_handler: focus-existing`. Once a user installs an app (Chromium desktop), double-clicking a work file opens it there: `ProjectFiles.bindLaunchQueue()` takes the file from the Launch Handler API and opens it like Open file (with the unsaved-changes check, and as the save target). Confirmed on Windows with the installed sprite packer (2026-11-22); a launched file now opens instead of the start screen (it used to stay on top), in all three apps, tested with a stand-in launch queue.
  - ✅ **Packaged project format (6):** a `.f2dlevel` (now `.gs2dlevel`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) can now be a ZIP with `project.json` and the tileset images under `images/`, chosen per project with "Packaged file" in Project settings → Tilesets (saved with the project). Same extension and file association; reading tells ZIP from JSON by the first bytes, so both kinds open everywhere. The session gained `encodeFile`/`decodeFile` hooks, and core a ZIP reader (`readZip`, `isZip`) for stored and deflated entries, so ZIPs from other tools open too. Library and recovery copies are unchanged (images in the asset store). The pixel editor keeps plain JSON: it has no separate images.
  - ⏸️ **Standalone desktop and mobile apps (39), decided: not now.** The installable web apps (38, 34) already give an app window, offline use, file association and the File System Access API in Chromium-based browsers. Packaging adds value only for native needs these lack (watching files on disk, native menus, Firefox and Safari users wanting an app). If that comes up, **Tauri** is the choice for desktop (small, system web view; the apps need nothing Chromium-only beyond File System Access, which Tauri replaces with its own file API). **Mobile** waits for a touch pass (pinch zoom, long press for the secondary action, larger hit targets); then Capacitor around the same build, or the installable web app on Android.
- **8.8 Follow-ups** ✅ (2026-11-17): item 47. Item 48 (naming) comes last, after Phase 10.
  - ✅ **Rulers on whole cells (47):** `rulerScale` in `RulersPass` replaces the 1-2-5 step split into tenths. Ticks only fall on whole units (cells or pixels), never fractions, and label steps come from a set chosen per view: **binary** (1, 2, 4, 8, 16…) in the level view and the pixel editor, so labels sit on the grid's stronger lines (every 4 cells in the level designer, every 8 pixels in the pixel editor), and **decimal** (1, 2, 5, 10, 20, 50…) for world-view pixel coordinates. The example from the report (8 px tiles at 259%) now labels every 4 tiles with a tick per tile; the pixel rulers' fractional ticks at some zoom levels are gone too. Labels keep marking the lines between cells ("8" is the line after the 8th cell); to make that visible, the cell under the pointer is shaded on both rulers when it is at least 6 px wide. The level view's ruler counts in the active layer's cells, so it follows layers with their own grid (item 17), like the cell grid.

**Architecture**

1. ✅ Split the composition roots. The level designer `Application.ts` (1,200 lines) and pixel editor `Application.ts` (825) mix file handling, key bindings, tool syncing, status bar and rendering glue. Move these into controllers (files and session, keys, tools, status, export, clipboard), and keep `Application` as wiring only. (8.3)
2. ✅ Extract the app shell both apps duplicate: project session wiring, start-screen handling, `showMessage` and the status bar, undo/redo button state, and zoom readouts. Move it into `@foundry2d/workspace` (now `@gs2d/workspace`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) (an `AppShell` helper) or `@foundry2d/ui`. (8.3: shared file workflow)
3. ✅ Share the theme. Both apps carry their own copy of the design tokens and panel CSS; move them into one stylesheet in `@foundry2d/ui` (now `@gs2d/ui`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)). (8.3)
4. ✅ Review the store. The pixel editor keeps preferences in the Ajv/Immer store but the sprite outside it; the level designer is similar. Document the rule (the store holds UI state only, never cell data) and remove leftover actions. (8.3)
5. ✅ `compositeRgba` and the layer bitmaps read `Uint32Array` pixels as RGBA bytes, which assumes a little-endian host. That holds for every browser today; add a startup assertion and a note. (8.1)

**Files and storage**

6. ✅ Saved level files embed tileset images as data URLs. Big tilesets make big JSON. Offer an optional packaged format (a `.f2dproj` (now `.gs2dlevel` as a ZIP, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) ZIP with `project.json` plus images), reusing the ZIP writer from the exporter. (8.7)
7. ✅ Tilesets imported from a pixel-editor sprite are one-time copies. Remember the source file (handle or library id) and offer **Re-import**. (8.4)
8. ✅ Not done in Phase 5: a choice between file and library when using "Save as", duplicating a project in the library, and showing storage quota and usage. (8.4)
9. ✅ Definition edits are not undoable (by design, like LDtk). Consider snapshot-based undo for them, since the project JSON is cheap to serialize. (8.5)

**Pixel editor**

10. ✅ The mirror guide is 1px and easy to miss at low zoom. Draw it thicker and label the axis (**earlier**, one line). (8.1)
11. ✅ Moving a selection on a locked or hidden layer silently does nothing. Show the not-allowed cursor and a status message (**earlier**). (8.1)
12. ✅ Decide what happens to the selection when switching layer or frame. It is kept today, which is useful but surprising when the new layer is empty there. (8.5)
13. ✅ Selection handles for resizing, plus flip and rotate of the selected pixels. (8.5)
14. ✅ From Phase 6b: paste images from the system clipboard (and copy as PNG), lasso and magic wand selections, plus adding to and subtracting from selections. (8.5)
15. ✅ The GIF encoder is exact up to 255 colours. Above that it needs a proper quantizer (median cut or octree), with optional dithering. (8.5)
16. ✅ The export dialog was tested through unit tests and the dialog UI, but no download was clicked in a real browser session. Do one manual pass per format. (8.6)

**Level designer**

17. ✅ Per-layer grid sizes (LDtk allows them). Today one grid size covers every layer. (8.5)
18. ✅ Level background colour and level custom fields (LDtk has both). This reuses the Phase 7 field editor. (8.5)
19. ✅ Entity reference fields (a door pointing at a switch) and array fields. Deferred from Phase 7 to keep its scope. (8.5)
20. ✅ Game JSON import cannot recreate entities (the file has no definitions). Map known identifiers when importing over an existing project. (8.5)
21. ✅ Project settings has grown to five sections in one scrolling dialog. Split it into tabs (General, Layers, Tilesets, Entities, Enums), so the header and close button stay in view. (8.1)
22. ✅ Entity tiles are chosen by numeric tile id. Reuse the tileset picker for a visual choice. (8.1)
23. ✅ Auto-layers regenerate the whole layer on every source change, because `cells:changed` carries no region. Add dirty rectangles to the event and regenerate only the area around them (pattern radius). This matters on 256×256 levels with many rules. (8.5)
24. ✅ Game JSON import still treats a `spawns` key as a generic IntGrid layer (values named `value_n`). Map it to Pac-Man entities, or keep the old names for older exports. (8.1)

**Quality**

25. ✅ Add browser end-to-end smoke tests for both apps: open, draw, undo, save, reload, recover. Use Vitest browser mode or Playwright, so regressions like the stale zoom readout get caught. Canvas tests need real pointer events (synthetic ones were what exposed the pointer-capture bug in Phase 7). (8.2)
26. ✅ Toolchain quirk seen in Phase 7b on Windows: the dev server kept serving a stale module after a file was appended to from a shell, and the test runner kept a stale `import.meta.glob` result until the importing file's content changed. Restarting the dev server, or editing the importing file, fixes it. Check whether a newer Vite+ fixes it, and otherwise document it in the contributor notes. (8.6)
27. ✅ Accessibility pass: focus order, visible focus rings, `aria` labels on canvas-adjacent controls, and keyboard access to every panel action. (8.6)
28. ✅ Performance check on big levels (256×256 with several layers) and long animations (100+ frames): thumbnails, onion skin and autosave serialization. (8.6)

**Collected from earlier phases' "not done" notes**

29. ✅ Phase 1 kept `locked` in core but never exposed it. Add a lock toggle to `<layers-panel>` for both apps. The level designer's generated auto-layers show as locked and can't be unlocked. (8.1)
30. ✅ Phase 7b auto-layer gaps (LDtk has them): several tiles stacked in one cell (rules that don't stop at the first match), rule groups that can be toggled together, per-rule out-of-bounds handling, tile offsets, and auto-layers fed by other auto-layers. (8.5; auto-layers fed by other auto-layers deferred)
31. ✅ The target architecture planned shared `@foundry2d/ui` (now `@gs2d/ui`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) components (tool bar, palette, panel section, property grid, modal, status bar). Both apps still build these in plain HTML. Extract them alongside items 2 and 3. (8.5)

**Work files versus export files** (requested 2026-11-14; to check during 8.4)

Tools like Photoshop, Piskel, Tiled and LDtk keep two kinds of output apart:

- a **work file** that stores everything needed to pick up where you left off;
- **exports**, which are the product: only the data a game or engine needs.

Foundry2D already has both, but the line between them isn't drawn deliberately yet.

32. ✅ **Define the work file as the full editing state.** Today it stores the document only. (8.4)
    - Add view and editor state: camera (zoom and position, per level in the level designer), active layer, frame, tool and colours, grid and onion-skin toggles, the open view (world or level), panel sizes, and the last export settings and target.
    - Keep this state in a separate `editor` block, so the document data stays clean and tools that read the file can ignore it.
    - Restoring it on open makes a work file reopen exactly as it was left.
33. ✅ **Branded work-file extensions** that the OS can associate with the apps, for example `.f2dsprite` (now `.gs2dsprite`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) and `.f2dlevel` (now `.gs2dlevel`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)). (8.4)
    - Today the names end in `.json` (`.f2d.json` (now `.gs2dsprite`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)), `.f2dlevel.json` (now `.gs2dlevel`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))), so the OS treats them as plain JSON.
    - The content can stay JSON, as Piskel's and LDtk's files do; the extension is what links the file to the app.
    - Give each format a registered-style MIME type (e.g. `application/vnd.foundry2d.sprite+json` (now `application/vnd.gs2d.sprite+json`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))) for the save picker.
    - Keep opening the old `.json` names.
34. ✅ **OS file association for a web app.** Add a web app manifest to each app. Once a user installs the app (Chromium desktop), its `file_handlers` entry associates the branded extensions with it, and the `launchQueue` API then opens files double-clicked in the OS. (8.7)
    - Without installing, the apps keep working through Open and drag-and-drop.
    - This is also the natural point to add an app icon and offline support (service worker), so check scope then.
35. ✅ **Level designer exports** in their own export dialog (Ctrl+E), mirroring the pixel editor's. (8.4, as the Export split button rather than a dialog)
    - Game JSON per level or for the whole world, with only game data: no editor colours, uids or view state. Review what today's export still carries.
    - CSV per IntGrid or Tiles layer (row per line, like Tiled's CSV layer format), optionally as a ZIP with one file per layer.
    - PNG renders of levels or layers, and entities as JSON (or CSV for simple tables).
    - The dialog remembers its settings in the work file (item 32), so re-exporting is one click.
36. ✅ **Pixel editor export formats.** Images, spritesheets and TexturePacker JSON exist. Check which data formats engines actually read, so we add those rather than guess. (folded into item 40, done in 8.7)
    - CSV frame lists (name, x, y, w, h, duration) are rare for spritesheets. Cheap to add, but probably low value.
    - The commonly used ones are Starling/Sparrow XML (Phaser, Starling and others), Aseprite-style JSON with tags, and Godot `SpriteFrames` (`.tres`).
    - Decide with a target engine in mind.
37. ⏸️ **"Native format versus plain JSON" (the LDtk note).** As I understand LDtk's advice (decision to take with a target engine):
    - Its native `.ldtk` file is still JSON, but it is the editor's complete, versioned project: definitions with uids, editor-only settings and layout. The editor migrates it when its format changes.
    - A plain JSON export is a one-way snapshot for games. It can drop editor data and isn't guaranteed to reopen losslessly or to be upgraded.
    - "Better support" therefore means round-tripping and future upgrades, not a different encoding.
    - Apply the same contract here: work files carry a format version with migrations (both formats already have versions); exports are documented and stable for games, but are not meant to be reopened for editing.
    - Also consider LDtk's option to store each level in its own file, which keeps version-control diffs small for big worlds.

**Delivery and engine formats** (requested 2026-11-14)

38. ✅ **Offline support (installable web app).** Each app gets a web app manifest, icons and a service worker that caches the app shell, so it installs from the browser and works offline. Items 33–34 (branded files, file association) build on the same manifest. (8.7)
    - Storage already works offline (IndexedDB, File System Access).
    - The service worker needs an update flow ("new version available, reload"), so a cached old version never silently edits newer files.
39. ✅ **Standalone desktop and mobile apps.** Decide between packaging the existing web apps and keeping them installable web apps only. (8.7: not then; 2026-11-25: decided, the desktop studio is a **Tauri** app with a Rust core, Phase 13. Mobile is still open.)
    - **Desktop:** Tauri (small, uses the system web view) or Electron (one Chromium everywhere, bigger). Either gives real file associations, native menus, recent files and plain file-system access without browser pickers.
    - **Mobile:** Capacitor around the same build, or installable web apps first. Touch input needs its own pass: pinch zoom, a long press for the secondary action, and larger hit targets.
    - Choose after item 38, because the installable web app may already cover most needs.
40. ✅ **Spritesheet formats for several game engines**, as one shared module (e.g. `@foundry2d/formats` (now `@gs2d/formats`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))). The pixel editor's exporter and the Sprite Packer (Phase 9) both use it, so a format is written once. (8.7)
    - Candidates: TexturePacker JSON Hash and Array (done), Phaser (JSON plus multi-atlas), Starling/Sparrow XML, Aseprite JSON with tags, Godot `SpriteFrames` and `AtlasTexture`, Unity sprite metadata, LibGDX `.atlas`, Cocos2d `.plist`, and CSS sprites.
    - Each format gets a fixture test with a known-good file, checked against the engine's importer where practical.
    - Supersedes the format question in item 36: pick the first few by target engine, then grow the list.

**Reported issues**

41. ✅ **Level designer layers panel had no add or delete buttons** (reported 2026-11-15). Layers could only be moved and renamed there; adding and deleting meant going to Project settings. Fixed right after 8.3:
    - "+" opens a menu to add an IntGrid, Tiles or Entities layer above the active one. IntGrid layers start with one value, and Tiles layers bind the first tileset.
    - Delete asks first, because layer definitions apply to every level and aren't undoable.

42. ✅ **Layers panel and toolbar consistency** (requested 2026-11-15), done in 8.4:
    - **Layers panels:** the level designer's panel now has duplicate as well (definition plus data in every level; entity copies get new ids), matching the pixel editor.
    - **Export split button:** the level designer's separate "Copy layer" toolbar button (which copies cells as a number array for code, a different thing from duplicating) moved into the Export split button.
    - **Shared `<split-button>` component** in `@foundry2d/ui` (now `@gs2d/ui`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)): the main part runs the current default, and the arrow opens the alternatives. Picking one makes it the default (the label follows) and runs it. Options are `<option>` children, the default can be remembered per browser, and it is keyboard accessible. The name "split button" is the common one (Microsoft and most design systems); "dropdown button" usually means a button that only opens a menu. Based on the `spritesheet-generator` prototype's SplitButton.
    - **Pixel editor undo/redo:** these existed but were easy to miss, as ↶ ↷ text glyphs at the start of the second toolbar row. They moved next to Export in the top row with the same icons as the level designer, and disabled icon buttons stay more visible.

43. ✅ **Three reported issues** (2026-11-15), fixed:
    - **Missing redo icon in the pixel editor:** its SVG path was `"redo"`. When the icon was copied from the level designer, the script matched the `d="` inside `data-command="redo"`. It now uses the real path.
    - **Colour picker panel hidden behind the canvas:** the panel was absolutely positioned inside the tools column, which comes before the canvas column, so no `z-index` could lift it out of its stacking context. It is now a manual **popover** in the browser's top layer, placed in viewport coordinates next to the swatch (above it when there's no room below), kept inside the window, and repositioned on resize or scroll.
    - **Blank project by default:** the level designer started with the Pac-Man preset (now the Arcade maze preset, 2026-11-28, [12.1](#phase-12-studio-projects-with-the-pilot-game--2026-11-29)). It now starts with the Blank preset, and Blank is first among the templates. The pixel editor already started blank. The start screen still opens when the browser library has saved work.

44. ✅ **Split-button menu stretched the toolbar** (reported 2026-11-15), fixed. In the level designer, opening the Export menu grew the toolbar and showed a scrollbar instead of floating over the canvas. The toolbar scrolls sideways (`overflow-x: auto`), so it clipped the absolutely positioned menu and scrolled instead of letting it overflow. The `<split-button>` menu is now a top-layer popover placed in viewport coordinates, like the colour picker panel (item 43). An end-to-end check makes sure the toolbar doesn't grow. Rule of thumb for future components: menus and panels that pop out of a control should be popovers, not absolutely positioned children.

45. ✅ **What the apps show at startup** (raised 2026-11-15, **decided 2026-11-25**, built in Phase 11). The question was what an app shows behind its start panel (a blank project, the last one, or a marked last one).
    - **Decision:** a separate **start screen, the hub**, instead of a panel over each app. It is the entry point for all the tools: **Continue** (unsaved work from the last session, per app), **In this browser** (saved projects of every app, marked by app), **Recent files**, **New** (each app's templates and presets), the manual and the apps.
    - **Opening from the hub** goes straight into the right app with that project (`?project=`, `?recent=`, `?new=`), never through a start panel.
    - **Opening an app directly** (bookmark, installed app, a double-clicked work file) never shows a panel either: it opens the file, restores unsaved work, or starts a new blank project.
    - **Inside an app,** Open (Ctrl+O) stays as a dialog on demand, for switching without leaving, and a **Home** button goes back to the hub.
    - **Needs one origin:** the hub reads every app's library and recent files, and browser storage is per origin, so the apps are served under paths of one site (Phase 11.2).

46. ✅ **Guide grid per layer** (requested 2026-11-15). LDtk layer definitions have an optional "guide" grid, `guideGridWid` × `guideGridHei` in pixels, next to the layer's real `gridSize`. It only affects how the layer is shown in the editor (helper lines, for example a 16 × 16 room grid over an 8 px layer); cells, tools and exports keep using the real grid. Checked against the LDtk JSON field docs, which describe the fields but not how the editor draws them, so the drawing details are still to be confirmed. (8.5)
    - **Built as:** two optional numbers on a layer definition ("Guide grid W × H", px) in Project settings → Layers, stored in the work file. When the active layer has them, the level view draws a second, lighter grid at that spacing (another `GridLinesPass` with a step getter, already supported since item 17). No effect on game exports.

47. ✅ **Rulers on tile grids** (reported 2026-11-15, 8.8). The rulers pick a "nice" label step of 1, 2 or 5 × 10ⁿ and split it into 10 ticks (`niceStep` in `packages/render/src/passes/RulersPass.ts`). That suits pixels (with quirks at some zoom levels there too), but in the level designer, which labels in tiles, it doesn't match how people count tiles:
    - **Example:** Pac-Man preset (now the Arcade maze preset, 2026-11-28, [12.1](#phase-12-studio-projects-with-the-pilot-game--2026-11-29)) (28 × 36 cells of 8 px), 259% zoom, 1920 × 1080 screen. Labels and grid lines land on the same pixels (checked: ruler and grid both put line 28 at the same x), so this isn't an offset. The confusion comes from the subdivision: at that zoom, labels every 5 tiles with ticks every half tile, while the grid's stronger lines come every 4 cells (`majorGridEvery: 4`). Counting along the ruler (from label 25 between tiles 25 and 26, two ticks on) lands elsewhere than counting tiles on the grid, and the 28th tile appears to line up with "31".
    - **To rethink for tile units:**
      - Ticks only on tile boundaries, never fractions of a tile.
      - Steps from tile-friendly sets (1, 2, 4, 8, 16… or multiples of the major grid), so labels and the stronger grid lines agree.
      - Whether to label boundaries (0-based, as now: "25" is the line after the 25th tile) or tiles themselves (1-based, centred on the cell). At least make the convention visible.
      - Layers with their own grid (item 17) and guide grids (46): the ruler should follow the active layer's grid, like the cell grid does.
    - Also review the pixel rulers' step choice at the zoom levels where it looks odd.

48. ✅ **Naming and branding** (requested 2026-11-15; names decided 2026-11-25; **done 2026-11-26** in Phase 11.1). Make each app's name consistent everywhere: package name, directory, page title, work-file extension and MIME type. Today they differ, e.g. the level designer is `@apps/level-designer` in `apps/level-designer/`, "Foundry2D · Level Designer" as the title, `.f2dlevel` (now `.gs2dlevel`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) files with `application/vnd.foundry2d.level+json` (now `application/vnd.gs2d.level+json`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)).
    - **The product becomes Game Studio 2D** (short id `gs2d`), a studio of tools for 2D games. Files, work files, directories, metadata, ids, descriptions and documentation follow it.
    - **Names** (as built in 11.1):

      | What                       | Name                                                                                                       |
      | -------------------------- | ---------------------------------------------------------------------------------------------------------- |
      | Product, titles            | Game Studio 2D; app titles "Game Studio 2D · Pixel" and so on                                              |
      | Packages                   | `@gs2d/core`, `@gs2d/render`, `@gs2d/workspace`, `@gs2d/ui`, `@gs2d/store`, `@gs2d/atlas`, `@gs2d/formats` |
      | Apps (directory, path, id) | `pixel`, `levels`, `packer`, `sound`, `docs`, `studio` (the hub and desktop shell)                         |
      | Work files                 | `.gs2dsprite`, `.gs2dlevel`, `.gs2dpack`, `.gs2dsound`                                                     |
      | MIME types                 | `application/vnd.gs2d.sprite+json`, `….level+json`, `….pack+json`, `….sound+json`                          |
      | Game manifest              | `gs2d.json` in a game's folder (Phase 12)                                                                  |
      | Browser storage            | IndexedDB `gs2d`, keys `gs2d.*` (migrated from `foundry2d`)                                                |

    - **Old files keep opening:** `.f2dsprite` (now `.gs2dsprite`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)), `.f2dlevel` (now `.gs2dlevel`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)), `.f2dpack` (now `.gs2dpack`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) and the `.f2d.json` (now `.gs2dsprite`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) names, and their MIME types in the file handlers, as older names do today.
    - **Before going public:** check the name for conflicts with existing products.

49. ✅ **Bun instead of pnpm** (requested 2026-11-27, done in stage 11.6). Use Bun as the package manager and runtime, driven through Vite+ (`vp install`, `vp run`…), and drop pnpm.
    - **To check first:** how far Vite+ supports Bun as its package manager (install, workspaces, the version catalog in `pnpm-workspace.yaml`, `vp env doctor`), and whether Playwright, TypeDoc and the scripts run under it.
    - **What moves:** `pnpm-workspace.yaml` (workspaces and the `vite`/`vite-plus` catalog) into `package.json` workspaces and Bun's catalogs; `packageManager`; scripts using `pnpm --dir` or `pnpm -r` (dev, build, the site, the end-to-end web servers, `launch.json`); the lockfile; docs (README, CONTRIBUTING, AGENTS notes).
    - **Done when:** `vp install`, `vp check`, every unit and end-to-end test, `pnpm dev`'s replacement and the site build work with Bun alone.

### Phase 9: Sprite Packer app (TexturePacker-style) ✅ (2026-11-22)

**Stages** (planned 2026-11-17, like Phase 8):

- **9.1 Packing engine** ✅ (2026-11-17): new package `@foundry2d/atlas` (now `@gs2d/atlas`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)).
  - **Raster helpers** moved out of the pixel editor (crop, copy, scale, flatten, trim bounds), plus `rotateImageCW`, `extrudeEdges`, `imageHash` and `sameImage`.
  - **`pack`:** MaxRects with the four usual fit heuristics (best short side, best long side, best area, bottom-left), shelves, grids and horizontal or vertical strips. Optional 90° rotation (MaxRects and shelves), padding between sprites and a border around the sheet, power-of-two and square sheets, and a maximum sheet size. Each MaxRects sheet starts at the smallest near-square size that could hold the remaining sprites and grows about 10% at a time; what doesn't fit at the maximum goes on further sheets (multi-atlas).
  - **`buildAtlas`:** trims, stores identical sprites once (their frames share one rectangle), extrudes edges, packs and draws the sheets, and reports the fill rate. Frames follow TexturePacker's conventions: a rotated sprite is stored turned 90° clockwise and its frame keeps the unrotated size.
  - **Formats:** `SheetFrame.rotated` is now a boolean and each format says whether it `supportsRotation`. TexturePacker JSON does; Starling XML, Godot, LibGDX and CSS refuse rotated frames instead of writing wrong data (their rotation conventions are to be checked against the engines before enabling it).
  - **Tests:** a randomised check that every algorithm and heuristic keeps sprites inside the sheet and apart (padding included), over 80% fill for MaxRects on 120 random sprites, overflow into more sheets, power-of-two and square sizes, trimming, aliasing, extrusion and rotated pixels.
  - **Pixel editor:** its spritesheet export now runs on the engine; "Packed" uses MaxRects instead of shelves. Output is otherwise unchanged (one sheet, padding also around the edge).
  - **Fixed in 9.2 (2026-11-22):** with a maximum width and height that differ, MaxRects could loop forever once the narrow side was at its limit, and square or power-of-two sheets could exceed the maximum (or one side of it). The 9.1 tests only used equal limits. Limits now take square and power-of-two sheets into account, shelves only turn a sprite where that fits, and tests cover wide, tall and odd limits for every algorithm.
- **9.2 The app** ✅ (2026-11-22): `apps/sprite-packer` (now `apps/packer`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) (`pnpm dev:packer` (now `vp run dev:packer`, 2026-11-27, [11.6](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)), port 3002 (now 3003, 2026-11-26, [11.2](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)); end-to-end port 4172 (now 4173 behind the studio's 4170, [11.2](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))).
  - **Input:** image files (PNG, WebP, JPEG, GIF, BMP), folders, and drag-and-drop of both. Names are paths without the extension, sorted with numbers in order (walk_2 before walk_10). Adding a file again updates its sprite; unreadable files are reported by name.
  - **Sprite list:** search, multi-selection, rename (F2 or double-click), remove. Clicking a sprite on the sheet selects it; identical sprites share a place and are picked together.
  - **Preview and settings:** the sheets side by side on the shared workspace, repacked live (500 sprites in about 0.25 s, longest pause 0.14 s). All engine settings; rotation is off where the layout or data format can't describe it, and the choice is kept. Sheet sizes, fill rate and shared sprites are shown, and so is why packing failed.
  - **Export:** ZIP or separate files: one PNG per sheet plus its data in any `@foundry2d/formats` (now `@gs2d/formats`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) format (`name.png`, or `name-0.png`… for several).
  - **Work file:** `.f2dpack` (now `.gs2dpack`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) (JSON with the original image files embedded), library, recovery, start screen with engine templates, undo for every edit.
  - **Left for 9.3** (done there): sprite images were stored inside library and recovery copies, and transparent pixels lost some colour precision when decoded.
  - **Shared fix:** shortcuts can opt in to working in form fields (`whileTyping`; the field commits first). Save, Save as, Open and Export do in all three apps, and dropdowns no longer swallow Ctrl shortcuts. Before, Ctrl+S in a name field opened the browser's own save dialog.
- **9.3 Extras** ✅ (2026-11-22):
  - ✅ **Animations:** names that only differ in a trailing number (walk_1, walk (2), run/0…) are sequences. They are packed together, exported as frame tags (and PixiJS `animations`), and played in a preview at the project's frame rate, lined up by pivot. An animation that ends up on several sheets is named and left out of the data. Godot: frames outside every animation become single-frame ones, so no sprite is unreachable.
  - ✅ **Pivots:** per sprite (presets or x and y), shown on the sheet, kept through re-imports and renames. Written as `anchor` in TexturePacker JSON and `pivotX`/`pivotY` in Starling XML; the other formats have none, and the app says so.
  - ✅ **Live folders** (Chromium): a watched folder's images and sprites are added, updated and removed as files change (checked every 1.5 s while the page is visible), one undo step each. Watching ends when the pack is closed; a folder that can't be read any more stops being watched and its sprites stay.
  - ✅ **Pixel-editor sprites:** `.f2dsprite` (now `.gs2dsprite`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) files come in frame by frame. Reading them is now shared with the level designer (core `readSpriteFrames`).
  - ✅ **Unpacking atlases:** a sheet added with its data (TexturePacker JSON incl. multi-atlas, Starling XML, LibGDX atlas) becomes its single sprites, trimmed borders restored and rotated ones upright. Rotated regions work in all of them (see the limits below).
  - ✅ **Image output:** PNG or lossless WebP, 1× to 4× (`name@2x`), optional premultiplied alpha. PNGs come from an own encoder, WebP from the browser's through a bitmap that is never premultiplied, and images are decoded without premultiplied alpha where the browser can (Chromium), so nearly transparent pixels keep their exact colours.
  - ✅ **Shared image storage:** library and recovery copies keep images in the asset store. Deleting unused assets (core `pruneUnusedAssets`) now keeps whatever any app's projects and recovery snapshots use; before, the level designer only looked at its own.
  - ✅ **Installable build:** manifest, icon, offline worker and `.f2dpack` (now `.gs2dpack`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) file handling, like the other apps (items 34 and 38).
  - ✅ **Limits lifted** (2026-11-22):
    - **Rotation in Starling XML and LibGDX atlases**, read and written, checked against the engines' sources. Starling stores sprites turned clockwise (like TexturePacker) with the size as stored; LibGDX turns them counter-clockwise with upright sizes. Each format says which way it turns (`SheetFormat.rotation`), and packing, the pivots on the sheet and unpacking follow it. Phaser's `atlasXML` ignores rotation, which the format list says.
    - **Packing and exporting run in a worker** (`pack/Packer.ts`): the longest pause of the page with 500 sprites went from about 140 ms to under 30 ms. Each image is sent to the worker once, overtaken runs are dropped, and where a worker can't start the same jobs run on the page.
    - **Live folders** are tested on a real disk folder; files that vanish or are locked while other programs save them no longer end the watching.
    - **One browser copy per file** (all apps): a library entry remembers the file it is a copy of, so opening that file again and saving updates the entry instead of adding another. An entry with newer work than the file, or saved without it, is left alone.
    - **Autosave order** (all apps): a slow recovery snapshot can't land after a newer one or after saving.
  - ✅ **Live folders are remembered** with a saved pack in the desktop app (2026-12-27).
  - ⏸️ **Later, when needed:** fractional scales.

A third app in the monorepo that turns many images into optimised spritesheets plus engine data. The pixel editor keeps its own spritesheet export for its sprites, and the packer is for whole asset folders.

- **Prototype to learn from:** `spritesheet-generator` (a separate repository in the GitHub folder; reference only, nothing depends on it). It is about 1,100 lines of plain JavaScript with:
  - image upload;
  - horizontal, vertical and grid layouts, with margin and edge extrusion;
  - frame data as JSON;
  - saving through the file picker or a download;
  - a theme switcher.

  It has no real packing, trimming, rotation, multiple sheets or engine formats. Its layout code becomes the packer's simple layouts; the rest is new.

- **Inputs:** drag-and-drop images or folders (File System Access for live folders that re-pack on change), pixel-editor sprites and their frames, and existing atlases to unpack. Names come from file paths, with animation sequences detected from numeric suffixes.
- **Packing:**
  - **Algorithms:** MaxRects (best-fit heuristics), shelf and grid, with optional 90° rotation.
  - **Per-sprite clean-up:** trimming of transparent edges (keeping the original size and offset), extrusion, padding, and power-of-two or square sizes with a maximum sheet size.
  - **Several sheets:** overflow into multiple sheets (multi-atlas), aliasing of identical images so they are stored once, and pivots per sprite.
- **Outputs:**
  - **Images:** PNG (and WebP), with optional premultiplied alpha and scale variants (e.g. @1x and @2x).
  - **Data:** every engine format through the shared module (item 40).
  - **Project file:** a branded work file (`.f2dpack` (now `.gs2dpack`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))) that stores sources, settings and per-sprite overrides, following items 32–37.
- **UI:** the shared shell from Phase 8 (workspace canvas, panels, project browser). A sheet preview with zoom, a sprite list with search and overrides, an animation preview, and packing statistics (fill rate, sheet count).
- **Reuse:** `@foundry2d/workspace` (now `@gs2d/workspace`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) for the preview canvas, the export controller's PNG and ZIP encoders, `compositeRgba` for sprite input, and storage and `ProjectSession` for the library and recovery.

### Phase 10: Documentation, manual and onboarding ✅ (2026-11-25)

**Stages:**

- **10.1 Markdown sources** ✅ (2026-11-25): point 1 below.
  - **Docs:** a root `README.md` (the apps, screenshots, quick start, layout), `docs/architecture.md`, `docs/technologies.md`, and the manual in `docs/manual/` (`README.md` lists it): getting started (the apps, projects and files, the canvas), a chapter per app with every tool, panel and dialog, workflows (a spritesheet from the pixel editor, a Pac-Man maze with entities, a sprite as a tileset, packing a game's sprites), and file formats for game developers (work files, level exports, spritesheet data). Folders and files are numbered in reading order for the site (10.2).
  - **Generated shortcut tables:** `Keymap.bind` takes a `label` and `group`, `keymap.describe` lists keys handled elsewhere (paste, F2 in lists), and each app's `manual.ts` builds its "Keyboard shortcuts" article from the real bindings. `vp run docs` writes them; a test per app fails when an article is out of date. The sprite packer's bindings moved to its own `keys.ts` like the other apps.
  - **API reference:** TypeDoc with `typedoc-plugin-markdown` for all seven packages, from `vp run docs` into `docs/api/` (not committed, since it is regenerated from the code). Types that exported functions use but packages didn't export are now exported, so it builds without warnings.
  - **Screenshots:** `scripts/screenshots.ts` drives the three apps in a fresh browser profile and writes `docs/images/`.
  - Every link in the docs was checked to resolve.
- **10.2 Manual site** ✅ (2026-11-25): point 2 below, as `apps/docs` (`pnpm dev:docs` (now `vp run dev:docs`, 2026-11-27, [11.6](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)), port 3003 (now 3004, 2026-11-26, [11.2](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)); end-to-end port 4173 (now 4174 behind the studio's 4170, [11.2](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))).
  - **Content:** the Markdown in `docs/manual` and `docs/images`, read at build time (`import.meta.glob`) and rendered with `marked` (the one new dependency). Chapter titles come from the manual's README, article titles from their first heading; links between articles become anchors (`#pixel-editor/selections`, `#…/section`), links to the rest of `docs/` go to the repository, and a test fails on any link or image that points nowhere.
  - **Layout:** a collapsible chapter and article tree with search (every word, in titles and text; `/` or Ctrl+K focuses it, Enter opens the first match) on the left, all articles in one scroll on the right. The article being read is marked in the tree and its chapter opened (scroll-spy), and the URL hash follows, so a reload or a shared link comes back to the same place.
  - **Themes and print:** light and dark from the shared tokens (`tokens.css` gained a `data-theme="light"` set), following the system unless chosen with the Theme button (remembered). The print stylesheet leaves only the text, a chapter per page.
  - **Open in app:** each app chapter links to its app (development ports, or `../pixel-editor/` and so on next to a built site; `VITE_*_URL` overrides).
  - **Narrow screens:** the tree slides in from a menu button; long code wraps or scrolls in place.
  - **Fixed on the way:** the browser's own scroll restoration fought the hash after a reload, and keeping the marked entry visible in the tree scrolled the page; both found with five end-to-end tests that run in a real window.
- **10.3 First-run guide** ✅ (2026-11-25): point 3 below.
  - **`<guided-tour>`** (`@foundry2d/ui` (now `@gs2d/ui`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27))): a spotlight on part of the page (a hole in a dark veil) with a message card: step count, title, text, an optional manual link, Back, Next (Done at the end) and Skip. It is a top-layer popover, so it sits over dialogs and menus; the card is placed beside the target inside the window, or centred when the step has no target or the target isn't on screen. Arrow keys, Enter and Esc work, and the app's own shortcuts are held back while it runs.
  - **Tours as data:** each app's `src/help.ts` has an intro tour (8 to 10 steps) pointing at its tools, panels, saving and export, with links into the matching manual articles.
  - **When:** `setupAppHelp` starts the intro after startup, once nothing covers the app (it waits for the start screen to close), on the first run only. Seen tours are kept per app in the browser; any later tour with a new id is a "What's new" tour, shown once to people who saw the intro (`toursToShow`, unit-tested).
  - **Help menu:** a **?** button (`<help-button>`) at the end of each toolbar: Take the tour, What's new tours, the Manual and the app's Keyboard shortcuts article (the manual site's address: `VITE_DOCS_URL`, else the docs dev server or `../docs/` next to a built app).
  - **Tests:** an end-to-end test per app (starts by itself, shortcuts held back, Back and Next, every card inside the window, not shown again after a reload, replayed from Help, the manual links). The other end-to-end tests mark the intro as seen. The manual's getting-started article describes the tour and Help.
- **Item 45** (what the apps show at startup) is still open; nothing in 10.3 depends on it: a first run has no saved work, so no start screen comes before the tour.

1. **Markdown sources** in `docs/`, the single source of truth:
   - `README.md` at the root: what foundry2d is, screenshots, quick start (`vp install`, `vp dev`), and the repository layout.
   - **Architecture:** packages and their boundaries, the document, command and history model, the render pipeline, workspace and scenes, storage, and the project file formats.
   - **Technologies:** Vite+ (`vp`), TypeScript, Vitest, Ajv and Immer, Canvas 2D, Web Components, IndexedDB and the File System Access API.
   - **API reference** for `@foundry2d/core` (now `@gs2d/core`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)), `render`, `workspace`, `store` and `ui`, generated from TSDoc comments (TypeDoc with its Markdown plugin) and kept in sync by a `vp run docs` task.
   - **User manuals** for the pixel editor, the level designer and the sprite packer: every tool, panel and dialog with what it does and why, workflows (draw a sprite and export a spritesheet; build a Pac-Man maze; import a sprite as a tileset; place entities), file formats for game developers, and hotkey tables.
   - Hotkey tables are generated from the apps' keymaps, so the docs can't drift from the code.
2. **Manual site** (`apps/docs`, built with Vite+ from the same Markdown):
   - Left: a chapter and article tree, collapsible and clickable, with search.
   - Right: all articles in one continuous scroll, like a PDF reader, starting at the first chapter.
   - Scrolling highlights the current article in the tree and expands its chapter (scroll-spy with `IntersectionObserver`). Clicking an entry scrolls to it, and the URL hash keeps the place, so links can be shared.
   - Light and dark themes from the shared tokens, a print stylesheet, and "Open in app" links from the manual into the editors.
3. **First-run guide** in both apps: a `<guided-tour>` web component in `@foundry2d/ui` (now `@gs2d/ui`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)).
   - Steps are anchored to UI elements (spotlight plus a message card with Back, Next and Skip). They are defined per app as data.
   - It starts on first launch, can be replayed from a Help menu, and has links into the matching manual articles.
   - Completion is stored per app, so updates can add a "What's new" tour for new features.

### Vision: Game Studio 2D (agreed 2026-11-25)

The three apps grow into **Game Studio 2D**: a desktop studio of tools for 2D games, which work on their own and together. It is **tooling, not an engine**: no code editor, physics or game loop. A game stays its own project, with its own code and engine (Phaser, PixiJS, plain canvas…).

- **A game opens in the studio through an adapter.** Its declarative part is a manifest in the game's folder (`gs2d.json`): which **asset contracts** the game understands (sprite sheets, animations, levels, sounds, each a small versioned JSON contract, like the Pac-Man game's `SoundAsset`), where each kind goes and how files are named. Its runtime part is a small module in the game that talks to the studio for the live preview.
- **Workflow:** draw a sprite or animation in Pixel, pack it in Packer, and it lands in the game, ready for its loader. Levels go from Levels into the game the same way, sounds from Sound. The game previews live inside the studio.
- **Tools, now and later:** Pixel, Levels, Packer; Sound (recorder, editor, mixer); later an animation sandbox and inspector. Each is its own app in the studio, and still a web app in a browser.
- **Desktop: Tauri and Rust.** The studio is a native app: a Tauri shell whose windows are the existing web apps, with a Rust core for game folders, file watching, running the game's dev server, the sound DSP and the MCP server. TypeScript for the tools' UI, Rust for the native side; no rewrite of the apps. (Flutter was considered: it would mean rewriting the three apps in Dart, and desktop Flutter has no officially supported web view on Windows and Linux for the game preview. Electron: bigger, and its backend would be Node rather than Rust.)
- **Pilot game: Pac-Man**, from the parallel project. It draws in plain canvas code today; moving it to sprites with an animation system (like PixiJS or Phaser) is game-side work, and its `SoundAsset` contract is the model for the adapter's contracts. Contracts are grown from this real game rather than designed in the abstract. (Since Phase 12 the game, titled "Arcade Maze Lab", draws its actors from sprite sheets, builds its clips from frame names and reads its levels from Levels.)
- **Agents:** the tools become MCP servers, so agents can use them like their own tools (Phase 15).

### Phase 11: Game Studio 2D hub and identity ✅ (2026-11-27)

Items 45 and 48: the new name, one site, and the hub as the entry point.

- **11.1 Naming** ✅ (2026-11-26): everything renamed as in item 48.
  - **Code and layout:** packages `@gs2d/*`; apps in `apps/pixel`, `apps/levels`, `apps/packer` (`pnpm dev:pixel` (now `vp run dev:pixel`, 2026-11-27, [11.6](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)), `dev:levels`, `dev:packer`); app ids `pixel`, `levels`, `packer` in storage, sessions and tours; e2e specs and projects, launch configurations, the manual's chapter folders and article ids (`#pixel/drawing`…) and screenshots follow.
  - **Display names:** the apps are **Pixel**, **Levels** and **Packer**; titles "Game Studio 2D · Pixel" and so on; the brand in each toolbar and in the manual reads Game Studio 2D. The docs and tours call the apps by these names.
  - **Files:** `.gs2dsprite`, `.gs2dlevel`, `.gs2dpack`; MIME types `application/vnd.gs2d.*+json`; `format` ids `gs2d.sprite`, `gs2d.level`, `gs2d.pack`. Old files open everywhere (Open dialogs, file handlers of the installed apps with the old MIME types, sprite import into Levels and Packer); saving writes the new names. Tests open old files in each app. Level presets are `*.gs2dlevel.json`.
  - **Browser storage:** IndexedDB `gs2d` (version 3, with a `meta` store). On first open it copies the old `foundry2d` database once, with the app ids renamed (`level` → `levels`, `pack` → `packer`, also in recovery keys and recent-file ids), and leaves the old one in place as a safety copy (the hub's storage clean-up can offer removing it, 11.3). Seen tours carry over from their old keys; service-worker caches under the old name are deleted. An end-to-end test seeds an old database and finds its project on the start screen.
  - **Unchanged:** the GitHub repository is still `g-t-georgiev/game-studio-2d` (its links in docs and in the TexturePacker JSON `meta.app` point there); renaming it is a GitHub setting for its owner. The split button's remembered choices keep their keys.
- **11.2 One origin** ✅ (2026-11-26): every app under a path of one site, so they share browser storage.
  - **Site layout** (`packages/workspace/vite/site.ts`): the studio at `/` (new `apps/studio`, a start page with the tools until the hub in 11.3), `/pixel/`, `/levels/`, `/packer/`, `/docs/`. Ports from `GS2D_PORT_BASE` (3000: studio, then 3001–3004).
  - **Development:** `pnpm dev` (now `vp run dev`, 2026-11-27, [11.6](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) starts every app and the studio, whose server forwards each path to the app's own server (hot reload included; `/pixel` redirects to `/pixel/`). Forwarded connections are kept alive: one connection per module ran Windows out of local ports during the tests.
  - **Build:** `pnpm build:site` (now `vp run build:site`, 2026-11-27, [11.6](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) writes one site to `build/site/` (apps with relative URLs in their folders), `pnpm preview:site` serves it on 4180. Checked: every page, the manual's images, the links between apps, no development paths (preview had inherited the dev forwarding; it now has none).
  - **Links:** the manual's "Open …" links and the apps' Help → Manual are relative (`../pixel/`, `../docs/`), the same in development and builds.
  - **Tests:** the end-to-end suite runs through the site (ports 4170–4174), and a new `site.spec.ts` checks the studio's links, the paths, and that a sprite saved in Pixel is in the storage Levels sees.
  - Each app still installs on its own for now; one installable studio comes with 11.4.
- **11.3 The hub** ✅ (2026-11-27), with the first part of 11.4 (opening by address), which the hub's links need.
  - **The hub** (`apps/studio`, the site's root): **Continue** (unsaved work per tool, from the recovery snapshots), **New** (every tool's templates), **In this browser** (saved projects of all tools with thumbnails, a filter per tool, search, delete), **Recent files** (all tools; access to the file is asked on the click in the hub, so the tool needs no second prompt), **Storage** (use, removing unused images, removing the pre-rename `foundry2d` copy), links to the tools and the manual, Help and its own first-run tour.
  - **Templates as data:** `src/templates.ts` in each tool (`ToolTemplate` in `@gs2d/workspace`), read by the tool and the hub. Levels' list reads only the presets' `preset` blocks (JSON named imports), so the hub doesn't bundle the projects.
  - **Opening by address:** a tool opens `?project=<library id>`, `?recent=<recent file id>` or `?new=<template>` instead of its start screen (`ProjectFiles.startup`, `readEntry`). Unsaved work from the last session is restored first, so replacing it asks; the request is then dropped from the address, so a reload doesn't repeat it.
  - **Tests:** unit tests for reading and opening requests (and the question before unsaved work is replaced); end-to-end: new work from the hub, saved and unsaved work coming back, filters and search, deleting, recent files, the shared storage, both storage clean-ups, and the hub's tour. The manual's getting-started chapter describes the studio.
- **11.4 Entry and install** ✅ (2026-11-27), the rest of it:
  - **No start panel at startup** (item 45): a tool opened directly opens the file it was launched with, restores unsaved work, or starts blank; Open (Ctrl+O) stays on demand. Tests that relied on the panel now open it with Ctrl+O.
  - **Home:** a house button at the start of each tool's toolbar goes to the hub; the manual has a Studio link.
  - **One installable app:** only the studio's manifest has file handlers (every work-file type, the old `.f2d*` ones too). A file it gets goes to its tool (`project/tools.ts`: `toolForFile`, `sendFileToTool` keeps it as the tool's recent file and opens `?recent=`); a tool that gets another tool's file (the app window may be showing it) passes it on the same way. The tools still install on their own, without file handlers. An end-to-end test hands a level file to the hub and to Pixel and ends in Levels each time.
  - **Offline:** the hub registers every tool's service worker, so the installed studio works offline everywhere; checked against a built site with its server stopped (hub and all three tools start).
  - **Fixed on the way:** the service workers looked up cached files including the `Vary` header; servers send `Vary: Origin` and module scripts are requested with an Origin header, so a tool's scripts missed the cache offline. Lookups now ignore `Vary` (the files have hashed names).
  - **Checked on a real desktop** (2026-11-27, by the owner): the studio installs (replacing the earlier Packer install), opens an old `.f2dpack` (now `.gs2dpack`, 2026-11-26, [11.1](#phase-11-game-studio-2d-hub-and-identity--2026-11-27)) from the desktop, and switches between the tools from its icon with the server stopped.
  - **Fixed after that check:** offline, the manual showed a blank page: it had no worker, so the studio's worker (scope `/`) answered with the hub's page under `/docs/`, whose files didn't exist there. The manual now has an offline-only worker (`offlineWorker()` in `vite/pwa.ts`, no manifest), registered by the hub and by visiting it; and a worker serves its cached page only at its own address, other unknown pages get a short "You're offline" page. Checked offline on a built site: hub, tools and manual (with images) start, an unknown address shows the offline page.
  - **Also fixed:** Vite+ 1.8's type checker reported TS5088 for the UI package's component base classes (it wants annotations when declarations are emitted); the package is used from its sources, so its tsconfig emits none.
- **11.5 Tests, manual and screenshots** ✅ (2026-11-27). Mostly done along the way: the end-to-end suite runs every tool through the site, with `site.spec.ts` across them (the hub's flows, shared storage, recent files, launched files, storage clean-up, the hub's tour), and the manual describes the studio, installing it and getting around. Added here: `scripts/screenshots.ts` drives the running site in one browser profile, so the tools' saved work appears in a new picture of the hub (`docs/images/studio.png`, in the manual and the README).
- **11.6 Bun** ✅ (2026-11-27), item 49:
  - **Package manager:** `packageManager: bun@1.4.5`; the workspaces and the Vite+ version catalog moved from `pnpm-workspace.yaml` into `package.json` (`workspaces.catalog`, `overrides` for `vite`, `trustedDependencies` for esbuild's install script). `pnpm-workspace.yaml`, the pnpm-only `.npmrc` and the lockfile are gone; `bun.lock` was ignored, as the pnpm lockfile had been; since 2026-12-28 it is in git, so that every copy and every release gets the same versions.
  - **Vite+ only:** Turbo is gone; `vp run -r test` and `vp run -r tsc:check` run every package's script. Root scripts use `vp run` (`vp run dev` for the site, `--filter` for one app), the site build `vp build`, the docs `vp exec typedoc`, the end-to-end web servers `vp dev` in each app's folder, and `launch.json` `vp run`.
  - **Checked:** a clean `vp install`, `vp check`, every unit test, the end-to-end suite, the site build, `vp run docs`, and `vp run dev` serving every path.
  - **Runtime:** the tools still run their scripts on Node through Vite+ (`vp`, `vpx`); Bun installs and links the workspace.

### Phase 12: Studio projects, with the pilot game ✅ (2026-11-29)

The adapter's declarative part, and most of the value without any runtime connection.

- **12.1 Asset contracts** ✅: versioned JSON schemas for sprite sheets, animations, levels and sounds, written with the pilot game (its `SoundAsset` as the model), and exports that produce them.
  - **Draft** (2026-11-28): `@gs2d/contracts` with the `spritesheet`, `animation` and `level` contracts (types, validators listing every problem, tests) in the style of the pilot's `SoundAsset`, and [docs/contracts.md](contracts.md) with their shapes, a draft `gs2d.json`, how Pac-Man's mazes and spawns map onto them, and open questions. Found on the way: `SoundAsset` exists twice, in the game and in Sound DSP Studio, which adds harmonic waves, envelopes and noise tracks; neither JSON schema describes the additions. Next: agree the shapes, then the tools' exporters.
  - **Sound contract** (2026-11-28, decided with the owner): Sound DSP Studio's `SoundAsset` (a superset of the game's) is the one `sound` contract, in `@gs2d/contracts` without the playback parts. Harmonic waves, envelopes and noise tracks are optional features a game lists in `gs2d.json`; `soundProblems` warns a tool before writing what the game can't play. Version 1 only gains optional fields; breaking changes are version 2. All 15 of the game's sounds pass, using no optional feature.
  - **Manifest and schemas:** `GameManifest` and `validateManifest` (the draft `gs2d.json`: contracts with versions and features, asset folders inside the game, work files). JSON schemas for every contract and the manifest are generated from the types (`ts-json-schema-generator`, written by `vp run docs` to `packages/contracts/schemas/`); a test fails when they fall behind and checks them with Ajv against the same real files as the validators.
  - **Sheets and animations** (2026-11-28, decided with the owner): two files. An `animation` names its `spritesheet` by id, so several animation files share a sheet, a sheet repacks without rewriting clips, and animations can grow richer data on their own.
  - **Exporters** (2026-11-28): the **Game Studio 2D** data format in `@gs2d/formats` writes `.sheet.json` and `.animation.json` from Pixel and Packer (formats can now write a second file), and Packer unpacks `.sheet.json`; Levels' **Export (Game Studio 2D)** writes `.level.json` with each tileset as a sheet and its image. Every exported file is validated against the contracts in the tests. Left for optional v1 fields: auto-layer tile stacks.
  - **The pilot's names** (2026-11-28, agreed with the game's session): the game's level values, entity types and animation clips in [docs/contracts.md](contracts.md). Levels' Pac-Man preset became **Arcade maze**, rebuilt from the game's map by `scripts/pacman-preset.ts`: `collision` (`wall`, `gate`, `enemy_house`, `tunnel`, `no_up`) and `collectibles` (`dot`, `energizer`) painted, and `Player`, `Enemy`, `Fruit` and `ScatterTarget` placed where the game seats them.
  - **Clips from frame names** (2026-11-28, decided with the owner): as in the engines, the art tools deliver frames with consistent names and the game defines its clips; the frames of clip `X` are sprites named `X` + separator + number, a lone sprite `X` a one-frame clip, and timing and looping are the game's. Packer and Pixel already name frames this way; the animation file is optional extra data. `clipsOfSprites` in `@gs2d/contracts`, and `missingClips` (the hub's "gives N of the clips") counts sprite names too. Sent to the game's session as the shape for its loader.
- **12.2 The manifest** (`gs2d.json`) ✅: contracts the game reads, where each asset kind goes, naming, which tools may write where. Validated, with clear errors.
  - **Done** (2026-11-28): `assets` entries take `{ dir, file, tools }` (file names with `{id}`, the tools that may write each kind) and `requires` lists the game's animation clips and level grids, values and entity types; `validateManifest` names every problem, and `assetPlace`, `assetPath`, `assetProblems` and `missingClips` answer the tools. The hub's **Game** section opens a `gs2d.json` (kept in the browser database's new `games` store, even when broken, with its problems listed), shows where each kind goes and what the game needs, reads it again and forgets it, and offers a starter file. Pixel, Packer and Levels add the current game's note to their Game Studio 2D exports, and Levels names its files as the manifest says. Manual: [Your game's gs2d.json](manual/01-getting-started/04-game-manifest.md).
- **12.3 Game folders** ✅: open a game's folder in the hub (File System Access now, the desktop core from Phase 13); work files live in the game's repository next to its code; **export on save** writes the game-ready files where the manifest says.
  - **Done** (2026-11-28): the hub's **Open game folder…** reads a game's `gs2d.json` (or writes a starter into a folder without one) and keeps the folder's handle in the `games` store; it lists the work files under `workFiles` and opens each in its tool. **Export on save:** when a work file saved by Pixel, Packer or Levels is inside the current game's folder, every save also writes the game-ready contract files where the manifest says (Pixel: a strip, its sheet and clip; Packer: every sheet, image and animation; Levels: every level and its tilesets), only for the kinds the game reads and lets that tool write, re-reading `gs2d.json` each time. **Save as file** starts in the game's work-file folder. An animation now has its sheet's id (`hero.animation.json`, not `hero-animation`). In `@gs2d/workspace` (`gameFolder.ts`); unit tests on an in-memory folder, end-to-end tests on the browser's private file system.
- **12.4 Send to** ✅: between tools (a sprite to Packer or to a tileset, a pack to the game) without going through files by hand; the existing sprite-to-tileset and sprite-to-packer paths join it.
  - **Done** (2026-11-29): one hand-off in `@gs2d/workspace` (`handoff.ts`): the sender keeps the files in the shared browser storage and offers them on a `BroadcastChannel`; a tab of the target tool takes them at once, otherwise the sender's tab (its work kept for Back) opens the target with `?handoff`, which takes them on start. Pixel's **Send to** (Packer: the frames as sprites; Levels: a tileset, updated by name when sent again; game) and **Send to game** in Packer and Levels (writes the game-ready files into the current game's folder now). The sprite-to-tileset and sprite-to-Packer imports are the receiving side, unchanged. Unit tests for the store, end-to-end tests for both deliveries.
- **12.5 Pilot** ✅: the pilot game (Pac-Man, now "Arcade Maze Lab") reads its sprites, animations, levels and sounds from studio output (the game-side sprite and animation system is work in the game's own project).
  - **Game check** (2026-11-29): `checkGame` in `@gs2d/contracts` and `vp run game:check -- <game folder>` check a whole game against its `gs2d.json`, reading only. On the pilot's assets with the draft manifest: skin, 36 clips and 15 sounds pass; the exported Arcade maze passes too. Waiting on the game: its `gs2d.json` and a level loader.
  - **The game's folders** (2026-11-29, from the game's session): it reads `assets/sprites/` and `assets/levels/` at its root (bundled with `import.meta.glob`, hot-reloaded in dev; not `public/`, which it can't list) and `src/audio/sounds/`. A level with the id `classic` is an edited copy of its built-in maze, so the Arcade maze preset's level is now `classic`; the enemy house and the fruit's spot stay fixed for now (now free under the game's rules, 2026-11-29, see **Texts and HUD in the level** below). Its `gs2d.json` and level loader are in progress.
  - **The loop** (2026-11-29, game at `298dc63`): `game:check` passes on the game's real folder; the Arcade maze export matches the game's own export of its maze cell for cell (the preset gained its `wallColor`, `dotColor` and `gateColor` level fields); the whole loop on a copy of the repository passes (hub → Levels and Pixel saving into `art/` → `assets/levels/classic.level.json` and `assets/sprites/fruit.Cherry.*` → `game:check`). (The live test followed: see below.)
  - **Live** (2026-11-29): with the owner's OK, from their browser into the real repository: **Send to game** from Levels put the Arcade maze into the game's running dev build as "classic (edited copy)" (it played), and a Pixel sprite named `fruit.Cherry` replaced the cherry live; the game's session then removed the test files. Found: the app's built-in browser pane cancels folder pickers (a host limit; use Chrome or Edge); a sprite must be drawn at the game's size (no scaling on export: the owner's call, so Packer's export to a game writes its 1× sheets only); `vp run dev:at -- <port>` runs the studio beside a game on 3000.
  - **Snap points** (2026-11-29, from the game's rules): an entity type can snap X and Y to cell centres or grid lines, apart from its pivot; placing and dragging land on the nearest one, and the Inspector warns about an entity off them, with **Move to**. The Arcade maze's `Player`, `Enemy` and `Fruit` snap to the seams between tiles (x on grid lines, y on row centres), `ScatterTarget` to cell centres.
  - **Display names** (2026-11-29): a level has an optional display name next to its identifier (undoable, saved in the work file); its export's `name` is the display name or the identifier, and `id` stays the identifier. The Arcade maze's level is `classic`, shown as "Classic" (the game's Options → Maze reads "Classic (edited copy)").
  - **Texts and HUD in the level** (2026-11-29, the owner's request, agreed with the game's session): the game now lets a level put the enemy house, its door and the fruit anywhere (its rules in [docs/contracts.md](contracts.md)), so where it writes its texts follows the level too. The Arcade maze gained 14 optional entity types, one per text or HUD element (`Message`, `PlayerLabel`, the 1UP, HIGH SCORE and 2UP labels and scores, `Paused`, `PausedTwoPlayers`, `Lives`, `FruitRack`, `Credits`, `Replay`), each at most once a level, placed where the game draws them now. A type per text rather than one type with a name field, since a type carries the box's size (the room the text takes), its pivot (the alignment) and its snapping. The game reads them once it adds them (a level without one keeps the arcade's place). Then, the owner's call after looking at LDtk and its engine importers: draw order comes from layers, never from the order of entities in a layer. The texts moved to their own layer, `hud`, over the actors, and the level contract gained an optional `drawOrder`, every layer's name back to front (not `layers`, which Levels' own JSON export uses for cells); Levels writes it as its layers panel stacks them.
  - **Left for later:** the games import `@gs2d/contracts` instead of copying it, once the contracts settle (since done, see decision 13); resolution variants (since done, see Later).

### Phase 12b: Standard formats, LDtk and Aseprite ✅ (planned and done 2026-12-25)

Decision 15 built, in steps that each leave the game playable. Levels are drawn in LDtk and sprites in Aseprite; the studio keeps the hub, Packer, the checks and the connection to the game.

**The workflow it gives:**

| Work    | Drawn in | The file, in the game                                    | How the game gets it                                          |
| ------- | -------- | -------------------------------------------------------- | ------------------------------------------------------------- |
| Levels  | LDtk     | `assets/levels/maze.ldtk` (the work file _is_ the asset) | reads it directly; saving in LDtk reloads the level           |
| Sprites | Aseprite | `art/*.aseprite` (work files)                            | Packer packs them into `assets/sprites/<id>.sheet.json` + PNG |
| Links   | the hub  | `gs2d.json`                                              | lists the files, opens them in one click, checks them         |

**Tried so far** (2026-12-25): one click in the hub opens `.ldtk` and `.aseprite` files in LDtk 1.5.3 and Aseprite 1.3.18.7, through a plugin in the game's dev server (`packages/workspace/vite/openFiles.ts`, `gs2d.json`'s `devServer`). The Arcade maze opens in LDtk (`scripts/preset-to-ldtk.ts`). Aseprite's own sheet export, with tags as names, passes the game's sheet reader. Tried with a stand-in folder, not yet the browser's real folder picker.

- **12b.1 One-click open, finished** (done 2026-12-25, but for the real folder picker and a hosted studio): try it with the real game folder in Chrome or Edge; list `.ldtk` files in the game's level folder too, not only in `workFiles`; the game gets its own copy of the plugin file (as with the contracts, decision 13) in place of the trial's import from this repository; a manual page. A studio hosted online needs its address in the plugin's `origins`, to be tried then.
- **12b.2 Read `.ldtk`** ✅ (2026-12-25; `packages/contracts/src/ldtk.ts`, also read LDtk's own samples): `levelsFromLdtk(json)` in `@gs2d/contracts` turns each LDtk level into today's `LevelAsset` shape, so the game's level code (`mazeFromLevel`), `requires.level` and the checks stay as they are; that shape stops being a file and becomes what readers hand to games.
  - IntGrid layers → `grids`, entity instances → `entities` (LDtk's `iid` as the id), level fields → `fields`, layer order reversed → `drawOrder` (LDtk lists the top layer first), layer offsets added to positions.
  - `gs2d.json`: `contracts.level: 2` means `.ldtk` files; version 1 (`.level.json`) stays valid for games that use it.
  - Refused with a reason, never guessed: levels saved as separate files (`.ldtkl`) and files older than the LDtk version it is written for. Tile and auto-layer tiles are read when a game needs them; the pilot doesn't.
  - **Done when** the maze as `.ldtk` gives the same `LevelAsset` as today's preset export, entity for entity, apart from ids.
- **12b.3 The pilot plays `.ldtk`** ✅ (2026-12-25; a wall opened in LDtk and saved showed in the running game's next new game, without a reload): its loader takes `assets/levels/*.ldtk` through the reader; its `.level.json` levels keep loading until the maze has moved. **Done when** moving a wall in LDtk and saving shows in the running game.
  - **Settled in LDtk 1.5.3** (2026-12-25): the arcade stands its actors on the seam between two cells, and LDtk's grid lock would pull a dragged actor to a cell's centre. So the actors are on their own layer, `actors`, offset by half a cell (4 px): a newly placed one lands on the seam, and dragging moves by whole cells, so it stays on one. Scatter targets stay on `entities`, without the offset. The game already refuses an actor off the seam, with the reason.
  - **Dots as entities** (2026-12-25, the owner's call): the `collectibles` grid became a layer of `Dot` and `Energizer` entities in the middle of their cells, each with `points` from the project's enum `Points` (`P10`, `P50`). The game scores what the level says, the arcade's 10 and 50 without it; a grid in older levels is still read.
  - The generated maze, saved once by LDtk, reads the same: nothing the game uses changed.
- **12b.4 Packer reads `.aseprite`** ✅ (2026-12-25; `packages/formats/src/aseprite.ts`; every pixel equal to Aseprite 1.3.18.7's own pictures, over all 19 blend modes, groups, cel order, linked cels and the three colour modes): `readAseprite(bytes)` in `@gs2d/formats`, DOM-free, from Aseprite's published file spec.
  - Frames flattened as Aseprite shows them: hidden layers and groups, opacity, blend modes, linked cels, cel order (z-index), RGBA, grayscale and indexed colours; reference layers left out. Tilemap layers too (2026-12-25), with every way a tile can be turned; only tiles kept in another file are refused, with the reason.
  - **Names:** a tag's frames become `<tag>/0`, `<tag>/1`… (`player.move.left/0`), without the file's name or folder; a file without tags keeps today's names (its path, `_0`, `_1`… for several frames). A frame outside every tag is left out and reported; the same clip in two files is reported, not overwritten. Timing and looping stay the game's (decision 10).
  - Live folders watch `.aseprite` and `.ase`.
  - **Done when** its frames match Aseprite's own PNG export pixel for pixel, over test files covering each feature above.
- **12b.5 Pack without a window** ✅ (2026-12-25; a stroke saved in Aseprite showed in the running game without a reload, the sheet written about 0.2 s after the save): Packer's packing as a command and as part of the dev server plugin, from the `.gs2dpack` file: saving a drawing in Aseprite repacks the sheet and the game reloads it, with no Packer tab open. **Done when** a stroke saved in Aseprite shows in the running game. (The first piece of Phase 15's headless tools.)
  - A pack says so itself: **Pack Aseprite files beside this pack** (`settings.drawings`), saved next to the drawings. `vp run game:pack -- <game>` packs once; `vp run game:plugin -- <game>` writes the dev server plugin into the game as one file without dependencies (`gs2dPack.js`).
  - Sprites from drawings are marked in the `.gs2dpack` file and always read from the drawings, so a removed tag leaves the sheet; other sprites in the pack and all pivots are kept. A drawing that can't be read stops that pack, and the game keeps its last sheets.
  - WebP sheets too (2026-12-25): `encodeWebp` in `@gs2d/atlas` writes lossless WebP without a browser, checked against ffmpeg's decoder; Packer uses it as well, so both write the same file. A pack ticked and saved in Packer is packed from the disk in an end-to-end test.
  - The pilot's loader gives a changed image a new address in dev builds; before, the browser showed the old picture after the first change.
- **12b.6 Checks and hub** ✅ (2026-12-25; both kinds of starter opened in LDtk 1.5.3): `game:check` and the hub check `.ldtk` levels against `requires.level`, and the clips in `art/*.aseprite` against the required ones, naming what is missing before anything is packed; **New** in the hub offers a starter `.ldtk` with the game's layers, values and entities already defined.
  - `checkGame` takes the drawings' clips from whoever reads them, so the contracts don't know Aseprite's format. Clips drawn but not packed yet are told apart from those that are nowhere. The hub's **Check** runs when the game's folder opens and with **Check again**.
  - The starter is the game's own first project with nothing placed, since only that has the fields, enums and colours; without one it is built from `requires.level` (`packages/contracts/src/ldtkStarter.ts`, shared with `scripts/preset-to-ldtk.ts`).
- **12b.7 The studio's own editors** ✅ (2026-12-25; every file Pixel writes in the tests opened in Aseprite 1.3.18.7 with the same pixels):
  - **Levels** is frozen from the start of 12b (fixes only) and has left the hub's **New**, now that the pilot plays `.ldtk`. Its link, its saved work and its own templates stay. Its code is removed only on the owner's word (it was, on 2026-12-27: 15.5).
  - **Pixel** stays as the drawing tool that needs no install: it opens and saves `.aseprite` (`readAsepriteLayers` and `writeAseprite` in `@gs2d/formats`). A file with something Pixel can't keep (groups, blend modes, tilemaps, slices, indexed colours, links between cels…) opens with a list of it and saves only as a copy, so it can't damage a drawing. Browsers empty a file as soon as it is picked for saving, so picking the original puts its content back. `.gs2dsprite` files still open and stay what they are on Save.
  - Tags stay with their frames through every edit and undo. They are added, changed and deleted in the timeline (2026-12-25, right after 12b.7), with the game's missing clips suggested as names; the preview plays the current one, and exports and **Send to Packer** use them as clips. A tagged drawing isn't exported on save: its tags are clips, which Packer packs.
  - The hub offers **Open in Pixel** beside each drawing, and opens it there when the game has no `devServer`. Levels takes `.aseprite` tilesets, since that is what Pixel saves now.

**Order:** 12b.1–12b.3 (levels), then 12b.4–12b.5 (drawings), then 12b.6–12b.7. The two halves don't depend on each other.

**Risks:** LDtk's last release is from January 2024: its JSON is documented and MIT-licensed, and the reader pins the version it knows, so games wouldn't stop working if it stood still. Aseprite is a paid program (Pixel is the free way in). Neither can be embedded in the studio, so they stay separate windows, on the desktop too.

### Phase 13: Desktop studio (Tauri, Rust) and live preview ✅ (2026-12-27)

**After 12b** (2026-12-25): not brought forward for opening files, since that works from the browser through the game's dev server. What the desktop app adds: opening LDtk and Aseprite without a dev server, game folders without pickers or repeated permissions, watching and packing with no tab open, and several games at once.

- **13.1 Tauri shell:** the hub and the tools as windows of one native app; installers for Windows, macOS and Linux; updates.
  - **Shell done** (2026-12-26): `apps/desktop`, Tauri 2 around the built site. A window per tool and game, opened by following the pages' own links, so the tools stay as they are in the browser; closing a window keeps its unsaved work; one studio runs at a time; windows remember their size and place. Tests drive the real windows on Windows.
  - **Installers:** Windows is built and checked here. macOS (Apple chips) and Linux are built, installed and tried on GitHub's computers around a release, and join its draft when they pass (2026-12-27). None are signed with a bought certificate, so Windows and macOS warn on the first start.
  - **Updates** (2026-12-26): the hub looks for a newer version when it opens (and with **Check for updates**), and **Update and restart** installs it from the repository's GitHub releases, after every window's work is put away. Only an installer signed with the owner's key, for that very version, is taken. The **Release** workflow drafts a release; publishing it is the owner's step. Windows first; macOS and Linux with the releases that hold them (updating itself was only tried on Windows). The owner's public key is in the app (see [Releasing](CONTRIBUTING.md#releasing)).
  - **A game's folder** given to the program opens that game (2026-12-27).
- **13.2 Rust core:** opening `.ldtk` and `.aseprite` files in their programs (in place of 12b's dev server plugin), game folders without browser pickers, file watching (live folders everywhere), starting and stopping the game's dev server, recent projects. The web tools reach it through a small bridge, and still run in a browser without it.
  - **Done** (2026-12-26): native pickers and files behind the browser's own function names (so macOS and Linux get folders too), limited to what the user picked; a game's folder open after a restart without asking; `.ldtk` and `.aseprite` opened in their programs; the hub following changes in the game's folder; **Start** and **Stop** for the dev server; the studio's own files opened by double-clicking. Recent projects are the hub's **Games opened before**, which now open without a prompt.
  - **Tests drive the windows on Windows.** On macOS and Linux the built app is tried around a release (15.4), without starting a game's server from the studio.
  - **Left out:** packing with no tool open stays with the game's dev server (12b.5), which the studio can now start; several games at once and `.gs2d/` came with 13.3.
- **13.3 Game sessions** (requested 2026-11-29): opening a game puts the studio in a **game session**, and every tool opened in it works for that game.
  - **Today (Phase 12):** the hub's **Open game folder…** makes that game the _current game_ for every tool (the last one opened). **Send to game** writes to it, export on save follows work files kept in its folder, and **Save as** starts in its work-file folder. But it is implicit: the tools don't show which game it is, **Send to** lists the game next to the other tools, nothing marks the start or the end (only **Forget**), and a tool opened outside the game can still write into it.
  - **The session:** an explicit **Open game…** (folder or, on the desktop, a recent game) starts it and **Close game** ends it; one session per studio window. While it lasts:
    - every tool shows the game's name in its top bar, and its **Send to game** has exactly one target, named after the game ("Send to Arcade Maze Lab");
    - **New**, **Save as** and the start screen begin in the game's work files; the hub shows the game first: its work files, its asset folders, `game:check`'s findings, and the tools to open;
    - export on save, the export notes and the checks use the game's `gs2d.json`, read again when it changes;
    - tools opened in the session belong to it: they hear when it ends or changes game (over the same `BroadcastChannel` as Send to), and say so.
  - **Outside a session (detached):** the tools work as now, on their own files, with **Send to** between tools; **Send to game** is offered only when a game is open.
  - **Naming:** "game session" in the docs; the UI says **Open game…**, **Close game** and the game's name. ("Project" stays the word for a tool's work file, as in Godot's "project" being the whole game: here the game is the game.)
  - **Desktop (13.1, 13.2):** a session is a studio window for one game: the Rust core holds its folder (no browser pickers), watches it and runs its dev server. The adapter protocol (13.4) and the preview pane (13.6) attach to the session's game: "load this level" and live reload go to the game the session has open.
  - **Decided** (2026-11-29, with the owner):
    - **Browser and installed PWA: one active game at a time.** The hub and the tools open each other with `?game=<id>` (links, Send to, a work file from the game's list), so every tab knows the game it works for. The address carries only the id: the folder handle, `gs2d.json` and the game's state stay in browser storage under it (addresses are copied, bookmarked and kept in history). A tab whose `?game=` isn't the active game stops writing into games and offers **Switch back to <its game>** (the browser asks again for the folder's permission when it lapsed) or **Keep working detached**; it can always save its own work file. An unknown id leaves the tab detached. Editing the id by hand only picks a game already opened in this browser: every write still goes through its stored handle and the browser's permission.
    - **Desktop: several games at once,** one studio window per game, each with its own tools and session.
    - **Session state is per game.** Each tool's crash recovery, recent files and the library's game tag are kept per game (keys like `pixel:game:<id>`), so returning to a game restores its work in every tool, and one game's unsaved work never appears in another. In the browser it lives in browser storage; on the desktop in a hidden **`.gs2d/`** folder in the game (`.gs2d/session.json` for the open tools, their work files and the layout; `.gs2d/recovery/` for unsaved work), kept out of git like Godot's `.godot/`. `gs2d.json` stays the game's shared, committed file; the hub has no work file of its own.
    - **Detached mode stays as it is.** The mode comes from the tab's address, not from whether a game is open: a tool opened without `?game=` is detached even while a game is active, restores the detached work it always did (today's keys, untouched) and offers **Join <game>**. Projects saved detached stay untagged. End-to-end tests cover detached restore, game restore, switching games and joining, and the existing detached recovery tests must pass unchanged.
    - **On the desktop,** a game's tools and files reopen as they were (from `.gs2d/session.json`) ✅ (2026-12-26). Since 2026-12-28 its window does too (`apps/studio/src/memory.ts`): the chosen file and clip, the search, the tab, and the shown game when it runs.
  - **Browser part done** (2026-11-29): `@gs2d/workspace`'s `gameSession.ts` (the active game, `?game=` modes: linked, detached, inactive, unknown; `activateGame`, `closeGame`, `withGame`) and `gameBadge.ts` (the toolbar badge with **Join**, **Switch back**, **Work for**). `ProjectSession`'s `game` scopes recovery (`<tool>:game:<id>`), recent files and library tags; detached keys untouched. Tools write into a game (export on save, **Send to game**, export notes, Save as's folder) only from a linked tab; **Send to game** is named after the game and offered only there; Send to between tools keeps `?game=`; a tab leaving on purpose keeps its work without the "leave page?" prompt. The hub's links, Continue, library and recent files carry the game; **Close game** and **Games opened before**. Unit tests for modes and per-game state; an end-to-end test for detached and game work kept apart, **Join**, closing from the hub reaching an open tab, and **Switch back**; the earlier game tests now open their tools for the game. Left for the desktop: a window per game and `.gs2d/`.
  - **Desktop part done** (2026-12-26): a studio window per game, several at once, each with its tools and dev server; closing the window closes them and keeps their unsaved work. On the desktop a window's address alone names its game (`currentGame`), so no tab is "inactive" there. Unsaved work of a game opened as a folder is kept in its `.gs2d/recovery/` (`studioStorage.ts`), and `.gs2d/session.json` (`session.rs`) lists the open tools with their work, which open again with the game. `.gs2d/` has a `.gitignore` of its own and is made when a tool first opens for the game. Files sent between tools stay in their game. Browser and detached work are unchanged.
    - **Window sizes and places** are kept by the app, for each tool and game, not in `session.json`: they belong to the computer's screens.
    - **Recent files and library projects** stay in the app's storage, tagged with the game. A game copied to another computer brings its unsaved work, but not the images that Levels and Packer keep in the app's storage.
    - **Tested on Windows only.**
- **13.4 Runtime adapter protocol v1** ✅ (2026-12-26): a handshake with the game's capabilities, "asset changed, reload it", and "load this level" (an LDtk project's file and level name). Every capability is optional, so a minimal adapter is a few lines.
  - **How:** the game's page calls `connectStudio` (`packages/contracts/src/studioLink.ts`); its messages go over Vite's hot-reload connection to the `gs2dStudioLink` plugin in the game's dev server, and from there to the studio (server-sent events and POST at `/__gs2d/link`). No extra port, and only pages on this computer are answered. It replaces the `gs2dOpenFiles` plugin of 12b.
  - **The hub** (`project/gameLink.ts`): **Running game** says which level is played; **Play** beside each LDtk project starts one of its levels, and shows the game's reasons when it can't; changed files in the asset folders are passed on to a game that asks for them.
  - **The pilot's part** is in its repository (`src/game/studio.ts`); its assets reload through Vite, so it only plays levels.
  - **Left out for now:** listing and selecting entities, and `postMessage` for the preview pane (13.6).
- **13.5 Reference adapters** ✅ (2026-12-26): plain canvas, PixiJS and Phaser, each a small package with an example game.
  - **Packages:** `@gs2d/adapter-canvas`, `@gs2d/adapter-pixi` (PixiJS 8) and `@gs2d/adapter-phaser` (Phaser 4) turn a sheet and its animations into what each draws with, and take saved files while the game runs (`replace`). What they share (clips with their timing, the sheet as TexturePacker's JSON) is in `packages/contracts/src/engine.ts`.
  - **Examples:** `examples/canvas`, `pixi` and `phaser` are the same small game, with their own drawings, pack, levels and `gs2d.json`. End-to-end tests compare what each engine shows with the drawings, pixel by pixel, start a level through the studio's link, and save a drawing and a level while the game runs.
  - **Found on the way:** Phaser 4.3 draws sprites stored turned wrongly with WebGL, so its adapter lays them out upright first.
  - **The pilot** keeps its own canvas code; games import `@gs2d/contracts` last (decided earlier), and the adapters come in that package.
- **13.6 Preview pane:** the game running inside the studio, reloading assets and levels as they are saved. Reloading itself comes from the game's dev server (12b.3, 12b.5); the pane adds seeing it next to the hub, picking a level, and working with the game's state kept.
  - **Done** ✅ (2026-12-26): **Show the game here** opens the game's `devServer` in a frame beside the hub (`apps/studio/src/preview.ts`), once the server answers. The pane has a list of the levels in the game's LDtk projects (choosing one plays it through 13.4's link), **Reload**, **Close**, and an edge to drag. The frame stands outside the Game section, so the hub drawing itself anew doesn't restart the game.
  - **Kept apart:** the frame is sandboxed, so the game can't lead the studio's window elsewhere, and the core refuses its page the studio's commands (a desktop test asks for a file from inside the frame).
  - **On macOS and Linux** the system also asks about a frame's address, and the core lets the game's through (`preview_game`); tried around a release with an example game (15.4).
- **13.7 The workbench** ✅ (2026-12-27; the owner chose it from mock-ups of three layouts): an open game fills the hub's window, its files on the left, the running game in the middle, the chosen file on the right, with **Changes**, **Problems** and **Dev server** under the game. The start page only opens games and single files; saved projects and settings are pages of their own.
  - **Pictures:** drawings, their clips (playing), an LDtk project's first level and a pack's sheet, read from the game's files.
  - **The game's server:** started, shown and stopped in one place; one started elsewhere is noticed and shown.
  - **Left out:** a button that opens the game in a browser (the owner's call), and the pane's movable edge, since the game has the whole middle.
- **13.8 Default programs** ✅ (2026-12-27, the owner's idea): the settings choose what drawings open in from the hub: the system's program, another installed one, one the user picks, or Pixel. A note warns when it isn't the system's. The system's own choice stays, and levels and packs keep their one program.
  - **One Open button** (the owner's call): it names and opens the default program. Its arrow lists the others for one time, after a warning; the default, listed but disabled, changes in the settings only.
  - **Not checked:** macOS and Linux, where the system isn't asked for a list: its own choice opens, or a picked program.

### Phase 14: Sound tools ✅ (2026-12-28, planned 2026-12-27)

A tool of the studio, **Sound** (`apps/sound`), in TypeScript like the others, with Rust behind it where the system or the speed asks for it. It takes over the working code of Sound DSP Studio (its web version); that project's Flutter app isn't needed, since the studio is a Tauri app.

- **Files** (the owner's call): `.gs2dsound` is the work file. A game gets an export: `.sound.json` (notes the game's own `SoundEngine` plays) or an audio file (`.wav` first, others as they come). Its `gs2d.json` says which it reads.
- **14.1 Sound editor ✅ (2026-12-27):** `apps/sound`: the game's sounds in a list, notes on a timeline (move, lengthen, bend, level), tracks with mute and solo, waves (also drawn by hand), noise, repeating notes and siren loops, everything undoable and reachable from the keyboard.
  - **Sound:** a sound is turned into samples once (`OfflineAudioContext`, wired like the pilot game's engine), and those are played and written as WAV, so what is heard is what is exported.
  - **Files:** `.gs2dsound` work files; `.sound.json` and `.wav` exports, by hand, with **Send to game**, and on save. `contracts.sound.formats` in `gs2d.json` lists what a game reads; the game check looks for those files. The pilot's own files come back byte for byte when they are opened and exported unchanged.
  - **In the running game:** the pilot plays a sound again when its file is saved (dev builds, its `9393636`). Tried through the desktop app on a copy of the game: a change saved in Sound was heard once, at its new pitch, without a reload.
- **14.2 Audio files as sounds ✅ (2026-12-27):** a recording (WAV, OGG, MP3…) opens as a sound: trimmed, cut into several, or turned into notes.
  - **Cutting:** the recording is never changed; the work file (version 2; files with notes stay at 1) keeps it whole with its cuts, each of which becomes a file of its own in the game. Sounds are found by the silence between them.
  - **Into notes:** Sound DSP Studio's analysis, taken over unchanged (checked on its 17 sample recordings: the same notes), in a worker. What the game's engine can't play is left out.
  - **Formats:** `.ogg` (Opus, compressed by the browser's `AudioEncoder`, put into OGG pages here); where the system can't, a game gets the next format it reads. An uncut recording is passed on byte for byte in its own format, `.mp3` too. MP3 is written by LAME 3.100 (the owner's word), as WebAssembly (`wasm-media-encoders`), in a file of its own with its licence beside it (LGPL); the frame that states the exact length is added here.
  - Taking overlapping sounds apart was left for later here; it came with 14.6.
- **14.3 Clean-up ✅ (2026-12-27):** for recordings, kept in the work file as settings, so the recording never changes and everything can be taken back.
  - **Noise:** a spectral gate that learns the noise from the quietest part, or from one the user chooses, in the worker (ten minutes take about 9 s). It learns by itself only from a part at least 18 dB below the rest: in two of the 17 sample recordings a smaller gap was the end of a sound.
  - **Loudness:** evened out to −18 LUFS (measured as in ITU-R BS.1770) or raised to 1 dB below the limit; each cut on its own.
  - **Trim silence** for every cut, and fades in and out for each.
- **14.4 Recording ✅ (2026-12-27):** **Record…** in Sound; what is heard opens as a recording, its sounds found. Up to four minutes.
  - **Microphone:** through the web view, unfiltered (no echo or noise removal, no automatic level).
  - **The computer's own sound:** `recorder.rs` in the desktop app, on Windows (WASAPI loopback, through `cpal`). Windows sends nothing while nothing plays, so pauses are filled with silence. Tried on a real output with a tone too quiet to hear. The desktop tests get a made-up tone and never the user's sound.
  - **In a browser** (2026-12-28): the computer's sound by sharing a tab or the screen, as Sound DSP Studio's web version did. It was left out at first without being said.
  - **macOS and Linux:** the microphone may work but wasn't tried (macOS asks with the text in `Info.plist`; Linux depends on WebKitGTK). Their own sound isn't offered: `cpal` can record it from macOS 14.6 on, with the user's permission; on Linux it needs PulseAudio or PipeWire.
- **14.5 Finishing ✅ (2026-12-28):**
  - **Sound sets**, as skins are for art: a game names a folder for them (`assets.sound.sets`), and a set holds only the sounds it replaces. Sound shows each set with what it lacks, and makes a version of a sound for it. The pilot can take it up when it wants one: its `gs2d.json` names no sets yet, and its engine would load them.
  - **Sound tools for agents** in the MCP server: notes are read, drawn as a picture, made and changed in `.gs2dsound` and `.sound.json` files, and sent to a game that reads notes. Audio files need the studio's web view, so an agent makes those in the open studio, where it also hears of the loudness, plays the sound to the user, and changes it as one step to undo. Recordings it can only read about: they are the user's.
- **14.6 Closer to the recording ✅ (2026-12-28):** what Sound DSP Studio had and Sound lacked, and better where it fell short (the owner's findings: notes didn't sound like the recording, and splitting broke sounds up). Measured, not guessed: `closeness.ts` compares two sounds as ears do.
  - **Notes that sound like it:** the melody alone came to 27–63% for eleven real effects (43% on average). `partials.ts` writes down every tone with its bends and swells, and noise in bands for the rest, then corrects it against the recording: 64–90% (78%) **closely**, 71–95% (87%) **as closely as they can**. Another hiss of the same kind gets 88%. A game whose engine lacks the optional features gets the melody.
  - **Finding sounds:** pieces that sound alike are one tune; the same sound again stays two.
  - **Taking apart:** what repeats is taken out first, by comparing each moment with the same one in the rounds around it; the rest is grouped by what starts, moves and sounds together. On mixes of known sounds it gives them back 56–90% alike; Sound DSP Studio's way 10–53%. The user has the last word on what belongs together.
  - **Also taken over:** pause while recording and playing, low and high cut, smoothing, moving a track's pitch, a track on its own, frame rates, the sound as text.
  - **And the rest of it:** opening several files at once (as a mix, 14.7), the chart of a recording's harmonics with the choice of the melody's wave, and the small recorder above all other windows (`shrink_window` in the desktop app, Document Picture-in-Picture in browsers).
- **14.7 The map and the mix ✅ (2026-12-28):** the owner listened: sounds still came out entangled. No guess knows which sounds of a game belong together, so the user now decides on a map of the recording.
  - **The map** (`SoundMapView.ts`, `picking.ts`): pieces of tone and noise over time and pitch, coloured by the sound they belong to; the studio's guess is only the start. Taking out a sound uses soft masks, and whatever nobody took is kept as "The rest": all lanes together give the recording back (to −150 dB).
  - **Backgrounds that change:** tried on the owner's recording of a whole game (24 s, with a video to check against) and on a game built from the pilot's sirens (five stages, frightened, eyes), where the right answer is known. The rhythm underneath is followed from moment to moment (`analysis/rounds.ts`), effects that repeat are lifted out to see whether a quieter siren goes on under them, and a siren that comes back is known again. The right siren is found 100% of the time alone, about 87% with dots now and then, 80% under dots all the time. **Not solved:** a siren whose rhythm equals that of the effects over it; one heard for a moment only between effects as loud as it is; one test mix of three tunes at once fell from 57 to 50. Long glides (an eaten enemy, a fruit) are sounds by themselves.
  - **The mix** (work file version 4): lanes with sounds that are moved, trimmed, faded, repeated and coloured, rendered by the browser; what was taken apart can be put together differently.
- **14.8 One sound engine ✅ (2026-12-28):** `packages/sound-engine` plays notes and audio files: load, play, pause, resume, stop, loop, channels, volume, rate. The Sound tool plays with it, and so can any game: `vp run build:engine` makes a package of one file without dependencies, which every release from 0.4.0 on holds. Notes are rendered 150 at a time: the 16,693 of that recording took minutes and gigabytes at once, and take 3 s now. Version 1.1.0 can `prepare` a sound at another speed, and plays the old sound until one loaded under its name is ready; 1.2.0 fits sounds made in a game's frames to the game's `frameRate`, also while they play, starts notes at once at any speed, and has a `clock`, for games to keep a sound in step with a scene; looping can change while a sound plays, and sounds can share waves by name. Recording and analysis stay in `apps/sound`. The pilot plays with it too, instead of an engine of its own (its `7511bc4`, with 1.1.0).
- **One program alone** ✅ (2026-12-28): on Windows, **Record…** lists the programs that play and records one of them without the others (process loopback, `programs_heard.rs`), so that sounds arrive already apart. A browser's processes count as one program, and a web view's as its app. A recording ends when its program does.
- **Splitting music with a trained model** ✅ (2026-12-28): **Split music…** on the map gives drums, bass, voice and the rest their own lanes, with HT-Demucs (MIT) run by ONNX Runtime in the app (`music.ts`, `stemsWorker.ts`). The model, 166 MB, is downloaded when the user says so, one exact file checked by its SHA-256, and kept in the studio's storage. The tests run a tiny model with the same shape through the same runtime. **Tried with the real model** (2026-12-28), in the built app: optimizing the model filled the 4 GB a page may have, so it is run as it is, in 0.9 GB. It takes about six times as long as the recording. On mixes with a known answer, a siren over the pilot's intro tune came out nearly whole and clean (97%, 15.6 dB); a siren under effects did not (57% of it in one part, with half of the effects). It is trained on songs; a published model for any kind of sound, in a form that runs here, wasn't found.

### Phase 15: MCP servers ✅ (2026-12-27; moved before Phase 14, whose tools join it)

- **15.1 The game's files** ✅ (2026-12-27): `apps/mcp`, built by `vp run build:mcp` into one file that Node.js runs; no window needed. Tools for the game (files, check, pack), LDtk levels (read, picture, edit), drawings (Aseprite, Piskel and PNG: read, picture, create, edit, save as) and opening a file on the user's screen in Aseprite, LDtk or Paint. The agent stays in the game's folder; `--tools`, `--read-only` and `--allow-scripts` (Aseprite's own scripts, off by default because they reach every file) say what it may do. An edited `.ldtk` keeps every byte that didn't change. Tried on a copy of Nombit: LDtk 1.5.3 opened and saved an edited project with a copied level and corrected only what it derives itself; Aseprite read an edited drawing; Piskel's own code loaded a saved `.piskel`. Manual: [Letting an AI agent work on your game](manual/01-getting-started/05-agents.md).
- **15.2 The running studio** ✅ (2026-12-27): the `studio_` tools of the same server work in the open desktop app: its windows and what they have open, a picture of a window with the running game, opening files and tools, starting the game and playing a level, drawing in Pixel (one step to undo, refused when the user drew meanwhile), and Packer's settings, images and sheets. Off until allowed in **Settings**. The app listens on `127.0.0.1` and wants a secret, new at each start, from its own data folder, so a web page can't get in (`agents.rs`). Pictures of windows work on all three systems.
- **15.3 Piskel for drawings** ✅ (2026-12-27): Piskel 0.14.0 (Apache 2.0) is built into the studio (`apps/piskel`), its pages unchanged in a frame, and is offered for drawings beside Aseprite and Pixel, also as the default. It opens and saves `.aseprite`. The studio keeps what Piskel can't hold (tags, frame times, hidden and locked layers, palette) and follows Piskel's frames, also through undo; a drawing that was only drawn on and undone saves the same. Agents reach it like Pixel. Its own `.piskel` files are work files too: they open in Piskel or Pixel, show their picture, pack like other drawings, and saving refuses what they can't hold (tags, a time per frame, hidden layers); the reader is `@gs2d/atlas`'s `piskel.ts`. Manual: [Drawing in Piskel](manual/02-pixel/09-piskel.md).
- **15.4 macOS and Linux** ✅ (2026-12-27, both passed): the **Desktop installers** workflow tests, builds and tries the studio on GitHub's own computers of both systems: the installed app starts, draws in Pixel and Piskel, saves a file, opens one through the system, and plays a level of an example game in the game's window; pictures of its windows are kept with the run (`scripts/try-desktop.ts`, through the agents' door of 15.2). The **Release** workflow starts it beside the Windows build; nothing runs on a merge. Not covered there: Intel Macs, updating, and picking default programs.
- **15.5 The old Levels editor removed** ✅ (2026-12-27, the owner's word): `apps/levels`, its tests, its manual chapter (now one page on LDtk), its two preset scripts, Pixel's **Send to Levels** and the `.gs2dlevel` file association. It couldn't open `.ldtk`, and nothing used it since Phase 12b. The level contract stays, version 1 too, and a `gs2d.json` that names `levels` as a tool stays valid. Work saved in the old editor isn't deleted from the studio's storage; version 0.1.4 opens it.
- **Sound** joined these tools with 14.5 (2026-12-28).

### Later

- **Animation sandbox and inspector** ✅ (2026-12-28): the **Inspector** tab under the running game, through optional abilities of the link (`inspect`, `clip`, `value`, `clock`): what is in the game with its values, any clip played on any of it by the game itself, values set, and the game paused, stepped and slowed. The adapters for PixiJS and Phaser take the game's time with `advance`. Not done, unlike Godot's: a timeline that writes animations; times and frames are edited in the drawings.
- More engines' adapters as games need them; mobile once the touch pass (item 39) is wanted.
- **Level rules a game declares** ✅ (2026-12-28: `requires.level.size`, `rules` and `start`, see [Rules for levels](contracts.md#rules-for-levels-2026-12-28); the stamps became what a new level starts with, since LDtk has none; noted 2026-11-29, from the game's movable enemy house, as): checks a game lists in `gs2d.json`'s `requires.level` for Levels to check while editing (for example "exactly two `gate` cells side by side", "this entity on cells of that value"), and stamps (a ready-made enemy house to place). Until then the game checks its rules itself and refuses a level with every reason.
- **Resolution variants for games, TexturePacker-style** ✅ (2026-12-28; the game lists `scales` in its `gs2d.json`, Pixel and Packer write every one, `game:check` looks for them, and the examples pick theirs by the screen; noted 2026-11-29 as): Packer's export to a game writing every scale of the pack (`name.sheet.json`, `name@2x.sheet.json`…, each with its `scale`, as TexturePacker's scaling variants and `meta.scale`), and the game choosing the variant for the screen's pixel density and drawing every variant at the same size, as PixiJS (a texture's resolution from `@2x` and `meta.scale`) and Phaser do. The game's loader and its sprite, animation and rendering code take the variants; the studio never decides how big a game draws its sprites (a per-game art scale in `gs2d.json` was dropped). Without `scales`, export to a game writes 1× sheets only.

---

## 4. Decisions log

1. **Order after Phase 0:** Phase 1 (pixel parity) came first. Done.
2. **Pilot tile size:** 8 px, the arcade original, set in the Arcade maze preset (once the Pac-Man preset) and editable per project.
3. **Project file format:** human-readable JSON with RLE layer data, in branded work files: `.gs2dsprite`, `.gs2dlevel` (or a ZIP with its images) and `.gs2dpack`, with vendor MIME types (since 8.4 and 11.1; the older `.f2dsprite`, `.f2dlevel`, `.f2dpack`, `.f2d.json` and `.f2dlevel.json` still open).
4. **Game Studio 2D** (2026-11-25): the project becomes a studio of tools for 2D games, connected to games through an adapter (a manifest plus a runtime module), not an engine. Names in item 48.
5. **Startup** (2026-11-25): a hub as the entry point for every tool; apps opened directly never show a start panel (item 45).
6. **Desktop stack** (2026-11-25): Tauri with a Rust core, the existing web tools as its windows, over Flutter (a rewrite, weak desktop web views) and Electron (bigger, Node backend).
7. **Pilot game** (2026-11-25): the Pac-Man game; asset contracts grow from it, with its `SoundAsset` contract as the model.
8. **Order after Phase 10** (2026-11-25): hub and naming (11), studio projects (12), desktop and live preview (13), sound tools (14), MCP (15).
9. **Asset contracts** (2026-11-28, Phase 12): plain versioned JSON a game reads without the studio; sheets and animations are two files; the sound contract is Sound DSP Studio's `SoundAsset`, with optional features a game lists in `gs2d.json`.
10. **Clips from frame names** (2026-11-28): as in the engines, the art tools deliver named frames (`clip/0`…) and the game defines its clips' timing and looping; animation files are optional.
11. **Games' folders** (2026-11-29): a game reads the studio's files from folders it imports (`assets/` at its root), not `public/`; `gs2d.json` places them.
12. **No art scale** (2026-11-29): the studio never decides how big a game draws its sprites; sprites are drawn at the game's size, and export to a game writes 1× sheets. TexturePacker-style resolution variants may come later (see Later).
13. **Contracts package last** (2026-11-29): games copy the contracts until they settle, then import `@gs2d/contracts`. Done 2026-12-28: `vp run build:contracts` makes the package, with the studio link's Vite plugin, the JSON schemas and the canvas, PixiJS and Phaser adapters in it, and each release holds it. Tried in a game outside this repository, which type-checks and builds with it. **Left:** Nombit still has its copies; the package holds everything they do.
14. **Game sessions** (2026-11-29, 13.3): opening a game puts the studio in a session whose tools all work for that game. Browser and PWA: one active game, tabs linked by `?game=<id>` (only the id; the rest in browser storage). Desktop: a window per game, its session in a git-ignored `.gs2d/` folder. Session state (recovery, recent files) is per game; detached mode, decided by a tab's address, keeps its state and keys unchanged.
15. **Standard formats for levels and drawings** (2026-12-25, the owner's call): LDtk's `.ldtk` is the format of level data and Aseprite's `.aseprite` the format of drawings, in place of the studio's own (`.gs2dlevel` and the `level` contract; `.gs2dsprite`). Games read `.ldtk` directly; drawings reach a game as packed sheets (`.aseprite` → Packer → sheet), with Aseprite's tags as the clip names. `gs2d.json`, the sheet and sound contracts, the hub and game sessions stay. Planned as Phase 12b, before the rest of Phase 13; until it is built, the current formats keep working. Tauri isn't brought forward for it: opening the files in one click works through the game's dev server.
16. **A desktop app only** (2026-12-26, the owner's call): the studio is the Tauri app. The installable web app (PWA) and what only a browser needed are gone: web manifests and service workers, one active game shared by every tab (**Join**, **Switch back**), opening files through the game's dev server, and the import of the storage from before Game Studio 2D. The pages are still web pages, and run in Chromium for development and the end-to-end tests. Older entries here describe the browser version as it was. Work kept in a browser isn't carried into the app; save it to files to move it. The old work-file formats still open.
17. **Repository renamed** (2026-12-26): `foundry2d` is now `game-studio-2d` on GitHub. The app's icon is Packer's packed rectangles on a transparent background (`apps/desktop/icon.svg`). Since 2026-12-27 they are raised blocks with dark outlines, one on top of the others; the hub shows the same drawing. Since 2026-12-29 green runs under yellow as one long block, after the owner's sketch, and a logo made of the same blocks (`docs/images/logo.svg`) opens the README and the manual.
18. **The pilot game is Nombit** (2026-12-27, the owner's call): its player is Nibble, its enemies are VEX, LOOM, DRIFT and MOPE, and the Arcade maze preset follows. Older entries here keep the names of their time. A game keeps its id in the studio when it is renamed.
19. **The hub is a workbench** (2026-12-27, the owner's call): an open game's window shows its files, the running game and the chosen file together (13.7), in place of one long page.
20. **Sound files** (2026-12-27, the owner's call): `.gs2dsound` is the work file; `.sound.json` and audio files are exports, and a game chooses. TypeScript with Rust behind it, no Flutter.
