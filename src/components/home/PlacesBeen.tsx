import { useEffect, useRef, useState } from "react";
import { Globe2, Loader2, Search, X } from "lucide-react";
import { Modal } from "../Modal";
import { hasCoords, resolveDestination, searchDestinations, type Destination } from "../../lib/destinations";
import { cityKey, countryKey, countryName, type PlaceEntry, type VisitedPlace } from "../../lib/visited";

const newId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const byName = (a: PlaceEntry, b: PlaceEntry) => a.name.localeCompare(b.name);

/** The "Places you've been" sheet: countries and cities from trips and by hand, with search to add more. */
export function PlacesBeen({
  countries,
  cities,
  empty,
  onAdd,
  onRemove,
  onClose,
}: {
  countries: PlaceEntry[];
  cities: PlaceEntry[];
  /** No manual places yet: show the hint. */
  empty: boolean;
  onAdd: (p: VisitedPlace) => void;
  onRemove: (id: string) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Destination[]>([]);
  const [status, setStatus] = useState<"idle" | "searching" | "done" | "none">("idle");
  const [picking, setPicking] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);

  // Debounced search, cancelling the previous request on each keystroke
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      setStatus("idle");
      return;
    }
    const ac = new AbortController();
    setStatus("searching");
    const t = setTimeout(() => {
      searchDestinations(term, ac.signal)
        .then((r) => {
          setResults(r);
          setStatus(r.length ? "done" : "none");
        })
        .catch((e) => {
          if ((e as Error).name === "AbortError") return;
          setResults([]);
          setStatus("none");
        });
    }, 250);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [q]);

  // Highlight an existing chip briefly, then let it go
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 1600);
    return () => clearTimeout(t);
  }, [flash]);

  const highlight = (key: string) => {
    setFlash(key);
    body.current?.querySelector<HTMLElement>(`[data-place-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  const existing = (d: Destination) => {
    const cc = d.countryCode?.toLowerCase();
    if (d.kind === "country") return countries.find((e) => e.key === countryKey(cc, d.name));
    return cities.find((e) => e.key === cityKey(d.name, cc));
  };

  async function pick(d: Destination) {
    const hit = existing(d);
    setQ("");
    setResults([]);
    if (hit) return highlight(hit.key);
    setPicking(true);
    let place = d;
    if (!hasCoords(d)) place = await resolveDestination(d).catch(() => d);
    const kind = d.kind === "country" ? "country" : "city";
    const cc = place.countryCode?.toLowerCase();
    const coords = hasCoords(place) ? { lat: place.lat, lng: place.lng } : {};
    onAdd({ id: newId(), name: place.name, kind, cc, ...coords, addedAt: Date.now() });
    // A city brings its country along, unless the country is already shown
    if (kind === "city" && cc && !countries.some((e) => e.key === countryKey(cc, ""))) {
      const named = countryName(cc);
      const name = named === cc.toUpperCase() ? d.context || named : named;
      onAdd({ id: newId(), name, kind: "country", cc, addedAt: Date.now() });
    }
    setPicking(false);
  }

  const showResults = q.trim().length >= 2;
  const sortedCountries = [...countries].sort(byName);
  const sortedCities = [...cities].sort(byName);

  return (
    <Modal title="Places you've been" icon={<Globe2 />} size="md" onClose={onClose}>
      <div ref={body} className="space-y-6">
        <div>
          <label className="relative block">
            <span className="sr-only">Add a city or country you've been to</span>
            <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Add a city or country you've been to"
              disabled={picking}
              className="w-full rounded-full border border-line bg-bg py-2.5 pr-4 pl-10 text-[15px] placeholder:text-muted focus:border-accent focus:outline-none"
            />
          </label>
          {showResults && (
            <div className="mt-2 overflow-hidden rounded-2xl border border-line bg-bg">
              {status === "searching" && results.length === 0 && <p className="px-4 py-3 text-sm text-muted">Searching…</p>}
              {status === "none" && <p className="px-4 py-3 text-sm text-muted">No matches</p>}
              {results.length > 0 && (
                <ul className="max-h-60 overflow-y-auto">
                  {results.map((d, i) => (
                    <li key={`${d.kind}-${d.countryCode ?? ""}-${d.name}-${i}`} className="border-t border-line first:border-t-0">
                      <button
                        type="button"
                        onClick={() => pick(d)}
                        disabled={picking}
                        className="flex w-full items-baseline gap-2 px-4 py-2.5 text-left text-[15px] hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:opacity-60"
                      >
                        <span className="min-w-0 truncate">{d.name}</span>
                        <span className="min-w-0 truncate text-[13px] text-muted">{d.context || (d.kind === "country" ? "Country" : d.kind)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {picking && (
            <p className="mt-2 flex items-center gap-2 text-sm text-muted">
              <Loader2 className="size-4 animate-spin" /> Adding…
            </p>
          )}
          {empty && <p className="mt-3 text-sm text-muted">Been somewhere before you used Atlas? Add it here.</p>}
        </div>

        <Section title="Countries" items={sortedCountries} flash={flash} onRemove={onRemove} />
        <Section title="Cities" items={sortedCities} flash={flash} onRemove={onRemove} showCode />
      </div>
    </Modal>
  );
}

function Section({
  title,
  items,
  flash,
  onRemove,
  showCode,
}: {
  title: string;
  items: PlaceEntry[];
  flash: string | null;
  onRemove: (id: string) => void;
  showCode?: boolean;
}) {
  return (
    <section>
      <h3 className="mb-2.5 text-[11px] font-semibold tracking-widest text-muted uppercase">
        {title} <span className="tabular-nums">· {items.length}</span>
      </h3>
      {items.length === 0 ? (
        <p className="text-sm text-muted">None yet.</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {items.map((e) => (
            <li
              key={e.key}
              data-place-key={e.key}
              title={e.trip}
              className={`inline-flex max-w-full items-center gap-1.5 rounded-full border py-1 text-sm transition-colors duration-500 ${e.manual ? "pr-1 pl-3" : "px-3"} ${
                flash === e.key ? "border-accent bg-accent/15" : "border-line bg-bg"
              }`}
            >
              <span className="min-w-0 truncate">{e.name}</span>
              {showCode && e.cc && <span className="text-[11px] font-semibold text-muted">{e.cc.toUpperCase()}</span>}
              {e.manual && (
                <button
                  type="button"
                  onClick={() => onRemove(e.manual!.id)}
                  aria-label={`Remove ${e.name}`}
                  className="grid size-6 shrink-0 place-items-center rounded-full text-muted hover:text-danger focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
