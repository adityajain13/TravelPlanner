import type { ReactNode } from "react";

export type EmptyArt = "wallet" | "suitcase" | "compass" | "inbox" | "ticket";

const MUTED = { stroke: "var(--muted)" } as const;
const ACCENT = { fill: "var(--accent)", stroke: "none" } as const;

/** Simple line drawings on a 56px grid. One accent-filled detail each. */
function Doodle({ art }: { art: EmptyArt }) {
  const base = { fill: "none", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", style: MUTED } as const;
  switch (art) {
    case "wallet":
      return (
        <>
          <rect x="8" y="18" width="40" height="28" rx="5" {...base} />
          <path d="M12 18 L36 12 L42 18" {...base} />
          <rect x="33" y="27" width="15" height="11" rx="3" {...base} />
          <circle cx="40.5" cy="32.5" r="2" style={ACCENT} />
        </>
      );
    case "suitcase":
      return (
        <>
          <rect x="10" y="19" width="36" height="27" rx="4" {...base} />
          <path d="M22 19 V14 Q22 12 24 12 H32 Q34 12 34 14 V19" {...base} />
          <path d="M10 30 H46" {...base} />
          <circle cx="28" cy="30" r="3" style={ACCENT} />
        </>
      );
    case "compass":
      return (
        <>
          <circle cx="28" cy="28" r="19" {...base} />
          <path d="M28 28 L19 37" {...base} />
          <path d="M37 19 L29.5 23 L33 26.5 Z" style={ACCENT} />
          <circle cx="28" cy="28" r="1.2" style={MUTED} />
        </>
      );
    case "inbox":
      return (
        <>
          <path d="M8 32 H18 L21 37 H35 L38 32 H48 V43 Q48 46 45 46 H11 Q8 46 8 43 Z" {...base} />
          <rect x="16" y="9" width="24" height="17" rx="2" style={ACCENT} />
          <path d="M16 10 L28 19 L40 10" fill="none" strokeWidth="1.2" strokeLinejoin="round" style={{ stroke: "var(--bg)" }} />
        </>
      );
    case "ticket":
      return (
        <>
          <path d="M8 18 Q8 16 10 16 H46 Q48 16 48 18 V25 Q44 25 44 28 Q44 31 48 31 V38 Q48 40 46 40 H10 Q8 40 8 38 V31 Q12 31 12 28 Q12 25 8 25 Z" {...base} />
          <path d="M36 20 V36" {...base} strokeDasharray="2 2.5" />
          <circle cx="42" cy="28" r="2.2" style={ACCENT} />
        </>
      );
  }
}

/**
 * A friendly empty state: a small doodle, a short title and an optional line of text.
 * Put the practical instruction in the children, so people still learn what to do next.
 */
export function EmptyState({
  art,
  title,
  children,
  compact,
  className = "",
}: {
  art?: EmptyArt;
  title: string;
  children?: ReactNode;
  compact?: boolean;
  className?: string;
}) {
  const size = compact ? 40 : 56;
  return (
    <div className={`mx-auto flex max-w-xs flex-col items-center px-4 text-center ${compact ? "py-3" : "py-8"} ${className}`}>
      {art && (
        <svg width={size} height={size} viewBox="0 0 56 56" aria-hidden className="shrink-0">
          <Doodle art={art} />
        </svg>
      )}
      <p className={`font-display text-fg ${compact ? "text-base" : "text-lg"} ${art ? (compact ? "mt-2" : "mt-3") : ""}`}>{title}</p>
      {children && <div className="mx-auto mt-1 max-w-xs text-sm text-muted">{children}</div>}
    </div>
  );
}
