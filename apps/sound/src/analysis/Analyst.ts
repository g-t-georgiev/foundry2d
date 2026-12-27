import type { Analysis, SegmentationOptions } from "./analyzer";
import type { Noise } from "./clean";
import { runJob, type Request, type Results, type Span } from "./jobs";
import type { Reply } from "./worker";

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
    options: Partial<SegmentationOptions>
  ): Promise<Span[]> {
    return this.run({ type: "find", samples, sampleRate, options });
  }

  clean(
    samples: Float32Array,
    sampleRate: number,
    noise: Noise
  ): Promise<Float32Array<ArrayBuffer>> {
    return this.run({ type: "clean", samples, sampleRate, noise });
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
