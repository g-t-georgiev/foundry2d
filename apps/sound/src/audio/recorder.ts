import { call, isNative } from "@gs2d/workspace";
import { SAMPLE_RATE, type Rendered } from "@gs2d/sound-engine";
import { peakOf } from "./wav";

/*
 * Records from a microphone, through the browser, or what the computer
 * plays, through the desktop app (its other side is recorder.rs).
 */

/** Longer takes would make a file larger than the tool opens. */
export const LONGEST_TAKE = 4 * 60;

/** A recording that goes on. */
export interface Take {
  /** The loudest sample since the last call, and the seconds so far. */
  level(): Promise<{ seconds: number; peak: number; lost?: boolean }>;
  /** Ends it and gives what was heard. */
  stop(): Promise<Rendered>;
  /** Ends it for nothing. */
  cancel(): void;
}

/** Sends on what it hears, some at once: 128 samples are 375 messages a second. */
const WORKLET = `registerProcessor("take", class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.parts = [];
    this.port.onmessage = () => { this.send(); this.port.postMessage(null); };
  }
  send() {
    if (this.parts.length) this.port.postMessage(this.parts);
    this.parts = [];
  }
  process([input]) {
    if (input.length) this.parts.push(input.slice(0, 2).map((ear) => ear.slice()));
    if (this.parts.length >= 16) this.send();
    return true;
  }
});`;

/** Blocks of samples in one piece; one ear when both hear the same. */
export function joined(blocks: readonly Float32Array[][], sampleRate: number): Rendered {
  const length = blocks.reduce((sum, [left]) => sum + left.length, 0);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  let at = 0;
  for (const [l, r = l] of blocks) {
    left.set(l, at);
    right.set(r, at);
    at += l.length;
  }
  const same = left.every((v, i) => v === right[i]);
  return { channels: same ? [left] : [left, right], sampleRate, loops: false };
}

export interface Microphone {
  id: string;
  name: string;
}

/** The microphones; without names until one was allowed. */
export async function microphones(): Promise<Microphone[]> {
  const devices = (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) ?? [];
  // "default" and "communications" are other names of one that is listed.
  const own = devices.filter(
    (d) => d.kind === "audioinput" && !["", "default", "communications"].includes(d.deviceId)
  );
  return own.map((d, i) => ({ id: d.deviceId, name: d.label || `Microphone ${i + 1}` }));
}

const REFUSED: Readonly<Record<string, string>> = {
  NotAllowedError:
    "The microphone isn't allowed. Allow it for the studio, and in the system's privacy settings.",
  NotFoundError: "No microphone was found.",
  NotReadableError: "Another program is using the microphone.",
};

/** Records from a microphone, as it hears: nothing is filtered or evened out. */
export async function recordMicrophone(id?: string): Promise<Take> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("Nothing can be recorded here.");
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        ...(id ? { deviceId: { exact: id } } : {}),
      },
    });
  } catch (error) {
    const { name, message } = error as Error;
    throw new Error(REFUSED[name] ?? message, { cause: error });
  }
  const context = new AudioContext({ sampleRate: SAMPLE_RATE });
  const end = () => {
    for (const track of stream.getTracks()) track.stop();
    void context.close();
  };
  try {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
    await context.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
    const blocks: Float32Array[][] = [];
    let samples = 0;
    let peak = 0;
    let lost = false;
    let flushed = () => {};
    const node = new AudioWorkletNode(context, "take", { numberOfOutputs: 0 });
    node.port.onmessage = ({ data }: MessageEvent<Float32Array[][] | null>) => {
      if (!data) return flushed();
      for (const block of data) {
        blocks.push(block);
        samples += block[0].length;
        peak = Math.max(peak, peakOf(block));
      }
    };
    stream.getAudioTracks()[0].addEventListener("ended", () => (lost = true));
    context.createMediaStreamSource(stream).connect(node);
    await context.resume();
    return {
      level: () => {
        const now = { seconds: samples / SAMPLE_RATE, peak, lost };
        peak = 0;
        return Promise.resolve(now);
      },
      stop: async () => {
        await new Promise<void>((resolve) => {
          flushed = resolve;
          node.port.postMessage(null);
          setTimeout(resolve, 500); // it no longer answers when the context stopped
        });
        end();
        return joined(blocks, SAMPLE_RATE);
      },
      cancel: end,
    };
  } catch (error) {
    end();
    throw error;
  }
}

/** Whether what the computer plays can be recorded: in the desktop app, on Windows. */
export const canRecordComputer = (): Promise<boolean> =>
  isNative() ? call<boolean>("can_record_computer").catch(() => false) : Promise.resolve(false);

/** What the desktop app sends: the rate, the number of channels, and the samples of each in turn. */
export function fromCore(bytes: ArrayBuffer): Rendered {
  const [sampleRate, count] = new Uint32Array(bytes, 0, 2);
  const samples = new Float32Array(bytes, 8);
  const ear = (channel: number) =>
    Float32Array.from({ length: samples.length / count }, (_, i) => samples[i * count + channel]);
  return joined([Array.from({ length: count }, (_, i) => ear(i))], sampleRate);
}

export async function recordComputer(): Promise<Take> {
  await call("record_computer");
  const stop = () => call<ArrayBuffer>("stop_computer");
  return {
    level: () => call("computer_level"),
    stop: async () => fromCore(await stop()),
    cancel: () => void stop().catch(() => {}),
  };
}
