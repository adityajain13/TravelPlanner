import { useEffect } from "react";

/** Sets the tab title ("Japan 2026 · Budget — Atlas Journeys") and puts it back on leave. */
export function useTitle(...parts: (string | null | undefined | false)[]) {
  const t = [...parts.filter(Boolean), "Atlas Journeys"].join(" · ");
  useEffect(() => {
    const prev = document.title;
    document.title = t;
    return () => {
      document.title = prev;
    };
  }, [t]);
}
