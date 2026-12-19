import type { PlaceResult } from "./types";
import { Card } from "./card";

export type BoardTab = "results" | "saved";
export type SavedStatus = "loading" | "waking" | "failed" | "loaded";

const TAB_IDS: Record<BoardTab, string> = {
  results: "board-tab-results",
  saved: "board-tab-saved",
};
const PANEL_ID = "board-panel";

function nextTab(current: BoardTab, key: string): BoardTab | null {
  if (key === "Home") return "results";
  if (key === "End") return "saved";
  if (key === "ArrowRight" || key === "ArrowLeft")
    return current === "results" ? "saved" : "results";
  return null;
}

function tabClass(active: boolean): string {
  return `rounded-sm px-3 py-1 text-sm font-semibold ${
    active ? "bg-ink text-paper" : "border border-hairline text-ink"
  }`;
}

export function Board({
  places,
  savedPlaces,
  savedStatus,
  onRetry,
  tab,
  onTab,
  onToggleSave,
  selectedIds,
  onToggleSelect,
  onOpen,
  onCompare,
}: {
  places: PlaceResult[] | null;
  savedPlaces: PlaceResult[];
  savedStatus: SavedStatus;
  onRetry: () => void;
  tab: BoardTab;
  onTab: (tab: BoardTab) => void;
  onToggleSave: (place: PlaceResult) => void;
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  onOpen: (id: string) => void;
  onCompare: () => void;
}) {
  const savedIds = new Set(savedPlaces.map((p) => p.id));
  const shown = tab === "results" ? (places ?? []) : savedPlaces;
  return (
    <div className="relative min-w-0 flex-1 overflow-y-auto bg-paper p-4 pb-24">
      <div
        role="tablist"
        aria-label="Board"
        className="mb-3 flex gap-2"
        onKeyDown={(event) => {
          const next = nextTab(tab, event.key);
          if (!next) return;
          event.preventDefault();
          onTab(next);
          document.getElementById(TAB_IDS[next])?.focus();
        }}
      >
        <button
          type="button"
          role="tab"
          id={TAB_IDS.results}
          aria-selected={tab === "results"}
          aria-controls={PANEL_ID}
          tabIndex={tab === "results" ? 0 : -1}
          onClick={() => onTab("results")}
          className={tabClass(tab === "results")}
        >
          Results
        </button>
        <button
          type="button"
          role="tab"
          id={TAB_IDS.saved}
          aria-selected={tab === "saved"}
          aria-controls={PANEL_ID}
          tabIndex={tab === "saved" ? 0 : -1}
          onClick={() => onTab("saved")}
          className={tabClass(tab === "saved")}
        >
          {savedStatus === "loaded"
            ? `Want to try (${savedPlaces.length})`
            : "Want to try"}
        </button>
      </div>
      <div role="tabpanel" id={PANEL_ID} aria-labelledby={TAB_IDS[tab]}>
        {tab === "saved" && (savedStatus === "loading" || savedStatus === "waking") ? (
          <p role="status" className="text-sm text-muted">
            {savedStatus === "loading"
              ? "Loading your saved places…"
              : "Waking up your saved places…"}
          </p>
        ) : tab === "saved" && savedStatus === "failed" ? (
          <div className="flex flex-col items-start gap-2 text-sm text-ink">
            <p>Could not load your saved places.</p>
            <button
              type="button"
              onClick={onRetry}
              className="rounded-sm border border-hairline px-3 py-1 font-semibold"
            >
              Try again
            </button>
          </div>
        ) : shown.length === 0 ? (
          <p className="text-sm text-muted">
            {tab === "saved"
              ? "Nothing saved yet. Tap Save on a place to keep it here."
              : places === null
                ? "Search for a place above. Tap Save to keep it on Want to try."
                : "No places found. Try another search."}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {shown.map((place) => (
              <Card
                key={place.id}
                place={place}
                selected={selectedIds.includes(place.id)}
                onToggleSelect={onToggleSelect}
                onOpen={onOpen}
                saved={savedIds.has(place.id)}
                onToggleSave={onToggleSave}
              />
            ))}
          </div>
        )}
      </div>
      {selectedIds.length >= 2 && (
        <button
          type="button"
          onClick={onCompare}
          className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2 rounded-sm bg-ink px-5 py-2 text-sm font-semibold text-paper"
        >
          Compare {selectedIds.length} selected
        </button>
      )}
    </div>
  );
}
