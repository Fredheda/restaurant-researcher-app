import { useEffect, useMemo, useState } from "react";
import { Unavailable, untilAwake, writeUntilAwake, type LoadStatus } from "./bookmarks";
import type { PlaceResult } from "./types";

export type VisitItem = { kind: "dish" | "cocktail"; name: string; stars: number | null };

export type Visit = {
  id: string;
  placeId: string;
  /** The calendar day, as YYYY-MM-DD. */
  visitedOn: string;
  restaurant: number | null;
  vibe: number | null;
  staff: number | null;
  service: number | null;
  note: string | null;
  items: VisitItem[];
};

export const ASPECTS = [
  { key: "restaurant", label: "Restaurant" },
  { key: "vibe", label: "Vibe" },
  { key: "staff", label: "Staff friendliness" },
  { key: "service", label: "Service" },
] as const;

/** The edited visit no longer exists. */
export class VisitGone extends Error {}

/** The database does not have the place yet: the agent stores a place a moment after showing it. */
export class UnknownPlace extends Error {}

async function listFrom<T>(path: string, field: string, signal: AbortSignal): Promise<T[]> {
  const response = await fetch(path, { signal });
  if (response.status === 503) throw new Unavailable(`${path} failed: 503`);
  if (!response.ok) throw new Error(`${path} failed: ${response.status}`);
  const list = ((await response.json()) as Record<string, unknown>)[field];
  if (!Array.isArray(list)) throw new Error(`${path} failed: bad body`);
  return list as T[];
}

export const fetchVisits = (signal: AbortSignal) =>
  listFrom<Visit>("/api/visits", "visits", signal);

export const fetchRatedPlaces = (signal: AbortSignal) =>
  listFrom<PlaceResult>("/api/visits/places", "places", signal);

async function post(path: string, body: unknown, signal: AbortSignal): Promise<Response> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  // 502: the proxy stopped waiting. Both writes may safely run twice.
  if (response.status === 502 || response.status === 503) {
    throw new Unavailable(`${path} failed: ${response.status}`);
  }
  return response;
}

/** Returns the api's version of the visit: texts trimmed, empty lines dropped. */
export async function postVisit(
  visit: Visit,
  isNew: boolean,
  signal: AbortSignal,
): Promise<Visit> {
  const response = await post("/api/visits", { isNew, visit }, signal);
  if (response.status === 404) {
    const { error } = (await response.json()) as { error?: string };
    if (error === "unknown place") throw new UnknownPlace();
    if (error === "not found" && !isNew) throw new VisitGone();
  }
  if (!response.ok) throw new Error(`visit failed: ${response.status}`);
  const body = (await response.json()) as { visit?: Visit };
  if (!body.visit) throw new Error("visit failed: bad body");
  return body.visit;
}

export async function postVisitDelete(id: string, signal: AbortSignal): Promise<void> {
  const response = await post("/api/visits/delete", { id }, signal);
  if (!response.ok) throw new Error(`visit delete failed: ${response.status}`);
}

/** Puts a saved visit into a newest-first list. Visits carry no creation time,
 * so a new one goes before the others of its day. */
export function upsertVisit(list: Visit[], visit: Visit): Visit[] {
  const known = list.some((v) => v.id === visit.id);
  const next = known ? list.map((v) => (v.id === visit.id ? visit : v)) : [visit, ...list];
  return next.sort((a, b) => b.visitedOn.localeCompare(a.visitedOn));
}

/** Visits per place, the place with the latest visit first. */
export function byPlace(visits: Visit[]): Map<string, Visit[]> {
  const places = new Map<string, Visit[]>();
  for (const visit of visits) {
    places.set(visit.placeId, [...(places.get(visit.placeId) ?? []), visit]);
  }
  return places;
}

/** The person's own calendar day as YYYY-MM-DD. */
export function localDay(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${String(now.getDate()).padStart(2, "0")}`;
}

const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export const dayLabel = (day: string) => DAY.format(new Date(`${day}T00:00:00Z`));

export function newVisit(placeId: string): Visit {
  return {
    id: crypto.randomUUID(),
    placeId,
    visitedOn: localDay(),
    restaurant: null,
    vibe: null,
    staff: null,
    service: null,
    note: null,
    items: [],
  };
}

/** The person's visits, and the cards of the rated places once Been is opened. */
export function useVisits() {
  const [visits, setVisits] = useState<Visit[]>([]);
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [round, setRound] = useState(0);
  const [cards, setCards] = useState<PlaceResult[]>([]);
  const [cardsStatus, setCardsStatus] = useState<LoadStatus>("loading");
  const [cardsRound, setCardsRound] = useState(0);
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const found = await untilAwake(() => fetchVisits(signal), signal, () => setStatus("waking"));
        if (signal.aborted) return;
        // Visits saved before the list arrived may be missing from it.
        setVisits((early) => early.reduce(upsertVisit, found));
        setStatus("loaded");
      } catch {
        if (!signal.aborted) setStatus("failed");
      }
    }
    void load();
    return () => controller.abort();
  }, [round]);

  const visitsByPlace = useMemo(() => byPlace(visits), [visits]);
  const cardOf = new Map(cards.map((card) => [card.id, card]));
  const missing = [...visitsByPlace.keys()].some((id) => !cardOf.has(id));
  const wantCards = opened && status === "loaded" && missing && cardsStatus !== "loaded";

  useEffect(() => {
    if (!wantCards) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const found = await untilAwake(
          () => fetchRatedPlaces(signal),
          signal,
          () => setCardsStatus("waking"),
        );
        if (signal.aborted) return;
        setCards((own) => [...own, ...found.filter((f) => !own.some((o) => o.id === f.id))]);
        setCardsStatus("loaded");
      } catch {
        if (!signal.aborted) setCardsStatus("failed");
      }
    }
    void load();
    return () => controller.abort();
  }, [wantCards, cardsRound]);

  function retry() {
    if (status === "failed") {
      setStatus("loading");
      setRound((n) => n + 1);
    } else {
      setCardsStatus("loading");
      setCardsRound((n) => n + 1);
    }
  }

  async function save(place: PlaceResult, visit: Visit, isNew: boolean) {
    try {
      const stored = await writeUntilAwake((signal) => postVisit(visit, isNew, signal));
      setVisits((prev) => upsertVisit(prev, stored));
      setCards((prev) => (prev.some((p) => p.id === place.id) ? prev : [place, ...prev]));
    } catch (error) {
      if (error instanceof VisitGone) setVisits((prev) => prev.filter((v) => v.id !== visit.id));
      throw error;
    }
  }

  async function remove(visit: Visit) {
    await writeUntilAwake((signal) => postVisitDelete(visit.id, signal));
    setVisits((prev) => prev.filter((v) => v.id !== visit.id));
  }

  const beenStatus: LoadStatus = status !== "loaded" || !missing ? status : cardsStatus;
  return {
    status,
    /** Undefined until loaded, so nothing is shown instead of something wrong. */
    byPlace: status === "loaded" ? visitsByPlace : undefined,
    beenStatus,
    beenPlaces: [...visitsByPlace.keys()].flatMap((id) => cardOf.get(id) ?? []),
    /** Also the cards of places whose last visit was just deleted. */
    cards,
    updateCards: setCards,
    openBeen: () => setOpened(true),
    retry,
    save,
    remove,
  };
}
