import type { PlaceResult } from "./types";

export type RefreshState = "idle" | "refreshing" | "failed";

const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Europe/London",
});

export function SavedRefresh({
  place,
  state,
  onRefresh,
}: {
  place: PlaceResult;
  state: RefreshState;
  onRefresh: (place: PlaceResult) => void;
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-hairline pt-2 text-xs text-muted">
      {place.updatedAt && <span>Updated {DAY.format(new Date(place.updatedAt))}</span>}
      <button
        type="button"
        onClick={() => onRefresh(place)}
        disabled={state === "refreshing"}
        className="rounded-sm border border-hairline px-2 py-1 font-semibold text-ink disabled:opacity-50"
      >
        {state === "refreshing" ? "Refreshing…" : "Refresh"}
      </button>
      {state === "failed" && (
        <p role="alert" className="w-full text-warn">
          Could not refresh {place.name}. Try again.
        </p>
      )}
    </div>
  );
}
