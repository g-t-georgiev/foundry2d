import { bytesToDataUrl, dataUrlToBytes } from "@gs2d/core";
import { isWhole, type Cut, type Recording } from "../model/recording";
import { SAMPLE_RATE, type Rendered } from "./render";

/** Longer recordings would fill the memory. */
const LONGEST = 10 * 60;
const LARGEST = 50 * 1024 * 1024;
/** Where a recording is cut, it fades this long, so that it doesn't click. */
const FADE = 0.003;

/** What the audio files the studio knows start with. */
const STARTS: readonly (readonly [type: string, start: RegExp])[] = [
  ["audio/wav", /^RIFF....WAVE/s],
  ["audio/ogg", /^OggS/],
  // oxlint-disable-next-line no-control-regex
  ["audio/mpeg", /^(ID3|\xff[\xe2-\xff])/],
  ["audio/flac", /^fLaC/],
  ["audio/mp4", /^....ftyp/s],
];

/** The kind of an audio file, by its content. */
export function audioType(bytes: Uint8Array, fallback = "application/octet-stream"): string {
  const start = String.fromCharCode(...bytes.subarray(0, 12));
  return STARTS.find(([, pattern]) => pattern.test(start))?.[0] ?? fallback;
}

/** The ending of a game's file that has this kind of audio. */
export const formatOf = ({ audio }: Recording): "wav" | "ogg" | "mp3" | null =>
  audio.startsWith("data:audio/wav;")
    ? "wav"
    : audio.startsWith("data:audio/ogg;")
      ? "ogg"
      : audio.startsWith("data:audio/mpeg;")
        ? "mp3"
        : null;

/** An audio file's samples. */
export async function decodeAudio(bytes: Uint8Array): Promise<Rendered> {
  let audio: AudioBuffer;
  try {
    // The bytes are copied: decoding takes them away.
    audio = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(bytes.slice().buffer);
  } catch {
    throw new Error("The studio can't read this audio.");
  }
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) =>
    audio.getChannelData(i)
  );
  return { channels: channels.slice(0, 2), sampleRate: audio.sampleRate, loops: false };
}

export const secondsOf = ({ channels, sampleRate }: Rendered) => channels[0].length / sampleRate;

/** Reads an audio file to work on it. */
export async function openAudio(file: Blob): Promise<{ audio: string; heard: Rendered }> {
  if (file.size > LARGEST) throw new Error("The file is larger than 50 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const heard = await decodeAudio(bytes);
  if (secondsOf(heard) > LONGEST) throw new Error("The recording is longer than ten minutes.");
  return {
    audio: bytesToDataUrl(bytes, audioType(bytes, file.type.split(";")[0] || undefined)),
    heard,
  };
}

/** A recording's samples, kept for the last one asked for. */
export class Recordings {
  private last: { audio: string; heard: Promise<Rendered> } | null = null;

  heard({ audio }: Recording): Promise<Rendered> {
    if (this.last?.audio !== audio) {
      this.last = { audio, heard: decodeAudio(dataUrlToBytes(audio).bytes) };
    }
    return this.last.heard;
  }

  /** Remembers samples that are known already. */
  know(audio: string, heard: Rendered): void {
    this.last = { audio, heard: Promise.resolve(heard) };
  }
}

/** What a cut sounds like. */
export function cutOut(heard: Rendered, recording: Recording, cut: Cut): Rendered {
  if (isWhole(recording, cut)) return heard;
  const { sampleRate } = heard;
  const from = Math.round(cut.start * sampleRate);
  const to = Math.min(heard.channels[0].length, Math.round(cut.end * sampleRate));
  const fade = Math.min(Math.round(FADE * sampleRate), (to - from) >> 1);
  const channels = heard.channels.map((channel) => {
    const samples = channel.slice(from, to);
    for (let i = 0; i < fade; i++) {
      if (from > 0) samples[i] *= i / fade;
      if (to < channel.length) samples[samples.length - 1 - i] *= i / fade;
    }
    return samples;
  });
  return { channels, sampleRate, loops: false };
}

/** Both ears as one, which is what is analysed. */
export function mixed({ channels }: Rendered): Float32Array<ArrayBuffer> {
  const [left, right] = channels;
  return right ? left.map((v, i) => (v + right[i]) / 2) : left.slice();
}
