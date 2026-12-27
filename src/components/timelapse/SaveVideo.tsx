import { useMemo, useState } from "react";
import { Clapperboard } from "lucide-react";
import { isNativeApp, nativeVideo } from "../../lib/native";
import { startVideo, videoBusy } from "../../lib/videoJob";
import { useTheme } from "../../lib/theme";
import { Modal } from "../Modal";
import { Chips } from "../Pickers";
import type { LapseStop } from "./route";
import { canMakeVideo, replayMs, videoMegabytes, videoSeconds, type Fps, type Quality, type Shape } from "./video";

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
  const [quality, setQuality] = useState<Quality>(() => (Math.min(window.innerWidth, window.innerHeight) < 700 ? "720p" : "1080p"));
  const [fps, setFps] = useState<Fps>(60);
  const stops = useMemo(() => stopsFor(sights), [stopsFor, sights]);
  const ms = useMemo(() => replayMs(stops, shape), [stops, shape]);
  const speeds = [4, 2, 1].filter((s, i) => i === 0 || videoSeconds(ms, s) <= MAX_S);
  // About a minute and a half unless you say otherwise
  const usual = speeds.reduce((a, b) => (Math.abs(videoSeconds(ms, b) - 95) < Math.abs(videoSeconds(ms, a) - 95) ? b : a));
  const [picked, setPicked] = useState<number | null>(null);
  const speed = picked && speeds.includes(picked) ? picked : usual;
  const seconds = videoSeconds(ms, speed);

  // The Android app from before it made videos itself: the ones it saved didn't play
  const oldApp = isNativeApp() && !nativeVideo();
  const cant = oldApp
    ? "Saving videos needs the newest Atlas Journeys app. Or open this trip in Chrome."
    : !canMakeVideo()
      ? "This browser can't make videos. Try Chrome or Safari."
      : videoBusy()
        ? "A video is being made already. You can start another when it's done."
        : null;

  const make = () => {
    void startVideo({ stops, shape, speed, quality, fps, theme, title, caption: (n) => caption(stops, n) });
    onClose();
  };

  const main = "flex items-center justify-center gap-2 rounded-full bg-accent px-5 py-2.5 text-[15px] font-bold text-on-accent";
  return (
    <Modal title="Save as video" icon={<Clapperboard />} size="sm" onClose={onClose}>
      {cant ? (
        <p className="text-[15px]">{cant}</p>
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
          <Choice label="Quality">
            <Chips label="Quality" options={[{ key: "720p" as const, label: "720p" }, { key: "1080p" as const, label: "1080p" }]} isOn={(k) => k === quality} onPick={setQuality} />
          </Choice>
          <Choice label="Smoothness">
            <Chips label="Smoothness" options={[{ key: "60" as const, label: "60 fps" }, { key: "30" as const, label: "30 fps, quicker to make" }]} isOn={(k) => Number(k) === fps} onPick={(k) => setFps(k === "60" ? 60 : 30)} />
          </Choice>
          <div className="flex items-center justify-between gap-3">
            <p className="text-[13px] text-muted">Up to {Math.ceil(videoMegabytes(seconds, quality, fps))} MB</p>
            <button type="button" onClick={make} disabled={!stops.length} className={`${main} disabled:opacity-50`}>
              Make video
            </button>
          </div>
        </div>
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
