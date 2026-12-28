import type { Analysis, SegmentationOptions } from "./analyzer";
import type { Lifted, Part, SoundMap } from "./apart";
import type { Band, Noise } from "./clean";
import type { SoundAsset } from "@gs2d/contracts";
import type { Detail } from "./partials";
import { runJob, type Request, type Results, type Span } from "./jobs";
import type { Reply } from "./worker";

/** Both ears as one, and each by itself unless they hear the same. */
export interface Ears {
  samples: Float32Array<ArrayBuffer>;
  ears: readonly Float32Array<ArrayBuffer>[];
}

interface Pending {
  request: Request;
  resolve: (result: never) => void;
  reject: (error: Error) => void;
}

/**
 * Finds sounds and notes in recordings, in a worker, so that the page never
 * waits for it. Where the worker can't start (or dies), the page does it.
 */
export class Analyst {
  private worker: Worker | null = null;
  /** Set once the worker is given up on. */
  private alone = false;
  private readonly pending = new Map<number, Pending>();
  private next = 0;

  notes(
    samples: Float32Array,
    sampleRate: number,
    { id, name }: { id: string; name: string }
  ): Promise<Analysis> {
    return this.run({ type: "notes", samples, sampleRate, id, name });
  }

  find(
    samples: Float32Array,
    sampleRate: number,
    options: Partial<SegmentationOptions>,
    join: boolean
  ): Promise<Span[]> {
    return this.run({ type: "find", samples, sampleRate, options, join });
  }

  partials(
    samples: Float32Array,
    sampleRate: number,
    { id, name }: { id: string; name: string },
    detail: Detail
  ): Promise<SoundAsset> {
    return this.run({ type: "partials", samples, sampleRate, id, name, detail });
  }

  like(samples: Float32Array, other: Float32Array, sampleRate: number): Promise<number> {
    return this.run({ type: "like", samples, other, sampleRate });
  }

  clean(
    samples: Float32Array,
    sampleRate: number,
    what: { noise?: Noise; band?: Band }
  ): Promise<Float32Array<ArrayBuffer>> {
    return this.run({ type: "clean", samples, sampleRate, noise: what.noise, band: what.band });
  }

  /** `key` names what is taken apart, for `lift` to pick from. */
  map(
    { samples, ears }: Ears,
    sampleRate: number,
    key: string,
    fineness: number
  ): Promise<SoundMap> {
    return this.run({ type: "map", samples, ears, sampleRate, key, fineness });
  }

  lift({ samples, ears }: Ears, sampleRate: number, key: string, what: Lifted): Promise<Part> {
    return this.run({ type: "lift", samples, ears, sampleRate, key, what });
  }

  private run<T extends Request>(request: T): Promise<Results[T["type"]]> {
    if (!this.worker && !this.alone) this.start();
    return new Promise((resolve, reject) => {
      const pending: Pending = { request, resolve: resolve, reject };
      if (!this.worker) return runHere(pending);
      const id = this.next++;
      this.pending.set(id, pending);
      this.worker.postMessage({ id, request });
    });
  }

  private start(): void {
    try {
      const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        const job = this.pending.get(data.id);
        this.pending.delete(data.id);
        if ("error" in data) job?.reject(new Error(data.error));
        else job?.resolve(data.result as never);
      };
      worker.onerror = (ev) => {
        ev.preventDefault();
        this.giveUp();
      };
      this.worker = worker;
    } catch {
      this.alone = true;
    }
  }

  /** Ends its worker, with all it remembers; the next question starts another. */
  rest(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const { reject } of this.pending.values()) reject(new Error("It was stopped."));
    this.pending.clear();
  }

  private giveUp(): void {
    this.worker?.terminate();
    this.worker = null;
    this.alone = true;
    const unfinished = [...this.pending.values()];
    this.pending.clear();
    for (const job of unfinished) runHere(job);
  }
}

function runHere({ request, resolve, reject }: Pending): void {
  try {
    resolve(runJob(request) as never);
  } catch (error) {
    reject(error as Error);
  }
}
