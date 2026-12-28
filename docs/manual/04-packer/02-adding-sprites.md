# Adding sprites

## Images and folders

- **+ Images** adds image files: PNG, WebP, JPEG, GIF or BMP, and drawings from Aseprite, Piskel and Pixel. Their names, without the extension, become the sprite names.
- **+ Folder** adds every image in a folder and its subfolders. Names keep the folder path, such as `player/walk_1`, which engines read as frame names.
- **Drag and drop** images or folders anywhere onto the window.

The list is sorted with numbers in order (`walk_2` before `walk_10`). Adding a file whose sprite already exists **updates** that sprite, keeping its pivot. Files that can't be read are named in the status bar.

## Aseprite drawings

An `.aseprite` or `.ase` file comes in frame by frame, flattened as Aseprite shows it: hidden and reference layers left out, opacity, blend modes and cel order kept.

- **Tags are clips.** The frames of the tag `player.move.left` become `player.move.left/0`, `player.move.left/1`…, whatever the file is called, so one file can hold several clips and you can rename files freely. A tag with one frame gives a still image such as `life/0`.
- Frames outside every tag are left out, and the status bar says which.
- **Without tags**, sprites are named after the file: `hero`, or `hero_0`, `hero_1`… for several frames.
- Each clip belongs to one file. If two watched drawings have the same tag, the first one is used and the status bar names both.
- Frame times and tag directions aren't used: how a clip plays is up to the game.
- **Tilemap layers** are read too, with their turned and mirrored tiles. Only tiles kept in another file can't be.

**Piskel's** `.piskel` files come in the same way. They have no tags, so their sprites are named after the file.

To have the game's sheets packed whenever you save a drawing, without Packer open, see [Packing without Packer open](05-exporting.md#packing-without-packer-open).

## Pixel sprites

A `.gs2dsprite` file comes in frame by frame: a one-frame sprite becomes one sprite, a sprite with frames becomes `name_0`, `name_1`… with all visible layers flattened. They are then an animation (see [Animations and pivots](04-animations-and-pivots.md)).

## Unpacking existing sheets

Add a sheet **together with its data file** (select both, or drop both) and it is cut back into its sprites: trimmed borders are restored and rotated sprites turned upright, pixel for pixel. This reads:

- Game Studio 2D sheets (`.sheet.json`),
- TexturePacker JSON (Hash, Array and Phaser's multi-atlas),
- Starling/Sparrow XML,
- LibGDX `.atlas` files.

The image is found by the name the data gives it, or by the data file's own name. If it's missing, the status bar says which image to add.

## Live folders

**+ Live folder** (Chrome, Edge and the desktop app) watches a folder: its images, Aseprite and Piskel drawings and Pixel sprites are added, and kept up to date as you save them in other programs, rename or delete them. Each change is one undo step.

- The watched folders are listed under the buttons; **✕** stops watching one, and its sprites stay.
- In the desktop app, a saved pack remembers its folders: when you open it again, it watches them and takes over what changed meanwhile. This is kept in the studio on this computer, not in the pack's file.
- Watching ends when you open another pack, and for good when the folder can't be read any more (moved or deleted).
- The folder is checked every second and a half while the page is visible.

## The sprite list

- **Click** selects; **Ctrl+click** adds or removes one, **Shift+click** selects a range, and **Ctrl+A** selects all. Clicking a sprite on the sheet selects it too (Shift or Ctrl adds), and identical sprites are picked together.
- **↑** and **↓** move through the list. **F2** or a double-click renames; **Delete** removes.
- **Search** filters by name.
