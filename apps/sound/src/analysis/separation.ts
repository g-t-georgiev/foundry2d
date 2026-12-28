import { fftInPlace, hannWindow, ifftInPlace } from "./fft";

/*
 * A recording as its pitches over time, and back again with some of them
 * turned down. From Sound DSP Studio, with half the memory.
 */

export interface StftData {
  fftSize: number;
  hopSize: number;
  sampleLength: number;
  frameCount: number;
  binCount: number;
  win: Float32Array;
  real: Float32Array[];
  imag: Float32Array[];
  mag: Float32Array[];
}

/**
 * Computes Hann-windowed STFT frames preserving full complex spectra for phase-accurate
 * weighted overlap-add (WOLA) inverse reconstruction.
 */
export function computeStft(samples: Float32Array, fftSize = 1024, hopSize = 256): StftData {
  const win = hannWindow(fftSize);
  const binCount = (fftSize >> 1) + 1;
  const frameCount = Math.max(1, Math.ceil((samples.length + fftSize) / hopSize));
  const half = fftSize >> 1;

  const real: Float32Array[] = Array.from({ length: frameCount });
  const imag: Float32Array[] = Array.from({ length: frameCount });
  const mag: Float32Array[] = Array.from({ length: frameCount });

  for (let f = 0; f < frameCount; f++) {
    const re = new Float32Array(fftSize);
    const im = new Float32Array(fftSize);
    const start = f * hopSize - half;
    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      if (idx >= 0 && idx < samples.length) {
        re[i] = samples[idx] * win[i];
      }
    }
    fftInPlace(re, im);

    const m = new Float32Array(binCount);
    for (let k = 0; k < binCount; k++) {
      m[k] = Math.hypot(re[k], im[k]);
    }
    // The other half mirrors this one.
    real[f] = re.slice(0, binCount);
    imag[f] = im.slice(0, binCount);
    mag[f] = m;
  }

  return {
    fftSize,
    hopSize,
    sampleLength: samples.length,
    frameCount,
    binCount,
    win,
    real,
    imag,
    mag,
  };
}

/**
 * Applies a time-frequency mask `[frame][bin]` (`0..1`) to an STFT and synthesizes PCM via
 * Hann WOLA (COLA-normalized by window squared sum).
 */
export function reconstructMaskedStft(
  stft: StftData,
  mask: Float32Array[]
): Float32Array<ArrayBuffer> {
  const { fftSize, hopSize, sampleLength, frameCount, binCount, win, real, imag } = stft;
  const out = new Float32Array(sampleLength);
  const normAcc = new Float32Array(sampleLength);
  const half = fftSize >> 1;
  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);

  for (let f = 0; f < frameCount; f++) {
    const fRe = real[f];
    const fIm = imag[f];
    const fMask = mask[f];

    re[0] = fRe[0] * fMask[0];
    im[0] = fIm[0] * fMask[0];
    for (let k = 1; k < binCount - 1; k++) {
      const g = fMask[k];
      const mr = fRe[k] * g;
      const mi = fIm[k] * g;
      re[k] = mr;
      im[k] = mi;
      // Conjugate mirror symmetry for real output
      re[fftSize - k] = mr;
      im[fftSize - k] = -mi;
    }
    const nyq = binCount - 1;
    re[nyq] = fRe[nyq] * fMask[nyq];
    im[nyq] = fIm[nyq] * fMask[nyq];

    ifftInPlace(re, im);

    const start = f * hopSize - half;
    for (let i = 0; i < fftSize; i++) {
      const dst = start + i;
      if (dst >= 0 && dst < sampleLength) {
        const w = win[i];
        out[dst] += re[i] * w;
        normAcc[dst] += w * w;
      }
    }
  }

  for (let i = 0; i < sampleLength; i++) {
    if (normAcc[i] > 1e-6) {
      out[i] /= normAcc[i];
    }
  }
  return out;
}
