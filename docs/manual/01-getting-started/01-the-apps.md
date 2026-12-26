# The three tools

Game Studio 2D is a start page and three tools for 2D games that share one engine and one look. It works on standard files: drawings are [Aseprite](https://www.aseprite.org)'s `.aseprite` and levels are [LDtk](https://ldtk.io)'s `.ldtk`, so both programs open the same files. Each tool opens in its own browser tab (or in the studio's window, once installed).

| Tool       | Use it to…                                                                                    | Work file    |
| ---------- | --------------------------------------------------------------------------------------------- | ------------ |
| **Pixel**  | draw sprites and animations pixel by pixel, and export images, GIFs and spritesheets.         | `.aseprite`  |
| **Levels** | build levels on grids: collision and other values, tiles, and placed objects with properties. | `.gs2dlevel` |
| **Packer** | pack many images into spritesheets with data for a game engine.                               | `.gs2dpack`  |

**Levels** is no longer developed: new levels are made in LDtk (see [Levels in LDtk](04-game-manifest.md#levels-in-ldtk)). It still opens and saves its projects, but the start page no longer offers new ones.

## The studio

The tools are parts of one site: the studio's start page at the root, and the tools at `pixel/`, `levels/` and `packer/` next to it, with the manual at `docs/`. They share what the browser keeps for them, so the start page shows the work of every tool (see [Projects, saving and files](02-projects-and-files.md)).

![The studio's start page](../../images/studio.png)

## How they work together

- A sprite from **Pixel** can become a **tileset** in Levels (Project settings → Tilesets → Import…), and it can be re-imported after you change it. See [A sprite as a tileset](../03-levels/09-workflow-tileset.md).
- **Packer** reads Pixel sprites frame by frame, so a character drawn there joins the rest of a game's art on one sheet.
- Pixel has its own spritesheet export for a single sprite; Packer is for a whole folder of images.
- **Send to** (in Pixel, next to **Export…**) hands the open sprite to Packer or to Levels as a tileset without saving a file (see [Send to](02-projects-and-files.md#send-to)).
- With your game's folder open on the start page, every tool writes its files into the game (see [Your game's gs2d.json](04-game-manifest.md)).

## What you need

- A current **Chrome, Edge, Firefox or Safari**. Everything works in all of them, with two extras in Chrome and Edge: saving back to the file you opened (instead of downloading a copy), and Packer's live folders.
- Nothing to install, and no account. Your work stays on your computer: in the browser's storage and in the files you save.

## Installing the studio

In Chrome and Edge, install the studio from its start page (the install icon in the address bar, or the browser menu → Install). The installed studio:

- opens in its own window, with every tool in it, and works offline (its first start gets every tool ready);
- opens work files when you double-click them on the desktop or in your file manager (`.aseprite`, `.gs2dsprite`, `.gs2dlevel`, `.gs2dpack`, and the older `.f2d*` ones), each in its tool;
- tells you when a new version is ready, and switches only when you choose **Reload**.

Each tool can still be installed on its own, but only the studio opens files from the desktop.

## The desktop app

The studio is also a program of its own, without a browser around it. It has no download yet: it is built from the source (see [Contributing](../../CONTRIBUTING.md)). It has the same tools, with these differences:

- **Windows:** the start page, the manual and every tool open in windows of their own. A tool has one window for each game, and one for work outside a game; opening it again brings that window to the front. Windows remember their size and place.
- **Several games at once:** each game has a studio window of its own, with its own tools (see [Several games in the desktop app](04-game-manifest.md#several-games-in-the-desktop-app)).
- **Closing:** a window closes without asking. Unsaved work is kept, and is there when you open the tool again (the start page lists it under **Continue**).
- **Its own storage:** projects saved "in this browser" are kept in the app, apart from those in Chrome or Edge. To move one, save it as a file and open it there.
- **Files without prompts:** a game's folder is picked once, and stays open to the studio after a restart. The app only reaches the files and folders you picked or opened with it.
- **The game's folder is watched:** files that LDtk, Aseprite or another program save show up on the start page by themselves, and its check runs again.
- **LDtk and Aseprite files** open in their programs without the game's dev server, which the start page can also start and stop (see [The dev server](04-game-manifest.md#the-dev-server)).
- **Double-clicking** a `.gs2dsprite`, `.gs2dlevel` or `.gs2dpack` file opens it in its tool. `.aseprite` files keep opening in Aseprite; use **Open with** to pick the studio.
- It works offline. It doesn't update itself yet.

## Getting around

Each tool's toolbar starts with a **house** button that goes back to the studio's start page. From there, or from the links at its top, you reach every tool and the manual.

## Help and the tour

The first time you open an app, a short **tour** points out its parts: tools, panels, saving and exporting. Use **Next** and **Back** (or the arrow keys), and **Skip tour** or **Esc** to leave it. It doesn't come back by itself.

The **?** button at the right end of each app's toolbar opens **Help**:

- **Take the tour** shows the tour again.
- **Manual** opens this manual, and **Keyboard shortcuts** the app's list of keys.

When a new version adds something worth knowing, a short "what's new" tour shows it once.
