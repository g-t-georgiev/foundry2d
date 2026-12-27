# Drawing in Piskel

[Piskel](https://www.piskelapp.com/) is a free sprite editor by Julian Descottes and its contributors. The studio has it built in (version 0.14.0), so you can draw in it without installing anything, and your work stays an Aseprite drawing (`.aseprite`).

## Open a drawing in Piskel

- **Once:** in your game's window, choose a drawing, open the arrow beside **Open**, and pick **Piskel**.
- **Always:** under **Settings**, choose **Piskel** for **Drawings**.
- **A new one:** open **Piskel** from the list of tools, press **Ctrl+O** and pick a size.

## Save

The bar over Piskel belongs to the studio. **Save (Ctrl+S)** writes the drawing back to its file, and **Save as file… (Ctrl+Shift+S)** to another one. Unsaved work is kept when you close the window, and other programs' changes to the file are taken over, as in Pixel. To pack the drawing or send it to your game, use Packer or Pixel.

Piskel's own export and import, on its right side, work as usual. Its own way of saving isn't shown, as it would save somewhere else.

## Piskel's own files

Drawings you already have as `.piskel` files open in Piskel and in Pixel, show their picture among your game's files, and can be packed. **Save** keeps them `.piskel`.

Such a file has no place for tags, a time for each frame, or hidden layers. When your drawing has any of these, saving says so and leaves the file as it was: use **Save as file…** with a name that ends in `.aseprite`. For a game's clips, `.aseprite` is the better choice, as its tags name them. A `.piskel` file with frames hidden in Piskel opens as a copy.

## What Piskel doesn't show

Piskel has no place for some things in a drawing. The studio keeps them and puts them back when you save; the line at the bottom says what it keeps:

- **Tags** move along when you add, remove or move frames, also when you undo that.
- **Each frame's time.** Piskel plays all frames at one speed, from 1 to 24 frames a second. If you change that speed, every frame gets it.
- **Hidden layers** are see-through in Piskel. Give one some opacity and it is shown from then on.
- **Locked layers and the palette.** A locked layer can be drawn on in Piskel.

A renamed layer counts as a new one: it is no longer locked or hidden. Drawings with things the studio can't keep, such as groups or slices, open as a copy, as they do in Pixel.
