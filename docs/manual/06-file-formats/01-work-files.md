# Work files

Work files keep everything needed to continue editing. Pixel saves drawings as [Aseprite](https://www.aseprite.org) files (`.aseprite`); its `.gs2dsprite`, below, still opens and is what Pixel keeps in the studio. The formats below are the studio's own: JSON, versioned, and opened leniently: newer apps read older versions. Games should read the [exports](02-spritesheet-data.md) instead; work files may change between versions.

| App    | Extension     | MIME type                          | `format`      | Version |
| ------ | ------------- | ---------------------------------- | ------------- | ------- |
| Pixel  | `.gs2dsprite` | `application/vnd.gs2d.sprite+json` | `gs2d.sprite` | 2       |
| Packer | `.gs2dpack`   | `application/vnd.gs2d.pack+json`   | `gs2d.pack`   | 1       |
| Sound  | `.gs2dsound`  | `application/vnd.gs2d.sound+json`  | `gs2d.sound`  | 1, 2    |

Files from before Game Studio 2D (named Foundry2D then: `.f2dsprite`, `.f2dpack`, and the even older `.f2d.json`) still open; saving writes the new names. Their `format` ids were `foundry2d.pixel` and `foundry2d.pack`. Every file can also carry an `editor` block with the view state (camera, tool…); it is restored on open and safe to ignore.

## Cells: run-length encoding

Layer cells are stored row by row, run-length encoded as a flat `[count, value, count, value, …]` array. `[3, 0, 2, 7]` means three cells of 0, then two cells of 7.

## `.gs2dsprite`

```json
{
  "format": "gs2d.sprite",
  "version": 2,
  "name": "coin",
  "fps": 8,
  "palette": ["#ffcc00", "#aa7700"],
  "frames": [
    {
      "duration": null,
      "document": {
        "width": 16,
        "height": 16,
        "emptyValue": 0,
        "activeLayerId": "layer-1",
        "layers": [
          {
            "id": "layer-1",
            "name": "Layer 1",
            "visible": true,
            "locked": false,
            "opacity": 1,
            "data": [256, 0]
          }
        ]
      }
    }
  ]
}
```

- `tags` (named ranges of frames: `name`, `from`, `to`, `direction`, `repeat`, `color`) and `drawing` (the grid and full palette, only passed on) are there when the sprite came from an Aseprite drawing.
- `duration` is the frame's time in milliseconds, or `null` to use `fps`.
- Every frame has the same layers.
- A pixel is a 32-bit number whose bytes, lowest first, are red, green, blue and alpha (`0xAABBGGRR`); 0 is transparent.

## `.gs2dpack`

```json
{
  "format": "gs2d.pack",
  "version": 1,
  "name": "game",
  "settings": { "algorithm": "maxrects", "padding": 2, "dataFormat": "json-hash", "…": "…" },
  "sprites": [
    {
      "name": "player/walk_1",
      "width": 16,
      "height": 24,
      "image": "data:image/png;base64,…",
      "pivot": { "x": 0.5, "y": 1 }
    }
  ]
}
```

Sprites keep their original files as data URLs, so saving never recompresses them. Unknown or missing settings fall back to the defaults.

## `.gs2dsound`

```json
{
  "format": "gs2d.sound",
  "version": 1,
  "name": "Coin",
  "output": "game",
  "sound": {
    "version": 1,
    "id": "coin",
    "name": "Coin",
    "kind": "sequence",
    "durationSec": 0.25,
    "scalable": true,
    "tracks": [
      {
        "id": "track-1",
        "wave": "soft",
        "level": 0.2,
        "events": [
          {
            "delaySec": 0,
            "sweep": [
              [0, 440],
              [0.2, 880]
            ]
          }
        ]
      }
    ]
  }
}
```

- `sound` is what the game's `.sound.json` holds, except that a track may be empty while it is worked on. A `sweep` is a note's pitch over its time: pairs of seconds from its start, and hertz.
- `output` is the file the game gets: `game` (what its `gs2d.json` prefers), `json`, `wav`, `ogg` or `mp3`.

A recording is kept in version 2, with `recording` instead of `sound`:

```json
{
  "format": "gs2d.sound",
  "version": 2,
  "name": "take",
  "output": "game",
  "recording": {
    "audio": "data:audio/wav;base64,…",
    "seconds": 2,
    "cuts": [
      { "name": "coin", "start": 0.3, "end": 0.8, "on": true },
      { "name": "jump", "start": 1.2, "end": 1.7, "on": false }
    ]
  }
}
```

- `audio` is the opened file, unchanged. `cuts` are the sounds in it, in time order and never overlapping, in seconds; those that are `on` are exported, each under its name. A cut may have a `fadeIn` and a `fadeOut`, in seconds.
- `noise`, if there, is taken out of the recording: `{ "strength": 0.6, "from": 0.7, "to": 0.95 }`, where `strength` goes from 0 to 1 and the noise is learned from the seconds between `from` and `to`.
- `loudness`, if there, is what every cut is brought to: `even` (−18 LUFS, or as near as it gets without being cut off) or `full` (its loudest sample 1 dB below the limit).
