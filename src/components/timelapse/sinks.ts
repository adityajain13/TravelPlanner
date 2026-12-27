import { BufferTarget, CanvasSource, getFirstEncodableVideoCodec, Mp4OutputFormat, Output, type VideoCodec } from "mediabunny";
import { nativeVideo } from "../../lib/native";

/* Where a video's frames go: the Android app's own encoder, or the browser's. */

export interface Sink {
  /** Takes the canvas as the next frame; `same` when it hasn't changed since the last one. */
  add(same: boolean): Promise<void>;
  progress(share: number): void;
  finish(): Promise<VideoResult>;
  cancel(): Promise<void>;
}
/** A finished video: a file here in the page, or one the Android app holds. */
export type VideoResult = { file: File; url: string; bytes: number } | { native: true; bytes: number };

export interface Format {
  width: number;
  height: number;
  fps: number;
  bitrate: number;
}

const cancelled = () => new DOMException("Cancelled", "AbortError");

/** The Android app: pictures go over one by one, and it makes the file, also when you're somewhere else. */
function appSink(canvas: HTMLCanvasElement, name: string, f: Format): Sink | null {
  const app = nativeVideo();
  if (!app || !app.videoBegin(name, f.width, f.height, f.fps, f.bitrate)) return null;
  return {
    async add(same) {
      const ok = app.videoFrame(same ? "" : canvas.toDataURL("image/jpeg", 0.9).slice("data:image/jpeg;base64,".length));
      if (ok < 0) throw cancelled();
      if (!ok) throw new Error("The app's encoder stopped");
    },
    progress: (share) => app.videoProgress(Math.round(share * 100)),
    async finish() {
      if (!(app.videoEnd() > 0)) throw new Error("The file doesn't play");
      return { native: true, bytes: app.fileSize() };
    },
    cancel: async () => app.videoCancel(),
  };
}

const ANDROID = /Android/i.test(navigator.userAgent);

async function browserSink(canvas: HTMLCanvasElement, name: string, f: Format): Promise<Sink | null> {
  // Encoders on phones may only take video lying down: then it's encoded on its side, and marked to be shown upright
  const lying = { width: f.height, height: f.width };
  const tries: { codecs: VideoCodec[]; side: boolean }[] = [
    { codecs: ["avc"], side: false },
    { codecs: ["avc"], side: true },
    // Plays on computers, but not in WhatsApp or a phone's gallery: only where there's nothing better
    ...(ANDROID ? [] : [{ codecs: ["vp9", "av1"] as VideoCodec[], side: false }]),
  ];
  for (const { codecs, side } of tries) {
    if (side && f.height <= f.width) continue;
    const size = side ? lying : { width: f.width, height: f.height };
    const codec = await getFirstEncodableVideoCodec(codecs, { ...size, bitrate: f.bitrate });
    if (!codec) continue;
    let from = canvas;
    let turn: (() => void) | undefined;
    if (side) {
      from = document.createElement("canvas");
      [from.width, from.height] = [lying.width, lying.height];
      const g = from.getContext("2d", { alpha: false })!;
      turn = () => {
        g.setTransform(0, -1, 1, 0, 0, lying.height);
        g.drawImage(canvas, 0, 0);
      };
    }
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
    const source = new CanvasSource(from, { codec, bitrate: f.bitrate, keyFrameInterval: 2 });
    output.addVideoTrack(source, { frameRate: f.fps, rotation: side ? 90 : 0 });
    await output.start();
    let n = 0;
    return {
      async add(same) {
        if (!same) turn?.();
        await source.add(n++ / f.fps, 1 / f.fps);
      },
      progress: () => undefined,
      async finish() {
        await output.finalize();
        const file = new File([target.buffer!], name, { type: "video/mp4" });
        return { file, url: URL.createObjectURL(file), bytes: file.size };
      },
      cancel: () => output.cancel(),
    };
  }
  return null;
}

export const openSink = async (canvas: HTMLCanvasElement, name: string, f: Format) => appSink(canvas, name, f) ?? (await browserSink(canvas, name, f));
