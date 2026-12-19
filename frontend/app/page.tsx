"use client";

import { useEffect, useRef, useState } from "react";
import type { PlaceResult } from "./types";
import { Board, type BoardTab, type SavedStatus } from "./board";
import {
  applyToggle,
  loadBookmarks,
  mergeTaps,
  refreshBookmark,
  setBookmark,
  type Tap,
} from "./bookmarks";
import { ChatPanel } from "./chat-panel";
import { DetailOverlay } from "./detail-overlay";
import { ComparePanel } from "./compare-panel";
import { RatingSheet } from "./rating-sheet";
import { SearchBar } from "./search-bar";
import type { RefreshState } from "./saved-refresh";
import { visitDraftFor } from "./fixtures/visit-drafts";

export default function Page() {
  const [results, setResults] = useState<PlaceResult[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  // The rating sheet is a demo until visits are stored (phase 3): Save closes it.
  const [rating, setRating] = useState<{ placeId: string; today: string } | null>(null);

  const [saved, setSaved] = useState<PlaceResult[]>([]);
  const [pickedTab, setPickedTab] = useState<BoardTab | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  // Held here so that closing the detail view cannot start a second paid call.
  const [refreshes, setRefreshes] = useState<Record<string, RefreshState>>({});

  const [savedStatus, setSavedStatus] = useState<SavedStatus>("loading");
  const tab = pickedTab ?? (savedStatus === "loaded" && saved.length === 0 ? "results" : "saved");
  const [loadRound, setLoadRound] = useState(0);
  // Taps made before the list arrived, applied on top of it when it does.
  const taps = useRef(new Map<string, Tap>());
  const pending = useRef(new Set<string>());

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

  function retryLoadSaved() {
    setSavedStatus("loading");
    setLoadRound((round) => round + 1);
  }

  async function toggleSave(place: PlaceResult) {
    if (pending.current.has(place.id)) return;
    setPickedTab(tab);
    const index = saved.findIndex((p) => p.id === place.id);
    const save = index === -1;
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
      mark("idle");
    } catch {
      mark("failed");
    }
  }

  function addPlace(place: PlaceResult) {
    setPickedTab("results");
    setResults((prev) =>
      prev?.some((p) => p.id === place.id) ? prev : [...(prev ?? []), place]
    );
  }

  function resetBoard(found: PlaceResult[] | null, next: BoardTab | null) {
    setResults(found);
    setPickedTab(next);
    setSelectedIds([]);
    setOpenId(null);
    setComparing(false);
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 4 ? prev : [...prev, id]
    );
  }

  const known = [...(results ?? []), ...saved.filter((s) => !results?.some((p) => p.id === s.id))];
  const openPlace = known.find((p) => p.id === openId) ?? null;
  const ratingPlace = known.find((p) => p.id === rating?.placeId) ?? null;
  const comparedPlaces = known.filter((p) => selectedIds.includes(p.id));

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
          onRetry={retryLoadSaved}
          tab={tab}
          onTab={setPickedTab}
          onToggleSave={toggleSave}
          selectedIds={selectedIds}
          onToggleSelect={toggleSelect}
          onOpen={setOpenId}
          onCompare={() => setComparing(true)}
        />
        <ChatPanel onPlaceFound={addPlace} />
      </div>
      {saveFailed && (
        <p
          role="alert"
          data-testid="save-error"
          className="fixed bottom-3 left-3 z-40 rounded-sm bg-surface px-3 py-2 text-sm text-ink shadow"
        >
          Could not update Want to try. Try again.
        </p>
      )}
      {openPlace && (
        <DetailOverlay
          place={openPlace}
          onClose={() => setOpenId(null)}
          saved={saved.some((s) => s.id === openPlace.id)}
          onToggleSave={toggleSave}
          refreshState={refreshes[openPlace.id]}
          onRefresh={refreshSaved}
          onRate={() =>
            setRating({ placeId: openPlace.id, today: new Date().toISOString().slice(0, 10) })
          }
        />
      )}
      {ratingPlace && rating && (
        <RatingSheet
          placeName={ratingPlace.name}
          fromGoogle={ratingPlace.source === "google"}
          initial={visitDraftFor(ratingPlace, rating.today)}
          onSave={() => setRating(null)}
          onClose={() => setRating(null)}
        />
      )}
      {comparing && comparedPlaces.length >= 2 && (
        <ComparePanel places={comparedPlaces} onClose={() => setComparing(false)} />
      )}
    </div>
  );
}
