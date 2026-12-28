import type { LevelAsset, LevelEntity } from "@gs2d/contracts";

/** Something to draw: a clip of the sheet at a place. */
export interface Actor {
  id: string;
  clip: string;
  x: number;
  y: number;
  flipX: boolean;
}

/** Pixels a second. */
const SPEED = 80;
/** Half the player's size when it meets walls. */
const HALF = 5;
/** How near a coin has to be. */
const REACH = 10;

/** One level being played: the player walks, walls stop it, coins are taken. No drawing here. */
export class World {
  readonly player: Actor = { id: "player", clip: "hero.idle", x: 0, y: 0, flipX: false };
  private readonly taken = new Set<string>();
  /** Clips the studio's inspector plays, by actor. */
  readonly tried = new Map<string, string>();
  level!: LevelAsset;

  constructor(level: LevelAsset) {
    const start = level.entities?.find((e) => e.type === "Player");
    if (!start) throw new Error("The level needs a Player.");
    Object.assign(this.player, { x: start.x, y: start.y });
    this.change(level);
  }

  /** The level was edited: the player and the coins it took stay as they are. */
  change(level: LevelAsset): void {
    if (!level.grids.collision) throw new Error('The level needs a "collision" grid.');
    this.level = level;
  }

  private entities(type: string): LevelEntity[] {
    return (this.level.entities ?? []).filter((e) => e.type === type);
  }

  get coins(): LevelEntity[] {
    return this.entities("Coin").filter((e) => !this.taken.has(e.id));
  }

  get actors(): Actor[] {
    return this.all.map((actor) => {
      const clip = this.tried.get(actor.id);
      return clip ? { ...actor, clip } : actor;
    });
  }

  private get all(): Actor[] {
    const still = (clip: string) => (e: LevelEntity) => ({
      id: e.id,
      clip,
      x: e.x,
      y: e.y,
      flipX: false,
    });
    return [
      ...this.entities("Sign").map(still("sign")),
      ...this.coins.map(still("coin")),
      this.player,
    ];
  }

  isWall(column: number, row: number): boolean {
    const { columns, rows, grids } = this.level;
    if (column < 0 || row < 0 || column >= columns || row >= rows) return true;
    const { cells, values } = grids.collision;
    return cells[row * columns + column] === values.wall;
  }

  private free(x: number, y: number): boolean {
    const cell = (v: number) => Math.floor(v / this.level.tileSize);
    return ![-HALF, HALF].some((dx) =>
      [-HALF, HALF].some((dy) => this.isWall(cell(x + dx), cell(y + dy)))
    );
  }

  /** `dx` and `dy` are -1, 0 or 1. */
  step(seconds: number, dx: number, dy: number): void {
    const { player } = this;
    const way = (SPEED * seconds) / Math.hypot(dx || 1, dx && dy);
    if (this.free(player.x + dx * way, player.y)) player.x += dx * way;
    if (this.free(player.x, player.y + dy * way)) player.y += dy * way;
    if (dx) player.flipX = dx < 0;
    player.clip = dx || dy ? "hero.walk" : "hero.idle";
    for (const coin of this.coins) {
      if (Math.hypot(coin.x - player.x, coin.y - player.y) < REACH) this.taken.add(coin.id);
    }
  }
}
