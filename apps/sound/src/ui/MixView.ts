import {
  changeLane,
  heardFor,
  laneEnd,
  mixSeconds,
  trimEnd,
  trimStart,
  type Mix,
} from "../model/mix";
import type { SoundProject } from "../model/SoundProject";
import { soundColour, Swings } from "./picture";

export interface MixHost {
  readonly project: SoundProject;
  /** The lane that is worked on; -1 for none. */
  readonly lane: number;
  chooseLane(index: number): void;
  seek(seconds: number): void;
  describe(text: string): void;
  isSilentLane(index: number): boolean;
}

const RULER = 22;
const SIDE = 12;
const NEAR = 7;
/** How near an edge catches another lane's, or the red line. */
const CATCH = 6;
const STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30, 60];

type Hold = "move" | "start" | "end" | "fadeIn" | "fadeOut";
const LABELS: Readonly<Record<Hold, string>> = {
  move: "Move a lane",
  start: "Trim a start",
  end: "Trim an end",
  fadeIn: "Change a fade",
  fadeOut: "Change a fade",
};

interface Drag {
  mix: Mix;
  lane: number;
  hold: Hold;
  x: number;
}

/** The lanes of a mix over time, to move, trim and fade. */
export class MixView {
  private from = 0;
  private scale = 100;
  private top = 0;
  private head = 0;
  private drag: Drag | null = null;
  private seeking = false;
  private frame = 0;
  private readonly swings = new WeakMap<Float32Array, Swings>();
  private samples: readonly (Float32Array | null)[] = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly host: MixHost
  ) {
    new ResizeObserver(() => this.draw()).observe(canvas);
    canvas.addEventListener("pointerdown", (ev) => this.down(ev));
    canvas.addEventListener("pointermove", (ev) => this.move(ev));
    canvas.addEventListener("pointerup", () => this.up());
    canvas.addEventListener("pointercancel", () => this.cancel());
    canvas.addEventListener("pointerleave", () => host.describe(""));
    canvas.addEventListener("wheel", (ev) => this.wheel(ev), { passive: false });
  }

  private get mix(): Mix | null {
    return this.host.project.mix;
  }

  /** The lanes' samples, one ear of each, in their order; `null` until they are read. */
  setSamples(samples: readonly (Float32Array | null)[]): void {
    this.samples = samples;
    this.draw();
  }

  readonly xOf = (seconds: number) => SIDE + (seconds - this.from) * this.scale;
  private timeAt = (x: number) => Math.max(0, this.from + (x - SIDE) / this.scale);

  private get tall(): number {
    const count = Math.max(1, this.mix?.lanes.length ?? 1);
    return Math.min(110, Math.max(46, (this.canvas.clientHeight - RULER) / count));
  }

  /** A lane's box on the canvas. */
  boxOf(index: number) {
    const lane = this.mix!.lanes[index];
    const { tall } = this;
    return {
      x: this.xOf(lane.at),
      y: RULER + index * tall - this.top + 3,
      width: Math.max(4, heardFor(lane) * this.scale),
      height: tall - 6,
    };
  }

  fit(): void {
    this.from = 0;
    this.top = 0;
    const seconds = Math.max(1, this.mix ? Math.max(0, ...this.mix.lanes.map(laneEnd)) : 1);
    this.scale = Math.max(50, this.canvas.clientWidth - 2 * SIDE) / (seconds * 1.05);
    this.draw();
  }

  zoom(by: number, x = this.canvas.clientWidth / 2): void {
    const at = this.from + (x - SIDE) / this.scale;
    this.scale = Math.min(50_000, Math.max(1, this.scale * by));
    this.from = Math.max(0, at - (x - SIDE) / this.scale);
    this.draw();
  }

  private wheel(ev: WheelEvent): void {
    ev.preventDefault();
    if (ev.ctrlKey || ev.metaKey) return this.zoom(Math.exp(-ev.deltaY / 400), ev.offsetX);
    const over = (this.mix?.lanes.length ?? 0) * this.tall + RULER - this.canvas.clientHeight;
    // Down the lanes while there are more, or else along the time.
    if (over > 0 && !ev.shiftKey) this.top = Math.min(over, Math.max(0, this.top + ev.deltaY));
    this.from = Math.max(
      0,
      this.from + (ev.deltaX + (over > 0 && !ev.shiftKey ? 0 : ev.deltaY)) / this.scale
    );
    this.draw();
  }

  setHead(seconds: number): void {
    if (seconds === this.head) return;
    this.head = seconds;
    this.draw();
  }

  // ------------------------------------------------------------------ the pointer

  private holdAt(x: number, y: number): { lane: number; hold: Hold } | null {
    const lane = Math.floor((y + this.top - RULER) / this.tall);
    const known = this.mix?.lanes[lane];
    if (!known || y < RULER) return null;
    const box = this.boxOf(lane);
    const right = box.x + box.width;
    if (x < box.x - NEAR || x > right + NEAR) return null;
    // The fades are held at the top, the ends below.
    if (y < box.y + 12) {
      const from = box.x + (known.fadeIn ?? 0) * this.scale;
      const to = right - (known.fadeOut ?? 0) * this.scale;
      if (Math.abs(x - from) <= NEAR) return { lane, hold: "fadeIn" };
      if (Math.abs(x - to) <= NEAR) return { lane, hold: "fadeOut" };
    }
    if (Math.abs(x - box.x) <= NEAR && box.width > 3 * NEAR) return { lane, hold: "start" };
    if (Math.abs(x - right) <= NEAR) return { lane, hold: "end" };
    return { lane, hold: "move" };
  }

  private down(ev: PointerEvent): void {
    const { mix } = this;
    if (ev.button !== 0 || !mix) return;
    this.canvas.setPointerCapture(ev.pointerId);
    const { offsetX: x, offsetY: y } = ev;
    const held = this.holdAt(x, y);
    if (y < RULER || !held) {
      this.seeking = true;
      return this.host.seek(this.timeAt(x));
    }
    this.host.chooseLane(held.lane);
    this.drag = { mix, ...held, x };
  }

  /** A time near another lane's edge, the start or the red line is that one. */
  private caught(at: number, lane: number): number {
    const places = [
      0,
      this.head,
      ...this.drag!.mix.lanes.flatMap((l, i) => (i === lane ? [] : [l.at, laneEnd(l)])),
    ];
    const near = places.reduce((a, b) => (Math.abs(b - at) < Math.abs(a - at) ? b : a));
    return Math.abs(near - at) * this.scale <= CATCH ? near : at;
  }

  private move(ev: PointerEvent): void {
    const { offsetX: x, offsetY: y } = ev;
    this.host.describe(`${this.timeAt(x).toFixed(3)} s`);
    if (this.seeking) return this.host.seek(this.timeAt(x));
    const { drag } = this;
    if (!drag) {
      const held = this.holdAt(x, y);
      const cursors = { move: "grab", start: "ew-resize", end: "ew-resize" } as const;
      this.canvas.style.cursor =
        y < RULER ? "text" : !held ? "" : (cursors[held.hold as "move"] ?? "col-resize");
      return;
    }
    const { project } = this.host;
    if (!project.dragging && Math.abs(x - drag.x) <= 2) return;
    const { mix, lane: index, hold } = drag;
    const lane = mix.lanes[index];
    const by = (x - drag.x) / this.scale;
    const snap = (at: number) => (ev.altKey ? at : this.caught(at, index));
    const long = heardFor(lane);
    const next = () => {
      if (hold === "start") return trimStart(mix, index, snap(lane.at + by));
      if (hold === "end") return trimEnd(mix, index, snap(laneEnd(lane) + by));
      const fade = (now = 0, change: number) => Math.max(0, Math.min(long, now + change));
      if (hold === "fadeIn")
        return changeLane(mix, index, { fadeIn: Number(fade(lane.fadeIn, by).toFixed(3)) });
      if (hold === "fadeOut")
        return changeLane(mix, index, { fadeOut: Number(fade(lane.fadeOut, -by).toFixed(3)) });
      // Its start or its end is caught, whichever is nearer to something.
      const at = lane.at + by;
      const [first, last] = [snap(at), snap(at + long) - long];
      const byEnd = first === at ? last : first;
      return changeLane(mix, index, { at: byEnd });
    };
    project.dragMix(next());
  }

  private up(): void {
    this.seeking = false;
    const { drag } = this;
    this.drag = null;
    if (drag) this.host.project.endDrag(LABELS[drag.hold]);
  }

  cancel(): boolean {
    const { drag } = this;
    this.seeking = false;
    this.drag = null;
    if (drag) this.host.project.endDrag(null);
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

  private swingsOf(samples: Float32Array): Swings {
    let made = this.swings.get(samples);
    if (!made) this.swings.set(samples, (made = new Swings(samples)));
    return made;
  }

  private paint(): void {
    const { canvas, mix } = this;
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!mix || !width || !height) return;
    const density = devicePixelRatio || 1;
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    const context = canvas.getContext("2d")!;
    context.scale(density, density);
    context.font = '11px "Segoe UI", system-ui, sans-serif';
    const end = this.xOf(mixSeconds(mix));
    context.save();
    context.beginPath();
    context.rect(0, RULER, width, height);
    context.clip();
    // As tall as the loudest of them allows.
    const tallest = mix.lanes.reduce((most, lane, i) => {
      const samples = this.samples[i];
      if (!samples || lane.muted) return most;
      return Math.max(most, this.swingsOf(samples).between(0, samples.length) * lane.level);
    }, 0.02);
    mix.lanes.forEach((lane, i) => {
      const { x, y, width: wide, height: tall } = this.boxOf(i);
      if (y > height || y + tall < RULER) return;
      const silent = this.host.isSilentLane(i);
      const colour = silent ? "#55555f" : soundColour(i);
      const chosen = i === this.host.lane;
      context.fillStyle = chosen ? "#ffffff0d" : "#ffffff05";
      context.fillRect(0, y - 3, width, tall + 6);
      context.fillStyle = `${colour}2e`;
      context.fillRect(x, y, wide, tall);
      const samples = this.samples[i];
      if (samples) {
        const swings = this.swingsOf(samples);
        const { speed = 1, times = 1, start, seconds } = lane;
        const each = samples.length / seconds;
        const round = lane.end - start;
        const step = speed / this.scale;
        context.fillStyle = colour;
        for (let px = Math.max(0, Math.floor(x)); px < Math.min(width, x + wide); px++) {
          const into = (px - x) * step;
          if (into < 0 || into >= round * times) continue;
          const at = (start + (into % round)) * each;
          const long = heardFor(lane);
          const time = into / speed;
          const swell = lane.fadeIn ? Math.min(1, time / lane.fadeIn) : 1;
          const away = lane.fadeOut ? Math.min(1, (long - time) / lane.fadeOut) : 1;
          const peak = swings.between(at, at + step * each) * lane.level * swell * away;
          const part = Math.min(1, peak / Math.min(1, tallest));
          const high = Math.max(1, part * (tall - 18));
          context.fillRect(px, y + 15 + (tall - 18 - high) / 2, 1, high);
        }
        // Where it starts again.
        context.fillStyle = "#ffffff50";
        for (let n = 1; n < times; n++)
          context.fillRect(x + ((n * round) / speed) * this.scale, y, 1, tall);
      }
      context.strokeStyle = chosen ? "#ffffff" : colour;
      context.lineWidth = chosen ? 1.5 : 1;
      context.strokeRect(x, y, wide, tall);
      const [fadeIn, fadeOut] = [lane.fadeIn ?? 0, lane.fadeOut ?? 0].map((s) => s * this.scale);
      context.strokeStyle = "#facc15";
      context.beginPath();
      if (fadeIn) {
        context.moveTo(x, y + tall);
        context.lineTo(x + fadeIn, y);
      }
      if (fadeOut) {
        context.moveTo(x + wide - fadeOut, y);
        context.lineTo(x + wide, y + tall);
      }
      context.stroke();
      if (chosen) {
        context.fillStyle = "#facc15";
        context.fillRect(x + fadeIn - 3, y - 1, 7, 7);
        context.fillRect(x + wide - fadeOut - 4, y - 1, 7, 7);
      }
      context.save();
      context.beginPath();
      context.rect(x, y, wide, tall);
      context.clip();
      context.fillStyle = silent ? "#8a8a95" : "#ffffff";
      context.fillText(lane.name, Math.max(x, 0) + 9, y + 12);
      context.restore();
    });
    context.restore();
    const step = STEPS.find((s) => s * this.scale >= 56) ?? 300;
    const digits = step < 0.1 ? 2 : step < 1 ? 1 : 0;
    for (let i = Math.ceil(this.from / step); this.xOf(i * step) < width; i++) {
      const x = Math.round(this.xOf(i * step));
      context.fillStyle = "#ffffff10";
      context.fillRect(x, RULER, 1, height);
      context.fillStyle = "#8a8a95";
      context.fillText(`${(i * step).toFixed(digits)} s`, x + 4, 15);
    }
    context.fillStyle = "#2a2a32";
    context.fillRect(0, RULER, width, 1);
    // What comes after the mix's end.
    context.fillStyle = "#00000050";
    if (end < width) context.fillRect(Math.max(0, end), RULER, width, height);
    context.fillStyle = "#ff7b7b";
    context.fillRect(this.xOf(this.head) - 0.75, 0, 1.5, height);
  }
}
