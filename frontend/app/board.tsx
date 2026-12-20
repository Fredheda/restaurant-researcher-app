import type { PlaceResult } from "./types";
import type { LoadStatus } from "./bookmarks";
import { Card } from "./card";
import type { Visit } from "./visits";

export type BoardTab = "results" | "saved" | "been";

const TABS: BoardTab[] = ["results", "saved", "been"];
const tabId = (tab: BoardTab) => `board-tab-${tab}`;
const PANEL_ID = "board-panel";

function nextTab(current: BoardTab, key: string): BoardTab | null {
  if (key === "Home") return TABS[0];
  if (key === "End") return TABS[TABS.length - 1];
  const step = { ArrowRight: 1, ArrowLeft: -1 }[key];
  if (!step) return null;
  return TABS[(TABS.indexOf(current) + step + TABS.length) % TABS.length];
}

function tabClass(active: boolean): string {
  return `rounded-sm px-3 py-1 text-sm font-semibold ${
    active ? "bg-ink text-paper" : "border border-hairline text-ink"
  }`;
}

export function LoadState({
  status,
  what,
  onRetry,
}: {
  status: Exclude<LoadStatus, "loaded">;
  what: "saved places" | "visits";
  onRetry: () => void;
}) {
  if (status !== "failed") {
    return (
      <p role="status" className="text-sm text-muted">
        {status === "loading" ? `Loading your ${what}…` : `Waking up your ${what}…`}
      </p>
    );
  }
  return (
    <div className="flex flex-col items-start gap-2 text-sm text-ink">
      <p>Could not load your {what}.</p>
      <button
        type="button"
        onClick={onRetry}
        className="rounded-sm border border-hairline px-3 py-1 font-semibold"
      >
        Try again
      </button>
    </div>
  );
}

export function Board({
  places,
  savedPlaces,
  savedStatus,
  visits,
  beenPlaces = [],
  beenStatus = "loading",
  onRetry,
  tab,
  onTab,
  onToggleSave,
  onRate,
  selectedIds,
  onToggleSelect,
  onOpen,
  onCompare,
}: {
  places: PlaceResult[] | null;
  savedPlaces: PlaceResult[];
  savedStatus: LoadStatus;
  /** Per place, newest first; undefined until loaded. */
  visits?: Map<string, Visit[]>;
  beenPlaces?: PlaceResult[];
  beenStatus?: LoadStatus;
  /** Loads the list of the open tab again. */
  onRetry: () => void;
  tab: BoardTab;
  onTab: (tab: BoardTab) => void;
  onToggleSave: (place: PlaceResult) => void;
  onRate?: (place: PlaceResult) => void;
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  onOpen: (id: string) => void;
  onCompare: () => void;
}) {
  const savedIds = new Set(savedPlaces.map((p) => p.id));
  const shown = { results: places ?? [], saved: savedPlaces, been: beenPlaces }[tab];
  const status = { results: "loaded" as const, saved: savedStatus, been: beenStatus }[tab];
  const names = {
    results: "Results",
    saved: savedStatus === "loaded" ? `Want to try (${savedPlaces.length})` : "Want to try",
    been: visits ? `Been (${visits.size})` : "Been",
  };
  const empty = {
    results:
      places === null
        ? "Search for a place above. Tap Save to keep it on Want to try."
        : "No places found. Try another search.",
    saved: "Nothing saved yet. Tap Save on a place to keep it here.",
    been: "No visits yet. Rate a place after you have been there.",
  }[tab];
  return (
    <div className="relative min-w-0 flex-1 overflow-y-auto bg-paper p-4 pb-24">
      <div
        role="tablist"
        aria-label="Board"
        className="mb-3 flex flex-wrap gap-2"
        onKeyDown={(event) => {
          const next = nextTab(tab, event.key);
          if (!next) return;
          event.preventDefault();
          onTab(next);
          document.getElementById(tabId(next))?.focus();
        }}
      >
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={tabId(name)}
            aria-selected={tab === name}
            aria-controls={PANEL_ID}
            tabIndex={tab === name ? 0 : -1}
            onClick={() => onTab(name)}
            className={tabClass(tab === name)}
          >
            {names[name]}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={PANEL_ID} aria-labelledby={tabId(tab)}>
        {status !== "loaded" ? (
          <LoadState
            status={status}
            what={tab === "been" ? "visits" : "saved places"}
            onRetry={onRetry}
          />
        ) : shown.length === 0 ? (
          <p className="text-sm text-muted">{empty}</p>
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
                visits={visits?.get(place.id)}
                onRate={onRate}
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
