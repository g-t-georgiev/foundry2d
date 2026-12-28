import { env, InferenceSession, Tensor } from "onnxruntime-web/wasm";
import runtime from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import { stemsOf, STRETCH } from "./stems";

export interface StemsRequest {
  model: ArrayBuffer;
  ears: [Float32Array, Float32Array];
}
export type StemsReply = { progress: number } | { stems: Float32Array[][] } | { error: string };

/** What the model takes, with the recording beside it. */
const NO_MEMORY =
  "There isn't enough free memory to split music: it takes about 1.5 GB. Close other programs and try again.";

const reply = (message: StemsReply) => postMessage(message);

async function run({ model, ears }: StemsRequest): Promise<void> {
  env.wasm.wasmPaths = { wasm: new URL(runtime, import.meta.url).href };
  // More would need a page that is cut off from every other origin.
  env.wasm.numThreads = 1;
  const session = await InferenceSession.create(new Uint8Array(model), {
    executionProviders: ["wasm"],
    // Optimizing unfolds the model's small weights, which fills the 4 GB a page
    // may have before it runs. As it is, it takes 0.9 GB and isn't slower.
    graphOptimizationLevel: "disabled",
    enableCpuMemArena: false,
    enableMemPattern: false,
  });
  const [input] = session.inputNames;
  const [output] = session.outputNames;
  const stems = await stemsOf(
    ears,
    async (stretch) => {
      const given = new Tensor("float32", stretch, [1, 2, STRETCH]);
      const heard = (await session.run({ [input]: given }))[output];
      const data = (await heard.getData()) as Float32Array;
      heard.dispose();
      return data;
    },
    (progress) => reply({ progress })
  );
  reply({ stems });
}

self.onmessage = ({ data }: MessageEvent<StemsRequest>) => {
  run(data).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    const isFull = /bad_alloc|out of memory|allocat/i.test(message);
    reply({ error: isFull ? NO_MEMORY : message });
  });
};
