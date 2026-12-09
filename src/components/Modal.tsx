import { useEffect, useId, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

const WIDTH = { sm: "max-w-sm", md: "max-w-md", lg: "max-w-lg", xl: "max-w-2xl", "2xl": "max-w-3xl" } as const;

// Open modals, oldest first: Escape closes only the top one
const stack: string[] = [];

/**
 * The one centred dialog shell: dimmed backdrop (click to close), Escape closes the topmost one,
 * an optional title row with the close button, and a panel that scrolls when it's taller than the screen.
 * Portalled to <body>, so a modal opened from another stacks above it.
 */
export function Modal({
  onClose,
  title,
  icon,
  label,
  size = "md",
  dismissable = true,
  closeButton = true,
  scroll = true,
  onSubmit,
  className = "",
  children,
}: {
  onClose: () => void;
  /** Heading shown in the title row (also the dialog's accessible name). */
  title?: ReactNode;
  /** Small icon before the title. */
  icon?: ReactNode;
  /** Accessible name when there's no text title. */
  label?: string;
  size?: keyof typeof WIDTH;
  /** False while busy: backdrop, Escape and the close button do nothing. */
  dismissable?: boolean;
  /** False to drop the close button (the dialog has its own Cancel/Done). */
  closeButton?: boolean;
  /** False when the body manages its own scrolling (a fixed header over a scrolling list): the panel becomes a flex column. */
  scroll?: boolean;
  /** Makes the panel a <form>. */
  onSubmit?: (e: FormEvent<HTMLFormElement>) => void;
  /** Extra panel classes (spacing between children, padding tweaks). */
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  const close = () => dismissable && onClose();

  useEffect(() => {
    stack.push(id);
    return () => {
      const i = stack.lastIndexOf(id);
      if (i >= 0) stack.splice(i, 1);
    };
  }, [id]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || stack[stack.length - 1] !== id) return;
      e.stopPropagation();
      if (dismissable) onClose();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [id, dismissable, onClose]);

  const panel = `relative w-full ${WIDTH[size]} max-h-[90dvh] rounded-3xl border border-line bg-surface p-6 shadow-2xl max-sm:p-5 ${scroll ? "overflow-y-auto" : "flex flex-col"} ${className}`;
  const xBtn = closeButton && (
    <button type="button" onClick={close} disabled={!dismissable} className="grid size-9 shrink-0 place-items-center rounded-full border border-line text-muted hover:text-fg" aria-label="Close">
      <X className="size-4" />
    </button>
  );
  const body = (
    <>
      {title != null ? (
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="flex min-w-0 items-center gap-2 font-display text-2xl">
            {icon && <span className="shrink-0 text-muted [&>svg]:size-5">{icon}</span>}
            <span className="min-w-0 truncate">{title}</span>
          </h2>
          {xBtn}
        </div>
      ) : (
        xBtn && <div className="absolute top-4 right-4 z-10">{xBtn}</div>
      )}
      {children}
    </>
  );
  const a11y = { role: "dialog" as const, "aria-modal": true, "aria-label": label ?? (typeof title === "string" ? title : undefined), onClick: (e: React.MouseEvent) => e.stopPropagation(), className: panel };

  return createPortal(
    <div className="fixed inset-0 z-[100] grid grid-cols-[minmax(0,1fr)] place-items-center bg-black/60 p-4 backdrop-blur-sm max-sm:p-3" onClick={close}>
      {onSubmit ? (
        <form {...a11y} onSubmit={onSubmit}>
          {body}
        </form>
      ) : (
        <div {...a11y}>{body}</div>
      )}
    </div>,
    document.body,
  );
}
