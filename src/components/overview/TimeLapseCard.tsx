import { Card, ROW_BUTTON } from "./Card";

/** Opens the time-lapse: how the plan changed from the one saved before the trip. */
export function TimeLapseCard({ onOpen }: { onOpen: () => void }) {
  return (
    <Card title="Time-lapse">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[14px] text-muted">How the plan changed since before the trip</p>
        <button onClick={onOpen} className={ROW_BUTTON}>
          Open
        </button>
      </div>
    </Card>
  );
}
