import type { PlaceResult } from "./types";

export async function fetchBookmarks(): Promise<PlaceResult[]> {
  const response = await fetch("/api/bookmarks");
  if (!response.ok) throw new Error(`bookmarks failed: ${response.status}`);
  const body = (await response.json()) as { places?: PlaceResult[] };
  if (!Array.isArray(body.places)) throw new Error("bookmarks failed: bad body");
  return body.places;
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
