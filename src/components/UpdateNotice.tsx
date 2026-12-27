import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { videoBusy } from "../lib/videoJob";

/** A page opened this recently just reloads into a new version; nothing has been started on it yet. */
const JUST_OPENED_MS = 10_000;
const busy = () => videoBusy() || !!document.querySelector('[role="dialog"]') || !!(document.activeElement as HTMLInputElement | null)?.value;
const CHECK_MS = 20 * 60_000;

/**
 * New versions. The offline copy of the app answers first, so without this a deploy only showed on the second visit,
 * and never in a tab left open. Now a fresh page switches over by itself, one in use gets a button, and
 * takes the new version anyway when you leave the app with nothing open.
 */
export function UpdateNotice() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw || !import.meta.env.PROD) return;
    // No controller yet: a first visit, already on the newest version
    let had = !!sw.controller;
    let touched = false;
    let waiting = false;
    const touch = () => (touched = true);
    // Tells the service worker this page takes care of itself (see public/sw-update.js)
    const onMessage = (e: MessageEvent) => e.data?.type === "atlas-new-version" && e.ports[0]?.postMessage(true);
    const onChange = () => {
      if (!had) return void (had = true);
      if (!busy() && (!touched || performance.now() < JUST_OPENED_MS)) return location.reload();
      waiting = true;
      setReady(true);
    };
    const check = () => {
      if (document.visibilityState === "hidden" && waiting && !busy()) return location.reload();
      if (document.visibilityState === "visible" && navigator.onLine) void sw.getRegistration().then((r) => r?.update()).catch(() => undefined);
    };
    sw.addEventListener("message", onMessage);
    sw.startMessages();
    window.addEventListener("pointerdown", touch);
    window.addEventListener("keydown", touch);
    sw.addEventListener("controllerchange", onChange);
    document.addEventListener("visibilitychange", check);
    const t = setInterval(check, CHECK_MS);
    return () => {
      sw.removeEventListener("message", onMessage);
      window.removeEventListener("pointerdown", touch);
      window.removeEventListener("keydown", touch);
      sw.removeEventListener("controllerchange", onChange);
      document.removeEventListener("visibilitychange", check);
      clearInterval(t);
    };
  }, []);
  if (!ready) return null;
  return (
    <button
      onClick={() => location.reload()}
      className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] left-1/2 z-[120] flex -translate-x-1/2 items-center gap-2 rounded-full border border-line bg-surface px-4 py-2.5 text-[14px] font-semibold whitespace-nowrap shadow-xl hover:text-accent"
    >
      <RefreshCw className="size-4 text-accent" /> New version ready · Refresh
    </button>
  );
}
