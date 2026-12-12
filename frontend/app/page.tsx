"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PlaceResult } from "./types";
import { Board, type BoardTab, type SavedStatus } from "./board";
import { applyToggle, fetchBookmarks, mergeTaps, setBookmark, type Tap } from "./bookmarks";
import { ChatPanel } from "./chat-panel";
import { DetailOverlay } from "./detail-overlay";
import { ComparePanel } from "./compare-panel";
import { RatingSheet } from "./rating-sheet";
import { SearchBar } from "./search-bar";
import { PLACES } from "./fixtures/places";
import { visitDraftFor } from "./fixtures/visit-drafts";

// Seeds the board so it isn't blank on first load. Picked to show range
// (a low taste-fit score with misses, and an alreadyRated place) without
// overlapping the places the demo chat flow adds by name.
const SEED_IDS = ["sabor-mayfair", "padella-shoreditch"];

function seedPlaces(): PlaceResult[] {
  return PLACES.filter((p) => SEED_IDS.includes(p.id));
}

export default function Page() {
  const [places, setPlaces] = useState<PlaceResult[]>(seedPlaces);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [comparing, setComparing] = useState(false);
  // The rating sheet is a demo until visits are stored (phase 3): Save closes it.
  const [rating, setRating] = useState<{ placeId: string; today: string } | null>(null);

  const [saved, setSaved] = useState<PlaceResult[]>([]);
  const [tab, setTab] = useState<BoardTab>("results");
  const [saveFailed, setSaveFailed] = useState(false);

  const [savedStatus, setSavedStatus] = useState<SavedStatus>("loading");
  const mounted = useRef(true);
  // Taps made before the list arrived, applied on top of it when it does.
  const taps = useRef(new Map<string, Tap>());
  const pending = useRef(new Set<string>());

  const loadSaved = useCallback(async () => {
    try {
      const found = await fetchBookmarks();
      if (!mounted.current) return;
      setSaved(mergeTaps(found, [...taps.current.values()]));
      taps.current.clear();
      setSavedStatus("loaded");
    } catch {
      if (mounted.current) setSavedStatus("failed");
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void loadSaved();
    return () => {
      mounted.current = false;
    };
  }, [loadSaved]);

  function retryLoadSaved() {
    setSavedStatus("loading");
    void loadSaved();
  }

  async function toggleSave(place: PlaceResult) {
    if (pending.current.has(place.id)) return;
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

  function addPlace(place: PlaceResult) {
    setTab("results");
    setPlaces((prev) => (prev.some((p) => p.id === place.id) ? prev : [...prev, place]));
  }

  function showResults(found: PlaceResult[]) {
    setTab("results");
    setPlaces(found);
    setSelectedIds([]);
    setOpenId(null);
    setComparing(false);
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= 4 ? prev : [...prev, id]
    );
  }

  const known = [...places, ...saved.filter((s) => !places.some((p) => p.id === s.id))];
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
        <SearchBar onResults={showResults} />
      </header>
      <div className="flex min-h-0 flex-1">
        <Board
          places={places}
          savedPlaces={saved}
          savedStatus={savedStatus}
          onRetry={retryLoadSaved}
          tab={tab}
          onTab={setTab}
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
          onRate={() =>
            setRating({ placeId: openPlace.id, today: new Date().toISOString().slice(0, 10) })
          }
        />
      )}
      {ratingPlace && rating && (
        <RatingSheet
          placeName={ratingPlace.name}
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
