# The three tools

Game Studio 2D is a start page and three tools for 2D games that share one engine and one look. It works on standard files: drawings are [Aseprite](https://www.aseprite.org)'s `.aseprite` and levels are [LDtk](https://ldtk.io)'s `.ldtk`, so both programs open the same files. Each tool opens in a window of its own.

| Tool       | Use it to…                                                                                    | Work file    |
| ---------- | --------------------------------------------------------------------------------------------- | ------------ |
| **Pixel**  | draw sprites and animations pixel by pixel, and export images, GIFs and spritesheets.         | `.aseprite`  |
| **Levels** | build levels on grids: collision and other values, tiles, and placed objects with properties. | `.gs2dlevel` |
| **Packer** | pack many images into spritesheets with data for a game engine.                               | `.gs2dpack`  |

**Levels** is no longer developed: new levels are made in LDtk (see [Levels in LDtk](04-game-manifest.md#levels-in-ldtk)). It still opens and saves its projects, but the start page no longer offers new ones.

## The studio

The studio is one app: a start page, the tools and this manual. They share what the studio keeps, so the start page shows the work of every tool (see [Projects, saving and files](02-projects-and-files.md)).

![The studio's start page](../../images/studio.png)

## How they work together

- A sprite from **Pixel** can become a **tileset** in Levels (Project settings → Tilesets → Import…), and it can be re-imported after you change it. See [A sprite as a tileset](../03-levels/09-workflow-tileset.md).
- **Packer** reads Pixel sprites frame by frame, so a character drawn there joins the rest of a game's art on one sheet.
- Pixel has its own spritesheet export for a single sprite; Packer is for a whole folder of images.
- **Send to** (in Pixel, next to **Export…**) hands the open sprite to Packer or to Levels as a tileset without saving a file (see [Send to](02-projects-and-files.md#send-to)).
- With your game's folder open in the studio, every tool writes its files into the game (see [Your game's gs2d.json](04-game-manifest.md)).

## The desktop app

The studio is a desktop app, tested on Windows so far. Its installer for Windows is on the [releases page](https://github.com/g-t-georgiev/game-studio-2d/releases); on macOS and Linux it is built from the source (see [Contributing](../../CONTRIBUTING.md)). **Settings** shows its version. When there is a newer one, the bar at the top has an **Update to** button, and **Update and restart** under **Settings** installs it: unsaved work is kept, and nothing is downloaded before you press it. There is no account, and your work stays on your computer: in the app's storage and in the files you save.

- **Windows:** the start page, the manual and every tool open in windows of their own. A tool has one window for each game, and one for work outside a game; opening it again brings that window to the front. Windows remember their size and place.
- **Several games at once:** each game has a studio window of its own, with its own tools (see [Working for a game](04-game-manifest.md#working-for-a-game-game-sessions)).
- **Closing:** a window closes without asking. Unsaved work is kept, and is there when you open the tool again (the studio lists it under **Unsaved work**).
- **Storage:** projects saved "in the studio" are kept in the app. Work saved in Chrome or Edge, from when the studio ran there, isn't part of it: save it as a file there and open the file here.
- **Files without prompts:** a game's folder is picked once, and stays open to the studio after a restart. The app only reaches the files and folders you picked or opened with it.
- **The game's folder is watched:** files that LDtk, Aseprite or another program save show up in the game's window by themselves, under **Changes** too, and its check runs again.
- **LDtk and Aseprite files** open in their programs from the game's window. Which one opens drawings is up to you (see [Default programs](02-projects-and-files.md#default-programs)).
- **The running game:** the game's window starts and stops the game's dev server, shows the game running, and plays any of its levels with a click (see [The dev server](04-game-manifest.md#the-dev-server)).
- **Double-clicking** a `.gs2dsprite`, `.gs2dlevel` or `.gs2dpack` file opens it in its tool, without the start page; the link in the tool's top left corner opens that. A file in a game's folder opens for that game. `.aseprite` files keep opening in Aseprite; use **Open with** to pick the studio.
- It works offline. It only goes online to look for a newer version when the start page opens, and to download it when you say so.

## Getting around

Each tool's toolbar starts with a **house** button that goes back to the studio's start page. From there, or from the links at its top, you reach every tool and the manual.

## Help and the tour

The first time you open an app, a short **tour** points out its parts: tools, panels, saving and exporting. Use **Next** and **Back** (or the arrow keys), and **Skip tour** or **Esc** to leave it. It doesn't come back by itself.

The **?** button at the right end of each app's toolbar opens **Help**:

- **Take the tour** shows the tour again.
- **Manual** opens this manual, and **Keyboard shortcuts** the app's list of keys.

When a new version adds something worth knowing, a short "what's new" tour shows it once.
