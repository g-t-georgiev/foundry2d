import { PixiSheet } from "@gs2d/adapter-pixi";
import { FLOOR_COLOR, startGame, WALL_COLOR, type SheetFiles } from "@gs2d/example-game";
import { Application, Container, Graphics, ImageSource, type AnimatedSprite } from "pixi.js";
import { files } from "./assets";

const sourceOf = ({ image }: SheetFiles) =>
  new ImageSource({ resource: image, scaleMode: "nearest" });

void startGame({
  name: "Coins (PixiJS)",
  files,
  hot: import.meta.hot,
  async createView(first, { columns, rows, tileSize }) {
    const app = new Application();
    await app.init({
      width: columns * tileSize,
      height: rows * tileSize,
      background: FLOOR_COLOR,
      roundPixels: true,
    });
    document.querySelector("#game")!.append(app.canvas);
    const sheet = new PixiSheet(first.asset, sourceOf(first), first.animation);
    const walls = new Graphics();
    const layer = new Container();
    app.stage.addChild(walls, layer);
    const sprites = new Map<string, AnimatedSprite>();
    let drawn = 0;
    return {
      showLevel(level, isWall) {
        const size = level.tileSize;
        app.renderer.resize(level.columns * size, level.rows * size);
        walls.clear();
        for (let row = 0; row < level.rows; row++) {
          for (let column = 0; column < level.columns; column++) {
            if (isWall(column, row)) walls.rect(column * size, row * size, size, size);
          }
        }
        walls.fill(WALL_COLOR);
      },
      draw(actors, ms) {
        sheet.advance(ms - drawn);
        drawn = ms;
        for (const { id, clip, x, y, flipX } of actors) {
          let sprite = sprites.get(id);
          if (!sprite) {
            sprite = sheet.play(clip);
            sprites.set(id, layer.addChild(sprite));
          }
          sheet.change(sprite, clip);
          sprite.position.set(Math.round(x), Math.round(y));
          sprite.scale.x = flipX ? -1 : 1;
        }
        const here = new Set(actors.map((a) => a.id));
        for (const [id, sprite] of sprites) {
          if (here.has(id)) continue;
          sprite.destroy();
          sprites.delete(id);
        }
      },
      replaceSheet: (next) => sheet.replace(next.asset, sourceOf(next), next.animation),
    };
  },
});
