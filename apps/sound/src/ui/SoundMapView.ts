import type { Area, Piece } from "../analysis/apart";
import type { Picking } from "../model/picking";
import { soundColour } from "./picture";

export type MapTool = "pick" | "area";

export interface SoundMapHost {
  readonly picking: Picking | null;
  readonly tool: MapTool;
  /** Something else is chosen. */
  choseIt(): void;
  seek(seconds: number): void;
  describe(text: string): void;
}

const RULER = 20;
const SIDE = 44;
const NEAR = 7;
const TIMES = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30];
const PITCHES = [100, 200, 500, 1000, 2000, 5000, 10_000];

interface Drag {
  x: number;
  y: number;
  toX: number;
  toY: number;
  /** Goes along the ruler. */
  seeks: boolean;
  /** Moves the map. */
  pans: boolean;
}

const kHz = (hz: number) => (hz < 1000 ? `${Math.round(hz)} Hz` : `${(hz / 1000).toFixed(1)} kHz`);

/**
 * A recording over time and pitch: how loud everything is behind, and in
 * front the pieces it is made of, in the colour of the sound they belong to.
 */
export class SoundMapView {
  private from = 0;
  private scale = 100;
  private head: number | null = null;
  private drag: Drag | null = null;
  private frame = 0;
  private under = -1;
  private backdrop: HTMLCanvasElement | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly host: SoundMapHost
  ) {
    new ResizeObserver(() => this.fit()).observe(canvas);
    canvas.addEventListener("pointerdown", (ev) => this.down(ev));
    canvas.addEventListener("pointermove", (ev) => this.move(ev));
    canvas.addEventListener("pointerup", (ev) => this.up(ev));
    canvas.addEventListener("pointercancel", () => this.cancel());
    canvas.addEventListener("dblclick", (ev) => this.whole(ev));
    canvas.addEventListener("pointerleave", () => {
      this.under = -1;
      host.describe("");
      this.draw();
    });
    canvas.addEventListener("wheel", (ev) => this.wheel(ev), { passive: false });
  }

  private get map() {
    return this.host.picking?.map ?? null;
  }

  readonly xOf = (seconds: number) => SIDE + (seconds - this.from) * this.scale;
  readonly yOf = (hz: number) => {
    const { low, high } = this.map!.picture;
    const part = Math.log(hz / low) / Math.log(high / low);
    return RULER + (1 - part) * (this.canvas.clientHeight - RULER);
  };
  private timeAt(x: number): number {
    const at = this.from + (x - SIDE) / this.scale;
    return Math.min(this.map?.seconds ?? 0, Math.max(0, at));
  }
  private pitchAt(y: number): number {
    const { low, high } = this.map!.picture;
    const part = 1 - (y - RULER) / (this.canvas.clientHeight - RULER);
    return low * (high / low) ** Math.min(1, Math.max(0, part));
  }

  /** Another recording is shown. */
  show(): void {
    const { map } = this;
    this.backdrop = null;
    this.drag = null;
    this.under = -1;
    if (map) {
      const { width, height, levels } = map.picture;
      const canvas = document.createElement("canvas");
      [canvas.width, canvas.height] = [width, height];
      const context = canvas.getContext("2d")!;
      const image = context.createImageData(width, height);
      levels.forEach((v, i) => {
        // Grey, so that the sounds' colours are the only ones.
        const shade = 12 + (v / 255) ** 1.6 * 105;
        image.data.set([shade, shade, shade * 1.12, 255], i * 4);
      });
      context.putImageData(image, 0, 0);
      this.backdrop = canvas;
    }
    this.fit();
  }

  fit(): void {
    const { map } = this;
    this.from = 0;
    if (map) this.scale = Math.max(1, this.canvas.clientWidth - SIDE - 8) / map.seconds;
    this.draw();
  }

  zoom(by: number, x = this.canvas.clientWidth / 2): void {
    const { map } = this;
    if (!map) return;
    const at = this.from + (x - SIDE) / this.scale;
    const least = Math.max(1, this.canvas.clientWidth - SIDE - 8) / map.seconds;
    this.scale = Math.min(20_000, Math.max(least, this.scale * by));
    this.pan(at - (x - SIDE) / this.scale);
  }

  private pan(from: number): void {
    const seen = (this.canvas.clientWidth - SIDE - 8) / this.scale;
    this.from = Math.max(0, Math.min((this.map?.seconds ?? 0) - seen, from));
    this.draw();
  }

  setHead(seconds: number | null): void {
    if (seconds === this.head) return;
    this.head = seconds;
    this.draw();
  }

  private wheel(ev: WheelEvent): void {
    ev.preventDefault();
    if (ev.ctrlKey || ev.metaKey) this.zoom(Math.exp(-ev.deltaY / 400), ev.offsetX);
    else this.pan(this.from + (ev.deltaX + ev.deltaY) / this.scale);
  }

  // ------------------------------------------------------------------ the pointer

  /** The piece under the pointer: a tone's line, or else the smallest noise around it. */
  private pieceAt(x: number, y: number): number {
    const { map } = this;
    if (!map) return -1;
    let best = -1;
    let nearest = NEAR;
    map.pieces.forEach(({ tone, from, to }, i) => {
      if (!tone || x < this.xOf(from) - NEAR || x > this.xOf(to) + NEAR) return;
      const step = Math.round((this.timeAt(x) - from) / map.step);
      const hz = tone.hz[Math.max(0, Math.min(tone.hz.length - 1, step))];
      const away = Math.abs(this.yOf(hz) - y);
      if (away < nearest) [best, nearest] = [i, away];
    });
    if (best >= 0) return best;
    let smallest = Infinity;
    map.pieces.forEach((piece, i) => {
      if (piece.tone) return;
      const { from, to, low, high } = piece;
      const size = (to - from) * Math.log(high / low);
      const over =
        x >= this.xOf(from) - 2 &&
        x <= this.xOf(to) + 2 &&
        y >= this.yOf(high) &&
        y <= this.yOf(low);
      if (over && size < smallest) [best, smallest] = [i, size];
    });
    return best;
  }

  private down(ev: PointerEvent): void {
    if (!this.map || (ev.button !== 0 && ev.button !== 1)) return;
    this.canvas.setPointerCapture(ev.pointerId);
    const { offsetX: x, offsetY: y } = ev;
    const seeks = y < RULER;
    this.drag = { x, y, toX: x, toY: y, seeks, pans: ev.button === 1 };
    if (ev.button === 1) ev.preventDefault();
    if (seeks) this.host.seek(this.timeAt(x));
  }

  private move(ev: PointerEvent): void {
    const { map, drag } = this;
    if (!map) return;
    const { offsetX: x, offsetY: y } = ev;
    if (drag) {
      if (drag.pans) this.pan(this.from - (x - drag.toX) / this.scale);
      else if (drag.seeks) this.host.seek(this.timeAt(x));
      [drag.toX, drag.toY] = [x, y];
      return this.draw();
    }
    const under = this.pieceAt(x, y);
    const { picking } = this.host;
    const name = under < 0 ? "" : (picking!.sound(picking!.soundOf(under))?.name ?? "No sound");
    this.host.describe(
      `${this.timeAt(x).toFixed(2)} s, ${kHz(this.pitchAt(y))}${name && ` · ${name}`}`
    );
    this.canvas.style.cursor =
      y < RULER ? "text" : this.host.tool === "area" ? "crosshair" : under < 0 ? "" : "pointer";
    if (under !== this.under) {
      this.under = under;
      this.draw();
    }
  }

  private areaOf({ x, y, toX, toY }: Drag): Area {
    const pitches = [this.pitchAt(y), this.pitchAt(toY)];
    const times = [this.timeAt(x), this.timeAt(toX)];
    return {
      from: Math.min(...times),
      to: Math.max(...times),
      low: Math.min(...pitches),
      high: Math.max(...pitches),
    };
  }

  private up(ev: PointerEvent): void {
    const { drag } = this;
    const { picking, tool } = this.host;
    this.drag = null;
    if (!drag || !picking || drag.seeks || drag.pans) return;
    const add = ev.shiftKey || ev.ctrlKey || ev.metaKey;
    const far = Math.abs(drag.toX - drag.x) > 3 || Math.abs(drag.toY - drag.y) > 3;
    if (far && tool === "area") picking.chooseArea(this.areaOf(drag));
    else if (far) picking.choose(picking.inside(this.areaOf(drag)), add);
    else {
      const piece = this.pieceAt(drag.x, drag.y);
      // Alt takes the one tone, not the whole note.
      const pieces = piece < 0 ? [] : ev.altKey ? [piece] : picking.noteOf(piece);
      if (piece >= 0 || !add) picking.choose(pieces, add);
    }
    this.host.choseIt();
  }

  /** A double-click chooses the whole sound. */
  private whole(ev: MouseEvent): void {
    const { picking } = this.host;
    const piece = this.pieceAt(ev.offsetX, ev.offsetY);
    const sound = piece < 0 ? -1 : picking!.soundOf(piece);
    if (sound < 0) return;
    picking!.choose(picking!.piecesOf(sound));
    this.host.choseIt();
  }

  cancel(): boolean {
    const { drag } = this;
    this.drag = null;
    this.draw();
    return drag !== null;
  }

  // ------------------------------------------------------------------ drawing

  draw(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  }

  private paint(): void {
    const { canvas } = this;
    const { clientWidth: width, clientHeight: height } = canvas;
    const density = devicePixelRatio || 1;
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    const context = canvas.getContext("2d")!;
    context.scale(density, density);
    context.font = '11px "Segoe UI", system-ui, sans-serif';
    const { map } = this;
    const { picking } = this.host;
    if (!map || !picking || !width || !height) return;
    const { backdrop } = this;
    if (backdrop) {
      const each = backdrop.width / map.seconds;
      const [left, right] = [this.timeAt(SIDE), this.timeAt(width)];
      context.drawImage(
        backdrop,
        left * each,
        0,
        Math.max(0.01, (right - left) * each),
        backdrop.height,
        this.xOf(left),
        RULER,
        (right - left) * this.scale,
        height - RULER
      );
    }
    const step = TIMES.find((s) => s * this.scale >= 56) ?? 60;
    const digits = step < 0.1 ? 2 : step < 1 ? 1 : 0;
    context.fillStyle = "#b4b4c0";
    for (let i = Math.ceil(this.from / step); this.xOf(i * step) < width; i++)
      context.fillText(`${(i * step).toFixed(digits)} s`, this.xOf(i * step) + 3, 14);
    for (const hz of PITCHES) {
      const y = this.yOf(hz);
      context.fillStyle = "#ffffff14";
      context.fillRect(SIDE, y, width, 1);
      context.fillStyle = "#b4b4c0";
      context.fillText(hz < 1000 ? `${hz} Hz` : `${hz / 1000} kHz`, 2, y + 4);
    }

    context.save();
    context.beginPath();
    context.rect(SIDE, RULER, width - SIDE, height - RULER);
    context.clip();
    const places = new Map(picking.sounds.map((s, i) => [s.id, i]));
    const colour = (sound: number) => {
      const place = places.get(sound);
      return place === undefined ? "#8a8a95" : soundColour(place);
    };
    const seen = (p: Piece) => this.xOf(p.to) >= SIDE && this.xOf(p.from) <= width;
    const boxOf = ({ from, to, low, high }: Area) =>
      [
        this.xOf(from),
        this.yOf(high),
        Math.max(2, (to - from) * this.scale),
        this.yOf(low) - this.yOf(high),
      ] as const;
    for (const { id, areas } of picking.sounds) {
      for (const area of areas) {
        context.fillStyle = `${colour(id)}40`;
        context.fillRect(...boxOf(area));
        context.strokeStyle = colour(id);
        context.strokeRect(...boxOf(area));
      }
    }
    // Noise is large, so it lies behind the tones.
    map.pieces.forEach((piece, i) => {
      if (piece.tone || !seen(piece)) return;
      const sound = picking.soundOf(i);
      const chosen = picking.chosen.has(i);
      const kept = picking.sound(sound)?.keep ?? false;
      context.fillStyle = colour(sound) + (chosen || i === this.under ? "55" : kept ? "1a" : "0a");
      context.fillRect(...boxOf(piece));
      context.lineWidth = chosen ? 1.5 : 1;
      context.strokeStyle = chosen ? "#ffffff" : `${colour(sound)}${kept ? "90" : "40"}`;
      context.strokeRect(...boxOf(piece));
    });
    context.lineJoin = context.lineCap = "round";
    const loudest = map.pieces.reduce(
      (most, { tone }) => Math.max(most, tone?.amp.reduce((a, b) => Math.max(a, b), 0) ?? 0),
      1e-9
    );
    const line = ({ tone, from }: Piece) => {
      context.beginPath();
      // No finer than the screen.
      const skip = Math.max(1, Math.floor(1 / (map.step * this.scale)));
      for (let n = 0; n < tone!.hz.length; n += skip)
        context.lineTo(this.xOf(from + n * map.step), this.yOf(tone!.hz[n]));
      context.lineTo(this.xOf(from + tone!.hz.length * map.step), this.yOf(tone!.hz.at(-1)!));
      context.stroke();
    };
    map.pieces.forEach((piece, i) => {
      if (!piece.tone || !seen(piece)) return;
      const peak = piece.tone.amp.reduce((a, b) => Math.max(a, b), 0);
      const wide = 1.5 + 4 * Math.sqrt(peak / loudest);
      const sound = picking.soundOf(i);
      if (picking.chosen.has(i) || i === this.under) {
        context.strokeStyle = picking.chosen.has(i) ? "#ffffff" : "#ffffff80";
        context.lineWidth = wide + 3;
        line(piece);
      }
      context.strokeStyle = colour(sound);
      // Faint scraps step back.
      const strength = 0.45 + 0.55 * Math.min(1, (peak / loudest) ** 0.5 * 4);
      context.globalAlpha = (picking.sound(sound)?.keep ?? false) ? strength : 0.3;
      context.lineWidth = wide;
      line(piece);
      context.globalAlpha = 1;
    });
    context.lineWidth = 1.5;
    context.strokeStyle = "#ffffff";
    context.setLineDash([5, 4]);
    if (picking.area) context.strokeRect(...boxOf(picking.area));
    if (this.drag && !this.drag.seeks && !this.drag.pans)
      context.strokeRect(...boxOf(this.areaOf(this.drag)));
    context.setLineDash([]);
    context.restore();
    if (this.head !== null) {
      context.fillStyle = "#ff7b7b";
      context.fillRect(this.xOf(this.head) - 0.75, 0, 1.5, height);
    }
  }
}
