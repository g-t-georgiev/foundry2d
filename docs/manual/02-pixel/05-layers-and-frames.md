# Layers, frames and animation

## Layers

The **Layers** panel lists the layers from top to bottom. The highlighted one is the active layer that tools draw on.

- **Click** a layer to make it active; **double-click** its name to rename it.
- The **eye** hides or shows it; the **lock** stops edits to it (hidden and locked layers can't be drawn on).
- The rail at the top acts on the active layer: **add** a layer above it (or press **N**), **duplicate**, **move up**, **move down**, **delete**, and an **opacity** slider.

Layers are shared by all frames: adding, deleting, reordering or renaming a layer does it in every frame, as one undo step.

## Frames

The **timeline** under the canvas shows a thumbnail per frame. Click one to edit it, or use **,** and **.** for the previous and next frame.

- **+ Frame** (Shift+N) adds an empty frame after the current one; **Duplicate** (Shift+D) copies it.
- **◀** and **▶** move the current frame; **✕** deletes it.
- **Duration** is how long the current frame shows, in milliseconds. Leave it empty to use the sprite's **FPS** (frames per second), which applies to every frame without its own duration.

## Tags

A **tag** names a range of frames: a clip, such as `walk` or `player.death`. Tags show as bars over their frames, and they are the same tags Aseprite has.

- **+ Tag** (Shift+T) adds one that starts at the current frame. Give it a name, its first and last frame, how it plays (forward, backward, or there and back), how often it repeats (0 is always) and a colour.
- In a window that works for a game, the name field suggests the clips the game asks for that aren't tagged yet.
- **Click** a tag to change or delete it. Two tags can't have the same name.
- Tags follow their frames as you work: a frame added after a tag's last one becomes part of it, and a tag goes when its last frame does.

Every tag edit is one undo step. Spritesheet exports have a clip per tag, and **Send to Packer** names the sprites after them (`walk/0`, `walk/1`…).

## Onion skin

Tick **Onion skin** (Alt+O) to see the previous and next frames faintly under the current one, so motion lines up from frame to frame. It is hidden while **As exported** is ticked.

## The animated preview

The **Preview** panel plays the tag the current frame is in, in the tag's direction, or every frame when it is in none. It loops, showing each frame for its duration, at a size that fits the panel. The button next to its title pauses and plays. It updates as you draw.
