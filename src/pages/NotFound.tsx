import { Link } from "react-router-dom";
import { Compass } from "lucide-react";
import { useTitle } from "../lib/useTitle";
import "../styles/home.css";

export function NotFound() {
  useTitle("Page not found");
  return (
    <main className="world-bg grid min-h-full place-items-center p-6 text-center">
      <div className="max-w-sm space-y-3">
        <Compass className="mx-auto size-10 text-accent" aria-hidden />
        <h1 className="font-display text-3xl">Off the map</h1>
        <p className="text-muted">There's no page at this address. The link may be old, or the trip was deleted.</p>
        <Link to="/" className="mx-auto inline-flex rounded-full bg-accent px-5 py-2 font-bold text-on-accent">
          Back to your trips
        </Link>
      </div>
    </main>
  );
}
