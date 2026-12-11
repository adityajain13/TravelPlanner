import { useEffect, useRef, type RefObject } from "react";

/*
 * Reloading the trip page (a phone's pull-to-refresh, the browser tidying a tab away) puts you back
 * on the same tab and at the same spot. The spot is remembered as the first card on screen plus
 * how far it sat from the top, so it survives the plan loading in pieces; the raw scroll offset is
 * the fallback. Per browser tab (sessionStorage), and only for a reload within half an hour.
 */

interface Saved<T> {
  tab: T;
  anchor?: string;
  offset?: number;
  top: number;
  at: number;
}

const FRESH_MS = 30 * 60_000;
const ANCHORS = '[id^="item-"], [id^="sec-"], [data-res], #inbox-review';

const keyOf = (tripId: string) => `tp-view-${tripId}`;

function selectorFor(el: Element): string | undefined {
  if (el.id) return `#${CSS.escape(el.id)}`;
  const res = el.getAttribute("data-res");
  return res ? `[data-res="${CSS.escape(res)}"]` : undefined;
}

/**
 * The anchor at the top of the scroll box: one hit test just under the sticky bars, then up to its card.
 * (Measuring every card from the top instead forces layout of all the days the browser skips off-screen.)
 */
function firstVisible(box: HTMLElement) {
  const b = box.getBoundingClientRect();
  const sticky = box.querySelector<HTMLElement>(".sticky")?.offsetHeight ?? 0;
  for (const dy of [sticky + 8, sticky + 48, sticky + 120]) {
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + dy)?.closest(ANCHORS);
    if (hit && box.contains(hit)) return { el: hit, offset: hit.getBoundingClientRect().top - b.top };
  }
  return undefined;
}

/**
 * `today`: the selector of today's day section. Opening the trip fresh on a phone during the trip
 * scrolls there instead of starting at the cover.
 */
export function useRestoreView<T extends string>(tripId: string | undefined, tab: T, setTab: (t: T) => void, box: RefObject<HTMLElement | null>, ready: boolean, today?: string) {
  const restoring = useRef(false);
  const restored = useRef(false);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const openedAt = useRef<T | null>(null);

  // Restore once, when the page first has its content
  useEffect(() => {
    if (!tripId || !ready || restored.current) return;
    restored.current = true;
    let saved: Saved<T> | null = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(keyOf(tripId)) ?? "null");
    } catch {
      /* no storage */
    }
    // A link straight to a stop or booking wins over the remembered spot
    if (location.search.includes("item=") || location.hash) return;
    if (!saved || Date.now() - saved.at > FRESH_MS) {
      // Fresh open on a phone mid-trip: start at today's day
      if (!today || !window.matchMedia("(max-width: 767px)").matches || tabRef.current !== "plan") return;
      // Land the day's header just under the sticky tabs + day chips, not behind them
      const sticky = box.current?.querySelector<HTMLElement>(".sticky")?.offsetHeight ?? 0;
      saved = { tab: tabRef.current, anchor: today, offset: sticky, top: 0, at: Date.now() };
    }
    if (saved.tab !== tabRef.current) setTab(saved.tab);
    restoring.current = true;
    const until = Date.now() + 4000;
    let stop = false;
    const cancel = () => (stop = true);
    const opts = { passive: true, once: true } as const;
    window.addEventListener("touchstart", cancel, opts);
    window.addEventListener("wheel", cancel, opts);
    window.addEventListener("keydown", cancel, opts);
    let settled = 0;
    const step = () => {
      const el = box.current;
      if (stop || !el || Date.now() > until) return done();
      const target = saved!.anchor ? el.querySelector<HTMLElement>(saved!.anchor) : null;
      if (target) {
        const want = target.getBoundingClientRect().top - el.getBoundingClientRect().top - (saved!.offset ?? 0);
        if (Math.abs(want) > 1) el.scrollTop += want;
        // Cards above can still grow (photos, routes): keep adjusting until it holds for a few frames
        else if (++settled > 10) return done();
      } else if (el.scrollHeight >= saved!.top + el.clientHeight) {
        el.scrollTop = saved!.top;
        if (++settled > 10) return done();
      }
      requestAnimationFrame(step);
    };
    const done = () => {
      restoring.current = false;
      window.removeEventListener("touchstart", cancel);
      window.removeEventListener("wheel", cancel);
      window.removeEventListener("keydown", cancel);
    };
    requestAnimationFrame(step);
  }, [tripId, ready, setTab, box, today]);

  // Remember where you are as you scroll, and when the page is put away
  useEffect(() => {
    const el = box.current;
    if (!tripId || !ready || !el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      if (restoring.current) return;
      const first = firstVisible(el);
      const v: Saved<T> = { tab: tabRef.current, top: el.scrollTop, at: Date.now(), anchor: first && selectorFor(first.el), offset: first?.offset };
      try {
        sessionStorage.setItem(keyOf(tripId), JSON.stringify(v));
      } catch {
        /* no storage */
      }
    };
    const onScroll = () => {
      clearTimeout(timer);
      timer = setTimeout(save, 400);
    };
    const onHide = () => document.visibilityState === "hidden" && save();
    el.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", save);
    document.addEventListener("visibilitychange", onHide);
    // No save on open (nothing's moved yet, and measuring then forces a layout of the whole plan mid-load):
    // the first scroll, a tab change or putting the page away saves it
    let tabSave: ReturnType<typeof setTimeout> | undefined;
    if (openedAt.current === null) openedAt.current = tab;
    else tabSave = setTimeout(save, 600);
    return () => {
      clearTimeout(tabSave);
      clearTimeout(timer);
      el.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", save);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [tripId, ready, box, tab]);
}
