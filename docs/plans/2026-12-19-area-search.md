# Area searches return venues in the area: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Spec:** `../specs/2026-12-19-area-search.md`

## TL;DR

- Searching "Soho" shows bars and restaurants in Soho.
- One small backend PR; no schema, frontend or infra change.
- Owner actions: merge, deploy yes.
- Cost: see below.

## Cost

One extra Places Text Search call, only when a search returns areas. The field mask asks for `rating` and `priceLevel`, so it is billed as Text Search Enterprise. Source: [Google Maps Platform pricing list](https://developers.google.com/maps/billing-and-pricing/pricing), checked 2026-12-19: 1,000 free calls a month, then USD 35 per 1,000. At 30 area searches a month the extra is within the free allowance; at 300 it is too, unless other searches already use it up.

## Schematic

Source: `diagrams/2026-12-19-area-search.mmd`.

```mermaid
flowchart TB
    subgraph browser [Browser]
        B[Header search]
    end
    subgraph backend [Backend]
        S[SearchService]
        C[Stored searches: all-area entries skipped]
    end
    subgraph data [Data]
        D[(Azure SQL)]
    end
    subgraph external [External]
        G[Places Text Search]
    end
    B --> S
    S --> C
    C --> D
    S --> G
    S -->|only areas: search again| G
    classDef changed fill:#ffe8b3,stroke:#8a6d00
    classDef same fill:#eeeeee,stroke:#888888
    class S,C changed
    class B,D,G same
    linkStyle 0,2,3 stroke:#888888
    linkStyle 1,4 stroke:#8a6d00
    subgraph legend [Legend]
        L2[changed]:::changed
        L3[unchanged]:::same
    end
```

## Global Constraints

- The second query is exactly `restaurants and bars in <query>`.
- An area is a place whose `types` contain `political`.
- No new dependency.

## Review Focus

- A name search must never pay for or show a second search.
- The long-query cap is applied before the prefix; only the stored query has a column limit.
- A failed second search answers "search unavailable", like a failed first one.

---

### Task 1: Search again when only areas come back

**Files:**
- Modify: `backend/app/places/service.py`, `docs/development.md`
- Test: `backend/tests/places/test_service.py`

- [x] **Step 1: Write the failing tests**

In `backend/tests/places/test_service.py`, add `from dataclasses import replace` to the imports and append:

```python
AREA = replace(gplace("soho"), types=("sublocality", "political"))


class AreaPlaces(FakePlaces):
    async def search_text(self, query, origin):
        found = await super().search_text(query, origin)
        return found if query.startswith("restaurants and bars in ") else [AREA]


async def test_an_area_is_searched_again_for_venues_in_it() -> None:
    service, places, _, cache, _ = make(AreaPlaces([gplace("bar")]))
    result = await service.search("Soho", None, "alice")
    await service.drain()
    assert [c["id"] for c in result.places] == ["bar"]
    assert [q for q, _ in places.search_calls] == [
        "Soho",
        "restaurants and bars in Soho",
    ]
    stored = await cache.get_search_by_id(result.id, "alice")
    assert stored is not None and stored.query == "Soho"


@pytest.mark.parametrize("found", [[AREA, gplace("p1")], []])
async def test_an_answer_that_is_not_only_areas_is_kept(found) -> None:
    service, places, _, _, _ = make(FakePlaces(found))
    result = await service.search("Soho", None, "alice")
    assert len(result.places) == len(found)
    assert len(places.search_calls) == 1


async def test_a_stored_search_of_only_areas_is_not_reused() -> None:
    service, places, _, _, _ = make(FakePlaces([AREA]))
    await service.search("Soho", None, "alice")
    await service.drain()
    places.places = [gplace("bar")]
    result = await service.search("Soho", None, "alice")
    assert [c["id"] for c in result.places] == ["bar"]
```

- [x] **Step 2: Run them**

Run: `cd backend && poetry run pytest tests/places/test_service.py -q`
Expected: 2 failed (the first and the last new test); the two "is kept" cases pass, as they pin behaviour that must not change.

- [x] **Step 3: Implement**

Built with one helper, `_only_areas`; `_is_area` had a single caller and is inlined.

In `backend/app/places/service.py`, above `class SearchService`:

```python
def _is_area(place: GooglePlace) -> bool:
    return "political" in place.types


def _only_areas(places: Sequence[GooglePlace]) -> bool:
    return bool(places) and all(_is_area(p) for p in places)
```

In `_from_stored_search`, replace the final `return` with:

```python
        cached = [rows[pid] for pid in stored.place_ids]
        if _only_areas([c.place for c in cached]):
            return None
        return cached
```

In `_from_google`, replace the `try` block with:

```python
        at = parse_origin(origin)
        try:
            found = await self._places.search_text(query, at)
            if _only_areas(found):
                found = await self._places.search_text(
                    f"restaurants and bars in {query}", at
                )
        except PlacesError as error:
            logger.warning("places search failed: %s", error)
            raise SearchError("search unavailable") from None
```

In `docs/development.md`, after "(Google Places search with FSA hygiene ratings, cached) and its events stream" add: `; a query that Google answers only with areas is searched again as "restaurants and bars in <query>"`.

- [x] **Step 4: Run all backend checks**

Run: `cd backend && poetry run pytest -q && poetry run ruff check . && poetry run ruff format --check . && poetry run pyright`
Expected: all pass.

- [x] **Step 5: Commit**

```bash
git add backend docs/development.md
git commit -m "RR-91: search inside an area when Google returns only the area"
```

- [x] **Step 6: Finish**

Set the spec to `Status: done (PR #<n>)`, tick this plan, commit, run `./scripts/ci-local.sh`, audit, open the PR.

## Owner gates

- Local run or after Deploy: search "Soho"; bars and restaurants appear. Search "Yucca London"; that place appears alone.
