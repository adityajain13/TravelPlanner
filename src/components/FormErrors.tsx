import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleAlert } from "lucide-react";
import { shake } from "./motion";

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const ID = "form-error";
const GAP = 8;

/** What to say about a field that isn't right. */
export function messageFor(f: Field): string {
  const v = f.validity;
  const type = f.type;
  if (v.badInput) return "Enter a number";
  if (v.valueMissing) return type === "email" ? "Enter an email address" : type === "number" ? "Enter an amount" : "Fill this in";
  if (v.typeMismatch && type === "email") return f.value.includes("@") ? "That email address doesn't look right" : "The email address needs an @";
  if (v.typeMismatch && type === "url") return "Enter the full link, starting with https://";
  if (v.rangeUnderflow && "min" in f) return `Can't be less than ${f.min}`;
  if (v.rangeOverflow && "max" in f) return `Can't be more than ${f.max}`;
  return f.validationMessage;
}

/** Shows what's wrong with a form's field in the app's own look, in place of the browser's bubble. Works for every form. */
export function FormErrors() {
  const [error, setError] = useState<{ field: Field; text: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let first: Field | null = null;
    const onInvalid = (e: Event) => {
      e.preventDefault();
      // A form with room for its own message shows it there
      if ((e.target as Field).form?.noValidate) return;
      // One event for each field that's wrong, in order: like the browser, point at the first
      if (first) return;
      const field = (first = e.target as Field);
      setTimeout(() => (first = null));
      field.focus();
      shake(field);
      setError({ field, text: messageFor(field) });
    };
    document.addEventListener("invalid", onInvalid, true);
    return () => document.removeEventListener("invalid", onInvalid, true);
  }, []);

  // Gone once you type, leave the field or send the form again
  useEffect(() => {
    if (!error) return;
    const { field } = error;
    const clear = () => setError(null);
    const before = field.getAttribute("aria-describedby");
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", [before, ID].filter(Boolean).join(" "));
    for (const ev of ["input", "blur"]) field.addEventListener(ev, clear);
    document.addEventListener("submit", clear, true);
    return () => {
      field.removeAttribute("aria-invalid");
      if (before) field.setAttribute("aria-describedby", before);
      else field.removeAttribute("aria-describedby");
      for (const ev of ["input", "blur"]) field.removeEventListener(ev, clear);
      document.removeEventListener("submit", clear, true);
    };
  }, [error]);

  // Under the field, wherever that scrolls to; over it when the keyboard or the screen's edge is in the way
  useLayoutEffect(() => {
    if (!error) return;
    const place = () => {
      const el = box.current;
      if (!el) return;
      if (!error.field.isConnected) return setError(null);
      const f = error.field.getBoundingClientRect();
      const view = window.visualViewport;
      const bottom = view ? view.offsetTop + view.height : window.innerHeight;
      const h = el.offsetHeight;
      const below = f.bottom + GAP + h <= bottom - 4;
      el.style.top = `${below || f.top - GAP - h < 4 ? f.bottom + GAP : f.top - GAP - h}px`;
      el.style.left = `${Math.max(8, Math.min(f.left, window.innerWidth - el.offsetWidth - 8))}px`;
    };
    place();
    const view = window.visualViewport;
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    view?.addEventListener("resize", place);
    view?.addEventListener("scroll", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      view?.removeEventListener("resize", place);
      view?.removeEventListener("scroll", place);
    };
  }, [error]);

  if (!error) return null;
  return createPortal(
    <div
      ref={box}
      id={ID}
      role="alert"
      className="form-error pointer-events-none fixed z-[200] flex max-w-[calc(100vw-16px)] items-center gap-2 rounded-xl border border-danger/40 bg-surface px-3 py-2 text-[14px] font-semibold text-danger shadow-lg"
    >
      <CircleAlert className="size-4 shrink-0" aria-hidden />
      {error.text}
    </div>,
    document.body,
  );
}
