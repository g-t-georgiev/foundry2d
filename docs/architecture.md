# Architecture

Game Studio 2D is a Bun monorepo: five apps (the studio's hub, Pixel, Levels, Packer and the manual) on eight shared packages. This page explains how they fit together. The [API reference](api/) (`vp run docs`) lists every export; the [roadmap](ROADMAP.md) records why things are the way they are.

## Packages and their boundaries

```
   apps/studio (the hub)   apps/pixel   apps/levels   apps/packer   apps/piskel   apps/docs
                     │                    │                     │
        ┌────────────┼────────────────────┼─────────────────────┤
        ▼            ▼                    ▼                     ▼
   @gs2d/ui   @gs2d/workspace   @gs2d/store   @gs2d/atlas
   (components)    (canvas, input, files,  (UI state)        (packing)
                    games, Send to)
                     │                                          │
                     ▼                                          ▼
               @gs2d/render                          @gs2d/formats ──▶ @gs2d/contracts
               (render passes)                            (engine data)    (asset contracts,
                     │                                                       gs2d.json; no DOM)
                     ▼
               @gs2d/core
               (documents, tools, history, storage; no DOM)
```

| Package     | Holds                                                                                                                                    | Must not                                      |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `core`      | Grid documents and layers, tools, commands and history, selection, camera maths, storage, ZIP, sprite files                              | touch the DOM (it runs in tests and workers)  |
| `render`    | `Renderer` and its passes: checkerboard, layer stack, grid lines, bounds, cursor, rulers                                                 | know about apps or input                      |
| `workspace` | `Workspace` (canvas, camera, render loop, resizing), `InputController`, `Keymap`, scenes, `ProjectSession`, `ProjectFiles`               | import UI components                          |
| `ui`        | Web components (`<layers-panel>`, `<project-browser>`, `<split-button>`, the colour picker), the theme CSS, DOM helpers                  | depend on the workspace                       |
| `store`     | A small store: actions validated with Ajv, state updated with Immer                                                                      | hold model data                               |
| `atlas`     | Rectangle packing (MaxRects, shelves, grids, strips), sheet building, PNG encoding, unpacking                                            | touch the DOM                                 |
| `formats`   | One writer per spritesheet data format, and readers for the common ones                                                                  | know how sheets are packed                    |
| `contracts` | The asset contracts a game reads (sprite sheet, animation, level, sound), `gs2d.json`, their validators and JSON schemas, the game check | touch the DOM or know about the tools         |
| `adapter-*` | A game engine's view of the contracts: `adapter-canvas`, `adapter-pixi`, `adapter-phaser` (for games, not used by the studio)            | import anything of the studio but `contracts` |

The apps are the only place where these meet. They translate panel events into commands, and model events into panel updates (the "mediator" pattern), so components and engine never know about each other.

## Documents, layers and cells

Everything that is painted is a `GridDocument`: a width and height in cells and an ordered list of `GridLayer`s. A layer stores its cells in one typed array:

- **Pixel:** `Uint32Array`, one RGBA colour per cell (bytes in R, G, B, A order; the apps check at startup that the machine is little-endian, which every browser platform is).
- **Levels:** `Int32Array`, an IntGrid value per cell, or for Tiles layers `tileId + 1` with flip flags in bits 29 and 30 (0 is empty).

Layers have a name, visibility, opacity, a lock, and a `scale`: their cell size in document cells, so a level layer can use a coarser grid than the level (LDtk's per-layer grids). Documents emit events (`cells:changed` with the changed rectangle, `layers:changed`, `resized`) that the renderers and panels listen to.

App models build on documents:

- **Pixel:** a `Sprite` is a list of frames, each one `GridDocument` with the same layer structure, plus an FPS and a palette.
- **Levels:** a `LevelProject` has definitions (layers, tilesets, entity types, enums, level fields) and levels. Each level owns a `GridDocument<Int32Array>` with one layer per layer definition, plus its entities.
- **Packer:** a `PackProject` is a sorted list of sprites (name, original file, pivot) and the packing settings. It holds no cells; the sheets are rebuilt from it.

## Commands and history

Every change to a model is an `ICommand` with `execute()` and `undo()`, run through a `HistoryManager`:

- Painting tools produce one `DrawCommand` per stroke (the cells before and after, inside the changed rectangle).
- Layer and document edits have their own commands (`AddLayerCommand`, `ResizeCommand`…); `CompositeCommand` joins several into one undo step, for example a layer edit applied to every frame of a sprite.
- Levels records definition edits as before/after snapshots restored in place (`DefinitionEditCommand`), so even "delete this layer type" is one Ctrl+Z.
- The history has a size limit, reports `canUndo`/`canRedo` and labels to listeners, and can merge repeats (dragging a colour picker is one step).

The rule for both stores: **the store holds UI state only** (tool, colour, toggles, the active view), never model data. Model data changes only through commands, so undo, saving and the screen always agree.

## Tools

A tool implements `ITool`: pointer down, move and up in grid coordinates, with a `ToolContext` that gives it the document, the active layer, the colour or value, and the modifier keys. `ToolManager` is an open registry: core brings pen, eraser, bucket, eyedropper, shapes, stamp, select, lasso and magic wand, and apps register their own. Tools refuse to draw on hidden or locked layers, and `GridDocument.getPolicy()` gives the UI the same answer, so buttons and the cursor show it too.

## Rendering

`Renderer` draws a frame as a list of `RenderPass`es. A pass declares its space: **world** passes draw in world units with the camera transform applied, **screen** passes draw in CSS pixels (rulers, outlines, labels). Passes are cheap to add and to switch off.

The expensive part, the layers, is cached: `LayerBitmapCache` keeps an `OffscreenCanvas` per layer, redrawn only in the rectangles that changed. Tiles layers draw their tiles from the tileset image, and fall back to a one-pixel-per-cell overview when cells get smaller than a few screen pixels, so whole worlds stay smooth.

## Workspace and scenes

`Workspace` owns a canvas: its camera (pan, zoom, fit, animated transitions), the render loop (frames are drawn only when something asked for one), resizing, the rulers and the input. What it shows comes from a **scene**, an object that answers a few questions (`WorkspaceScene`):

- What are the content bounds (for fit and pan limits)?
- Which passes draw it?
- What happens on pointer down, move, up and double-click?
- Which cursor fits?

Pixel has one `GridDocumentScene`. Levels swaps between a world scene (levels as rectangles you drag) and a level scene (the layers you paint) in the same workspace. Packer's scene shows the packed sheets side by side. Camera, input and rulers are written once for all of them.

`InputController` turns pointer events into scene calls and handles navigation itself (middle-drag or Space+drag pans, the wheel zooms at the pointer). `Keymap` maps key combos to handlers; each binding carries a label and group, and the manual's shortcut tables are generated from them.

## Files and storage

Storage (`core/storage`) is one interface with five parts, backed by IndexedDB (database `gs2d`) or by memory when IndexedDB is unavailable:

- `projects`: the library ("In the studio" on the start screen), with thumbnails and, for copies of files, the file they belong to;
- `assets`: binary files (tileset and sprite images) stored once by their SHA-256, shared by every app;
- `recentFiles`: File System Access handles of recently used files;
- `recovery`: one crash-recovery snapshot per app (and files one tool sends another, see below);
- `games`: the games' `gs2d.json` and, for a game opened as a folder, the folder's handle.

`ProjectSession` (workspace) is where the open project lives: the library entry, the bound file, the unsaved flag. Ctrl+S writes the library copy and the file; unsaved work is snapshotted a moment after each edit and restored on reload. `ProjectFiles` builds the shared file workflow on top (new from a template, open, save as, the start screen). Library and recovery copies keep images in the asset store; files on disk always carry their images.

## Work files and exports

Each app has a **work file** that keeps everything needed to continue (`.gs2dlevel`, `.gs2dpack`, and for Pixel `.aseprite` or its older `.gs2dsprite`): the document, plus an `editor` block with the view state (camera, tool, open level…; not in an `.aseprite`). Pixel reads drawings with `readAsepriteLayers`, which also names what it can't give; such a file is adopted with `copyOnly`, and `ProjectSession` then never writes it, putting its content back if the user picks it in the save dialog. Exports are the product for games and contain only game data. See [File formats](manual/05-file-formats/01-work-files.md).

## Games

A game connects to the studio through **asset contracts** (`@gs2d/contracts`; see [Asset contracts](contracts.md)) and a **`gs2d.json`** at its root that says which contracts it reads, where each kind is written and under which name, which tools may write it, and what it requires. The rest lives in `@gs2d/workspace`:

- **Game sessions** (`project/games.ts`, `project/gameSession.ts`, `project/gameBadge.ts`): the hub opens a `gs2d.json` or a game's folder and keeps it in the `games` store. A game is known by its place on disk, then by its name: one that is renamed keeps its id, which comes from its first name, so nothing kept under it moves. A window works for the game its address names (`?game=<id>`, `currentGame`) and writes into that one only, so several games can be open at once; without `?game=` it is detached. `ProjectSession`'s `game` keeps that window's recovery (`<tool>:game:<id>`), recent files and library entries for the game, while detached windows keep `<tool>:session`. The badge in each tool's toolbar names the game; windows hear about changes over a `BroadcastChannel`.
- **Game folders** (`project/gameFolder.ts`): with a folder, a work file saved inside it **exports on save**, writing the game-ready files where the manifest says (each tool's `gameFiles`); **Send to game** writes them now, wherever the work file is; **Save as** starts in the game's work-file folder.
- **Send to** (`project/handoff.ts`): a tool hands files to another one through the shared storage; an open tab of the target takes them at once over a `BroadcastChannel`, otherwise the sender opens the target with `?handoff`, which takes them when it starts.
- **The game's window** (`apps/studio/src`): `game.ts` holds the open game and fills the workbench: `files.ts` lists its work files and shows the chosen one, `pictures.ts` draws them (an Aseprite drawing's frames and clips, an LDtk project's first level, the sheet a pack wrote), `reports.ts` has the tabs under the game. `main.ts` has the start page, the saved projects and the settings.
- **The running game's place** (`apps/studio/src/preview.ts`): the game's dev server in a sandboxed frame in the middle of the workbench, outside the part that is drawn anew, so the game keeps its state. The desktop core answers commands from the studio's own pages only, never from the frame.
- **MCP server** (`apps/mcp`, `vp run build:mcp`): a game's files as tools for AI agents, over standard input and output, built into one file. It opens no window and uses the DOM-free packages: `contracts` for LDtk, `formats` for Aseprite, `atlas` for PNG, and Packer's headless part. Paths stay inside the game's folder; edits to an `.ldtk` replace only the changed values in its text (`jsonText.ts`). Its `studio_` tools reach the open desktop app: `agents.rs` listens on this computer while the settings allow it, checks a secret, and has the window's page answer (`answerAgents` in `@gs2d/workspace`, with the actions in each app's `agent.ts`).
- **Game check** (`checkGame`, `vp run game:check -- <folder>`): a whole game against its `gs2d.json`, reading only.
- **The running game** (`contracts/studioLink.ts`, `vite/studioLink.ts`, `project/gameLink.ts`): the game's page calls `connectStudio(import.meta.hot, …)` with what it can do (play a level, read assets again). Its messages go over Vite's own hot-reload connection to the `gs2dStudioLink` plugin in the game's dev server, which passes them on to the studio: server-sent events one way, POST requests the other, at `/__gs2d/link`. Only pages on this computer are answered (`allowsOrigin`). The hub shows the level being played, plays one on request and reports changed files; hot reload does the reloading in a game that uses it.
- **Engine adapters** (`packages/adapter-*`, `contracts/engine.ts`): a sheet and its animations on a plain canvas, in PixiJS or in Phaser. `clipsOfSheet` gives every clip with its timing, `engineSheet` the sheet as TexturePacker's JSON, which both engines read. Each adapter's `replace` takes a new version of the files and lets the sprites on the screen go on. The [example games](../examples/README.md) use them.

## Packing in Packer

Packing runs in a module worker (`apps/packer/src/pack/`): the page sends each decoded image once, the worker trims, stores identical sprites once, packs, extrudes and draws the sheets, and hands them back without copying. Export (scaling, premultiplying, PNG and WebP encoding, ZIP) runs there too. Where a worker can't start, the same code runs on the page.

**Without a window** (`src/headless.ts`): the same packing without DOM, for the command line (`vp run game:pack`) and a game's dev server (`node/plugin.ts`, written into the game as one file by `vp run game:plugin`). `node/packGame.ts` reads and writes the files. It reads Aseprite drawings with `readAseprite` (`@gs2d/formats`), as Packer does, and PNG images with its own decoder (`@gs2d/atlas`), since Node has none.

## One site

The apps are served as one site (`packages/workspace/vite/site.ts`): the studio at `/`, the tools at `/pixel/`, `/levels/`, `/packer/` and `/piskel/`, the manual at `/docs/`. The desktop app serves this site to its windows; a browser runs it only for development and the end-to-end tests. Being on one origin is what lets the pages share storage, so the studio can list every tool's work. In development the studio's server forwards each path to the app's own Vite server (hot reload included); a build (`vp run build:site`) puts every app in its folder with relative URLs, so the site works from any address. Links between the apps and to the manual are relative for the same reason.

## Desktop app

`apps/desktop` is a Tauri shell (Rust) around the same built site; the tools have no code of their own for it.

- **Windows** (`src-tauri/src/windows.rs`): a page that navigates to another tool, or opens a new tab, is stopped, and that tool's window opens or comes to the front. A window stands for a tool and a game (`target.rs`, from the address's `?game=`): crash recovery is kept per tool and game, so two such windows would overwrite each other's. Addresses outside the studio open in the browser.
- **Game sessions** (`session.rs`): the hub with `?game=` is a game's studio window. It tells the core its folder (`gameWindows.opened`), which opens the tools listed in `.gs2d/session.json`; tools report what they have open (`ProjectSession`), and the list is written again at each change until the window closes, which closes its tools.
- **Unsaved work of a game** (`project/studioStorage.ts`): `openStudioStorage()` puts the snapshots of games opened as folders in `.gs2d/recovery/<tool>.json`. Detached work, and work whose folder can't be written, stays in IndexedDB, which is read first. Unused images aren't removed while a game's folder can't be read, since its work may need them.
- **Closing** waits for `window.gs2dKeepWork` (`ProjectSession`), which writes the recovery snapshot, for at most five seconds.
- **Files** (`src-tauri/src/files.rs`, `access.rs`; the pages' side is `project/native.ts` in `@gs2d/workspace`): `installNative()` replaces the browser's pickers with the app's, which give handles of the same shape, so the tools don't know the difference. Stored handles keep only their fields, and `setHandleReviver` (`@gs2d/core`) gives them their functions back. Every command checks its path against what the user picked (`granted.json` in the app's data folder), with links resolved.
- **Watching** (`watch.rs`): a page asks for a folder and gets `gs2d:changed` events. Only the hub uses it; Packer's live folders still look every so often, but read only the files whose date or size changed.
- **Other programs** (`programs.rs`): the system says what opens a drawing and what else could. A page only names a program from that list or one the user picked in the dialog (kept with the granted files); the core starts no other. The choice itself is the hub's (`apps/studio/src/programs.ts`), in its browser storage.
- **Dev server** (`server.rs`): the command comes from the game's `package.json`, never from a page, and the user agrees to it once. On Windows it runs in a job object, so it ends with the studio even after a crash.
- **Launching** (`launch.rs`): files the app is started with go to a page nobody sees (`apps/studio/open.html`, `openLaunchedFiles` in `native.ts`), which finds each one's tool and game (`project/tools.ts`: kept as that tool's recent file, then opened with `?recent=`). Only the tools' windows open, and the page's window closes; the start window opens for a file no tool takes, or when the page doesn't answer.
- **Storage** belongs to the app's address (`tauri.localhost` on Windows) and identifier (`io.github.g-t-georgiev.gs2d`): changing either leaves people's saved work behind.

## Tests

- **Unit tests** (Vitest, `vp run -r test`) next to each package and app, in Node.
- **End-to-end tests** (Playwright, `vp run test:e2e`) drive every app in Chromium with real mouse and keyboard input, check downloads byte by byte, and cover crash recovery and files on disk.
- **Desktop tests** (`vp run test:desktop`, Windows): the built desktop app, driven over WebView2's debugging port: a window per tool, Send to between windows, unsaved work kept when they close, two games at once, a game's tools opened again, a game's folder, the dev server and files from the system. Debug builds answer the system's dialogs with the path in the file `GS2D_TEST_PICK` names.
