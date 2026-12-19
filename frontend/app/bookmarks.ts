import type { PlaceResult } from "./types";

const WAKE_RETRY_MS = 3_000;
const WAKE_LIMIT_MS = 90_000;

class Unavailable extends Error {}

export async function fetchBookmarks(signal?: AbortSignal): Promise<PlaceResult[]> {
  const response = await fetch("/api/bookmarks", { signal });
  if (response.status === 503) throw new Unavailable("bookmarks failed: 503");
  if (!response.ok) throw new Error(`bookmarks failed: ${response.status}`);
  const body = (await response.json()) as { places?: PlaceResult[] };
  if (!Array.isArray(body.places)) throw new Error("bookmarks failed: bad body");
  return body.places;
}

/** The api answers 503 while a sleeping database wakes, which takes up to
 * about a minute, so only that status is tried again. */
export async function loadBookmarks(
  signal: AbortSignal,
  onWaking: () => void,
): Promise<PlaceResult[]> {
  const deadline = Date.now() + WAKE_LIMIT_MS;
  for (;;) {
    try {
      return await fetchBookmarks(signal);
    } catch (error) {
      const retry = error instanceof Unavailable && Date.now() + WAKE_RETRY_MS < deadline;
      if (!retry || signal.aborted) throw error;
    }
    onWaking();
    await new Promise((resolve) => setTimeout(resolve, WAKE_RETRY_MS));
    signal.throwIfAborted();
  }
}

export async function setBookmark(placeId: string, saved: boolean): Promise<void> {
  const response = await fetch("/api/bookmarks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ placeId, saved }),
  });
  if (!response.ok) throw new Error(`bookmark failed: ${response.status}`);
}

export async function refreshBookmark(placeId: string): Promise<PlaceResult> {
  const response = await fetch("/api/bookmarks/refresh", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ placeId }),
  });
  if (!response.ok) throw new Error(`refresh failed: ${response.status}`);
  const body = (await response.json()) as { place?: PlaceResult };
  if (!body.place) throw new Error("refresh failed: bad body");
  return body.place;
}

export type Tap = { place: PlaceResult; save: boolean };

export function mergeTaps(found: PlaceResult[], taps: Tap[]): PlaceResult[] {
  return taps.reduce((list, tap) => applyToggle(list, tap.place, tap.save), found);
}

export function applyToggle(
  list: PlaceResult[],
  place: PlaceResult,
  save: boolean,
  index = 0,
): PlaceResult[] {
  const rest = list.filter((p) => p.id !== place.id);
  if (!save) return rest;
  const at = Math.min(Math.max(index, 0), rest.length);
  return [...rest.slice(0, at), place, ...rest.slice(at)];
}
