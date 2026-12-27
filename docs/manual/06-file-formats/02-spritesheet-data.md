# Spritesheet data

Pixel's spritesheet export and Packer write the same data formats. All describe where each frame (sprite) is on the sheet; they differ in what else they can say.

| Format                     | File                              | Read by                                                     | Rotation              | Pivots | Animations               |
| -------------------------- | --------------------------------- | ----------------------------------------------------------- | --------------------- | ------ | ------------------------ |
| Game Studio 2D             | `.sheet.json` + `.animation.json` | games with a `gs2d.json`                                    | 90° clockwise         | yes    | a separate file          |
| TexturePacker JSON (Hash)  | `.json`                           | Phaser, PixiJS, Aseprite-style tools                        | 90° clockwise         | yes    | frame tags, `animations` |
| TexturePacker JSON (Array) | `.json`                           | Phaser, PixiJS                                              | 90° clockwise         | yes    | frame tags, `animations` |
| Starling / Sparrow XML     | `.xml`                            | Starling, HaxeFlixel, Phaser (`atlasXML`, without rotation) | 90° clockwise         | yes    | no                       |
| Godot SpriteFrames         | `.tres`                           | Godot 4 (`AnimatedSprite2D`)                                | no                    | no     | yes                      |
| LibGDX atlas               | `.atlas`                          | LibGDX `TextureAtlas`                                       | 90° counter-clockwise | no     | no                       |
| CSS sprites                | `.css`                            | web pages                                                   | no                    | no     | no                       |

Rotation only happens when you allow it in Packer, and only with formats that can describe it.

## The common model

Every format is written from the same frame data, with TexturePacker's names:

- **`frame`:** the sprite's rectangle on the sheet (`x`, `y`, and its upright width and height).
- **`rotated`:** stored turned by 90°; on the sheet it then covers height × width.
- **`trimmed`**, **`spriteSourceSize`:** where the stored, trimmed rectangle sits inside the original image.
- **`sourceSize`:** the original image's size.
- **`duration`:** milliseconds (animations).
- **`pivot`:** 0 to 1 from the top-left of the original image.

## Game Studio 2D

Game Studio 2D's own contracts, for games that list them in a `gs2d.json` (see [Asset contracts](https://github.com/g-t-georgiev/game-studio-2d/blob/dev/docs/contracts.md)). Two files:

- **`name.sheet.json`** (`kind: "spritesheet"`): the image and its sprites by name, without the `.png`: `x`, `y`, `w`, `h` (upright), `rotated` when stored turned 90° clockwise, `source` (the untrimmed size and where the sprite sits in it) when trimmed, and `pivot`.
- **`name.animation.json`** (`kind: "animation"`), when there are animations: clips of sprite names with each frame's `ms`, naming the sheet by its `id`. Ping-pong animations get `"playback": "pingpong"`; reversed ones are written in reverse order.

```json
{
  "version": 1,
  "kind": "animation",
  "id": "hero",
  "name": "hero",
  "sheet": "hero",
  "clips": {
    "walk": {
      "frames": [
        { "sprite": "walk_0", "ms": 100 },
        { "sprite": "walk_1", "ms": 100 }
      ]
    }
  }
}
```

Several animation files can name one sheet, and a sheet can be repacked without touching them, since clips name sprites rather than rectangles.

### Animations from frame names

As in PixiJS, Phaser, Godot, Unity and Unreal, a game can build its animations from the sheet alone: the frames of clip `X` are the sprites named `X`, a separator (`/`, `_`, `-`, `.`, a space or `(n)`) and a number, in number order, and a single sprite named `X` is a one-frame clip. The game sets each clip's speed and looping itself; durations in the data are defaults. So name your sprites after the game's clips: in Packer, a folder per clip (`player.move.left/0.png`, `1.png`…) or numbered files (`walk_0.png`…); in Pixel, name the sprite after the clip, and its frames export as `name_0`, `name_1`…. The animation file is then optional.

## TexturePacker JSON

```json
{
  "frames": {
    "walk_1.png": {
      "frame": { "x": 2, "y": 2, "w": 14, "h": 22 },
      "rotated": false,
      "trimmed": true,
      "spriteSourceSize": { "x": 1, "y": 2, "w": 14, "h": 22 },
      "sourceSize": { "w": 16, "h": 24 },
      "duration": 100,
      "anchor": { "x": 0.5, "y": 1 }
    }
  },
  "animations": { "walk": ["walk_1.png", "walk_2.png"] },
  "meta": {
    "image": "hero.png",
    "size": { "w": 64, "h": 32 },
    "scale": "1",
    "frameTags": [{ "name": "walk", "from": 0, "to": 1, "direction": "forward" }]
  }
}
```

The Array variant lists the frames in an array, each with a `filename`. `anchor` is the pivot (Phaser and PixiJS read it). In `meta.frameTags`, `from` and `to` are positions in the frame list.

## Starling / Sparrow XML

```xml
<TextureAtlas imagePath="hero.png">
  <SubTexture name="walk_1" x="2" y="2" width="14" height="22" frameX="-1" frameY="-2" frameWidth="16" frameHeight="24" pivotX="8" pivotY="24"/>
</TextureAtlas>
```

`frameX` and `frameY` are the negative offset of the trimmed rectangle. A rotated sprite has `rotated="true"` and its `width` and `height` as stored on the sheet (swapped). Pivots are in pixels of the original image.

## Godot SpriteFrames

A `SpriteFrames` resource with an `AtlasTexture` per frame (`region` on the sheet, `margin` for trimmed borders) and an animation per animation, at the speed of the shortest frame; longer frames get a relative duration. Without animations, all frames form one called `default`. The sheet image is referenced as `res://` plus its file name, so keep both files together in the project.

## LibGDX atlas

```
hero.png
size: 64, 32
format: RGBA8888
filter: Nearest, Nearest
repeat: none
walk_1
  rotate: false
  xy: 2, 2
  size: 14, 22
  orig: 16, 24
  offset: 1, 0
  index: -1
```

`offset` is measured from the bottom-left of the original image, as LibGDX expects. Rotated regions say `rotate: true`; their sizes stay upright.

## CSS sprites

A class for the sheet and one per sprite, with its untrimmed size and background position:

```css
.hero {
  display: inline-block;
  background-image: url("hero.png");
  background-repeat: no-repeat;
  image-rendering: pixelated;
}
.hero.walk_1 {
  width: 16px;
  height: 24px;
  background-position: -1px 0px;
}
```

## Reading sheets back

Packer can unpack Game Studio 2D sheets, TexturePacker JSON (including Phaser's multi-atlas), Starling XML and LibGDX atlases into separate sprites again, rotated and trimmed frames included. See [Adding sprites](../04-packer/02-adding-sprites.md).
