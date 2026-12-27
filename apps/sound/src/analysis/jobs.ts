import { analyze, segmentAudioBuffer, type Analysis, type SegmentationOptions } from "./analyzer";

/** What the worker is asked for. */
export type Request =
  | { type: "notes"; samples: Float32Array; sampleRate: number; id: string; name: string }
  | {
      type: "find";
      samples: Float32Array;
      sampleRate: number;
      options: Partial<SegmentationOptions>;
    };

/** Where a sound was found, in seconds. */
export interface Span {
  start: number;
  end: number;
}

export interface Results {
  notes: Analysis;
  find: Span[];
}

export function runJob(request: Request): Results[Request["type"]] {
  const { samples, sampleRate } = request;
  if (request.type === "notes") return analyze(samples, sampleRate, request);
  return segmentAudioBuffer(samples, sampleRate, request.options).map(({ startSec, endSec }) => ({
    start: startSec,
    end: endSec,
  }));
}
