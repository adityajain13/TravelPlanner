import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import { isApple, navUrl, useNavApp, type NavApp, type NavTarget } from "../lib/navApp";

type Props = NavTarget & { className?: string; "aria-label"?: string; children: ReactNode };

/**
 * A Directions link that opens the device's chosen navigation app. With "Ask" it opens a small
 * picker instead (a button, so the card under it doesn't open).
 */
export function NavLink({ to, from, mode, placeId, className, children, "aria-label": label }: Props) {
  const [app] = useNavApp();
  const target = { to, from, mode, placeId };
  if (app !== "ask") {
    return (
      <a href={navUrl(app, target)} target="_blank" rel="noreferrer" className={className} aria-label={label}>
        {children}
      </a>
    );
  }
  return <AskNavLink target={target} className={className} label={label}>{children}</AskNavLink>;
}

function AskNavLink({ target, className, label, children }: { target: NavTarget; className?: string; label?: string; children: ReactNode }) {
  const [, setApp] = useNavApp();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [remember, setRemember] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);

  const show = () => {
    const r = btn.current?.getBoundingClientRect();
    if (r) {
      const w = 240;
      const h = 232; // estimated height of the picker
      const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
      const below = r.bottom + 6;
      const top = below + h > window.innerHeight - 8 && r.top - h - 6 > 8 ? r.top - h - 6 : below;
      setPos({ top, left });
    }
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    // Only a scroll that moves the button closes it (not the day chips sliding sideways), and only a
    // real width change (a phone's address bar showing or hiding also fires resize)
    // (and only once it has really moved: a late scroll event from just before the tap doesn't count)
    const startTop = btn.current?.getBoundingClientRect().top ?? 0;
    const scrolled = (e: Event) => {
      const t = e.target;
      if (!(t === document || (t instanceof Node && btn.current && t.contains(btn.current)))) return;
      if (Math.abs((btn.current?.getBoundingClientRect().top ?? startTop) - startTop) > 12) setOpen(false);
    };
    const width = window.innerWidth;
    const resized = () => window.innerWidth !== width && setOpen(false);
    document.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key);
    window.addEventListener("resize", resized);
    window.addEventListener("scroll", scrolled, true);
    return () => {
      document.removeEventListener("pointerdown", down);
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", resized);
      window.removeEventListener("scroll", scrolled, true);
    };
  }, [open]);

  const choose = (a: Exclude<NavApp, "ask">) => {
    if (remember) setApp(a); // the rest of the app now opens this one directly
    window.open(navUrl(a, target), "_blank", "noopener");
    setOpen(false);
  };

  const driveOnly = target.mode != null && target.mode !== "drive";
  const rows: { key: Exclude<NavApp, "ask">; name: string; note?: string }[] = [
    { key: "google", name: "Google Maps" },
    { key: "waze", name: "Waze", note: driveOnly ? "driving" : undefined },
    ...(isApple() ? [{ key: "apple" as const, name: "Apple Maps" }] : []),
  ];

  return (
    <>
      <button ref={btn} type="button" aria-label={label} aria-haspopup="dialog" aria-expanded={open} className={className} onClick={(e) => (e.stopPropagation(), open ? setOpen(false) : show())}>
        {children}
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={pop}
            role="dialog"
            aria-label="Open directions in"
            onClick={(e) => e.stopPropagation()}
            style={{ top: pos.top, left: pos.left }}
            className="fixed z-[90] w-60 rounded-2xl border border-line bg-surface p-1.5 text-[15px] shadow-2xl"
          >
            <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-bold tracking-wider text-muted uppercase">Open directions in</p>
            {rows.map((r) => (
              <button key={r.key} type="button" onClick={() => choose(r.key)} className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2.5 text-left font-semibold hover:bg-surface-2 active:bg-surface-2">
                <span>{r.name}</span>
                {r.note && <span className="text-[12px] font-normal text-muted">{r.note}</span>}
              </button>
            ))}
            <button type="button" role="checkbox" aria-checked={remember} onClick={() => setRemember((v) => !v)} className="mt-1 flex w-full items-center gap-2.5 rounded-xl border-t border-line px-2.5 pt-3 pb-2 text-left text-[13px] text-muted hover:text-fg">
              <span className={`grid size-4 shrink-0 place-items-center rounded border ${remember ? "border-accent bg-accent text-on-accent" : "border-line"}`}>{remember && <Check className="size-3" />}</span>
              Always use this app
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
