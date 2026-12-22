import { useEffect, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Modal } from "./Modal";

/** In-app replacement for window.confirm: a centred card with a cancel and a (danger) action. */
export function ConfirmDialog({
  icon,
  title,
  children,
  confirmLabel,
  danger = true,
  onConfirm,
  also,
  onClose,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  /** May be async; errors are shown in the dialog. */
  onConfirm: () => unknown;
  /** A second way to go ahead; the buttons are then stacked. */
  also?: { label: string; onConfirm: () => unknown };
  onClose: () => void;
}) {
  const [busy, setBusy] = useState<false | "main" | "also">(false);
  const [error, setError] = useState<string | null>(null);

  const go = async (which: "main" | "also") => {
    setBusy(which);
    setError(null);
    try {
      await (which === "also" ? also! : { onConfirm }).onConfirm();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal size="sm" closeButton={false} dismissable={!busy} label={title} className="text-center" onClose={onClose}>
      {icon && <div className={`mx-auto mb-3 grid size-12 place-items-center rounded-full [&>svg]:size-5 ${danger ? "bg-danger/15 text-danger" : "bg-accent/15 text-accent"}`}>{icon}</div>}
      <h2 className="font-display text-[22px] leading-tight">{title}</h2>
      {children && <div className="mt-2 text-[15px] leading-relaxed text-muted">{children}</div>}
      {error && <p className="mt-3 text-[13px] text-danger">{error}</p>}
      <div className={`mt-6 flex gap-2.5 ${also ? "flex-col-reverse" : ""}`}>
        <button autoFocus onClick={onClose} disabled={!!busy} className="flex-1 rounded-full border border-line py-2.5 text-[15px] font-semibold text-muted hover:text-fg">
          Cancel
        </button>
        {also && (
          <button
            onClick={() => go("also")}
            disabled={!!busy}
            className="flex flex-1 items-center justify-center gap-2 rounded-full border border-danger/50 py-2.5 text-[15px] font-bold text-danger hover:bg-danger/10 disabled:opacity-70"
          >
            {busy === "also" && <Loader2 className="size-4 animate-spin" />}
            {also.label}
          </button>
        )}
        <button
          onClick={() => go("main")}
          disabled={!!busy}
          className={`flex flex-1 items-center justify-center gap-2 rounded-full py-2.5 text-[15px] font-bold disabled:opacity-70 ${danger ? "bg-danger text-white" : "bg-accent text-on-accent"}`}
        >
          {busy === "main" && <Loader2 className="size-4 animate-spin" />}
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

/*
 * askConfirm(): a promise-based stand-in for window.confirm, rendered by <ConfirmHost/>
 * (mounted once at the app root): `if (!(await askConfirm({ title: "Delete it?" }))) return;`
 */
interface Ask {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  icon?: ReactNode;
}
let show: ((a: Ask & { resolve: (ok: boolean) => void }) => void) | null = null;

export const askConfirm = (a: Ask) =>
  new Promise<boolean>((resolve) => {
    if (!show) return resolve(false);
    show({ ...a, resolve });
  });

export function ConfirmHost() {
  const [ask, setAsk] = useState<(Ask & { resolve: (ok: boolean) => void }) | null>(null);
  useEffect(() => {
    show = setAsk;
    return () => {
      show = null;
    };
  }, []);
  if (!ask) return null;
  let answered = false;
  const answer = (ok: boolean) => {
    if (answered) return;
    answered = true;
    ask.resolve(ok);
  };
  return (
    <ConfirmDialog
      title={ask.title}
      icon={ask.icon}
      danger={ask.danger ?? true}
      confirmLabel={ask.confirmLabel ?? "Delete"}
      onConfirm={() => answer(true)}
      onClose={() => (answer(false), setAsk(null))}
    >
      {ask.body}
    </ConfirmDialog>
  );
}
