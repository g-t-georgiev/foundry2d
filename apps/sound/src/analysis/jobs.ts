import { closeness } from "./closeness";
import { partialsOf, type Detail } from "./partials";
import type { SoundAsset } from "@gs2d/contracts";
import { Mixture, together, type Lifted, type Part, type SoundMap } from "./apart";
import { withinBand, withoutNoise, type Band, type Noise } from "./clean";
import { analyze, segmentAudioBuffer, type Analysis, type SegmentationOptions } from "./analyzer";

/** What the worker is asked for. */
export type Request =
  | { type: "clean"; samples: Float32Array; sampleRate: number; noise?: Noise; band?: Band }
  | {
      type: "map";
      samples: Float32Array;
      ears: readonly Float32Array[];
      sampleRate: number;
      key: string;
      fineness: number;
    }
  | {
      type: "lift";
      samples: Float32Array;
      ears: readonly Float32Array[];
      sampleRate: number;
      key: string;
      what: Lifted;
    }
  | { type: "like"; samples: Float32Array; sampleRate: number; other: Float32Array }
  | {
      type: "partials";
      samples: Float32Array;
      sampleRate: number;
      id: string;
      name: string;
      detail: Detail;
    }
  | { type: "notes"; samples: Float32Array; sampleRate: number; id: string; name: string }
  | {
      type: "find";
      samples: Float32Array;
      sampleRate: number;
      options: Partial<SegmentationOptions>;
      /** Whether pieces that sound like one are joined. */
      join: boolean;
    };

/** Where a sound was found, in seconds. */
export interface Span {
  start: number;
  end: number;
}

export interface Results {
  notes: Analysis;
  find: Span[];
  clean: Float32Array<ArrayBuffer>;
  map: SoundMap;
  lift: Part;
  like: number;
  partials: SoundAsset;
}

/** What is being taken apart, kept from one question about it to the next. */
let mixture: { key: string; of: Mixture } | null = null;

export function runJob(request: Request): Results[Request["type"]] {
  const { samples, sampleRate } = request;
  if (request.type === "notes") return analyze(samples, sampleRate, request);
  if (request.type === "map" || request.type === "lift") {
    if (mixture?.key !== request.key) {
      // The last one goes first: each takes much memory.
      mixture = null;
      const ears = request.ears.map((ear) => ear.slice());
      mixture = { key: request.key, of: new Mixture(samples.slice(), sampleRate, ears) };
      if (request.type === "lift") mixture.of.map();
    }
    return request.type === "map"
      ? mixture.of.map(request.fineness)
      : mixture.of.lift(request.what);
  }
  if (request.type === "like") return closeness(samples, request.other, sampleRate);
  if (request.type === "partials") return partialsOf(samples, sampleRate, request, request.detail);
  if (request.type === "clean") {
    const { noise, band } = request;
    const quiet = noise ? withoutNoise(samples, sampleRate, noise) : samples;
    return withinBand(quiet, sampleRate, band ?? {});
  }
  const spans = segmentAudioBuffer(samples, sampleRate, request.options).map(
    ({ startSec, endSec }) => ({ start: startSec, end: endSec })
  );
  return request.join ? together(samples.slice(), sampleRate, spans) : spans;
}
