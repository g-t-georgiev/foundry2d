import type { Sprite } from "../model/Sprite";
import { tagAt, tagFrames } from "../model/tags";
import { FrameCompositor, fitScale } from "./frameRendering";

/**
 * Looping animation preview: the tag the current frame is in, or every
 * frame when it is in none. Each frame is shown for its own duration;
 * single-frame sprites just show the image. Pausing shows the current frame.
 */
export default class AnimationPreview {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly compositor = new FrameCompositor();
  private playing = true;
  private frame = 0;
  /** What plays, in order, and where it is. */
  private order: number[] = [0];
  private step = 0;
  private frameStart = 0;
  private rafId = 0;
  private dirty = true;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly sprite: Sprite,
    private readonly toggle: HTMLButtonElement | null,
    /** Names the tag that plays. */
    private readonly label: HTMLElement | null = null
  ) {
    this.ctx = canvas.getContext("2d")!;
    toggle?.addEventListener("click", () => this.setPlaying(!this.playing));
    new ResizeObserver(() => this.invalidate()).observe(canvas.parentElement ?? canvas);
    this.loop = this.loop.bind(this);
    this.rafId = requestAnimationFrame(this.loop);
    this.updateToggle();
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  setPlaying(playing: boolean): void {
    this.playing = playing;
    this.frameStart = performance.now();
    this.updateToggle();
    this.invalidate();
  }

  /** Redraw on the next frame (pixels or frame list changed). */
  invalidate(): void {
    this.dirty = true;
  }

  /** The tags, the frames or the current frame changed: maybe something else plays now. */
  updateRange(): void {
    const { sprite } = this;
    const tag = tagAt(sprite.tags, sprite.currentIndex);
    const order = tag ? tagFrames(tag) : sprite.frames.map((_, i) => i);
    if (this.label) this.label.textContent = tag ? `· ${tag.name}` : "";
    this.invalidate();
    if (order.join() === this.order.join()) return;
    this.order = order;
    this.step = 0;
    this.frameStart = performance.now();
  }

  destroy(): void {
    cancelAnimationFrame(this.rafId);
  }

  private updateToggle(): void {
    if (!this.toggle) return;
    this.toggle.textContent = this.playing ? "❚❚" : "▶";
    this.toggle.title = this.playing ? "Pause preview" : "Play preview";
    this.toggle.setAttribute("aria-label", this.toggle.title);
  }

  private loop(now: number): void {
    this.rafId = requestAnimationFrame(this.loop);
    const { sprite } = this;
    const { order } = this;

    if (!this.playing || sprite.frames.length === 1) {
      if (this.frame !== sprite.currentIndex) {
        this.frame = sprite.currentIndex;
        this.dirty = true;
      }
    } else {
      if (now - this.frameStart >= sprite.frameDuration(order[this.step])) {
        this.step = (this.step + 1) % order.length;
        this.frameStart = now;
      }
      if (this.frame !== order[this.step]) {
        this.frame = order[this.step];
        this.dirty = true;
      }
    }
    if (this.dirty) this.draw();
  }

  private draw(): void {
    this.dirty = false;
    const { sprite, canvas, ctx } = this;
    const box = canvas.parentElement ?? canvas;
    const dpr = window.devicePixelRatio || 1;
    const scale = fitScale(sprite.width, sprite.height, box.clientWidth, box.clientHeight);
    const w = Math.max(1, Math.round(sprite.width * scale));
    const h = Math.max(1, Math.round(sprite.height * scale));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const frame = sprite.frames[Math.min(this.frame, sprite.frames.length - 1)];
    this.compositor.draw(ctx, frame, 0, 0, canvas.width, canvas.height);
    this.compositor.prune(sprite.frames);
  }
}
