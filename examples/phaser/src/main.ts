import { PhaserSheet } from "@gs2d/adapter-phaser";
import { FLOOR_COLOR, startGame, WALL_COLOR } from "@gs2d/example-game";
import { AUTO, Game, Scene, type GameObjects } from "phaser";
import { files } from "./assets";

/** Phaser's one scene, once it runs. */
const openScene = (width: number, height: number) =>
  new Promise<Scene>((ready) => {
    class Level extends Scene {
      create() {
        ready(this);
      }
    }
    new Game({
      type: AUTO,
      parent: "game",
      width,
      height,
      backgroundColor: FLOOR_COLOR,
      pixelArt: true,
      banner: false,
      scene: Level,
    });
  });

void startGame({
  name: "Coins (Phaser)",
  files,
  hot: import.meta.hot,
  async createView({ asset, image, animation }, { columns, rows, tileSize }) {
    const scene = await openScene(columns * tileSize, rows * tileSize);
    const sheet = new PhaserSheet(scene, "sprites", asset, image, animation);
    const walls = scene.add.graphics();
    const color = Number.parseInt(WALL_COLOR.slice(1), 16);
    const sprites = new Map<string, GameObjects.Sprite>();
    let drawn = 0;
    return {
      showLevel(level, isWall) {
        const size = level.tileSize;
        scene.scale.resize(level.columns * size, level.rows * size);
        walls.clear().fillStyle(color);
        for (let row = 0; row < level.rows; row++) {
          for (let column = 0; column < level.columns; column++) {
            if (isWall(column, row)) walls.fillRect(column * size, row * size, size, size);
          }
        }
      },
      draw(actors, ms) {
        sheet.advance(ms - drawn);
        drawn = ms;
        for (const { id, clip, x, y, flipX } of actors) {
          let sprite = sprites.get(id);
          if (!sprite) sprites.set(id, (sprite = sheet.play(clip)));
          sheet.change(sprite, clip);
          sprite.setPosition(Math.round(x), Math.round(y)).setFlipX(flipX);
        }
        const here = new Set(actors.map((a) => a.id));
        for (const [id, sprite] of sprites) {
          if (here.has(id)) continue;
          sprite.destroy();
          sprites.delete(id);
        }
      },
      replaceSheet: (next) => sheet.replace(next.asset, next.image, next.animation),
    };
  },
});
