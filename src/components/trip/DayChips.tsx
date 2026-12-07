import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { ChipScroller } from "../ChipScroller";
import { scrollToId } from "../../lib/scroll";
import { dtf } from "../../lib/intl";
import { parseISODate, todayISO } from "../../lib/dates";
import type { DayFrame, TripView } from "./types";

export const formatChip = (d: string) =>
  dtf(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(parseISODate(d));

/** Jump chips for each day: scroll to the day and frame its stops on the map. */
export function DayChips({
  view,
  scrollRef,
  setDayFrame,
}: {
  view: TripView;
  scrollRef: RefObject<HTMLDivElement | null>;
  setDayFrame: Dispatch<SetStateAction<DayFrame | null>>;
}) {
  const row = useRef<HTMLDivElement>(null);
  const days = view.sections.filter((s) => s.kind === "day");
  const today = todayISO();
  // The day you're looking at in the plan (the last day header that has scrolled past the top)
  const [current, setCurrent] = useState<string | undefined>(() => (days.some((s) => s.date === today) ? today : undefined));

  useEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      // A day counts once its header is in the top part of the list, just under the sticky tabs + this row
      const top = box.getBoundingClientRect().top + (box.querySelector<HTMLElement>(".sticky")?.offsetHeight ?? 90) + 160;
      let at: string | undefined;
      for (const s of days) {
        const el = document.getElementById(`sec-${s.key}`);
        if (el && el.getBoundingClientRect().top <= top) at = s.date;
      }
      setCurrent(at ?? days[0]?.date);
    };
    const onScroll = () => (raf ||= requestAnimationFrame(update));
    box.addEventListener("scroll", onScroll, { passive: true });
    update();
    return () => {
      box.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [scrollRef, days.map((s) => s.key).join()]);

  // Keep that day's chip in the middle of the row, so the day before and after are one tap away
  useEffect(() => {
    const chip = row.current?.querySelector<HTMLElement>(`[data-day="${current}"]`);
    let scroller = chip?.parentElement ?? null;
    while (scroller && scroller.scrollWidth <= scroller.clientWidth) scroller = scroller.parentElement;
    if (!chip || !scroller) return;
    const c = chip.getBoundingClientRect();
    const r = scroller.getBoundingClientRect();
    scroller.scrollTo({ left: scroller.scrollLeft + (c.left + c.width / 2) - (r.left + r.width / 2), behavior: "smooth" });
  }, [current]);

  return (
    <div ref={row}>
    <ChipScroller className="pt-2 pb-2.5">
      {days.map((s) => (
          <button
            key={s.key}
            data-day={s.date}
            onClick={() => {
              scrollToId(scrollRef.current, `sec-${s.key}`);
              const ids = s.items.filter((i) => i.lat != null && i.lng != null).map((i) => i.id);
              if (ids.length) setDayFrame((f) => ({ ids, nonce: (f?.nonce ?? 0) + 1 }));
            }}
            className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs hover:border-accent hover:text-fg ${s.date === current ? "border-accent/70 text-fg" : "border-line text-muted"}`}
          >
            <span className="size-2 rounded-full" style={{ background: s.color }} />
            {formatChip(s.date!)}
          </button>
        ))}
    </ChipScroller>
    </div>
  );
}
