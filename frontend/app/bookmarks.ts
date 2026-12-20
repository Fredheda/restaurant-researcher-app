import type { PlaceResult } from "./types";

const WAKE_RETRY_MS = 3_000;
const WAKE_LIMIT_MS = 90_000;

/** Worth another try: the api answered 503, which it does while the database wakes. */
export class Unavailable extends Error {}

export type LoadStatus = "loading" | "waking" | "failed" | "loaded";

export async function fetchBookmarks(signal?: AbortSignal): Promise<PlaceResult[]> {
  const response = await fetch("/api/bookmarks", { signal });
  if (response.status === 503) throw new Unavailable("bookmarks failed: 503");
  if (!response.ok) throw new Error(`bookmarks failed: ${response.status}`);
  const body = (await response.json()) as { places?: PlaceResult[] };
  if (!Array.isArray(body.places)) throw new Error("bookmarks failed: bad body");
  return body.places;
}

/** The api answers 503 while a sleeping database wakes, which takes up to
 * about a minute, so only `Unavailable` is tried again. */
export async function untilAwake<T>(
  run: () => Promise<T>,
  signal: AbortSignal,
  onWaking?: () => void,
): Promise<T> {
  const deadline = Date.now() + WAKE_LIMIT_MS;
  for (;;) {
    try {
      return await run();
    } catch (error) {
      const retry = error instanceof Unavailable && Date.now() + WAKE_RETRY_MS < deadline;
      if (!retry || signal.aborted) throw error;
    }
    onWaking?.();
    await new Promise((resolve) => setTimeout(resolve, WAKE_RETRY_MS));
    signal.throwIfAborted();
  }
}

/** For saves and deletes, which lock their window: ends after 90 seconds, also
 * when a request is never answered. */
export async function writeUntilAwake<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), WAKE_LIMIT_MS);
  try {
    return await untilAwake(() => run(limit.signal), limit.signal);
  } finally {
    clearTimeout(timer);
  }
}

export function loadBookmarks(signal: AbortSignal, onWaking: () => void): Promise<PlaceResult[]> {
  return untilAwake(() => fetchBookmarks(signal), signal, onWaking);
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
