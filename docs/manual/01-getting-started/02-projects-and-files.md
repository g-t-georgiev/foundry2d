# Projects, saving and files

All three tools save the same way. What you are working on is called a **project** here (a sprite, a level project or a pack).

## The studio's start page

The studio opens with its start page (the hub):

- **Unsaved work:** a card for each piece (marked "for <game>" when it is a game's). A click opens it in its tool; **✕** removes it for good, after asking.
- **Open a game:** the games you opened before, and **Open game folder…** for another one. The window then becomes the game's (see [The game's window](04-game-manifest.md#the-game-s-window)). **Forget** takes a game off the list; its files stay.
- **Without a game:** **New…** starts a sprite or a pack from a template, and **Open a file…** opens a single work file in its [default program](#default-programs).
- **Recent files:** files you opened or saved lately. A click opens one in its tool, or a drawing in its default program; the arrow beside **Open** has the others.

The bar at the top is the same in a game's window:

- **Saved in the studio:** what you saved in any tool, with thumbnails, filters per tool and search. A click opens it in its tool; **✕** deletes it from the studio (never from your disk). In a game's window its recent files are here too.
- **Settings:** how much the studio keeps (**Remove unused images** frees space left by deleted projects), the default programs, its version and updates.

### Default programs

Under **Settings**, choose what drawings (`.aseprite` and `.ase`) open in when you open them from the studio's window: the main button, a double-click, **Open a file…** and the recent files. The list has the program Windows uses, other installed programs that say they open drawings, Pixel, [Piskel](../02-pixel/09-piskel.md), and **Choose a program…** for any other. Levels always open in LDtk and packs in Packer.

The **Open** button names the default program, for example **Open (Aseprite)**. Its arrow lists the others: they open the file for one time, after a warning, and the default stays as it is.

Windows keeps its own choice: a drawing you double-click in a folder opens as before. When yours differs, the studio reminds you to keep a drawing open in one program at a time. Aseprite doesn't notice when another program saves the same file, and saving there replaces the other version without asking.

## The start screen in a tool

Press **Ctrl+O** or click **Open** (**Projects…** in Pixel) to switch to other work without leaving the tool. It never opens by itself: a tool opened directly opens the file it was given, brings back unsaved work, or starts a new blank project. It has:

- **New:** templates. Pixel offers empty sprites of 16, 32, 64 and 128 pixels; Levels its presets (Blank, Arcade maze, Platformer); Packer packs set up for an engine (Empty for Phaser and PixiJS, Godot 4, LibGDX, Web).
- **Open file…:** a work file from your disk.
- **Recent files:** files you opened or saved lately.
- **In the studio:** your library, with thumbnails, how much storage it uses, and buttons to duplicate (⧉) or delete (✕) an entry. Deleting asks first and never touches files on disk.

When the open project has unsaved changes, anything you pick here asks before it replaces them. What you open from the start page or by double-clicking a file doesn't have to ask: the unsaved work is set aside, and the studio lists it under **Unsaved work**.

## Saving

- **Save (Ctrl+S)** stores the project in the studio library and, if it came from a file or was saved to one, writes that file too.
- **Save as file… (Ctrl+Shift+S)** asks where to save; later saves go to that file.
- **Save a copy in the studio…** (the arrow next to Save as) asks for a name and continues with the copy; the original stays as it was.

The title bar and the status bar show a **•** while there are unsaved changes. A window closes without asking: its unsaved work is kept, and comes back when you open the tool again.

### Aseprite drawings in Pixel

Pixel saves drawings as `.aseprite` files, which Aseprite opens too, and opens the ones Aseprite made: layers, frames with their times, tags and the palette. Its older `.gs2dsprite` files still open, and **Save** keeps writing them as they are; **Save as file** makes a drawing of them.

Aseprite can do more than Pixel can keep: layer groups, blend modes, tilemaps, slices, indexed colours and so on. Pixel lists what it found when it opens such a drawing and works on **a copy**: the status bar says "copy of" its name, **Save** keeps your work in the studio, and **Save as file** writes a new drawing. The original is never changed, even when you pick it in the save dialog.

A drawing doesn't hold the view (zoom, tool, chosen frame); the copy in the studio does.

### The library and your files

Saving to a file also keeps a copy in the library, so the project is one click away on the start screen. That copy remembers its file: open the file again and save, and the same copy is updated. It stays a separate project only when it holds newer work than the file, or when you opened and saved the library copy itself.

## Crash recovery

A moment after each change, the app keeps a snapshot of your unsaved work. If the window closes or the app crashes, the next start restores it ("Restored unsaved work from the last session"), still connected to its library entry or file.

## Opening files

- Use **Open file…** on the start screen, or pick one under **Recent files**.
- Double-click a work file, or use **Open with**, and the studio opens it in its tool (see [The three tools](01-the-apps.md)). Unsaved work in that tool is set aside, not replaced: the studio lists it under **Unsaved work**.
- A file can be open in another program too (a drawing in Aseprite). When that program saves it, the tool opens the new version by itself. If you have unsaved changes, they stay and the tool says so; **Save** then asks before it replaces the other program's version, and **Save as file** keeps both.
- Files from before Game Studio 2D (named Foundry2D then: `.f2dsprite`, `.f2dlevel`, `.f2dpack`, and the even older `.f2d.json` and `.f2dlevel.json`) still open; saving writes the new names.

## Send to

Work moves between the tools without saving and opening files by hand:

- **Pixel → Packer:** the sprite's frames are added to the pack as sprites (`name_0`, `name_1`…, or `name` for one frame; with tags, `tag/0`, `tag/1`…). Sending again updates them.
- **Pixel → Levels:** the sprite becomes a tileset, its frames side by side; sending again updates the tileset of the same name, and every placed tile shows the new art.
- **Send to game** (Pixel, Packer, Levels): writes the game-ready files into the game's folder now, wherever the work file is (see [Your game's gs2d.json](04-game-manifest.md)).

In Pixel, **Send to** is next to **Export…**; the arrow picks where, and the button repeats the last choice. In Packer and Levels, **Send to game** is under the **Export** arrow.

When the other tool is open, it takes what you sent at once and this tool says so. Otherwise its window opens and takes it when it starts.

## Where your data lives

The library, images, recent files and the recovery snapshots of work outside a game are in the app's own storage on your computer. A game opened as a folder keeps its unsaved work in its `.gs2d` folder (see [Working for a game](04-game-manifest.md#working-for-a-game-game-sessions)). Save important work to files: those are yours to copy and back up.
