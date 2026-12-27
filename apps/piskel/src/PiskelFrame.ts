import { Sprite } from "../../pixel/src/model/Sprite";
import { exactPixels, followFrames, speedFor, type FrameIds, type Kept } from "./keep";

/* The parts of Piskel 0.14.0 used here, which its page has as globals. */

interface PiskelPicture {
  id: number;
  pixels: Uint32Array;
}
interface PiskelLayer {
  frames: PiskelPicture[];
  getName(): string;
  getOpacity(): number;
  setOpacity(opacity: number): void;
}
interface PiskelSprite {
  getLayers(): PiskelLayer[];
  getWidth(): number;
  getHeight(): number;
  getFPS(): number;
}
interface PiskelWindow extends Window {
  $: { subscribe(event: string, heard: () => void): void; publish(event: string): void };
  pskl: {
    app: {
      piskelController: {
        getPiskel(): PiskelSprite;
        getCurrentFrameIndex(): number;
        setPiskel(piskel: PiskelSprite, options?: { preserveState?: boolean }): void;
      };
      historyService?: {
        stateQueue: unknown[];
        currentIndex: number;
        getCurrentStateId(): string | false;
        undo(): void;
        redo(): void;
      };
      savedStatusService: { isDirty(): boolean };
      backupService: { backup(): void };
    };
    utils: { FrameUtils: { removeTransparency(frame: PiskelPicture): void } };
    model: {
      Layer: { fromFrames(name: string, frames: PiskelPicture[]): PiskelLayer };
      Frame: { fromPixelGrid(pixels: Uint32Array, width: number, height: number): PiskelPicture };
      Piskel: { fromLayers(layers: PiskelLayer[], fps: number, about: object): PiskelSprite };
      piskel: { Descriptor: new (name: string, description: string) => object };
    };
  };
}

/** How long Piskel's page may take to start. */
const STARTS = 20_000;

/** What of Piskel's page the studio does itself: its head, and saving. */
const OWN_LOOK = `
  .fake-piskelapp-header, [data-setting="save"] { display: none !important; }
  #main-wrapper { margin-top: 0 !important; }
  #dialog-container-wrapper:has(.unsupported-browser) { display: none !important; }
`;

/** Piskel in a frame of the page, with the drawing it was given. */
export class PiskelFrame {
  /** The drawing as it was opened. */
  private opened = Sprite.create(1, 1);
  private kept: Kept = { frames: [], tags: [] };
  private ids: FrameIds = [];
  private speed = 0;
  /** What was kept at each step of Piskel's history. */
  private steps = new Map<string, Kept>();
  private loading = false;

  private constructor(
    private readonly page: PiskelWindow,
    private readonly changed: () => void
  ) {
    const { app } = page.pskl;
    // The studio asks about unsaved work, and keeps it, itself.
    app.savedStatusService.isDirty = () => false;
    app.backupService.backup = () => undefined;
    // Its undo would make half-transparent pixels solid, or clear them.
    page.pskl.utils.FrameUtils.removeTransparency = () => undefined;
    page.$.subscribe("HISTORY_STATE_SAVED", () => {
      if (!this.loading) this.step(followFrames(this.kept, this.ids, this.frameIds()));
    });
    page.$.subscribe("HISTORY_STATE_LOADED", () => {
      this.step(this.steps.get(this.stepId) ?? this.kept);
    });
    page.$.subscribe("FPS_CHANGED", () => {
      if (!this.loading) this.changed();
    });
  }

  static async start(frame: HTMLIFrameElement, changed: () => void): Promise<PiskelFrame> {
    for (const until = Date.now() + STARTS; Date.now() < until;) {
      const page = frame.contentWindow as unknown as PiskelWindow | null;
      if (page?.pskl?.app?.historyService?.stateQueue?.length) {
        const style = page.document.createElement("style");
        style.textContent = OWN_LOOK;
        page.document.head.append(style);
        // Piskel warns of the web view of macOS and Linux, though it works there.
        if (page.document.querySelector("#dialog-container.unsupported-browser")) {
          page.$.publish("DIALOG_HIDE");
        }
        page.dispatchEvent(new Event("resize"));
        return new PiskelFrame(page, changed);
      }
      await new Promise((resolve) => setTimeout(resolve, 30));
    }
    throw new Error("Piskel didn't start.");
  }

  get window(): Window {
    return this.page;
  }

  private get history() {
    return this.page.pskl.app.historyService!;
  }

  private get stepId(): string {
    return String(this.history.getCurrentStateId());
  }

  private get piskel(): PiskelSprite {
    return this.page.pskl.app.piskelController.getPiskel();
  }

  private frameIds(): FrameIds {
    const layers = this.piskel.getLayers();
    return layers[0].frames.map((_, i) => layers.map((l) => l.frames[i].id));
  }

  private step(kept: Kept): void {
    this.kept = kept;
    this.ids = this.frameIds();
    this.steps.set(this.stepId, kept);
    this.changed();
  }

  /** Shows a drawing. With `asStep` it is a step of Piskel's history; else that begins with it. */
  load(sprite: Sprite, name: string, asStep = false): void {
    const { model, app } = this.page.pskl;
    const { width, height } = sprite;
    const layers = sprite.doc.layers.map((layer, l) => {
      const shown = model.Layer.fromFrames(
        layer.name,
        sprite.frames.map((f) => model.Frame.fromPixelGrid(f.doc.layers[l].data, width, height))
      );
      // Piskel hides no layers: a see-through one looks the same.
      shown.setOpacity(layer.visible ? layer.opacity : 0);
      return shown;
    });
    this.loading = true;
    try {
      this.opened = sprite;
      this.speed = speedFor(sprite.frames.map((_, i) => sprite.frameDuration(i)));
      if (!asStep) {
        this.steps.clear();
        this.history.stateQueue = [];
        this.history.currentIndex = -1;
      }
      const about = new model.piskel.Descriptor(name, "");
      app.piskelController.setPiskel(model.Piskel.fromLayers(layers, this.speed, about), {
        preserveState: asStep,
      });
      this.page.$.publish("FPS_CHANGED");
    } finally {
      this.loading = false;
    }
    this.kept = {
      frames: sprite.frames.map(({ duration }, source) => ({ source, duration })),
      tags: sprite.tags,
    };
    this.ids = this.frameIds();
    this.steps.set(this.stepId, this.kept);
  }

  get currentFrame(): number {
    return this.page.pskl.app.piskelController.getCurrentFrameIndex();
  }

  /** What the drawing has that Piskel doesn't show. */
  get keeps(): { tags: string[]; frameTimes: boolean; hidden: number } {
    const { tags, frames } = this.kept;
    return {
      tags: tags.map((t) => t.name),
      frameTimes: this.piskel.getFPS() === this.speed && frames.some((f) => f.duration !== null),
      hidden: this.opened.doc.layers.filter((l) => !l.visible).length,
    };
  }

  undo(): void {
    this.history.undo();
  }

  redo(): void {
    this.history.redo();
  }

  /** The drawing as it is in Piskel now, with what the studio kept for it. */
  read(): Sprite {
    const { piskel, opened, kept } = this;
    const layers = piskel.getLayers();
    // Layers are known by their name, the second "Layer 1" as the second.
    const names = layers.map((l) => l.getName());
    const before = names.map((name, l) => {
      const nth = names.slice(0, l).filter((n) => n === name).length;
      return opened.doc.layers
        .map((layer, i) => ({ layer, i }))
        .filter(({ layer }) => layer.name === name)[nth];
    });
    const newSpeed = piskel.getFPS() !== this.speed;
    const sprite = Sprite.fromFrames(
      layers[0].frames.map((_, f) => {
        const { source, duration } = kept.frames[f];
        const doc = Sprite.emptyDocument(piskel.getWidth(), piskel.getHeight());
        for (const [l, layer] of layers.entries()) {
          const was = before[l];
          const hidden = was?.layer.visible === false && layer.getOpacity() === 0;
          const own = source === null ? undefined : opened.frames[source];
          // Copied into this page's own kind of array.
          const pixels = new Uint32Array(layer.frames[f].pixels);
          doc.addLayer({
            id: `layer_${l + 1}`,
            name: layer.getName(),
            visible: !hidden,
            locked: was?.layer.locked ?? false,
            opacity: hidden ? was.layer.opacity : layer.getOpacity(),
            activate: false,
            data: exactPixels(pixels, was && own?.doc.layers[was.i].data),
          });
        }
        doc.setActiveLayer(doc.layers.at(-1)!.id);
        return { doc, duration: newSpeed ? null : duration };
      }),
      newSpeed ? piskel.getFPS() : opened.fps
    );
    sprite.tags = kept.tags;
    sprite.palette = [...opened.palette];
    sprite.drawing = opened.drawing;
    return sprite;
  }
}
