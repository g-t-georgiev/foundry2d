import type { BuiltinWaveName, HarmonicWaveSpec, WaveTable } from "@gs2d/contracts";

/*
 * The waves of a `SoundAsset`, from Sound DSP Studio: tables of levels
 * from 0 to 15, as the small sound chips of arcade machines had them.
 */

const STEPS = 32;
const table = (level: (step: number) => number) =>
  Array.from({ length: STEPS }, (_, i) => Math.round(level(i)));

/** The waves every sound engine brings along. */
export const BUILTIN_WAVES: Readonly<Record<BuiltinWaveName, WaveTable>> = {
  soft: table((i) => 7.5 + 7.5 * Math.sin((i / STEPS) * 2 * Math.PI)),
  buzz: table((i) => (i < 12 ? (i / 11) * 15 : 15 - ((i - 12) / 19) * 15)),
  rasp: table((i) =>
    i < 4 ? 15 : i < 8 ? 3 : i < 20 ? 15 - ((i - 8) / 11) * 12 : i < 24 ? 12 : 0
  ),
  pulse: table((i) => (i < 10 ? 15 : i < 14 ? 8 : 0)),
};

/** A table's steps as harmonics, which is what the browser's oscillators take. */
export function harmonicsOf(
  steps: WaveTable,
  count = 64
): { real: Float32Array<ArrayBuffer>; imag: Float32Array<ArrayBuffer> } {
  const real = new Float32Array(count + 1);
  const imag = new Float32Array(count + 1);
  for (let k = 1; k <= count; k++) {
    const w = 2 * Math.PI * k;
    steps.forEach((step, i) => {
      const v = (step - 7.5) / 7.5;
      const from = w * (i / steps.length);
      const to = w * ((i + 1) / steps.length);
      real[k] += (2 * v * (Math.sin(to) - Math.sin(from))) / w;
      imag[k] += (2 * v * (Math.cos(from) - Math.cos(to))) / w;
    });
  }
  return { real, imag };
}

/** One round of harmonics as an oscillator plays it: its loudest point is 1. */
function roundOf(
  real: readonly number[] | Float32Array,
  imag: readonly number[] | Float32Array,
  steps: number
): Float32Array | null {
  const count = Math.min(real.length, imag.length);
  const cycle = new Float32Array(steps);
  let peak = 0;
  for (let i = 0; i < steps; i++) {
    const at = (i / steps) * 2 * Math.PI;
    for (let k = 1; k < count; k++) {
      cycle[i] += real[k] * Math.cos(k * at) + imag[k] * Math.sin(k * at);
    }
    peak = Math.max(peak, Math.abs(cycle[i]));
  }
  return peak <= 1e-9 ? null : cycle.map((v) => v / peak);
}

/** How loud a wave of these harmonics is (RMS) at level 1. */
export function loudnessOf(
  real: readonly number[] | Float32Array,
  imag: readonly number[] | Float32Array
): number {
  const cycle = roundOf(real, imag, 512);
  if (!cycle) return 0.707;
  return Math.max(0.15, Math.sqrt(cycle.reduce((sum, v) => sum + v * v, 0) / cycle.length));
}

/** Harmonics as a table of steps, for engines that only know those. */
export function tableOf({ real, imag }: HarmonicWaveSpec): number[] {
  const cycle = roundOf(real, imag, STEPS) ?? new Float32Array(STEPS);
  return Array.from(cycle, (v) => Math.round(7.5 + 7.5 * v));
}
