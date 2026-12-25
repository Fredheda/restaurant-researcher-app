"use client";

import { useEffect, useRef, useState } from "react";
import type { PlaceResult } from "./types";
import { Board, type BoardTab } from "./board";
import {
  applyToggle,
  loadBookmarks,
  mergeTaps,
  refreshBookmark,
  setBookmark,
  type LoadStatus,
  type Tap,
} from "./bookmarks";
import { ChatPanel } from "./chat-panel";
import { DetailOverlay } from "./detail-overlay";
import { ComparePanel } from "./compare-panel";
import { RatingSheet } from "./rating-sheet";
import { SearchBar } from "./search-bar";
import type { RefreshState } from "./saved-refresh";
import { newVisit, useVisits, type Visit } from "./visits";

export default function Page() {
  const [results, setResults] = useState<PlaceResult[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  const [rating, setRating] = useState<{
    place: PlaceResult;
    visit: Visit;
    isNew: boolean;
  } | null>(null);

  const [saved, setSaved] = useState<PlaceResult[]>([]);
  const [pickedTab, setPickedTab] = useState<BoardTab | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  // Held here so that closing the detail view cannot start a second paid call.
  const [refreshes, setRefreshes] = useState<Record<string, RefreshState>>({});

  const [savedStatus, setSavedStatus] = useState<LoadStatus>("loading");
  const tab = pickedTab ?? (savedStatus === "loaded" && saved.length === 0 ? "results" : "saved");
  const [loadRound, setLoadRound] = useState(0);
  // Taps made before the list arrived, applied on top of it when it does.
  const taps = useRef(new Map<string, Tap>());
  const pending = useRef(new Set<string>());
  // The place whose new visit just took it off Want to try.
  const [moved, setMoved] = useState<PlaceResult | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function loadSaved() {
      try {
        const found = await loadBookmarks(signal, () => setSavedStatus("waking"));
        if (signal.aborted) return;
        setSaved(mergeTaps(found, [...taps.current.values()]));
        taps.current.clear();
        setSavedStatus("loaded");
      } catch {
        if (!signal.aborted) setSavedStatus("failed");
      }
    }
    void loadSaved();
    return () => controller.abort();
  }, [loadRound]);

  const visits = useVisits();

  function retryLoadSaved() {
    setSavedStatus("loading");
    setLoadRound((round) => round + 1);
  }

  function toggleSave(place: PlaceResult) {
    return setWanted(place, !saved.some((p) => p.id === place.id));
  }

  async function setWanted(place: PlaceResult, save: boolean) {
    if (pending.current.has(place.id)) return;
    setPickedTab(tab);
    setMoved(null);
    const index = saved.findIndex((p) => p.id === place.id);
    pending.current.add(place.id);
    if (savedStatus !== "loaded") taps.current.set(place.id, { place, save });
    setSaveFailed(false);
    setSaved((prev) => applyToggle(prev, place, save));
    try {
      await setBookmark(place.id, save);
    } catch {
      taps.current.delete(place.id);
      setSaved((prev) => applyToggle(prev, place, !save, index));
      setSaveFailed(true);
    } finally {
      pending.current.delete(place.id);
    }
  }

  async function saveVisit(visit: Visit) {
    if (!rating) return;
    const { place, isNew } = rating;
    const listed = savedStatus === "loaded" && saved.some((p) => p.id === place.id);
    setPickedTab(tab);
    await visits.save(place, visit, isNew);
    if (isNew) {
      // The api took the place off the list; a list still loading may be older than that.
      taps.current.set(place.id, { place, save: false });
      setSaved((prev) => applyToggle(prev, place, false));
      if (listed) setMoved(place);
    }
    setRating(null);
  }

  function rate(place: PlaceResult) {
    setMoved(null);
    setRating({ place, visit: newVisit(place.id), isNew: true });
  }

  function pickTab(next: BoardTab) {
    setPickedTab(next);
    if (next === "been") visits.openBeen();
  }

  async function refreshSaved(place: PlaceResult) {
    const mark = (state: RefreshState) => setRefreshes((prev) => ({ ...prev, [place.id]: state }));
    mark("refreshing");
    try {
      const fresh = await refreshBookmark(place.id);
      const noPhoto = fresh.photoUnavailable ? {} : { photo: undefined, photoCredit: undefined };
      // Keep what the api never sends; drop what it omits on purpose (no photo, badge hidden).
      const swap = (list: PlaceResult[]) =>
        list.map((p) =>
          p.id === fresh.id
            ? { ...p, ...noPhoto, hygieneRating: undefined, ...fresh }
            : p,
        );
      setSaved(swap);
      setResults((prev) => prev && swap(prev));
      visits.updateCards(swap);
      mark("idle");
    } catch {
      mark("failed");
    }
  }

  function resetBoard(found: PlaceResult[] | null, next: BoardTab | null) {
    setResults(found);
    setPickedTab(next);
    setSelectedIds([]);
    setOpenId(null);
    setComparing(false);
    setMoved(null);
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 4 ? prev : [...prev, id]
    );
  }

  const known = [...(results ?? []), ...saved, ...visits.cards].filter(
    (place, index, all) => all.findIndex((p) => p.id === place.id) === index,
  );
  const openPlace = known.find((p) => p.id === openId) ?? null;
  const comparedPlaces = known.filter((p) => selectedIds.includes(p.id));

  const notice = (
    <>
      {saveFailed && (
        <p
          role="alert"
          data-testid="save-error"
          className="fixed bottom-3 left-3 z-40 rounded-sm bg-surface px-3 py-2 text-sm text-ink shadow"
        >
          Could not update Want to try. Try again.
        </p>
      )}
      {moved && (
        <div className="fixed bottom-20 left-1/2 z-40 flex w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-4 rounded-md bg-ink px-4 py-2.5 text-sm text-paper shadow">
          <p role="status" className="min-w-0 break-words">
            {moved.name} moved from Want to try to Been.
          </p>
          <button
            type="button"
            onClick={() => void setWanted(moved, true)}
            className="flex-shrink-0 font-semibold underline"
          >
            Keep it there
          </button>
          <button type="button" aria-label="Dismiss" onClick={() => setMoved(null)}>
            ✕
          </button>
        </div>
      )}
    </>
  );

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-hairline px-4 py-3">
        <span className="font-display text-xl font-semibold text-ink">Tonight</span>
        <span className="rounded-sm bg-ink px-2 py-0.5 text-xs font-semibold text-paper">
          from Canary Wharf
        </span>
        <SearchBar
          onResults={(found) => resetBoard(found, "results")}
          onClear={() => resetBoard(null, null)}
          hasResults={results !== null}
        />
      </header>
      <div className="flex min-h-0 flex-1">
        <Board
          places={results}
          savedPlaces={saved}
          savedStatus={savedStatus}
          visits={visits.byPlace}
          beenPlaces={visits.beenPlaces}
          beenStatus={visits.beenStatus}
          onRetry={tab === "been" ? visits.retry : retryLoadSaved}
          tab={tab}
          onTab={pickTab}
          onToggleSave={toggleSave}
          onRate={rate}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelect}
          onOpen={setOpenId}
          onCompare={() => setComparing(true)}
        />
        <ChatPanel
          placeIds={known.map((p) => p.id)}
          onShowPlaces={(found) => resetBoard(found, "results")}
          onOpenPlace={(id) => {
            setComparing(false);
            setOpenId(id);
          }}
        />
      </div>
      {!openPlace && notice}
      {openPlace && (
        <DetailOverlay
          place={openPlace}
          onClose={() => setOpenId(null)}
          saved={saved.some((s) => s.id === openPlace.id)}
          onToggleSave={toggleSave}
          refreshState={refreshes[openPlace.id]}
          onRefresh={refreshSaved}
          onRate={() => rate(openPlace)}
          visits={visits.byPlace?.get(openPlace.id)}
          visitsStatus={visits.status}
          visitActions={{
            onEdit: (visit) => setRating({ place: openPlace, visit, isNew: false }),
            onDelete: visits.remove,
            onRetry: visits.retry,
          }}
          notice={notice}
        />
      )}
      {rating && (
        <RatingSheet
          key={rating.visit.id}
          placeName={rating.place.name}
          fromGoogle={rating.place.source === "google"}
          visit={rating.visit}
          isNew={rating.isNew}
          onSave={saveVisit}
          onClose={() => setRating(null)}
        />
      )}
      {comparing && comparedPlaces.length >= 2 && (
        <ComparePanel places={comparedPlaces} onClose={() => setComparing(false)} />
      )}
    </div>
  );
}
