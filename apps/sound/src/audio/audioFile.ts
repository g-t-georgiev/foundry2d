import { bytesToDataUrl, dataUrlToBytes } from "@gs2d/core";
import { isUntouched, soundsLike, type Cut, type Recording } from "../model/recording";
import { gainFor } from "./loudness";
import { encodeWav } from "./wav";
import { SAMPLE_RATE, type Rendered } from "@gs2d/sound-engine";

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

/** Takes a recording's noise, and the pitches outside its band, out of one ear's samples. */
type Clean = (
  samples: Float32Array,
  sampleRate: number,
  what: Pick<Recording, "noise" | "band">
) => Promise<Float32Array<ArrayBuffer>>;

/** A recording's samples, kept for the last one asked for. */
export class Recordings {
  private last: { audio: string; heard: Promise<Rendered> } | null = null;
  private cleaned: { of: Recording; heard: Promise<Rendered> } | null = null;

  constructor(private readonly clean: Clean) {}

  /** As it is worked on: without its noise and what is outside its band. */
  heard(recording: Recording): Promise<Rendered> {
    if (!recording.noise && !recording.band) return this.original(recording);
    if (!this.cleaned || !soundsLike(this.cleaned.of, recording)) {
      const heard = this.original(recording).then(async (raw) => ({
        ...raw,
        channels: await Promise.all(
          raw.channels.map((channel) => this.clean(channel, raw.sampleRate, recording))
        ),
      }));
      this.cleaned = { of: recording, heard };
    }
    return this.cleaned.heard;
  }

  /** As it was opened. */
  original({ audio }: Recording): Promise<Rendered> {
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

/** What a cut sounds like: cut out, faded and brought to its loudness. */
export function finished(heard: Rendered, recording: Recording, cut: Cut): Rendered {
  if (isUntouched(recording, cut)) return heard;
  const { sampleRate } = heard;
  const { length } = heard.channels[0];
  const from = Math.round(cut.start * sampleRate);
  const to = Math.min(length, Math.round(cut.end * sampleRate));
  const fade = (seconds = 0, clicks: boolean) =>
    Math.min(to - from, Math.round(Math.max(seconds, clicks ? FADE : 0) * sampleRate));
  const swell = fade(cut.fadeIn, from > 0);
  const away = fade(cut.fadeOut, to < length);
  const channels = heard.channels.map((channel) => {
    const samples = channel.slice(from, to);
    for (let i = 0; i < swell; i++) samples[i] *= i / swell;
    for (let i = 0; i < away; i++) samples[samples.length - 1 - i] *= i / away;
    return samples;
  });
  if (recording.loudness) {
    const gain = gainFor(channels, recording.loudness);
    for (const samples of channels) samples.forEach((v, i) => (samples[i] = v * gain));
  }
  return { channels, sampleRate, loops: false };
}

/** A recording with sounds put after it, a moment apart, and where each of them is. */
export function withParts(
  { channels, sampleRate }: Rendered,
  parts: readonly { samples: Float32Array; ears?: readonly Float32Array[] }[]
) {
  const rest = Math.round(0.3 * sampleRate);
  let at = channels[0].length;
  const spans = parts.map(({ samples }) => {
    const start = at + rest;
    at = start + samples.length;
    return { start: start / sampleRate, end: at / sampleRate };
  });
  if (at / sampleRate > LONGEST) throw new Error("The recording would be longer than ten minutes.");
  const longer = channels.map((channel, ear) => {
    const made = new Float32Array(at);
    made.set(channel);
    parts.forEach(({ samples, ears }, i) =>
      made.set(ears?.[ear] ?? samples, Math.round(spans[i].start * sampleRate))
    );
    return made;
  });
  const audio = bytesToDataUrl(encodeWav(longer, sampleRate), "audio/wav");
  const heard: Rendered = { channels: longer, sampleRate, loops: false };
  return { audio, heard, spans, seconds: at / sampleRate };
}

/** Both ears as one, which is what is analysed. */
export function mixed({ channels }: Rendered): Float32Array<ArrayBuffer> {
  const [left, right] = channels;
  return right ? left.map((v, i) => (v + right[i]) / 2) : left.slice();
}
