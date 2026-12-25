# Projects, saving and files

All three tools save the same way. What you are working on is called a **project** here (a sprite, a level project or a pack).

## The studio's start page

The studio's start page (the hub, the site's address without a tool, e.g. http://localhost:3000/ in development) is where everything begins:

- **Game:** your game's `gs2d.json`, which the tools check their exports against. See [Your game's gs2d.json](04-game-manifest.md).
- **Continue:** unsaved work from your last session, one card per tool, and one per tool for each game (marked "for <game>"). A click opens the tool, which restores it.
- **New:** Pixel's and Packer's templates; a click opens the tool with one. Levels start in LDtk: with a game open that reads them, **New level file** writes one into it (see [Levels in LDtk](04-game-manifest.md#levels-in-ldtk)).
- **In this browser:** what you saved in any tool, with thumbnails, filters per tool and search. A click opens it in its tool; **✕** deletes it from the browser (never from your disk).
- **Recent files:** files you opened or saved lately (Chrome and Edge). Opening one asks for access to the file once, then opens it in its tool.
- **Storage:** how much the studio keeps in this browser. **Remove unused images** frees space left by deleted projects; **Remove the copy from before Game Studio 2D** appears while the old Foundry2D storage is still there (its work was copied over).

## The start screen in a tool

Press **Ctrl+O** or click **Open** (**Projects…** in Pixel) to switch to other work without leaving the tool. It never opens by itself: a tool opened directly opens the file it was given, brings back unsaved work, or starts a new blank project. It has:

- **New:** templates. Pixel offers empty sprites of 16, 32, 64 and 128 pixels; Levels its presets (Blank, Arcade maze, Platformer); Packer packs set up for an engine (Empty for Phaser and PixiJS, Godot 4, LibGDX, Web).
- **Open file…:** a work file from your disk.
- **Recent files:** files you opened or saved lately (Chrome and Edge).
- **In this browser:** your library, with thumbnails, how much storage it uses, and buttons to duplicate (⧉) or delete (✕) an entry. Deleting asks first and never touches files on disk.

When the open project has unsaved changes, anything that would replace it asks first.

## Saving

- **Save (Ctrl+S)** stores the project in the browser library and, if it came from a file or was saved to one, writes that file too.
- **Save as file… (Ctrl+Shift+S)** asks where to save (Chrome and Edge); later saves go to that file. Other browsers download a copy instead.
- **Save a copy in this browser…** (the arrow next to Save as) asks for a name and continues with the copy; the original stays as it was.

The title bar and the status bar show a **•** while there are unsaved changes, and closing the tab then asks first.

### Aseprite drawings in Pixel

Pixel saves drawings as `.aseprite` files, which Aseprite opens too, and opens the ones Aseprite made: layers, frames with their times, tags and the palette. Its older `.gs2dsprite` files still open, and **Save** keeps writing them as they are; **Save as file** makes a drawing of them.

Aseprite can do more than Pixel can keep: layer groups, blend modes, tilemaps, slices, indexed colours and so on. Pixel lists what it found when it opens such a drawing and works on **a copy**: the status bar says "copy of" its name, **Save** keeps your work in this browser, and **Save as file** writes a new drawing. The original is never changed, even when you pick it in the save dialog.

A drawing doesn't hold the view (zoom, tool, chosen frame); the copy in this browser does.

### The library and your files

Saving to a file also keeps a copy in the library, so the project is one click away on the start screen. That copy remembers its file: open the file again and save, and the same copy is updated. It stays a separate project only when it holds newer work than the file, or when you opened and saved the library copy itself.

## Crash recovery

A moment after each change, the app keeps a snapshot of your unsaved work. If the tab closes or the browser crashes, the next start restores it ("Restored unsaved work from the last session"), still connected to its library entry or file.

## Opening files

- Use **Open file…** on the start screen, or pick one under **Recent files**.
- The installed studio opens work files from the desktop in their tool (see [The three tools](01-the-apps.md)). If you have unsaved work, you are asked before it is replaced.
- Files from before Game Studio 2D (named Foundry2D then: `.f2dsprite`, `.f2dlevel`, `.f2dpack`, and the even older `.f2d.json` and `.f2dlevel.json`) still open; saving writes the new names.

## Send to

Work moves between the tools without saving and opening files by hand:

- **Pixel → Packer:** the sprite's frames are added to the pack as sprites (`name_0`, `name_1`…, or `name` for one frame; with tags, `tag/0`, `tag/1`…). Sending again updates them.
- **Pixel → Levels:** the sprite becomes a tileset, its frames side by side; sending again updates the tileset of the same name, and every placed tile shows the new art.
- **Send to game** (Pixel, Packer, Levels): writes the game-ready files into the current game's folder now, wherever the work file is (see [Your game's gs2d.json](04-game-manifest.md)).

In Pixel, **Send to** is next to **Export…**; the arrow picks where, and the button repeats the last choice. In Packer and Levels, **Send to game** is under the **Export** arrow.

When the other tool is open in another tab, it takes what you sent at once and this tool says so. Otherwise this tab opens that tool, which takes it when it starts; your work here is kept, and the browser's **Back** button brings it back.

## Where your data lives

The library, images, recent files and recovery snapshots are in the browser's storage for this site (IndexedDB). Clearing the site's data removes them, so save important work to files. In private windows some browsers allow no storage; the start screen then warns that projects saved in the browser are lost on reload.
