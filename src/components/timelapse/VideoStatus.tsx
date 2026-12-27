import { useEffect, useState } from "react";
import { Clapperboard, Download, Play, Share2, X } from "lucide-react";
import { APP_VIDEO, nativeVideo, saveKept, shareKept } from "../../lib/native";
import { cancelVideo, dropVideo, showVideo, useVideoJob } from "../../lib/videoJob";
import { Modal } from "../Modal";
import { VideoPlayer } from "../VideoPlayer";

const main = "flex items-center justify-center gap-2 rounded-full bg-accent px-5 py-2.5 text-[15px] font-bold text-on-accent";
const other = "flex items-center justify-center gap-2 rounded-full border border-line px-5 py-2.5 text-[15px] font-semibold hover:text-accent";

const leftText = (s: number) => (s < 50 ? "Less than a minute left" : `About ${Math.max(1, Math.round(s / 60))} min left`);

/** The video being made, wherever you are in the app: a small button with how far it is, and a dialog behind it. */
export function VideoStatus() {
  const { job, open } = useVideoJob();
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => setNote(null), [job?.phase]);

  // A browser asks before closing a page that's still at it
  const making = job?.phase === "making";
  useEffect(() => {
    if (!making || nativeVideo()) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [making]);

  if (!job) return null;
  // How much of the video is made. Loading the map comes before that, and has no say in it
  const loading = making && job.loading;
  const pct = making ? (loading ? 0 : Math.round(job.share * 100)) : 100;

  if (!open)
    return (
      <div className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-1/2 z-[95] flex -translate-x-1/2 items-center rounded-full border border-line bg-surface text-[14px] font-semibold whitespace-nowrap shadow-xl">
        <button onClick={() => showVideo(true)} className={`flex items-center gap-2 py-2.5 pl-4 tabular-nums hover:text-accent ${making ? "pr-4" : "pr-1"}`}>
          <Clapperboard className="size-4 text-accent" aria-hidden />
          {loading ? "Loading the map" : making ? `Making your video · ${pct}%` : job.phase === "done" ? "Your video is ready" : "The video didn't work out"}
        </button>
        {!making && (
          <button onClick={dropVideo} aria-label="Dismiss" className="grid size-10 place-items-center rounded-full text-muted hover:text-fg">
            <X className="size-4" />
          </button>
        )}
      </div>
    );

  const app = nativeVideo();
  const phone = /Android|iPhone|iPad/i.test(navigator.userAgent);
  return (
    <Modal title={job.phase === "done" ? "Your video" : "Save as video"} icon={<Clapperboard />} size="sm" onClose={() => (job.phase === "failed" ? dropVideo() : showVideo(false))}>
      {job.phase === "making" ? (
        <div>
          <div role="status">
            <p className="text-[15px] font-semibold">{job.loading ? "Loading the map" : "Making your video"}</p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-2">
              {loading ? <div className="h-full rounded-full bg-accent/40 motion-safe:animate-pulse" /> : <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />}
            </div>
            <p className="mt-2 text-[13px] text-muted tabular-nums">
              {loading ? "Then it starts on the video" : `${pct}%${job.left != null ? ` · ${leftText(job.left)}` : ""}`}
            </p>
          </div>
          <p className="mt-4 text-[14px] text-muted">
            {app?.videoGoesOn?.() ? "You can close the app. The video goes to your gallery when it's done, and a notification tells you." : app ? "You can leave the app, but don't swipe it away. A notification shows how it's going." : phone ? "You can use the rest of the site, but keep this page on screen." : "You can keep using the site, or switch to another tab."}
          </p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={cancelVideo} className={other}>
              Cancel
            </button>
            <button type="button" onClick={() => showVideo(false)} className={main}>
              Hide
            </button>
          </div>
        </div>
      ) : job.phase === "failed" ? (
        <p className="text-[15px]">{job.why}</p>
      ) : (
        <Done result={job.result} note={note} setNote={setNote} />
      )}
    </Modal>
  );
}

function Done({ result, note, setNote }: { result: import("./sinks").VideoResult; note: string | null; setNote: (s: string) => void }) {
  const mb = `${Math.max(1, Math.round(result.bytes / 1e6))} MB`;
  const here = "file" in result ? result : null;
  // The app lends the page its file to play; if that fails, the phone's own player does it.
  // It's fetched whole: Android's web view can't jump around in a file the app serves, so longer videos never started
  const [unplayable, setUnplayable] = useState(false);
  const [lent, setLent] = useState<string | null>(null);
  useEffect(() => {
    if (here) return;
    const ac = new AbortController();
    let url: string | undefined;
    fetch(`${APP_VIDEO}?${Date.now()}`, { signal: ac.signal })
      .then(async (r) => {
        const file = await r.blob();
        if (ac.signal.aborted) return;
        if (!r.ok || file.size !== result.bytes) throw new Error(`Got ${file.size} of ${result.bytes} bytes`);
        setLent((url = URL.createObjectURL(file)));
      })
      .catch((e) => {
        if (ac.signal.aborted) return;
        console.error(e);
        setUnplayable(true);
      });
    return () => {
      ac.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [here, result.bytes]);
  const src = here ? here.url : lent;
  // Finished while you were somewhere else: the app put it in the gallery already
  const saved = !here && !!nativeVideo()?.isSaved?.();
  const says = note ?? (saved ? "Saved to your gallery, in Atlas Journeys." : null);
  const canShare = !here || !!navigator.canShare?.({ files: [here.file] });
  const save = () => {
    if (!here) return setNote(saveKept() ? "Saved to your gallery, in Atlas Journeys." : "Couldn't save the video. Try Share instead.");
    const a = document.createElement("a");
    a.href = here.url;
    a.download = here.file.name;
    a.click();
  };
  return (
    <div className="space-y-4">
      {unplayable ? (
        <button type="button" onClick={() => !nativeVideo()?.openFile() && setNote("There's no app on this phone to play it with.")} className={`${other} w-full`}>
          <Play className="size-4" /> Watch
        </button>
      ) : !src ? (
        <div role="status" className="grid h-[55dvh] place-items-center rounded-2xl bg-black text-[14px] text-white/70">
          Opening your video
        </div>
      ) : (
        <VideoPlayer src={src} label="Your time-lapse" onError={() => !here && setUnplayable(true)} />
      )}
      <div className="flex items-center justify-end gap-2">
        <p className="mr-auto text-[13px] text-muted">{mb}</p>
        {canShare && (
          <button type="button" onClick={() => (here ? void navigator.share({ files: [here.file] }).catch(() => undefined) : shareKept())} className={other}>
            <Share2 className="size-4" /> Share
          </button>
        )}
        <button type="button" onClick={save} className={main}>
          <Download className="size-4" /> Save
        </button>
      </div>
      {says && (
        <p role="status" className="text-[14px] text-muted">
          {says}
        </p>
      )}
    </div>
  );
}
