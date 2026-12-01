import { Check, Loader2, Pencil, X } from "lucide-react";

export interface InboxAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
}

/**
 * The card's buttons: the main one, edit (new bookings only), dismiss; one line, even on phones.
 * A small text option (e.g. "Add as a new booking instead") sits under the line.
 */
export function InboxActions({ busy, primary, onEdit, secondary, onDismiss }: { busy: boolean; primary?: InboxAction; onEdit?: () => void; secondary?: InboxAction; onDismiss: () => void }) {
  return (
    <>
      <div className="flex items-center gap-1.5 whitespace-nowrap">
        {primary && (
          <button onClick={primary.onClick} disabled={busy || primary.disabled} className="flex items-center gap-1 shrink-0 rounded-full bg-accent px-2.5 py-1 text-xs font-semibold text-on-accent disabled:opacity-60">
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
            {primary.label}
          </button>
        )}
        {onEdit && (
          <button onClick={onEdit} disabled={busy} className="flex items-center gap-1 shrink-0 rounded-full border border-line px-2.5 py-1 text-xs font-semibold text-muted hover:border-accent hover:text-fg disabled:opacity-60">
            <Pencil className="size-3.5" /> Edit & add
          </button>
        )}
        <button onClick={onDismiss} disabled={busy} className="ml-auto flex shrink-0 items-center gap-1 rounded-full px-1.5 py-1 text-xs text-muted hover:text-fg disabled:opacity-60">
          <X className="size-3.5" />
          <span className="max-[359px]:hidden">Dismiss</span>
        </button>
      </div>
      {secondary && (
        <button type="button" onClick={secondary.onClick} disabled={busy} className="mt-2 text-xs font-semibold text-muted underline-offset-2 hover:text-fg hover:underline disabled:opacity-60">
          {secondary.label}
        </button>
      )}
    </>
  );
}
