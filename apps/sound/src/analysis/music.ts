import { SAMPLE_RATE } from "@gs2d/sound-engine";
import type { Ears } from "./Analyst";
import type { Part } from "./apart";
import { MODEL_RATE, STEMS } from "./stems";
import type { StemsReply, StemsRequest } from "./stemsWorker";

/** Below this, a stem is only what the model wasn't sure about. */
const SILENT = 1e-3;

type Samples = Float32Array<ArrayBuffer>;

async function resampled(ears: readonly Float32Array[], from: number, to: number, length: number) {
  const context = new OfflineAudioContext(ears.length, length, to);
  const buffer = context.createBuffer(ears.length, ears[0].length, from);
  ears.forEach((ear, i) => buffer.copyToChannel(Float32Array.from(ear), i));
  const source = new AudioBufferSourceNode(context, { buffer });
  source.connect(context.destination);
  source.start();
  const heard = await context.startRendering();
  return ears.map((_, i) => heard.getChannelData(i));
}

/** Runs the model in a worker of its own, which ends with it and gives its memory back. */
function inWorker(
  request: StemsRequest,
  progress: (part: number) => void,
  signal: AbortSignal
): Promise<Float32Array[][]> {
  return new Promise<Float32Array[][]>((resolve, reject) => {
    const worker = new Worker(new URL("./stemsWorker.ts", import.meta.url), { type: "module" });
    const end = (then: () => void) => {
      worker.terminate();
      signal.removeEventListener("abort", stopped);
      then();
    };
    const stopped = () => end(() => reject(new DOMException("Stopped.", "AbortError")));
    signal.addEventListener("abort", stopped);
    if (signal.aborted) return stopped();
    worker.onmessage = ({ data }: MessageEvent<StemsReply>) => {
      if ("progress" in data) progress(data.progress);
      else if ("error" in data) end(() => reject(new Error(data.error)));
      else end(() => resolve(data.stems));
    };
    worker.onerror = (ev) => {
      ev.preventDefault();
      end(() =>
        reject(new Error("The model couldn't be run here. It needs about 2 GB of memory."))
      );
    };
    worker.postMessage(request, [request.model]);
  });
}

export interface Stem {
  name: string;
  part: Part;
}

/**
 * Drums, bass, voice and the rest of a recording. All of them together are
 * the recording again: the rest is whatever the others left.
 */
export async function takeMusicApart(
  { samples, ears }: Ears,
  model: ArrayBuffer,
  progress: (part: number) => void,
  signal: AbortSignal
): Promise<Stem[]> {
  const own: readonly Samples[] = ears.length ? ears : [samples];
  const { length } = samples;
  const there = Math.ceil((length * MODEL_RATE) / SAMPLE_RATE);
  const [left, right = left] = await resampled(own, SAMPLE_RATE, MODEL_RATE, there);
  const found = await inWorker({ model, ears: [left, right] }, progress, signal);

  const rest = own.map((ear) => ear.slice());
  const stems: Stem[] = [];
  const add = (name: string, heard: Samples[]) => {
    const [l, r = l] = heard;
    const part: Part = {
      kind: "tune",
      at: 0,
      samples: r === l ? l : l.map((v, i) => (v + r[i]) / 2),
      ...(ears.length ? { ears: heard } : {}),
    };
    stems.push({ name, part });
  };
  for (const [i, name] of STEMS.entries()) {
    const [l, r] = found[i];
    // A recording of one ear was given to both.
    const given = ears.length ? [l, r] : [l.map((v, n) => (v + r[n]) / 2)];
    if (name === "Other" || !given.some((ear) => ear.some((v) => Math.abs(v) > SILENT))) continue;
    const heard = await resampled(given, MODEL_RATE, SAMPLE_RATE, length);
    heard.forEach((ear, e) => ear.forEach((v, n) => (rest[e][n] -= v)));
    add(name, heard);
  }
  if (rest.some((ear) => ear.some((v) => Math.abs(v) > SILENT))) add("The rest", rest);
  return stems;
}
