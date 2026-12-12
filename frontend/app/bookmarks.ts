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

export type Tap = { place: PlaceResult; save: boolean };

/** A list that arrives late, with the saves and removals tapped meanwhile applied on top. */
export function mergeTaps(found: PlaceResult[], taps: Tap[]): PlaceResult[] {
  return taps.reduce((list, tap) => applyToggle(list, tap.place, tap.save), found);
}

/** The list after saving (newest first, or back at `index`) or removing a place. */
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
