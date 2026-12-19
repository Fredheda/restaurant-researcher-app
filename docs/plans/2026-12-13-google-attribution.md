# Google Maps attribution and photo credits: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Spec:** `../specs/2026-12-13-google-attribution.md`

## TL;DR

- Cards, detail view and compare say "Google Maps"; card photos name their author.
- One code PR; backend, frontend, one SQL script.
- Owner actions: `./scripts/apply-schema.sh` (and `--dev`) **before** the deploy, merge, deploy yes.
- Cost: unchanged or lower.

## Cost estimate

No new call and no new price tier: author and link come inside the `photos` field already requested. A photo of unknown author is not fetched, so Photo calls ($7 per 1,000 after 1,000 free a month, prices as in `2026-12-13-saved-place-refresh.md`) can only fall.

## Schematic

Source: `diagrams/2026-12-13-google-attribution.mmd`.

```mermaid
flowchart TB
    subgraph browser [Browser]
        C[Card] --> G[Google attribution line]
        D[Detail view] --> G
        P[Compare] --> G
    end
    subgraph backend [API app]
        S[SearchService cards]
        Q[Places client]
    end
    subgraph data [Data]
        T[(rr.places)]
    end
    subgraph external [External]
        M[Google Places]
    end
    browser --> S
    Q --> M
    Q --> S
    S --> T
    classDef new fill:#d9f2d9,stroke:#2d5a2a
    classDef changed fill:#ffe8b3,stroke:#8a6d00
    classDef same fill:#eeeeee,stroke:#888888
    class G new
    class C,D,P,S,Q,T changed
    class M same
    subgraph legend [Legend]
        L1[new]:::new
        L2[changed]:::changed
        L3[unchanged]:::same
    end
```

## Global Constraints

- The text is exactly `Google Maps`, with `translate="no"`, no wrapping, 12 px, `#5E5E5E`, regular weight.
- Only `https` links are stored or rendered.
- No new dependency, no logo file, no `npx` outside `node_modules`.
- Workers never run `apply-schema.sh` except `--dry-run` and `--check`.

## Review Focus

- A place cached before the columns exist: card renders without photo, no error (Task 1 test).
- Refresh returning no photo must also drop the old credit (Task 2 test).
- Column order between the SQL upsert and the row reader (Task 1 test).
- Code deployed before the schema: every place read fails. The gate below prevents it.
- Credit links must sit outside the card's open button (Task 2 test).

---

### Task 1: Keep the photo credit and send it on the card

**Files:**
- Create: `backend/sql/005_photo_credit.sql`
- Modify: `backend/app/places/models.py`, `backend/app/places/google.py`, `backend/app/store/cache.py`, `backend/app/places/service.py`
- Test: `backend/tests/places/test_google.py`, `backend/tests/store/test_cache.py`, `backend/tests/api/test_bookmarks.py`, `backend/tests/fakes.py`, `backend/tests/test_apply_schema.py`

**Interfaces:**
- Produces: card keys `source: "google"` and, only beside `photo`, `photoCredit: {author: str, authorUrl: str | null, mapsUrl: str | null}`.

- [x] **Step 1: Write the failing tests**

`backend/tests/fakes.py`, in `gplace`, after `types=(...)`:

```python
        photo_author="Ann" if photo else None,
```

Append to `backend/tests/places/test_google.py`:

```python
@pytest.mark.parametrize(
    ("photo", "credit"),
    [
        (
            {
                "authorAttributions": [
                    {"displayName": "Ann", "uri": "//maps.google.com/maps/contrib/1"}
                ],
                "googleMapsUri": "https://maps.google.com/p/1",
            },
            (
                "Ann",
                "https://maps.google.com/maps/contrib/1",
                "https://maps.google.com/p/1",
            ),
        ),
        ({}, ("", None, None)),
        (
            {
                "authorAttributions": [
                    {"displayName": "Ann", "uri": "javascript:alert(1)"}
                ],
                "googleMapsUri": "http://maps.example/1",
            },
            ("Ann", None, None),
        ),
    ],
)
async def test_photo_credit_keeps_only_https_links(
    photo: dict, credit: tuple
) -> None:
    raw = {**FULL_PLACE, "photos": [{"name": "places/ChIJ-koya/photos/abc", **photo}]}
    client = _client(lambda r: httpx.Response(200, json={"places": [raw]}))
    [place] = await client.search_text("koya", None)
    found = (place.photo_author, place.photo_author_url, place.photo_maps_url)
    assert found == credit
```

Append to `backend/tests/store/test_cache.py` (import `replace` from `dataclasses` and `PLACE_COLUMNS`, `SqlPlaceCache` from `app.store.cache`):

```python
async def test_the_sql_upsert_and_row_reader_agree_on_every_column() -> None:
    sent: list[tuple] = []

    class Connection:
        def cursor(self):
            return self

        def execute(self, sql: str, parameters: tuple) -> None:
            sent.append(parameters)

        def commit(self) -> None:
            pass

        def close(self) -> None:
            pass

    cached = place("p1")
    cached = replace(
        cached,
        place=replace(
            cached.place,
            photo_ref="places/p1/photos/a",
            types=("cafe",),
            photo_author="Ann",
            photo_author_url="https://a.example/ann",
            photo_maps_url="https://m.example/1",
        ),
    )
    await SqlPlaceCache(Connection, "rr").save_place(cached)

    row = sent[0][-len(PLACE_COLUMNS.split(",")) :]
    assert row_to_place(row) == cached
```

(add `row_to_place` to the same import).

Append to `backend/tests/api/test_bookmarks.py`:

```python
async def test_a_card_credits_its_photo_and_hides_one_of_unknown_author() -> None:
    h = Harness()
    h.places.places = [
        replace(
            gplace("p1", photo="places/p1/photos/a"),
            photo_author_url="https://a.example/ann",
            photo_maps_url="https://m.example/1",
        ),
        replace(gplace("p2", photo="places/p2/photos/b"), photo_author=None),
    ]
    async with h.client() as c:
        r = await c.post("/api/searches", json={"query": "ramen"}, headers=ALICE)
    cards = {card["id"]: card for card in r.json()["places"]}
    assert cards["p1"]["source"] == "google"
    assert cards["p1"]["photoCredit"] == {
        "author": "Ann",
        "authorUrl": "https://a.example/ann",
        "mapsUrl": "https://m.example/1",
    }
    assert "photo" not in cards["p2"] and "photoCredit" not in cards["p2"]
    assert h.places.photo_calls == ["places/p1/photos/a"]
```

In `backend/tests/test_apply_schema.py` add `"005_photo_credit.sql",` to the dry-run list, and in the `--check` test:

```python
    assert headers[-1] == "-- 005_photo_credit.sql batch 1/1"
    assert len(headers) == 13
```

- [x] **Step 2: Run them**

Run: `cd backend && poetry run pytest -q`
Expected: FAIL (`GooglePlace` has no `photo_author`; two schema tests).

- [x] **Step 3: Implement**

`backend/sql/005_photo_credit.sql`:

```sql
-- The credit Google requires beside a place photo. A NULL author means
-- unknown (cached before these columns), so no photo is shown; '' means
-- Google named none. Idempotent; applied by the owner with
-- ./scripts/apply-schema.sh before the api that reads them is deployed.
IF COL_LENGTH('rr.places', 'photo_author') IS NULL
    ALTER TABLE rr.places ADD
        photo_author     NVARCHAR(200)  NULL,
        photo_author_url NVARCHAR(1000) NULL,
        photo_maps_url   NVARCHAR(1000) NULL;
GO
```

`backend/app/places/models.py`, after `types: tuple[str, ...]`:

```python
    photo_author: str | None = None
    photo_author_url: str | None = None
    photo_maps_url: str | None = None
```

`backend/app/places/google.py`, after `MAX_PHOTO_REF = 1000`:

```python
MAX_AUTHOR = 200
MAX_LINK = 1000
```

after `_photo_ref`:

```python
def _https(url: Any) -> str | None:
    if not isinstance(url, str):
        return None
    if url.startswith("//"):
        url = f"https:{url}"
    if url.startswith("https://") and len(url) <= MAX_LINK:
        return url
    return None


def _credit(photo: dict[str, Any]) -> tuple[str, str | None, str | None]:
    author = (photo.get("authorAttributions") or [{}])[0]
    return (
        (author.get("displayName") or "")[:MAX_AUTHOR],
        _https(author.get("uri")),
        _https(photo.get("googleMapsUri")),
    )
```

in `_to_place`, after `review_count = ...`:

```python
    photo_ref = _photo_ref(photos)
    author, author_url, maps_url = (
        _credit(photos[0]) if photo_ref else (None, None, None)
    )
```

and in the returned `GooglePlace` replace `photo_ref=_photo_ref(photos),` with `photo_ref=photo_ref,` and add after `types=...`:

```python
        photo_author=author,
        photo_author_url=author_url,
        photo_maps_url=maps_url,
```

`backend/app/store/cache.py`:

```python
PLACE_COLUMNS = (
    "id, name, address, postcode, neighbourhood, lat, lng, rating, review_count,"
    " price_tier, open_now, photo_ref, type_label, types, hygiene_rating, fetched_at,"
    " hygiene_checked_at, photo_author, photo_author_url, photo_maps_url"
)
```

in `row_to_place`, after `types=...`:

```python
        photo_author=row[17],
        photo_author_url=row[18],
        photo_maps_url=row[19],
```

in `_upsert_place`, after `_naive(cached.hygiene_checked_at),`:

```python
            p.photo_author,
            p.photo_author_url,
            p.photo_maps_url,
```

and replace `" hygiene_checked_at = ?"` with:

```python
            " hygiene_checked_at = ?, photo_author = ?, photo_author_url = ?,"
            " photo_maps_url = ?"
```

`backend/app/places/service.py`, `_cards`:

```python
        photos = await asyncio.gather(
            *(
                self._photo(
                    c.place.photo_ref if c.place.photo_author is not None else None,
                    now,
                )
                for c in cached
            )
        )
```

in `_card`, add `"source": "google",` after `"id": p.id,`, and replace the photo block:

```python
    if photo:
        card["photo"] = photo
        card["photoCredit"] = {
            "author": p.photo_author,
            "authorUrl": p.photo_author_url,
            "mapsUrl": p.photo_maps_url,
        }
```

- [x] **Step 4: Run all backend checks**

Run: `cd backend && poetry run pytest -q && poetry run ruff check . && poetry run ruff format --check . && poetry run pyright && cd .. && ./scripts/apply-schema.sh --check | grep -c '^-- 0'`
Expected: all pass; `13`.

- [x] **Step 5: Commit**

```bash
git add backend
git commit -m "RR-88: store the photo credit and send it on the card"
```

### Task 2: Show the attribution

**Files:**
- Create: `frontend/app/google-attribution.tsx`
- Modify: `frontend/app/types.ts`, `frontend/app/card.tsx`, `frontend/app/detail-overlay.tsx`, `frontend/app/compare-panel.tsx`, `frontend/app/page.tsx`
- Test: `frontend/app/card.test.tsx`, `frontend/app/detail-overlay.test.tsx`, `frontend/app/compare-panel.test.tsx`, `frontend/app/page-bookmarks.test.tsx`

**Interfaces:**
- Consumes: `source`, `photoCredit` (Task 1).
- Produces: `GoogleAttribution({ credit?, className })`.

- [x] **Step 1: Write the failing tests**

`card.test.tsx`, inside `describe("Card")`:

```tsx
  it("credits the photo author and Google Maps, with links outside the open button", () => {
    const found = {
      ...fogo,
      source: "google" as const,
      photo: "https://example.com/p.jpg",
      photoCredit: {
        author: "Ann Author",
        authorUrl: "https://maps.google.com/maps/contrib/1",
        mapsUrl: "https://maps.google.com/p/1",
      },
    };
    render(<Card place={found} selected={false} onToggleSelect={vi.fn()} onOpen={vi.fn()} />);
    const author = screen.getByRole("link", { name: "Ann Author" });
    expect(author).toHaveAttribute("href", found.photoCredit.authorUrl);
    expect(author.closest("button")).toBeNull();
    expect(screen.getByRole("link", { name: "Google Maps" })).toHaveAttribute("href", found.photoCredit.mapsUrl);
    expect(screen.getByText("Google Maps")).toHaveAttribute("translate", "no");
  });

  it("names Google Maps alone without an author, and not at all for a demo place", () => {
    const { rerender } = render(
      <Card place={{ ...fogo, source: "google" }} selected={false} onToggleSelect={vi.fn()} onOpen={vi.fn()} />
    );
    expect(screen.getByText("Google Maps").closest("p")).toHaveTextContent(/^Google Maps$/);
    rerender(<Card place={fogo} selected={false} onToggleSelect={vi.fn()} onOpen={vi.fn()} />);
    expect(screen.queryByText("Google Maps")).not.toBeInTheDocument();
  });
```

`detail-overlay.test.tsx`, inside `describe("DetailOverlay")`:

```tsx
  it("names Google Maps for a place from Google", () => {
    render(<DetailOverlay place={{ ...sabor, source: "google" }} onClose={vi.fn()} onRate={vi.fn()} />);
    expect(screen.getByText("Google Maps")).toBeInTheDocument();
  });
```

`compare-panel.test.tsx`, inside `describe("ComparePanel")`:

```tsx
  it("names Google Maps once when a compared place is from Google", () => {
    render(<ComparePanel places={[{ ...two[0], source: "google" }, two[1]]} onClose={vi.fn()} />);
    expect(screen.getAllByText("Google Maps")).toHaveLength(1);
  });
```

`page-bookmarks.test.tsx`: change `older` to

```tsx
  const older = {
    ...kept,
    whyThis: "Near the river.",
    updatedAt: "2026-01-05T12:00:00+00:00",
    source: "google" as const,
    photo: "https://example.com/p.jpg",
    photoCredit: { author: "Ann Author", authorUrl: null, mapsUrl: null },
  };
```

and in "refreshes a saved place in the open view and on the list", as the last line:

```tsx
    expect(screen.queryByText(/Ann Author/)).toBeNull();
```

- [x] **Step 2: Run them**

Run: `cd frontend && npm test`
Expected: FAIL (no "Google Maps").

- [x] **Step 3: Implement**

`frontend/app/types.ts`, after `updatedAt?: string;`:

```ts
  /** Set on cards built from Google Places data, which must say so. */
  source?: "google";
  /** Who took `photo`; `author` is "" when Google names nobody. */
  photoCredit?: { author: string; authorUrl: string | null; mapsUrl: string | null };
```

`frontend/app/google-attribution.tsx`:

```tsx
import type { ReactNode } from "react";
import type { PlaceResult } from "./types";

function linked(href: string | null | undefined, text: ReactNode) {
  if (!href) return text;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="underline">
      {text}
    </a>
  );
}

export function GoogleAttribution({
  credit,
  className,
}: {
  credit?: PlaceResult["photoCredit"];
  className: string;
}) {
  return (
    <p className={`text-xs font-normal break-words text-[#5e5e5e] ${className}`}>
      {credit?.author && (
        <>
          Photo: {linked(credit.authorUrl, credit.author)}
          {" · "}
        </>
      )}
      {linked(
        credit?.mapsUrl,
        <span translate="no" className="whitespace-nowrap">
          Google Maps
        </span>,
      )}
    </p>
  );
}
```

`card.tsx`: import `{ GoogleAttribution } from "./google-attribution"`; directly after the closing `</button>` of the open button:

```tsx
      {place.source === "google" && (
        <GoogleAttribution credit={place.photoCredit} className="px-3 pb-2" />
      )}
```

`detail-overlay.tsx`: same import; after the `openStatus` line in Overview:

```tsx
            {place.source === "google" && <GoogleAttribution className="mt-2" />}
```

`compare-panel.tsx`: same import; after the `overflow-x-auto` wrapper `div` closes:

```tsx
        {places.some((p) => p.source === "google") && <GoogleAttribution className="mt-3" />}
```

`page.tsx`, in `refreshSaved`, replace the merged object:

```tsx
          p.id === fresh.id
            ? { ...p, photo: undefined, photoCredit: undefined, hygieneRating: undefined, ...fresh }
            : p,
```

- [x] **Step 4: Run all frontend checks**

Run: `cd frontend && npm test && npm run lint && npx tsc --noEmit && npm run build`
Expected: all pass.

- [x] **Step 5: Commit**

```bash
git add frontend
git commit -m "RR-88: name Google Maps and the photo author"
```

### Task 3: Browser test and docs

- [x] **Step 1: Write the failing browser test**

`frontend/e2e/bookmarks.spec.ts`, in "a saved result is on Want to try after a reload…", after `await expect(card(page, "ramen-one")).toBeVisible();` (first occurrence):

```ts
    await expect(card(page, "ramen-one")).toContainText("Google Maps");
```

- [x] **Step 2: Run it**

Run: `cd frontend && npm run build && npm run e2e`
Expected: 1 failed.

- [x] **Step 3: Make the fake api answer like the real one**

`frontend/e2e/fake-api.mjs`, in `place`, after `name,`:

```js
  source: "google",
```

Run: `cd frontend && npm run e2e`
Expected: all pass.

- [x] **Step 4: Docs**

- `docs/development.md`, a new paragraph after the "Saved places" paragraph: ``Google's rules for showing Places data without a map: cards, the detail view and compare say "Google Maps", and a card photo names its author (`app/google-attribution.tsx`). A photo cached before `backend/sql/005_photo_credit.sql` has no author and is not shown until the place is fetched again.``
- `README.md`, "Detail view" bullet, append: `Google data is marked "Google Maps", and card photos name their author.`
- Spec: `Status: done (PR #<n>)`; tick this plan.

- [x] **Step 5: Commit and verify**

```bash
git add frontend/e2e docs README.md
git commit -m "RR-88: browser test and docs for the attribution"
./scripts/ci-local.sh
```

Expected: everything passes except the known local `actionlint` SC2337 warnings.

## Owner gates

1. Before a local run: `./scripts/apply-schema.sh --dev`.
2. After merge, **before** Deploy: `./scripts/apply-schema.sh`, then `./scripts/apply-schema.sh --verify`. Deploying first breaks the saved list, and searches bypass the cache, so each one is billed.
3. After Deploy: search for a place; each card says "Google Maps", and a card with a photo names its author. Open one and compare two.
