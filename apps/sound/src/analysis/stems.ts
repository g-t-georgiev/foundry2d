/*
 * Runs a model that hears a few seconds at a time over a whole recording:
 * the stretches overlap, and are faded into each other.
 */

/** What the model hears at once, in samples of its own rate. */
export const STRETCH = 343_980;
export const MODEL_RATE = 44_100;
/** In the order the model gives them. */
export const STEMS = ["Drums", "Bass", "Other", "Voice"] as const;

/** Both ears of a stretch in; both ears of every stem out, one after another. */
export type Model = (stretch: Float32Array) => Promise<Float32Array>;

/** Every stem with its two ears, as long as what was given. */
export async function stemsOf(
  [left, right]: readonly [Float32Array, Float32Array],
  model: Model,
  progress: (part: number) => void = () => {}
): Promise<Float32Array[][]> {
  const { length } = left;
  const hop = Math.floor(STRETCH * 0.75);
  const stems = STEMS.map(() => [new Float32Array(length), new Float32Array(length)]);
  const weights = new Float32Array(length);
  const count = Math.max(1, Math.ceil((length - STRETCH) / hop) + 1);
  for (let n = 0; n < count; n++) {
    const from = n * hop;
    const size = Math.min(STRETCH, length - from);
    const stretch = new Float32Array(2 * STRETCH);
    stretch.set(left.subarray(from, from + size));
    stretch.set(right.subarray(from, from + size), STRETCH);
    const heard = await model(stretch);
    if (heard.length !== STEMS.length * stretch.length) {
      throw new Error("The model gave something else than was expected.");
    }
    for (let i = 0; i < size; i++) {
      // Most in the middle of a stretch, where the model knows both sides.
      const weight = Math.min(i + 1, STRETCH - i);
      weights[from + i] += weight;
      stems.forEach((ears, s) =>
        ears.forEach((ear, e) => (ear[from + i] += weight * heard[(s * 2 + e) * STRETCH + i]))
      );
    }
    progress((n + 1) / count);
  }
  for (const ear of stems.flat()) for (let i = 0; i < length; i++) ear[i] /= weights[i];
  return stems;
}
