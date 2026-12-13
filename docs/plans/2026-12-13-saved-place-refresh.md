# Refresh a saved place by button: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A saved place shows "Updated <date>" and a Refresh button that fetches it again from Google.

**Architecture:** A new api route checks the place is saved, calls a new Places details method, and upserts the shared place row. The card gains `updatedAt`; the detail view gains one component.

**Tech Stack:** FastAPI, httpx, pytest; Next.js 16, React 19, vitest, Playwright.

**Spec:** [`../specs/2026-12-13-saved-place-refresh.md`](../specs/2026-12-13-saved-place-refresh.md)

## TL;DR

- One PR: endpoint, button, tests, docs. No schema change, no new Azure resource.
- One Google call per button press, only for a saved place.
- Nothing refreshes on its own; a failed press keeps the old data on screen.
- Checks: offline backend and frontend tests, one browser test, one local run.
- Owner actions: merge, local run, Deploy, one live check.
- Cost: free up to 1,000 refreshes a month, then $20 per 1,000.

## Cost estimate

Source: <https://developers.google.com/maps/billing-and-pricing/pricing>, no date on the page, read 2026-12-13.

Place Details Enterprise: 1,000 free a month, then $20 per 1,000. Place Details Photos (new photo reference only): 1,000 free a month, shared with search and the saved list, then $7 per 1,000.

| Refreshes a month | Total at most |
|---|---|
| 20 | $0 |
| 200 | $0 to $1.40 |
| 1,500 | $20.50 |

## Architecture

Source: [`diagrams/2026-12-13-saved-place-refresh.mmd`](diagrams/2026-12-13-saved-place-refresh.mmd)

```mermaid
flowchart TB
  subgraph browser[Browser]
    overlay[Saved place detail view<br/>Updated date and Refresh]:::new
    page[Page state]:::changed
  end
  subgraph web[Web app]
    proxy["/api/* proxy"]:::same
  end
  subgraph backend[Backend api app]
    route[POST /api/bookmarks/refresh]:::new
    service[SearchService.refresh]:::new
  end
  subgraph data[Data]
    places[(rr.places)]:::same
    bookmarks[(rr.bookmarks)]:::same
  end
  subgraph external[External services]
    google[Google Place Details]:::new
    fsa[FSA hygiene]:::same
  end
  subgraph legend[Legend]
    n[new]:::new
    c[changed]:::changed
    u[unchanged]:::same
  end
  overlay -->|press| page -->|POST| proxy --> route
  route -->|is it saved?| bookmarks
  route --> service
  service -->|one call| google
  service -.->|only if older than 30 days| fsa
  service -->|update row| places
  classDef new fill:#d4f4dd,stroke:#1a7f37,color:#111
  classDef changed fill:#ffe8b3,stroke:#b26a00,color:#111
  classDef same fill:#e6e6e6,stroke:#666,color:#111
  linkStyle 0,1,2,3,4,5,6,7 stroke:#1a7f37
```

## Global Constraints

- One Place Details call per press; no automatic or bulk refresh.
- Only a place the signed-in user has saved can cause a call.
- The API key travels only in `X-Goog-Api-Key`; no error or log carries a response body.
- A refresh that Google fails leaves the stored row as it was. A save past its 20 s limit reports failure, but the write may still land and the Google call is spent.
- A place id that does not match `^[A-Za-z0-9_-]+$` never reaches a Google URL.
- No new dependency, no schema change, no new comment except where shown.
- No `npx` for anything outside `node_modules`.

Changed in review (PR #109): the pending and failed states live in `page.tsx`, not in `SavedRefresh`, so closing and reopening the view cannot start a second paid call.

## Review Focus

- Google answers with a different `id` than requested: the row for the saved id must be updated (Task 1 test).
- A failed refresh: old data stays, a second press works (Task 2 test).
- The user removes the place while the refresh runs: it must not come back (`swap` only replaces; Task 2 test).

---

### Task 1: Backend details call and route

**Files:**
- Modify: `backend/app/places/google.py`, `backend/app/places/service.py`, `backend/app/store/cache.py`, `backend/app/api/routes.py`, `backend/tests/fakes.py`
- Test: `backend/tests/places/test_google.py`, `backend/tests/store/test_cache.py`, `backend/tests/api/test_bookmarks.py`

**Interfaces:**
- Produces: `POST /api/bookmarks/refresh` `{placeId}` → `{place: card}`; every card has `updatedAt` (ISO 8601).

- [x] **Step 1: Write the failing tests**

Add to `backend/tests/places/test_google.py` (and `DETAILS_FIELD_MASK` to its import from `app.places.google`):

```python
async def test_details_request_shape_and_mapping() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=FULL_PLACE)

    place = await _client(handler).place_details("ChIJ-koya")

    request = seen[0]
    assert request.method == "GET"
    assert str(request.url) == "https://places.googleapis.com/v1/places/ChIJ-koya"
    assert request.headers["X-Goog-Api-Key"] == KEY
    assert request.headers["X-Goog-FieldMask"] == DETAILS_FIELD_MASK
    assert DETAILS_FIELD_MASK.split(",") == [
        field.removeprefix("places.") for field in FIELD_MASK.split(",")
    ]
    assert (place.name, place.rating, place.open_now) == ("Koya Soho", 4.6, True)


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(404, json={"error": {"message": KEY}}),
        httpx.Response(200, content=b"not json"),
        httpx.Response(200, json={}),
    ],
)
async def test_details_failures_raise_without_the_body(
    response: httpx.Response,
) -> None:
    with pytest.raises(PlacesError) as caught:
        await _client(lambda r: response).place_details("ChIJ-koya")
    assert KEY not in str(caught.value)


@pytest.mark.parametrize("place_id", ["../x", "a/b"])
async def test_details_refuses_an_id_that_would_change_the_url(place_id: str) -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=FULL_PLACE)

    with pytest.raises(PlacesError):
        await _client(handler).place_details(place_id)
    assert seen == []


async def test_details_transport_error_raises_places_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("slow")

    with pytest.raises(PlacesError, match="ConnectTimeout"):
        await _client(handler).place_details("ChIJ-koya")
```

Add to `backend/tests/store/test_cache.py`:

```python
async def test_timeout_cache_stores_one_place() -> None:
    inner = InMemoryPlaceCache()
    cache = TimeoutCache(inner, read_timeout_s=1, lookup_timeout_s=1)

    await cache.save_place(place("p1"))

    assert list(inner.places) == ["p1"]
```

In `backend/tests/fakes.py`, add to `FakePlaces.__init__`:

```python
        self.details: GooglePlace | None = None
        self.details_calls: list[str] = []
```

and the method after `search_text`:

```python
    async def place_details(self, place_id: str) -> GooglePlace:
        self.details_calls.append(place_id)
        if self.fail or self.details is None:
            raise PlacesError("place details returned HTTP 500")
        return replace(self.details)
```

Add to `backend/tests/api/test_bookmarks.py` (`timedelta` and `replace` imported from `datetime` and `dataclasses`; `utcnow` from `app.store.cache`):

In `Harness.__init__`, keep the hygiene fake: add `self.fhrs = FakeFhrs()` before `self.services` and pass `self.fhrs` to `SearchService` instead of `FakeFhrs()`. Then add:

```python
async def test_refresh_looks_up_hygiene_only_when_the_check_is_old() -> None:
    h = Harness()
    async with h.client() as c:
        await search(c)
        await set_saved(c, "p1", True)
        h.places.details = gplace("p1")
        h.fhrs.rating = 2
        calls = len(h.fhrs.calls)

        r = await refresh(c, "p1")

        assert r.json()["place"]["hygieneRating"] == 5
        assert len(h.fhrs.calls) == calls

        age_row(h.cache, "p1")
        r = await refresh(c, "p1")

        assert r.json()["place"]["hygieneRating"] == 2
        assert len(h.fhrs.calls) == calls + 1


async def refresh(c: AsyncClient, place_id: str, headers: dict[str, str] = ALICE):
    return await c.post(
        "/api/bookmarks/refresh", json={"placeId": place_id}, headers=headers
    )


def age_row(cache: InMemoryPlaceCache, place_id: str) -> datetime:
    then = utcnow() - timedelta(days=45)
    cache.places[place_id] = replace(
        cache.places[place_id], fetched_at=then, hygiene_checked_at=then
    )
    return then


async def test_refresh_stores_and_returns_the_new_google_data() -> None:
    h = Harness()
    async with h.client() as c:
        await search(c)
        await set_saved(c, "p1", True)
        then = age_row(h.cache, "p1")
        h.places.details = gplace("renamed-by-google", rating=3.1)

        r = await refresh(c, "p1")

        assert r.status_code == 200
        card = r.json()["place"]
        assert (card["id"], card["overview"]["rating"]) == ("p1", 3.1)
        assert card["updatedAt"] > then.isoformat()
        assert h.places.details_calls == ["p1"]
        assert h.cache.places["p1"].place.rating == 3.1
        assert "renamed-by-google" not in h.cache.places


@pytest.mark.parametrize("place_id", ["p2", "nowhere"])
async def test_refresh_refuses_a_place_the_user_has_not_saved(place_id: str) -> None:
    h = Harness()
    async with h.client() as c:
        await search(c)
        await set_saved(c, "p2", True, BOB)

        r = await refresh(c, place_id)

        assert (r.status_code, r.json()) == (404, {"error": "not saved"})
        assert h.places.details_calls == []


async def test_a_failed_refresh_keeps_the_old_row() -> None:
    h = Harness()
    async with h.client() as c:
        await search(c)
        await set_saved(c, "p1", True)
        age_row(h.cache, "p1")
        before = h.cache.places["p1"]

        r = await refresh(c, "p1")

        assert (r.status_code, r.json()) == (503, {"error": "refresh unavailable"})
        assert h.cache.places["p1"] == before


async def test_refresh_needs_a_principal_and_a_place_id() -> None:
    h = Harness()
    async with h.client() as c:
        assert (await refresh(c, "p1", {})).status_code == 401
        assert (await refresh(c, "")).status_code == 422
        assert h.places.details_calls == []
```

- [x] **Step 2: Run them**

Run: `cd backend && poetry run pytest -q tests/places/test_google.py tests/store/test_cache.py tests/api/test_bookmarks.py`
Expected: FAIL (`ImportError: DETAILS_FIELD_MASK`, no `save_place`, route 404 `not found`).

- [x] **Step 3: Implement**

`backend/app/places/google.py`: change the module docstring's first line to `"""Google Places API (New): Text Search, Place Details and photo links.` Replace the `MEDIA_URL` and `FIELD_MASK` block with:

```python
DETAILS_URL = "https://places.googleapis.com/v1/places/{place_id}"
MEDIA_URL = "https://places.googleapis.com/v1/{name}/media"

_FIELDS = (
    "id",
    "displayName",
    "formattedAddress",
    "addressComponents",
    "location",
    "rating",
    "userRatingCount",
    "priceLevel",
    "currentOpeningHours.openNow",
    "photos",
    "primaryTypeDisplayName",
    "types",
)
FIELD_MASK = ",".join(f"places.{field}" for field in _FIELDS)
DETAILS_FIELD_MASK = ",".join(_FIELDS)
```

Above `_PHOTO_REF`:

```python
_PLACE_ID = re.compile(r"^[A-Za-z0-9_-]+$")
```

Add to the `GooglePlacesClient` protocol:

```python
    async def place_details(self, place_id: str) -> GooglePlace: ...
```

Add to `HttpGooglePlacesClient` after `search_text`:

```python
    async def place_details(self, place_id: str) -> GooglePlace:
        if not _PLACE_ID.match(place_id):
            raise PlacesError("place details refused a malformed id")
        headers = {
            "X-Goog-Api-Key": self._key,
            "X-Goog-FieldMask": DETAILS_FIELD_MASK,
        }
        try:
            response = await self._client.get(
                DETAILS_URL.format(place_id=place_id), headers=headers
            )
        except httpx.HTTPError as error:
            raise PlacesError(f"place details failed: {type(error).__name__}") from None
        if response.status_code != 200:
            raise PlacesError(f"place details returned HTTP {response.status_code}")
        try:
            return _to_place(response.json())
        except (ValueError, KeyError, TypeError, AttributeError):
            raise PlacesError("place details returned a bad body") from None
```

`backend/app/store/cache.py`: add to the `PlaceCache` protocol:

```python
    async def save_place(self, cached: CachedPlace) -> None: ...
```

to `InMemoryPlaceCache`:

```python
    async def save_place(self, cached: CachedPlace) -> None:
        self.places[cached.place.id] = cached
```

to `TimeoutCache`:

```python
    async def save_place(self, cached: CachedPlace) -> None:
        await self._inner.save_place(cached)
```

In `SqlPlaceCache`, move the body of the `for cached in sorted(...)` loop (from `p = cached.place` to the end of the `MERGE` `cur.execute`, with its `HOLDLOCK` comment) into a method, unchanged:

```python
    def _upsert_place(self, cur: Any, cached: CachedPlace) -> None:
        p = cached.place
        values = (
            p.id,
            p.name,
            p.address,
            p.postcode,
            p.neighbourhood,
            p.lat,
            p.lng,
            p.rating,
            p.review_count,
            p.price_tier,
            p.open_now,
            p.photo_ref,
            p.type_label,
            json.dumps(list(p.types)),
            cached.hygiene_rating,
            cached.fetched_at.replace(tzinfo=None),
            _naive(cached.hygiene_checked_at),
        )
        # HOLDLOCK makes the upsert safe for two identical searches
        # saving the same place at once.
        cur.execute(
            f"MERGE {self._schema}.places WITH (HOLDLOCK) AS t"
            " USING (SELECT ? AS id) AS s"
            " ON t.id = s.id"
            " WHEN MATCHED THEN UPDATE SET name = ?, address = ?, postcode = ?,"
            " neighbourhood = ?, lat = ?, lng = ?, rating = ?, review_count = ?,"
            " price_tier = ?, open_now = ?, photo_ref = ?, type_label = ?,"
            " types = ?, hygiene_rating = ?, fetched_at = ?,"
            " hygiene_checked_at = ?"
            f" WHEN NOT MATCHED THEN INSERT ({PLACE_COLUMNS})"
            f" VALUES ({', '.join('?' for _ in values)});",
            (p.id, *values[1:], *values),
        )

    async def save_place(self, cached: CachedPlace) -> None:
        await self._run(lambda cur: self._upsert_place(cur, cached))
```

and the loop in `save` becomes:

```python
            for cached in sorted(places, key=lambda c: c.place.id):
                self._upsert_place(cur, cached)
```

`backend/app/places/service.py`: change `from dataclasses import dataclass` to `from dataclasses import dataclass, replace`. Add to `SearchService` after `cards`:

```python
    async def refresh(self, row: CachedPlace) -> CachedPlace:
        """One Place Details call for a place, stored over its row."""
        try:
            found = await self._places.place_details(row.place.id)
        except PlacesError as error:
            logger.warning("place details failed: %s", error)
            raise SearchError("refresh unavailable") from None
        # Google may answer with a newer id; the bookmark points at the old one.
        cached = await self._with_hygiene(
            replace(found, id=row.place.id), row, self._clock()
        )
        await asyncio.wait_for(self._cache.save_place(cached), SAVE_TIMEOUT_S)
        return cached
```

In `_card`, add to the `card` dict after `"priceTier"`:

```python
        "updatedAt": cached.fetched_at.isoformat(),
```

`backend/app/api/routes.py`: after `BookmarkRequest`:

```python
class RefreshRequest(BaseModel):
    placeId: PlaceId
```

After `set_bookmark`:

```python
    @router.post("/bookmarks/refresh")
    async def refresh_bookmark(
        body: RefreshRequest, principal: Principal = signed_in
    ):
        try:
            saved = await asyncio.wait_for(
                services.bookmarks.saved(principal.id), services.bookmark_timeout_s
            )
            row = next(
                (s.cached for s in saved if s.cached.place.id == body.placeId), None
            )
            if row is None:
                return JSONResponse({"error": "not saved"}, status_code=404)
            refreshed = await services.search.refresh(row)
        except Exception as error:  # noqa: BLE001
            logger.warning("bookmark refresh failed: %s", type(error).__name__)
            return JSONResponse({"error": "refresh unavailable"}, status_code=503)
        return {"place": (await services.search.cards([refreshed]))[0]}
```

In the module docstring, after the `/api/bookmarks` item:

```
- `POST /api/bookmarks/refresh` `{placeId}` fetches one saved place from
  Google again and returns `{place}`; 404 unless the user has saved it.
```

- [x] **Step 4: Run all backend checks**

Run: `cd backend && poetry run pytest -q && poetry run ruff check . && poetry run ruff format --check . && poetry run pyright`
Expected: all pass.

- [x] **Step 5: Commit**

```bash
git add backend && git commit -m "RR-79: refresh one saved place from Google Place Details"
```

### Task 2: Button in the detail view

**Files:**
- Create: `frontend/app/saved-refresh.tsx`, `frontend/app/saved-refresh.test.tsx`
- Modify: `frontend/app/types.ts`, `frontend/app/bookmarks.ts`, `frontend/app/detail-overlay.tsx`, `frontend/app/page.tsx`
- Test: `frontend/app/bookmarks.test.ts`, `frontend/app/page-bookmarks.test.tsx`

**Interfaces:**
- Consumes: the route and `updatedAt` from Task 1.
- Produces: `refreshBookmark(placeId: string): Promise<PlaceResult>`; `SavedRefresh({ place, onRefresh })`.

- [x] **Step 1: Write the failing tests**

Add to `frontend/app/bookmarks.test.ts` (and `refreshBookmark` to the import):

```ts
describe("refreshBookmark", () => {
  it("posts the place id and returns the fresh card", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ place: a }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await refreshBookmark("p1")).toEqual(a);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/bookmarks/refresh");
    expect(init.method).toBe("POST");
    expect(init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({ placeId: "p1" });
  });

  it("rejects on an error status and on a body without a place", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({}, { status: 503 })));
    await expect(refreshBookmark("p1")).rejects.toThrow("503");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({})));
    await expect(refreshBookmark("p1")).rejects.toThrow("bad body");
  });
});
```

`frontend/app/saved-refresh.test.tsx`:

```tsx
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SavedRefresh } from "./saved-refresh";
import { PLACES } from "./fixtures/places";

const place = { ...PLACES[2], name: "Kept One", updatedAt: "2026-01-05T23:30:00+00:00" };

describe("SavedRefresh", () => {
  it("shows the London date of the data", () => {
    render(<SavedRefresh place={{ ...place, updatedAt: "2026-07-01T23:30:00+00:00" }} onRefresh={vi.fn()} />);
    expect(screen.getByText("Updated 2 Jul 2026")).toBeInTheDocument();
  });

  it("blocks a second press while refreshing", async () => {
    let finish = () => {};
    const onRefresh = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    render(<SavedRefresh place={place} onRefresh={onRefresh} />);
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(screen.getByRole("button", { name: "Refreshing…" })).toBeDisabled();
    finish();
    expect(await screen.findByRole("button", { name: "Refresh" })).toBeEnabled();
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("says when it failed and clears that on the next success", async () => {
    const onRefresh = vi.fn().mockRejectedValueOnce(new Error("503")).mockResolvedValue(undefined);
    render(<SavedRefresh place={place} onRefresh={onRefresh} />);
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not refresh Kept One. Try again.");
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
```

Add to `frontend/app/page-bookmarks.test.tsx`, inside `describe("Page bookmarks")` (`within` added to the `@testing-library/react` import):

```tsx
  const older = { ...kept, whyThis: "Near the river.", updatedAt: "2026-01-05T12:00:00+00:00" };
  const fresh = {
    ...kept,
    updatedAt: "2026-12-13T12:00:00+00:00",
    overview: { ...kept.overview, address: "2 New Street" },
  };

  async function openCard(id: string) {
    await userEvent.click(within(await screen.findByTestId(`card-${id}`)).getAllByRole("button")[0]);
    return within(screen.getByTestId("detail-overlay"));
  }

  it("refreshes a saved place in the open view and on the list", async () => {
    stubApi((url) =>
      url === "/api/bookmarks/refresh" ? Response.json({ place: fresh }) : Response.json({ places: [older] }),
    );
    render(<Page />);
    const overlay = await openCard("kept-one");
    expect(overlay.getByText("Updated 5 Jan 2026")).toBeInTheDocument();
    await userEvent.click(overlay.getByRole("button", { name: "Refresh" }));
    expect(await overlay.findByText("Updated 13 Dec 2026")).toBeInTheDocument();
    expect(overlay.getByText("2 New Street")).toBeInTheDocument();
    expect(screen.getAllByText("Near the river.").length).toBeGreaterThan(0);
    await userEvent.click(overlay.getByRole("button", { name: "Close" }));
    expect((await openCard("kept-one")).getByText("2 New Street")).toBeInTheDocument();
  });

  it("does not bring back a place removed while it was refreshing", async () => {
    let answer = (_: Response) => {};
    stubApi((url, init) => {
      if (url === "/api/bookmarks/refresh") return new Promise<Response>((resolve) => (answer = resolve));
      if (init?.method === "POST") return Response.json({ placeId: "kept-one", saved: false });
      return Response.json({ places: [older] });
    });
    render(<Page />);
    const overlay = await openCard("kept-one");
    await userEvent.click(overlay.getByRole("button", { name: "Refresh" }));
    await userEvent.click(overlay.getByRole("button", { name: "Save Kept One to Want to try" }));
    await act(async () => answer(Response.json({ place: fresh })));
    expect(screen.getByRole("tab", { name: "Want to try (0)" })).toBeInTheDocument();
    expect(screen.queryByTestId("card-kept-one")).toBeNull();
  });
```

No separate test for "unsaved places show no button": add one assertion to the existing test `saves a result with one tap…`, after the first `await searchFor("ramen")` and before the Save click:

```tsx
    await userEvent.click(
      within(await screen.findByTestId("card-found-one")).getAllByRole("button")[0],
    );
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
```

- [x] **Step 2: Run them**

Run: `cd frontend && npx vitest run app/bookmarks.test.ts app/saved-refresh.test.tsx app/page-bookmarks.test.tsx`
Expected: FAIL (`refreshBookmark` is not a function, `./saved-refresh` missing, no "Updated" text).

- [x] **Step 3: Implement**

`frontend/app/types.ts`, after `enriching?: boolean;`:

```ts
  /** When the Google fields were fetched (ISO time); absent on fixtures. */
  updatedAt?: string;
```

`frontend/app/bookmarks.ts`, after `setBookmark`:

```ts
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
```

`frontend/app/saved-refresh.tsx`:

```tsx
"use client";

import { useState } from "react";
import type { PlaceResult } from "./types";

const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Europe/London",
});

export function SavedRefresh({
  place,
  onRefresh,
}: {
  place: PlaceResult;
  onRefresh: (place: PlaceResult) => Promise<void>;
}) {
  const [state, setState] = useState<"idle" | "refreshing" | "failed">("idle");

  async function refresh() {
    setState("refreshing");
    try {
      await onRefresh(place);
      setState("idle");
    } catch {
      setState("failed");
    }
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-hairline pt-2 text-xs text-muted">
      {place.updatedAt && <span>Updated {DAY.format(new Date(place.updatedAt))}</span>}
      <button
        type="button"
        onClick={refresh}
        disabled={state === "refreshing"}
        className="rounded-sm border border-hairline px-2 py-1 font-semibold text-ink disabled:opacity-50"
      >
        {state === "refreshing" ? "Refreshing…" : "Refresh"}
      </button>
      {state === "failed" && (
        <p role="alert" className="w-full text-warn">
          Could not refresh {place.name}. Try again.
        </p>
      )}
    </div>
  );
}
```

`frontend/app/detail-overlay.tsx`: import `{ SavedRefresh } from "./saved-refresh"`; add the prop `onRefresh` to the destructuring and its type `onRefresh?: (place: PlaceResult) => Promise<void>;`; after the review-quotes list, still inside the Overview `section`:

```tsx
            {saved && onRefresh && (
              <SavedRefresh key={place.id} place={place} onRefresh={onRefresh} />
            )}
```

`frontend/app/page.tsx`: import `refreshBookmark` with the other `./bookmarks` names; after `toggleSave`:

```ts
  async function refreshSaved(place: PlaceResult) {
    const fresh = await refreshBookmark(place.id);
    // Keep what the api never sends; drop what it omits on purpose (no photo, badge hidden).
    const swap = (list: PlaceResult[]) =>
      list.map((p) =>
        p.id === fresh.id ? { ...p, photo: undefined, hygieneRating: undefined, ...fresh } : p,
      );
    setSaved(swap);
    setResults((prev) => prev && swap(prev));
  }
```

and on `<DetailOverlay>`:

```tsx
          onRefresh={refreshSaved}
```

- [x] **Step 4: Run all frontend checks**

Run: `cd frontend && npm test && npm run lint && npx tsc --noEmit && npm run build`
Expected: all pass.

- [x] **Step 5: Commit**

```bash
git add frontend && git commit -m "RR-79: Refresh button and Updated date on a saved place"
```

### Task 3: Browser test and docs

**Files:**
- Modify: `frontend/e2e/fake-api.mjs`, `frontend/e2e/selectors.ts`, `frontend/e2e/bookmarks.spec.ts`, `README.md`, `docs/development.md` if it lists the bookmark routes, `AGENTS.md`

- [x] **Step 1: Write the browser test**

`frontend/e2e/bookmarks.spec.ts`, before `test.describe("at 360 px"` (add `cardOpenButton`, `detailOverlay`, `refreshButton` to the import):

```ts
test.describe("refreshing", () => {
  test.use({ extraHTTPHeaders: { "x-ms-client-principal-id": "e2e-refresh" } });

  test.afterEach(async ({ page }) => {
    await page.request.post("/api/bookmarks", { data: { placeId: "ramen-two", saved: false } });
  });

  test("Refresh on a saved place shows the new date", async ({ page }) => {
    await page.request.post("/api/bookmarks", { data: { placeId: "ramen-two", saved: true } });
    await page.goto("/");
    await cardOpenButton(page, "ramen-two").click();
    await expect(detailOverlay(page)).toContainText("Updated 5 Jan 2026");
    await refreshButton(page).click();
    await expect(detailOverlay(page)).toContainText("Updated 13 Dec 2026");
  });
});
```

`frontend/e2e/selectors.ts`, after `saveButton`:

```ts
export const refreshButton = (page: Page) => page.getByRole("button", { name: "Refresh", exact: true });
```

- [x] **Step 2: Run it**

Run: `cd frontend && npm run build && npm run e2e`
Expected: the new test FAILS on "Updated 5 Jan 2026" (the fake api sends no date).

- [x] **Step 3: Teach the fake api**

`frontend/e2e/fake-api.mjs`: add to the object `place` returns, after `priceTier`:

```js
  updatedAt: "2026-01-05T12:00:00+00:00",
```

After `bookmarks`:

```js
function refresh(request, response) {
  const user = request.headers["x-ms-client-principal-id"];
  if (!user) return json(response, 401, { error: "sign-in required" });
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    const list = saved.get(user) ?? [];
    const found = list.find((p) => p.id === JSON.parse(raw).placeId);
    if (!found) return json(response, 404, { error: "not saved" });
    const fresh = { ...found, updatedAt: "2026-12-13T12:00:00+00:00" };
    saved.set(user, list.map((p) => (p === found ? fresh : p)));
    json(response, 200, { place: fresh });
  });
}
```

In `createServer`, before the `/api/bookmarks` branch:

```js
  if (request.method === "POST" && request.url === "/api/bookmarks/refresh") {
    return refresh(request, response);
  }
```

and add `POST /api/bookmarks/refresh gives a saved place a newer date.` to the file's header comment.

Run: `cd frontend && npm run e2e`
Expected: all pass. If Chromium cannot start in the sandbox, the PR's `build` job is the run.

- [x] **Step 4: Docs**

- `docs/development.md`, end of the "Saved places" paragraph, add: ``` `POST /api/bookmarks/refresh` with `{"placeId": "..."}` fetches one saved place from Google Place Details again and returns `{"place": card}` (`404` unless the user has saved it, `503` when Google or the database fails); each call is billed.```
- `README.md`, "Detail view" bullet, add: `A saved place shows when its Google data was fetched and has a Refresh button.`
- `README.md`, the paragraph naming `/api/bookmarks`, add: `The detail view's Refresh button calls /api/bookmarks/refresh, the only call that fetches a saved place from Google again.`
- `AGENTS.md`, `backend/` bullet: after "`/api/bookmarks` (the user's saved places)" add "with `/api/bookmarks/refresh` (one Google Place Details call for a saved place)".
- `docs/specs/2026-12-13-saved-place-refresh.md`: `Status: done (PR #<n>)` once the PR number exists.

- [x] **Step 5: Commit, check, PR**

```bash
git add frontend/e2e README.md AGENTS.md docs/development.md docs/specs && git commit -m "RR-79: browser test and docs for refreshing a saved place"
./scripts/ci-local.sh
```

Expected: every step passes except the known local `actionlint` SC2337 finding. Then `auditing-branch-changes`, draft PR, CI, `gh pr ready`.

The PR description carries:

```
Comments: frontend/app/types.ts: says when `updatedAt` is absent, which the type cannot show
Comments: backend/app/places/service.py: says why the requested id overrides Google's
Comments: frontend/app/page.tsx: says why two card fields are cleared before the merge
```

## Owner gates

1. Before the Deploy, a local run (schema `rr_dev`, only on the owner's yes): save a place, open it, press `Refresh`; the date is today. Open an unsaved place; there is no Refresh button.
2. After the Deploy: open a saved place, press `Refresh`; the date becomes today.
