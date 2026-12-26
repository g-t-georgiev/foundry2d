# Example games

One small game, "Coins", drawn three ways with the studio's files (roadmap 13.5):

| Example  | Draws with                                                             | Runs at               |
| -------- | ---------------------------------------------------------------------- | --------------------- |
| `canvas` | a plain canvas, through [`adapter-canvas`](../packages/adapter-canvas) | http://localhost:4191 |
| `pixi`   | PixiJS 8, through [`adapter-pixi`](../packages/adapter-pixi)           | http://localhost:4192 |
| `phaser` | Phaser 4, through [`adapter-phaser`](../packages/adapter-phaser)       | http://localhost:4193 |

`game/` is what they share: loading the assets, the level being played, the keys and the studio's link. Each example only implements its `View` in `src/main.ts`.

```bash
cd examples/pixi
```

```bash
vp run dev
```

Open the example's folder in the studio, as any game's: the hub shows the level it plays and can start another. Save a drawing in `art/` or the levels in `assets/levels/coins.ldtk`, and the running game takes it without starting again.

`vp run examples:assets` writes the drawings, sheets, levels and `gs2d.json` of all three again; changes made to them by hand are lost.
