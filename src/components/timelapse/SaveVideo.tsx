import { useEffect, useMemo, useRef, useState } from "react";
import { Clapperboard, Download, Share2 } from "lucide-react";
import { canKeepFiles, handOver, isNativeApp, saveKept, shareKept } from "../../lib/native";
import { useTheme } from "../../lib/theme";
import { Modal } from "../Modal";
import { Chips } from "../Pickers";
import type { LapseStop } from "./route";
import { canMakeVideo, makeVideo, replayMs, videoMegabytes, videoSeconds, type Shape } from "./video";

const clock = (s: number) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;
/** Longer than this nobody watches, and a phone may run out of memory making it. */
const MAX_S = 6 * 60;

interface Props {
  title: string;
  stopsFor: (sightsOnly: boolean) => LapseStop[];
  /** There's a difference between everything and sights only. */
  hasBoth: boolean;
  caption: (stops: LapseStop[], n: number) => [string, string];
  onClose: () => void;
}

/** Makes the time-lapse into a video to keep or send. */
export function SaveVideo({ title, stopsFor, hasBoth, caption, onClose }: Props) {
  const [theme] = useTheme();
  const [sights, setSights] = useState(hasBoth);
  const [shape, setShape] = useState<Shape>(() => (window.innerWidth < window.innerHeight ? "tall" : "wide"));
  const stops = useMemo(() => stopsFor(sights), [stopsFor, sights]);
  const ms = useMemo(() => replayMs(stops, shape), [stops, shape]);
  const speeds = [4, 2, 1].filter((s, i) => i === 0 || videoSeconds(ms, s) <= MAX_S);
  // About a minute and a half unless you say otherwise
  const usual = speeds.reduce((a, b) => (Math.abs(videoSeconds(ms, b) - 95) < Math.abs(videoSeconds(ms, a) - 95) ? b : a));
  const [picked, setPicked] = useState<number | null>(null);
  const speed = picked && speeds.includes(picked) ? picked : usual;
  const seconds = videoSeconds(ms, speed);

  const [progress, setProgress] = useState<{ share: number; loading: boolean } | null>(null);
  const [video, setVideo] = useState<{ file: File; url: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => () => void (video && URL.revokeObjectURL(video.url)), [video]);

  // The Android app from before it could save files
  const oldApp = isNativeApp() && !canKeepFiles();
  const cant = oldApp ? "Saving videos needs the newer Atlas Journeys app. Or open this trip in Chrome." : !canMakeVideo() ? "This browser can't make videos. Try Chrome or Safari." : null;

  const make = async () => {
    setNote(null);
    setProgress({ share: 0, loading: true });
    const ac = (abort.current = new AbortController());
    try {
      const blob = await makeVideo({ stops, shape, speed, theme, title, caption: (n) => caption(stops, n), signal: ac.signal, onProgress: (share, loading) => setProgress({ share, loading }) });
      const name = `${title.replace(/[^\p{L}\p{N}]+/gu, " ").trim() || "Trip"} time-lapse.mp4`;
      const file = new File([blob], name, { type: "video/mp4" });
      setVideo({ file, url: URL.createObjectURL(blob) });
    } catch (e) {
      if (!ac.signal.aborted) setNote((e as Error).message === "no encoder" ? "This device can't make videos." : "The video didn't work out. Try a shorter one.");
    } finally {
      setProgress(null);
    }
  };

  const canShare = canKeepFiles() || (!!video && !!navigator.canShare?.({ files: [video.file] }));
  const keep = async (how: "save" | "share") => {
    if (!video) return;
    if (canKeepFiles()) {
      if (!(await handOver(video.file))) return setNote("Couldn't save the video. Is there room on the phone?");
      if (how === "share") return shareKept();
      return setNote(saveKept() ? "Saved to your gallery, in Atlas Journeys." : "Couldn't save the video. Try Share instead.");
    }
    if (how === "share") return void navigator.share({ files: [video.file] }).catch(() => undefined);
    const a = document.createElement("a");
    a.href = video.url;
    a.download = video.file.name;
    a.click();
  };

  const main = "flex items-center justify-center gap-2 rounded-full bg-accent px-5 py-2.5 text-[15px] font-bold text-on-accent";
  const other = "flex items-center justify-center gap-2 rounded-full border border-line px-5 py-2.5 text-[15px] font-semibold hover:text-accent";
  const pct = progress ? Math.round((progress.loading ? progress.share * 0.1 : 0.1 + progress.share * 0.9) * 100) : 0;
  return (
    <Modal title="Save as video" icon={<Clapperboard />} size="sm" onClose={onClose} dismissable={!progress}>
      {cant ? (
        <p className="text-[15px]">{cant}</p>
      ) : video ? (
        <div className="space-y-4">
          <video src={video.url} controls playsInline className="max-h-[55dvh] w-full rounded-2xl bg-black" />
          <div className="flex justify-end gap-2">
            {canShare && (
              <button type="button" onClick={() => void keep("share")} className={other}>
                <Share2 className="size-4" /> Share
              </button>
            )}
            <button type="button" onClick={() => void keep("save")} className={main}>
              <Download className="size-4" /> Save
            </button>
          </div>
        </div>
      ) : progress ? (
        <div role="status">
          <p className="text-[15px] font-semibold">{progress.loading ? "Loading the map" : "Making your video"}</p>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-2 text-[13px] text-muted">{pct}% · Keep this open until it's done</p>
          <div className="mt-5 flex justify-end">
            <button type="button" onClick={() => abort.current?.abort()} className={other}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {hasBoth && (
            <Choice label="Show">
              <Chips label="Show" options={[{ key: "sights", label: "Sights only" }, { key: "all", label: "Every stop" }]} isOn={(k) => (k === "sights") === sights} onPick={(k) => setSights(k === "sights")} />
            </Choice>
          )}
          <Choice label="Shape">
            <Chips label="Shape" options={[{ key: "tall" as const, label: "Tall, for phones" }, { key: "wide" as const, label: "Wide" }]} isOn={(k) => k === shape} onPick={setShape} />
          </Choice>
          <Choice label="Length">
            <Chips label="Length" options={speeds.map((s) => ({ key: String(s), label: clock(videoSeconds(ms, s)) }))} isOn={(k) => Number(k) === speed} onPick={(k) => setPicked(Number(k))} />
          </Choice>
          <div className="flex items-center justify-between gap-3">
            <p className="text-[13px] text-muted">Up to {Math.ceil(videoMegabytes(seconds))} MB</p>
            <button type="button" onClick={() => void make()} disabled={!stops.length} className={`${main} disabled:opacity-50`}>
              Make video
            </button>
          </div>
        </div>
      )}
      {note && (
        <p role="status" className="mt-4 text-[14px] text-muted">
          {note}
        </p>
      )}
    </Modal>
  );
}

function Choice({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-2 text-[13px] font-semibold text-muted">{label}</p>
      {children}
    </div>
  );
}
