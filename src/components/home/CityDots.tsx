import { useLayoutEffect, useMemo, useRef } from "react";
import type { PlaceEntry } from "../../lib/visited";
import { MAP_H, MAP_TOP, MAP_W, project } from "../../lib/worldMap";

const driftOf = (el: Element | null, pseudo?: string) =>
  document.getAnimations().find((a) => {
    const e = a.effect as KeyframeEffect | null;
    return (a as CSSAnimation).animationName === "world-drift" && e?.target === el && (e?.pseudoElement ?? undefined) === pseudo;
  });

/**
 * A glowing dot on the background map for every city you've been to. Same box and same drift as the
 * map itself (.world-bg::before in home.css), so the dots stay on their cities. Decoration only.
 */
export function CityDots({ cities }: { cities: PlaceEntry[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const spots = useMemo(() => cities.flatMap((c) => (c.lat != null && c.lng != null ? [{ key: c.key, ...project(c.lat, c.lng) }] : [])), [cities]);
  const some = spots.length > 0;

  // The dots arrive after the map has started moving: take over its clock
  useLayoutEffect(() => {
    if (!some) return;
    const sync = () => {
      const dots = driftOf(ref.current);
      const map = driftOf(ref.current?.closest(".world-bg") ?? null, "::before");
      if (dots && map) dots.startTime = map.startTime ?? document.timeline.currentTime;
    };
    sync();
    // Animations restart when "reduce motion" is switched off
    const mq = matchMedia("(prefers-reduced-motion: reduce)");
    const later = () => requestAnimationFrame(sync);
    mq.addEventListener("change", later);
    return () => mq.removeEventListener("change", later);
  }, [some]);

  if (!some) return null;
  return (
    <div ref={ref} aria-hidden className="world-dots">
      <svg viewBox={`0 ${MAP_TOP} ${MAP_W * 4} ${MAP_H}`} preserveAspectRatio="none">
        {[0, 1, 2, 3].map((copy) => (
          <g key={copy} transform={`translate(${copy * MAP_W})`}>
            {spots.map((s) => (
              <circle key={s.key} cx={s.x} cy={s.y} r={6} opacity={0.16} />
            ))}
            {spots.map((s) => (
              <circle key={s.key} cx={s.x} cy={s.y} r={2} />
            ))}
          </g>
        ))}
      </svg>
    </div>
  );
}
