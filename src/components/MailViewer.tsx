import { useEffect, useState } from "react";
import { Mail } from "lucide-react";
import { GlobeSpinner } from "./Logo";
import { api, ApiError } from "../lib/api";
import { Modal } from "./Modal";

interface MailData {
  subject: string | null;
  sender: string | null;
  received_at: number;
  html: string | null;
  text: string | null;
  attachments: { filename: string; mimeType: string; size: number }[];
}

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * The email a booking was imported from. The HTML runs in a sandbox that only lets links open in a new tab (no
 * scripts, no forms, no navigation), so an email can't act on the app. Attachments are listed only.
 */
export function MailViewer({ inboxId, onClose }: { inboxId: string; onClose: () => void }) {
  const [mail, setMail] = useState<MailData | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<MailData>(`/inbox/${inboxId}/mail`)
      .then((m) => alive && setMail(m))
      .catch((e) => {
        if (!alive) return;
        // The booking predates mail storage: there is no email to show
        setErr(e instanceof ApiError && e.status === 404 ? "This booking was imported before emails were kept, so the original isn't available." : "Couldn't load the email. Try again.");
      });
    return () => {
      alive = false;
    };
  }, [inboxId]);

  return (
    <Modal label="Email" size="xl" scroll={false} onClose={onClose}>
        <div className="mb-4 flex items-start gap-3 pr-10">
          <span className="mt-1 grid size-8 shrink-0 place-items-center text-accent">
            <Mail className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[17px] font-bold">{mail?.subject || "Email"}</h2>
            {mail && (
              <p className="mt-0.5 truncate text-[13px] text-muted">
                {mail.sender && `From ${mail.sender} · `}
                {when.format(new Date(mail.received_at))}
              </p>
            )}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {!mail && !err && (
            <div className="grid place-items-center py-16 text-muted">
              <GlobeSpinner size={28} label="Loading email" className="text-accent" />
            </div>
          )}
          {err && <p className="py-8 text-center text-[14px] text-muted">{err}</p>}
          {mail && (mail.html ? <iframe sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={`<base target="_blank"><meta name="referrer" content="no-referrer">${mail.html}`} title="Email" className="h-[60vh] w-full rounded-xl bg-white" /> : <pre className="whitespace-pre-wrap text-[13px]">{mail.text || "(empty email)"}</pre>)}
          {mail && mail.attachments.length > 0 && (
            <p className="mt-4 text-[13px] text-muted">Attachments: {mail.attachments.map((a) => `${a.filename} (${kb(a.size)})`).join(", ")}</p>
          )}
        </div>
    </Modal>
  );
}
