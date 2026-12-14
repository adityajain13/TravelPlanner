import { Navigate } from "react-router-dom";
import { useSession } from "../lib/api";
import { GlobeSpinner } from "./Logo";

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { status } = useSession();
  if (status === "loading")
    return (
      <div className="grid h-dvh place-items-center text-accent">
        <GlobeSpinner size={44} label="Loading" />
      </div>
    );
  if (status === "out") return <Navigate to="/login" replace />;
  return <>{children}</>;
}
