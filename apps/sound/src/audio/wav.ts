/** A WAV file (16 bits) of samples from -1 to 1; louder ones are cut off. */
export function encodeWav(
  channels: readonly Float32Array[],
  sampleRate: number
): Uint8Array<ArrayBuffer> {
  const HEADER = 44;
  const frame = channels.length * 2;
  const size = channels[0].length * frame;
  const bytes = new Uint8Array(HEADER + size);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => {
    for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i);
  };
  text(0, "RIFF");
  view.setUint32(4, HEADER - 8 + size, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // plain samples
  view.setUint16(22, channels.length, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * frame, true);
  view.setUint16(32, frame, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, size, true);
  channels.forEach((samples, channel) => {
    samples.forEach((sample, i) => {
      const level = Math.max(-1, Math.min(1, sample));
      view.setInt16(HEADER + i * frame + channel * 2, Math.round(level * 0x7fff), true);
    });
  });
  return bytes;
}

/** The loudest sample. */
export function peakOf(channels: readonly Float32Array[]): number {
  let peak = 0;
  for (const samples of channels) {
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  }
  return peak;
}
