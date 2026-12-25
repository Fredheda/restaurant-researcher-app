"use client";

import { useRef, useState, type FormEvent } from "react";
import type { PlaceResult } from "./types";

type SearchFn = (query: string) => Promise<PlaceResult[]>;

async function placesOf(response: Response): Promise<PlaceResult[]> {
  if (!response.ok) throw new Error(`search failed: ${response.status}`);
  const body = (await response.json()) as { places?: PlaceResult[] };
  if (!Array.isArray(body.places)) throw new Error("search failed: bad body");
  return body.places;
}

/** A search that was already run, by the agent. */
export async function loadSearch(id: string): Promise<PlaceResult[]> {
  return placesOf(await fetch(`/api/searches/${encodeURIComponent(id)}`));
}

export async function searchPlaces(query: string): Promise<PlaceResult[]> {
  return placesOf(
    await fetch("/api/searches", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query }),
    }),
  );
}

export function SearchBar({
  onResults,
  onClear,
  hasResults = false,
  searchFn = searchPlaces,
}: {
  onResults: (places: PlaceResult[]) => void;
  onClear?: () => void;
  hasResults?: boolean;
  searchFn?: SearchFn;
}) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const latestSearch = useRef(0);
  const clearable = hasResults || query !== "";

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = query.trim();
    if (!text || busy) return;
    const search = ++latestSearch.current;
    setBusy(true);
    setFailed(false);
    try {
      const found = await searchFn(text);
      if (search === latestSearch.current) onResults(found);
    } catch {
      if (search === latestSearch.current) setFailed(true);
    } finally {
      if (search === latestSearch.current) setBusy(false);
    }
  }

  function clear() {
    latestSearch.current += 1;
    setQuery("");
    setBusy(false);
    setFailed(false);
    onClear?.();
    inputRef.current?.focus();
  }

  return (
    <form
      role="search"
      onSubmit={submit}
      className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:ml-auto sm:w-auto"
    >
      <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
        <input
          ref={inputRef}
          type="search"
          aria-label="Search places"
          placeholder="Search places…"
          maxLength={300}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            if (clearable) clear();
          }}
          className="w-full rounded-sm border border-hairline bg-paper py-1.5 pl-3 pr-8 text-sm text-ink [&::-webkit-search-cancel-button]:appearance-none"
        />
        {clearable && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={clear}
            className="absolute inset-y-0 right-0 px-2.5 text-muted"
          >
            ×
          </button>
        )}
      </div>
      <button
        type="submit"
        disabled={busy}
        className="rounded-sm bg-ink px-3 py-1.5 text-sm font-semibold text-paper disabled:opacity-60"
      >
        {busy ? "Searching…" : "Search"}
      </button>
      {failed && (
        <p role="alert" data-testid="search-error" className="w-full text-sm text-ink">
          Search is unavailable right now. Try again.
        </p>
      )}
    </form>
  );
}
