import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Check, Loader2 } from "lucide-react";

/**
 * Small interaction pieces shared across the app: a save button that shows a spinner then a check,
 * a shake for fields that fail, a disabled button that says why, tap-to-copy, numbers that roll,
 * and the desktop-only pointer effects. Everything respects "reduce motion".
 */

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Shake an element once (a field that failed validation, a wrong code). */
export function shake(el: Element | null | undefined) {
  if (!el || reduced()) return;
  el.classList.remove("tp-shake");
  void (el as HTMLElement).offsetWidth; // restart the animation
  el.classList.add("tp-shake");
  setTimeout(() => el.classList.remove("tp-shake"), 450);
}

export type SaveState = "idle" | "busy" | "done";

/**
 * Runs a save with feedback: spinner while it runs, a check for a moment once it's done, then `after`
 * (usually closing the dialog). A failed save goes back to idle and rethrows, so the form can show why.
 */
export function useSaveState() {
  const [state, setState] = useState<SaveState>("idle");
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  const run = async (work: () => unknown | Promise<unknown>, after?: () => void) => {
    if (state !== "idle") return;
    setState("busy");
    try {
      await work();
    } catch (e) {
      if (alive.current) setState("idle");
      throw e;
    }
    if (!alive.current) return after?.();
    setState("done");
    setTimeout(() => {
      if (alive.current) setState("idle");
      after?.();
    }, reduced() ? 150 : 650);
  };
  return { state, run };
}

/** The label of a button that saves: spinner while busy, a check once done. */
export function SaveLabel({ state, children }: { state: SaveState; children: ReactNode }) {
  return (
    <span className="relative inline-grid place-items-center">
      <span className={`col-start-1 row-start-1 transition-opacity ${state === "idle" ? "" : "opacity-0"}`}>{children}</span>
      {state === "busy" && <Loader2 className="col-start-1 row-start-1 size-4 animate-spin" aria-label="Saving" />}
      {state === "done" && <Check className="tp-pop col-start-1 row-start-1 size-[18px]" strokeWidth={3} aria-label="Saved" />}
    </span>
  );
}

/**
 * A button that can't be used yet and says why when tapped: it stays focusable and tappable
 * (aria-disabled, looks disabled), and a tap shows `reason` in a small bubble above it instead of doing nothing.
 */
export function WhyButton({ reason, onClick, children, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { reason?: string | false | null }) {
  const [why, setWhy] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!why) return;
    const t = setTimeout(() => setWhy(false), 2600);
    return () => clearTimeout(t);
  }, [why]);
  useEffect(() => {
    if (!reason) setWhy(false);
  }, [reason]);
  return (
    <span className="relative inline-flex">
      <button
        ref={ref}
        {...rest}
        aria-disabled={reason ? true : undefined}
        onClick={(e) => {
          if (reason) {
            e.preventDefault();
            setWhy(true);
            shake(ref.current);
            return;
          }
          onClick?.(e);
        }}
        className={className}
      >
        {children}
      </button>
      {why && reason && (
        <span role="status" className="tp-rise absolute right-0 bottom-full z-50 mb-2 w-max max-w-[16rem] rounded-xl border border-line bg-surface px-3 py-2 text-left text-[12.5px] font-medium text-fg shadow-xl">
          {reason}
        </span>
      )}
    </span>
  );
}

/** Text you can tap to copy (a confirmation number); briefly reads "Copied" in its place (works inside clipped rows). */
export function CopyText({ value, children, className = "" }: { value: string; children?: ReactNode; className?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard?.writeText(value).then(() => setCopied(true), () => setCopied(true));
      }}
      title="Tap to copy"
      aria-live="polite"
      className={`group/copy inline-grid rounded-md align-baseline hover:text-fg ${className}`}
    >
      {/* Both stacked in one cell, so the width never jumps */}
      <span className={`col-start-1 row-start-1 underline decoration-dotted decoration-muted/60 underline-offset-2 ${copied ? "invisible" : ""}`}>{children ?? value}</span>
      {copied && (
        <span className="tp-pop col-start-1 row-start-1 inline-flex items-center justify-center gap-1 font-semibold text-accent">
          <Check className="size-3.5" strokeWidth={3} /> Copied
        </span>
      )}
    </button>
  );
}

/** A number that rolls to its new value (budget totals, card balances). `format` turns it into text. */
export function CountUp({ value, format, duration = 550 }: { value: number; format: (n: number) => string; duration?: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const start = from.current;
    if (start === value || reduced()) {
      from.current = value;
      setShown(value);
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / duration);
      const eased = 1 - Math.pow(1 - k, 3);
      const n = start + (value - start) * eased;
      from.current = n;
      setShown(n);
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <span className="tabular-nums">{format(shown)}</span>;
}

/**
 * Runs a state change as a view transition where the browser supports it (a cross-fade, and anything
 * with a matching view-transition-name morphs), otherwise just runs it.
 */
export function withTransition(update: () => void) {
  const d = document as Document & { startViewTransition?: (cb: () => void) => unknown };
  if (!d.startViewTransition || reduced()) return update();
  d.startViewTransition(update);
}

/**
 * Desktop-only pointer effects, wired once for the whole app (phones never run them):
 * - magnetic: primary buttons (.bg-accent and [data-magnetic]) lean a few px toward the cursor
 * - spotlight: cards marked [data-spot] get a soft glow that follows the cursor
 */
export function installPointerEffects() {
  if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches || reduced()) return;
  let pulled: HTMLElement | null = null;
  const release = () => {
    if (pulled) pulled.style.translate = "";
    pulled = null;
  };
  document.addEventListener(
    "pointermove",
    (e) => {
      const t = e.target as Element | null;
      // Spotlight: position the glow inside the card under the cursor
      const card = t?.closest<HTMLElement>("[data-spot]");
      if (card) {
        const r = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${e.clientX - r.left}px`);
        card.style.setProperty("--my", `${e.clientY - r.top}px`);
      }
      // Magnetic: lean toward the cursor, up to 4px
      const btn = t?.closest<HTMLElement>("button.bg-accent:not(:disabled):not([aria-disabled]), [data-magnetic]");
      if (btn !== pulled) release();
      if (btn) {
        const r = btn.getBoundingClientRect();
        const dx = ((e.clientX - (r.left + r.width / 2)) / (r.width / 2)) * 4;
        const dy = ((e.clientY - (r.top + r.height / 2)) / (r.height / 2)) * 3;
        btn.style.translate = `${dx.toFixed(1)}px ${dy.toFixed(1)}px`;
        pulled = btn;
      }
    },
    { passive: true },
  );
  document.addEventListener("pointerleave", release);
}
