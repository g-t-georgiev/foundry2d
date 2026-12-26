import { CanvasSheet } from "@gs2d/adapter-canvas";
import { FLOOR_COLOR, startGame, WALL_COLOR } from "@gs2d/example-game";
import { files } from "./assets";

void startGame({
  name: "Coins (canvas)",
  files,
  hot: import.meta.hot,
  createView({ asset, image, animation }) {
    const sheet = new CanvasSheet(asset, image, animation);
    const canvas = document.createElement("canvas");
    document.querySelector("#game")!.append(canvas);
    const ctx = canvas.getContext("2d")!;
    // The walls are drawn once per level.
    const walls = document.createElement("canvas");
    return {
      showLevel({ columns, rows, tileSize }, isWall) {
        for (const c of [canvas, walls]) {
          c.width = columns * tileSize;
          c.height = rows * tileSize;
        }
        const w = walls.getContext("2d")!;
        for (let row = 0; row < rows; row++) {
          for (let column = 0; column < columns; column++) {
            w.fillStyle = isWall(column, row) ? WALL_COLOR : FLOOR_COLOR;
            w.fillRect(column * tileSize, row * tileSize, tileSize, tileSize);
          }
        }
      },
      draw(actors, ms) {
        ctx.drawImage(walls, 0, 0);
        ctx.imageSmoothingEnabled = false;
        for (const { clip, x, y, flipX } of actors) {
          const sprite = sheet.spriteAt(clip, ms);
          if (sprite) sheet.draw(ctx, sprite, Math.round(x), Math.round(y), { flipX });
        }
      },
      replaceSheet: (next) => sheet.replace(next.asset, next.image, next.animation),
    };
  },
});
