import { useEffect, useRef, useState } from "react";
import { Maximize, Minimize, Pause, Play, RotateCcw } from "lucide-react";

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const HIDE_MS = 2200;

/** Plays a video with the app's own controls: play, where you are, and full screen. (Its videos have no sound.) */
export function VideoPlayer({ src, label, onError }: { src: string; label: string; onError?: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [ended, setEnded] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(0);
  const [full, setFull] = useState(false);
  // While it plays the controls get out of the way until you touch it
  const [awake, setAwake] = useState(true);
  const hide = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const wake = () => {
    setAwake(true);
    clearTimeout(hide.current);
    hide.current = setTimeout(() => setAwake(false), HIDE_MS);
  };
  useEffect(() => () => clearTimeout(hide.current), []);
  const shown = awake || !playing;

  // The slider follows every frame, not just the few time updates a second
  useEffect(() => {
    if (!playing) return;
    let r = 0;
    const tick = () => {
      if (video.current) setAt(video.current.currentTime);
      r = requestAnimationFrame(tick);
    };
    r = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(r);
  }, [playing]);

  const toggle = () => {
    const v = video.current;
    if (!v) return;
    wake();
    if (v.paused) void v.play().catch(() => undefined);
    else v.pause();
  };

  // Full screen where there is such a thing; else (the Android app, iPhones) the player fills the page
  const grow = async () => {
    wake();
    if (full) {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
      return setFull(false);
    }
    setFull(true);
    await box.current?.requestFullscreen?.().catch(() => undefined);
  };
  useEffect(() => {
    if (!full) return;
    const onChange = () => !document.fullscreenElement && setFull(false);
    // Escape and Back leave full screen first, before the dialog hears about it
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopImmediatePropagation();
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      setFull(false);
    };
    document.addEventListener("fullscreenchange", onChange);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [full]);

  const Icon = playing ? Pause : ended ? RotateCcw : Play;
  const word = playing ? "Pause" : ended ? "Play again" : "Play";
  return (
    <div ref={box} role="group" aria-label={label} onPointerMove={wake} className={`grid place-items-center overflow-hidden bg-black text-white ${full ? "fixed inset-0 z-[130]" : "relative rounded-2xl"} ${shown ? "" : "cursor-none"}`}>
      <video
        ref={video}
        src={src}
        playsInline
        preload="auto"
        // On a phone a tap brings the controls back; it's the button that pauses
        onClick={() => (shown ? toggle() : wake())}
        onLoadedMetadata={(e) => setLength(e.currentTarget.duration)}
        onPlay={() => (setPlaying(true), setEnded(false), wake())}
        onPause={() => setPlaying(false)}
        onEnded={() => setEnded(true)}
        onError={onError}
        className={full ? "size-full object-contain" : "max-h-[55dvh] w-full object-contain"}
      />
      {!playing && (
        <button type="button" onClick={toggle} aria-label={word} className="absolute grid size-16 place-items-center rounded-full bg-accent text-on-accent shadow-xl">
          <Icon className={`size-7 ${Icon === Play ? "translate-x-0.5 fill-current" : ""}`} aria-hidden />
        </button>
      )}
      <div
        onFocus={wake}
        className={`absolute inset-x-0 bottom-0 flex items-center gap-2.5 bg-gradient-to-t from-black/80 to-transparent px-3 pt-10 transition-opacity duration-200 ${full ? "pb-[calc(0.75rem+env(safe-area-inset-bottom))]" : "pb-2"} ${shown ? "" : "pointer-events-none opacity-0"}`}
      >
        <button type="button" onClick={toggle} aria-label={word} className="grid size-9 shrink-0 place-items-center rounded-full hover:bg-white/15">
          <Icon className="size-5 fill-current" aria-hidden />
        </button>
        <input
          type="range"
          min={0}
          max={length || 1}
          step="any"
          value={Math.min(at, length || 1)}
          onChange={(e) => {
            const t = Number(e.target.value);
            setAt(t);
            setEnded(false);
            wake();
            if (video.current) video.current.currentTime = t;
          }}
          aria-label="Position"
          aria-valuetext={`${clock(at)} of ${clock(length)}`}
          className="video-bar min-w-0 flex-1"
          style={{ "--at": `${(100 * at) / (length || 1)}%` } as React.CSSProperties}
        />
        <span className="shrink-0 text-[12px] font-semibold tabular-nums">
          {clock(at)} / {clock(length)}
        </span>
        <button type="button" onClick={() => void grow()} aria-label={full ? "Leave full screen" : "Full screen"} className="grid size-9 shrink-0 place-items-center rounded-full hover:bg-white/15">
          {full ? <Minimize className="size-4.5" aria-hidden /> : <Maximize className="size-4.5" aria-hidden />}
        </button>
      </div>
    </div>
  );
}
