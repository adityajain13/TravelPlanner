import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { ConfirmHost } from "./components/ConfirmDialog";
import "./index.css";
import "./styles/character.css";
import { SessionProvider } from "./lib/api";
import { Home } from "./pages/Home";
import { Login } from "./pages/Login";
import { ShareJoin } from "./pages/ShareJoin";
import { RequireAuth } from "./components/RequireAuth";
import { NotFound } from "./pages/NotFound";
import { RouteError, reloadOnce } from "./components/RouteError";
import { openAtHome } from "./lib/native";
import { installPointerEffects } from "./components/motion";
import { GlobeSpinner } from "./components/Logo";
import { UpdateNotice } from "./components/UpdateNotice";
import { FormErrors } from "./components/FormErrors";
import { VideoStatus } from "./components/timelapse/VideoStatus";

openAtHome(import.meta.env.BASE_URL);

// Desktop only: magnetic primary buttons and the card spotlight
installPointerEffects();

// Android back button (the app asks first): close the top dialog or popover via Escape, which every Modal handles
window.__atlasBack = () => {
  const open = document.querySelector('[role="dialog"], [data-popover]');
  if (!open) return false;
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  return true;
};

// A chunk from the previous deploy failed to load (e.g. the map): fetch the new build
window.addEventListener("vite:preloadError", (e) => {
  if (reloadOnce()) e.preventDefault();
});

const tripChunk = () => import("./pages/Trip");
const TripPage = lazy(() => tripChunk().then((m) => ({ default: m.TripPage })));
// Opening a trip straight from a link/reload: fetch its page chunk alongside the app shell
if (/\/trip\//.test(location.pathname)) void tripChunk();
// PROTOTYPE (proto/trip-focus): dev-only playground pages
const ProtoInterest = lazy(() => import("./pages/ProtoInterest").then((m) => ({ default: m.ProtoInterest })));
const ProtoCards = lazy(() => import("./pages/ProtoCards").then((m) => ({ default: m.ProtoCards })));

const router = createBrowserRouter(
  [
    { path: "/", element: <RequireAuth><Home /></RequireAuth>, errorElement: <RouteError /> },
    { path: "/login", element: <Login />, errorElement: <RouteError /> },
    { path: "/s/:token", element: <ShareJoin />, errorElement: <RouteError /> },
    // Trip page handles its own gate: shared trips open without a login
    { path: "/trip/:id", element: <Suspense fallback={<div className="grid h-dvh place-items-center text-accent"><GlobeSpinner size={44} label="Loading" /></div>}><TripPage /></Suspense>, errorElement: <RouteError /> },
    { path: "*", element: <NotFound /> },
    ...(import.meta.env.DEV ? [{ path: "/proto/interest", element: <Suspense fallback={null}><ProtoInterest /></Suspense> }, { path: "/proto/cards", element: <Suspense fallback={null}><ProtoCards /></Suspense> }] : []),
  ],
  { basename: "/travelplanner" },
);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <UpdateNotice />
    <FormErrors />
    <VideoStatus />
    <SessionProvider>
      <RouterProvider router={router} />
      <ConfirmHost />
    </SessionProvider>
  </StrictMode>,
);
