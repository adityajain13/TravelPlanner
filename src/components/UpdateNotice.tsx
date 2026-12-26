import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";

/** A page opened this recently just reloads into a new version; nothing has been started on it yet. */
const JUST_OPENED_MS = 10_000;
const CHECK_MS = 20 * 60_000;

/**
 * New versions. The offline copy of the app answers first, so without this a deploy only showed on the second visit,
 * and never in a tab left open. Now a fresh page switches over by itself, and one in use gets a button.
 */
export function UpdateNotice() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const sw = navigator.serviceWorker;
    if (!sw || !import.meta.env.PROD) return;
    // No controller yet: a first visit, already on the newest version
    let had = !!sw.controller;
    const onChange = () => {
      if (!had) return void (had = true);
      const busy = document.querySelector('[role="dialog"]') || !!(document.activeElement as HTMLInputElement | null)?.value;
      if (performance.now() < JUST_OPENED_MS && !busy) location.reload();
      else setReady(true);
    };
    const check = () => {
      if (document.visibilityState === "visible" && navigator.onLine) void sw.getRegistration().then((r) => r?.update()).catch(() => undefined);
    };
    sw.addEventListener("controllerchange", onChange);
    document.addEventListener("visibilitychange", check);
    const t = setInterval(check, CHECK_MS);
    return () => {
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
