import type { Analysis } from "../analysis/analyzer";
import {
  addCut,
  cutUnder,
  moveEdge,
  removeCut,
  type Cut,
  type Recording,
} from "../model/recording";
import type { SoundProject } from "../model/SoundProject";
import { paintSound, Swings } from "./picture";

export interface RecordingHost {
  readonly project: SoundProject;
  /** The cut that is worked on; -1 for none. */
  readonly cut: number;
  /** The notes made from the chosen cut; `null` while there are none. */
  readonly heardNotes: Analysis | null;
  chooseCut(index: number): void;
  seek(seconds: number): void;
  describe(text: string): void;
}

const RULER = 22;
const SIDE = 12;
const NEAR = 7;
const STEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30, 60, 120];

interface Drag {
  move(x: number): void;
  end(): void;
  cancel(): void;
}

/** A recording's waveform with its cuts, and the notes heard in the chosen one. */
export class RecordingView {
  private from = 0;
  /** Pixels per second. */
  private scale = 100;
  private head = 0;
  private drag: Drag | null = null;
  private frame = 0;
  private audio: { samples: Float32Array; sampleRate: number; swings: Swings } | null = null;
  private fitted = false;

  constructor(
    private readonly wave: HTMLCanvasElement,
    private readonly notes: HTMLCanvasElement,
    private readonly host: RecordingHost
  ) {
    const resized = new ResizeObserver(() => {
      if (!this.fitted) this.fit();
      this.draw();
    });
    resized.observe(wave);
    resized.observe(notes);
    wave.addEventListener("pointerdown", (ev) => this.down(ev));
    wave.addEventListener("pointermove", (ev) => this.move(ev));
    wave.addEventListener("pointerup", () => this.up());
    wave.addEventListener("pointercancel", () => this.cancel());
    wave.addEventListener("pointerleave", () => host.describe(""));
    wave.addEventListener("wheel", (ev) => this.wheel(ev), { passive: false });
  }

  private get recording(): Recording | null {
    return this.host.project.recording;
  }

  /** The recording's samples, once they are read; `null` until then. */
  setAudio(audio: { samples: Float32Array; sampleRate: number } | null): void {
    this.audio = audio && { ...audio, swings: new Swings(audio.samples) };
    this.draw();
  }

  readonly xOf = (seconds: number) => SIDE + (seconds - this.from) * this.scale;
  private timeAt(x: number): number {
    const at = this.from + (x - SIDE) / this.scale;
    return Math.min(this.recording?.seconds ?? 0, Math.max(0, at));
  }

  fit(): void {
    const width = this.wave.clientWidth;
    this.from = 0;
    this.fitted = width > 2 * SIDE;
    if (!this.fitted) return;
    this.scale = (width - 2 * SIDE) / Math.max(0.02, this.recording?.seconds ?? 1);
    this.draw();
  }

  zoom(by: number, x = this.wave.clientWidth / 2): void {
    const at = this.from + (x - SIDE) / this.scale;
    this.scale = Math.min(200_000, Math.max(1, this.scale * by));
    this.from = Math.max(0, at - (x - SIDE) / this.scale);
    this.draw();
  }

  private wheel(ev: WheelEvent): void {
    ev.preventDefault();
    if (ev.ctrlKey || ev.metaKey) this.zoom(Math.exp(-ev.deltaY / 400), ev.offsetX);
    else {
      const last = Math.max(0, (this.recording?.seconds ?? 0) - 40 / this.scale);
      this.from = Math.min(last, Math.max(0, this.from + (ev.deltaX + ev.deltaY) / this.scale));
      this.draw();
    }
  }

  setHead(seconds: number): void {
    if (seconds === this.head) return;
    this.head = seconds;
    this.draw();
  }

  // ------------------------------------------------------------------ the pointer

  /** The cut's edge under the pointer; where two cuts meet, the one on the pointer's side. */
  private edgeAt(x: number): { index: number; edge: "start" | "end" } | null {
    let best: { index: number; edge: "start" | "end"; far: number } | null = null;
    this.recording?.cuts.forEach((cut, index) => {
      for (const edge of ["start", "end"] as const) {
        const by = x - this.xOf(cut[edge]);
        const inside = edge === "start" ? by >= 0 : by <= 0;
        const far = Math.abs(by) + (inside ? 0 : 0.5);
        if (Math.abs(by) <= NEAR && (!best || far < best.far)) best = { index, edge, far };
      }
    });
    return best;
  }

  private down(ev: PointerEvent): void {
    const { recording } = this;
    if (ev.button !== 0 || !recording) return;
    this.wave.setPointerCapture(ev.pointerId);
    const { offsetX: x, offsetY: y } = ev;
    const { project } = this.host;
    const seek = (to: number) => this.host.seek(this.timeAt(to));
    if (y < RULER) {
      this.drag = { move: seek, end: () => undefined, cancel: () => undefined };
      return seek(x);
    }
    const edge = this.edgeAt(x);
    if (edge) {
      this.host.chooseCut(edge.index);
      this.drag = {
        // A click alone moves nothing.
        move: (to) => {
          if (project.dragging || Math.abs(to - x) > 2)
            project.dragRecording(moveEdge(recording, edge.index, edge.edge, this.timeAt(to)));
        },
        end: () => project.endDrag(edge.edge === "start" ? "Move a start" : "Move an end"),
        cancel: () => project.endDrag(null),
      };
      return;
    }
    const start = this.timeAt(x);
    this.host.chooseCut(cutUnder(recording, start));
    this.host.seek(start);
    if (this.host.cut >= 0) return;
    // Between the cuts, a drag makes a new one.
    this.drag = {
      move: (to) => {
        if (!project.dragging && Math.abs(to - x) <= 3) return;
        const made = addCut(recording, start, this.timeAt(to), project.name);
        if (!made) return;
        project.dragRecording(made.recording);
        this.host.chooseCut(made.index);
      },
      end: () => project.endDrag("Add a cut"),
      cancel: () => project.endDrag(null),
    };
  }

  private move(ev: PointerEvent): void {
    const { offsetX: x, offsetY: y } = ev;
    if (this.drag) this.drag.move(x);
    else {
      this.wave.style.cursor =
        y < RULER ? "text" : this.edgeAt(x) ? "ew-resize" : this.recording ? "default" : "";
    }
    this.host.describe(`${this.timeAt(x).toFixed(3)} s`);
  }

  private up(): void {
    const { drag } = this;
    this.drag = null;
    drag?.end();
  }

  /** Takes back the drag that goes on; says whether there was one. */
  cancel(): boolean {
    const { drag } = this;
    this.drag = null;
    drag?.cancel();
    return drag !== null;
  }

  remove(): void {
    const { recording } = this;
    const { cut, project } = this.host;
    if (recording?.cuts[cut]) project.editRecording("Remove a cut", removeCut(recording, cut));
  }

  // ------------------------------------------------------------------ drawing

  draw(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (!this.recording) return;
      this.paintWave(this.recording);
      this.paintNotes(this.recording);
    });
  }

  private prepared(canvas: HTMLCanvasElement) {
    const { clientWidth: width, clientHeight: height } = canvas;
    const density = devicePixelRatio || 1;
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    const context = canvas.getContext("2d")!;
    context.scale(density, density);
    context.font = '11px "Segoe UI", system-ui, sans-serif';
    return { context, width, height };
  }

  private paintWave(recording: Recording): void {
    const { context, width, height } = this.prepared(this.wave);
    if (!width || !height) return;
    const { cuts } = recording;
    const step = STEPS.find((s) => s * this.scale >= 56) ?? 300;
    const digits = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
    for (let i = Math.ceil(this.from / step); this.xOf(i * step) < width; i++) {
      const x = Math.round(this.xOf(i * step));
      context.fillStyle = "#1f1f26";
      context.fillRect(x, RULER, 1, height);
      context.fillStyle = "#8a8a95";
      context.fillText(`${(i * step).toFixed(digits)} s`, x + 4, 15);
    }
    context.fillStyle = "#2a2a32";
    context.fillRect(0, RULER, width, 1);

    const box = ({ start, end }: Cut) => {
      const x = this.xOf(start);
      return [x, RULER + 8, Math.max(1, this.xOf(end) - x), height - RULER - 16] as const;
    };
    cuts.forEach((cut, i) => {
      context.fillStyle = cut.on ? (i === this.host.cut ? "#14295c" : "#111c36") : "#1b1b20";
      context.fillRect(...box(cut));
    });
    if (this.audio) {
      const { swings, sampleRate, samples } = this.audio;
      const middle = (RULER + height) / 2;
      const tallest = height - RULER - 56;
      for (let x = 0; x < width; x++) {
        const at = this.from + (x - SIDE) / this.scale;
        const from = at * sampleRate;
        if (from < 0 || from >= samples.length) continue;
        const peak = swings.between(from, from + sampleRate / this.scale);
        const tall = Math.max(1, Math.min(1, peak) * tallest);
        const on = cuts[cutUnder(recording, at)]?.on;
        context.fillStyle = on ? "#7aa8ff" : "#55555f";
        context.fillRect(x, middle - tall / 2, 1, tall);
      }
    }
    if (recording.noise) {
      // Where the noise was learned.
      const x = this.xOf(recording.noise.from);
      const wide = Math.max(2, this.xOf(recording.noise.to) - x);
      context.fillStyle = "#facc15";
      context.fillRect(x, height - 5, wide, 3);
    }
    cuts.forEach((cut, i) => {
      const chosen = i === this.host.cut;
      const [x, y, wide, tall] = box(cut);
      context.strokeStyle = chosen ? "#ffffff" : cut.on ? "#3b82f6" : "#55555f";
      context.lineWidth = chosen ? 1.5 : 1;
      context.strokeRect(x, y, wide, tall);
      context.save();
      context.beginPath();
      context.rect(x, y, wide, tall);
      context.clip();
      const { fadeIn = 0, fadeOut = 0 } = cut;
      context.strokeStyle = "#facc15";
      context.beginPath();
      if (fadeIn) {
        context.moveTo(x, y + tall);
        context.lineTo(x + fadeIn * this.scale, y);
      }
      if (fadeOut) {
        context.moveTo(x + wide - fadeOut * this.scale, y);
        context.lineTo(x + wide, y + tall);
      }
      context.stroke();
      context.fillStyle = cut.on ? "#ffffff" : "#c4c4cf";
      context.fillText(cut.name, x + 6, y + 15);
      context.restore();
    });
    context.fillStyle = "#ff7b7b";
    context.fillRect(this.xOf(this.head) - 0.75, 0, 1.5, height);
  }

  private paintNotes(recording: Recording): void {
    const { context, width, height } = this.prepared(this.notes);
    const cut = recording.cuts[this.host.cut];
    const { heardNotes } = this.host;
    if (!cut || !heardNotes || !width || !height) return;
    paintSound(context, heardNotes.asset, {
      width,
      height,
      heard: heardNotes.pitchFrames,
      seconds: cut.end - cut.start,
    });
  }
}
