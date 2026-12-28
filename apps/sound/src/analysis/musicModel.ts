/*
 * The trained model that takes music apart (HT-Demucs, by Meta, MIT): too
 * large to come with the studio, it is downloaded when the user asks for it
 * and stays in the studio's storage. Recordings never leave the computer.
 */

export interface ModelFile {
  name: string;
  url: string;
  bytes: number;
  sha256: string;
}

/** Exported for ONNX by StemSplitio; always this very file. */
export const MUSIC_MODEL: ModelFile = {
  name: "HT-Demucs",
  url: "https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/d54ed9eb60e258ea82131c6ee14578628816456a/htdemucs_fp16weights.onnx",
  bytes: 165_612_636,
  sha256: "d05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a",
};

/** The studio's settings remove it by this name. */
const PLACE = "gs2d-models";

const keyOf = (model: ModelFile) => `/models/${model.sha256}`;

export async function hasModel(model: ModelFile): Promise<boolean> {
  return (await (await caches.open(PLACE)).match(keyOf(model))) !== undefined;
}

export async function readModel(model: ModelFile): Promise<ArrayBuffer> {
  const kept = await (await caches.open(PLACE)).match(keyOf(model));
  if (!kept) throw new Error("The model isn't downloaded yet.");
  return kept.arrayBuffer();
}

/** Downloads the model and keeps it, once it is known to be the right file. */
export async function downloadModel(
  model: ModelFile,
  progress: (part: number) => void,
  signal: AbortSignal
): Promise<void> {
  let answer: Response;
  try {
    answer = await fetch(model.url, { signal, credentials: "omit", referrerPolicy: "no-referrer" });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error("The model couldn't be downloaded. Is this computer online?", { cause: error });
  }
  if (!answer.ok || !answer.body) {
    throw new Error(`The model couldn't be downloaded (${answer.status}).`);
  }
  const data = new Uint8Array(model.bytes);
  const wrong = () => new Error("What was downloaded isn't the model, so it wasn't kept.");
  let at = 0;
  const reader = answer.body.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    if (at + next.value.length > data.length) {
      await reader.cancel();
      throw wrong();
    }
    data.set(next.value, at);
    at += next.value.length;
    progress(at / data.length);
  }
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const hex = Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
  if (at !== data.length || hex !== model.sha256) throw wrong();
  await (await caches.open(PLACE)).put(keyOf(model), new Response(data));
}
