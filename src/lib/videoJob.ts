import { useSyncExternalStore } from "react";
import type { VideoOptions, VideoResult } from "../components/timelapse/video";

/* The video being made. It lives here, not in a dialog, so it carries on while you use the rest of the app. */

export type VideoJob =
  | { phase: "making"; loading: boolean; share: number; /** Seconds to go, once there's something to go by. */ left?: number }
  | { phase: "done"; result: VideoResult }
  | { phase: "failed"; why: string };

let job: VideoJob | null = null;
let open = false;
let abort: AbortController | null = null;
let snap: { job: VideoJob | null; open: boolean } = { job, open };
const watchers = new Set<() => void>();
const set = (j: VideoJob | null, o = open) => {
  job = j;
  open = o;
  snap = { job, open };
  watchers.forEach((w) => w());
};

export const useVideoJob = () =>
  useSyncExternalStore(
    (w) => (watchers.add(w), () => void watchers.delete(w)),
    () => snap,
  );
export const videoBusy = () => job?.phase === "making";
export const showVideo = (o: boolean) => set(job, o);

/** Done with the video: gives its memory back. */
export function dropVideo() {
  if (job?.phase === "done" && "url" in job.result) URL.revokeObjectURL(job.result.url);
  set(null, false);
}
export function cancelVideo() {
  abort?.abort();
}

export async function startVideo(o: Omit<VideoOptions, "signal" | "onProgress">) {
  if (videoBusy()) return;
  dropVideo();
  const ac = (abort = new AbortController());
  let began = 0;
  let last = 0;
  set({ phase: "making", loading: true, share: 0 }, true);
  try {
    const { makeVideo } = await import("../components/timelapse/video");
    const result = await makeVideo({
      ...o,
      signal: ac.signal,
      onProgress: (share, loading) => {
        const now = performance.now();
        if (!loading && !began) began = now;
        if (now - last < 250) return;
        last = now;
        const spent = (now - began) / 1000;
        set({ phase: "making", loading, share, ...(!loading && spent > 5 && share > 0.02 ? { left: (spent / share) * (1 - share) } : {}) });
      },
    });
    set({ phase: "done", result });
  } catch (e) {
    if (ac.signal.aborted || (e as Error).name === "AbortError") return set(null, false);
    console.error(e);
    set({ phase: "failed", why: (e as Error).message === "no encoder" ? "This browser can't make a video that plays everywhere. Try Chrome on a computer, or the Atlas Journeys app." : "The video didn't work out. Try a shorter one." });
  }
}
