# Bookmarks, PR 1: schema, store and api (plan)

- **Ticket:** RR-79
- **Repo:** `restaurant-researcher-app`
- **Tier:** non-trivial
- **Spec:** `docs/specs/2026-12-08-bookmarks.md`
- **Status:** approved by the specialist (RR-79 comment 12447); the owner's answers to Q1 to Q3 match the spec (2026-12-12)
- **Date:** 2026-12-08
- **Schematic:** `diagrams/2026-12-08-bookmarks-backend.mmd`
- **Order:** the first of the spec's PRs; branched from `main` after the docs PR merges. Run each command from the worktree root unless it says `cd backend`.

## TL;DR

- Ships the server side of "Want to try": table `rr.bookmarks` (`004_bookmarks.sql`), `app/store/bookmarks.py` (in-memory and SQL stores), `GET` and `POST /api/bookmarks`, the wiring, tests and docs.
- One PR, 14 files (2 new source, 2 new test files, 10 edited), about 450 changed lines (about 230 of them tests). Tests first: 21 new offline cases.
- No new dependency, no workflow or infra change. No frontend change; nothing in the browser calls the routes yet (PR 2).
- Owner actions: merge; **gate A** before the Deploy: `./scripts/apply-schema.sh` then `--verify` (applies `004`, including `GRANT DELETE` on the new table); then the Deploy (his yes).
- Cost: none in this PR (the photo cost arrives with the frontend PR; see the spec).

## Cost estimate

No paid API is called by anything new in this PR beyond what a search already does: `GET /api/bookmarks` builds cards with `SearchService._photo`, one Google photo call per saved place (per hour per process). The unit price and free cap are in the spec's "Cost" section (`$7.00` per 1,000 above 1,000 free a month, from the Google pricing page, undated). Until PR 2 ships nothing calls the route.

## Architecture schematic

`diagrams/2026-12-08-bookmarks-backend.mmd` (Mermaid `flowchart TB`: browser, web app, backend, data; green new, amber changed, grey unchanged, with a legend).

## Facts that bind the code (checked 2026-12-08, main 18ba065)

1. `Services` (`app/services.py`) is built with keywords in `app/main.py` and in two tests (`tests/api/test_routes.py`, `tests/agent/test_agent.py`); a new required field `bookmarks` is added to all three.
2. `SearchService._cards(cached, now)` builds the cards (`app/places/service.py`); `SearchService.drain()` waits for the background saves of searches.
3. `app/store/cache.py` has the module-private `_PLACE_COLUMNS` and `_row_to_place` (3 and 2 uses); the bookmark store reuses them, so they become public.
4. The backend identity's rights (`003`): `GRANT SELECT, INSERT, UPDATE ON SCHEMA::rr`. `DELETE` is added per table in `004`.
4b. The saved-list join selects `PLACE_COLUMNS` unqualified. That works because `rr.bookmarks` (`user_id`, `place_id`, `saved_at`) shares no column name with `rr.places`; a column added to either table later with a name the other has must be qualified in that query (and the in-memory and SQL stores must keep returning the same order: newest first, then place id).
4c. `drain()` is outside the 20 s store limit, so a save can take about 40 s in the worst case (up to 20 s for the search's own save, then up to 20 s for the store). Do not wrap `drain()` in `wait_for` without `asyncio.shield`: cancelling it would cancel the pending search saves. A call answered 503 after the limit may still be written later by its thread (the page rolled back, the server did not; the frontend's reload or `Try again` shows the server's list).
5. `tests/test_apply_schema.py` pins the real SQL files (names, batch count): `004` adds one file and three batches (create table; index; grant), so 9 batches become 12.
6. The web proxy answers `GET` and `POST` only (`frontend/app/api/[...path]/route.ts`); that is why the write route is one `POST` with a flag.
7. Verified 2026-12-08 on a scratch copy of `main` (no repo change): the new tests failed first (collection errors, `ModuleNotFoundError: app.store.bookmarks`); with the code below 198 backend tests passed (177 existing plus 21 new), `ruff check`, `ruff format --check` and `pyright` were clean; removing the `drain()` call made `test_saving_right_after_a_search_waits_for_the_search_to_be_stored` fail. The SQL, the grant and the real driver were not exercised.

## Task 1: tests first

**Files:** `backend/tests/store/test_bookmarks.py` (new), `backend/tests/api/test_bookmarks.py` (new), `backend/tests/api/test_routes.py`, `backend/tests/agent/test_agent.py`, `backend/tests/test_apply_schema.py`

- [ ] **Step 1: the store tests.** Create `backend/tests/store/test_bookmarks.py`:

```python
from datetime import UTC, datetime, timedelta

from app.store.bookmarks import InMemoryBookmarkStore
from app.store.cache import CachedPlace
from tests.fakes import gplace

T0 = datetime(2026, 12, 8, 9, 0, tzinfo=UTC)


def store_with(*ids: str) -> InMemoryBookmarkStore:
    return InMemoryBookmarkStore(
        {pid: CachedPlace(gplace(pid), 5, T0, T0) for pid in ids}
    )


async def saved_ids(store: InMemoryBookmarkStore, user_id: str) -> list[str]:
    return [s.cached.place.id for s in await store.saved(user_id)]


async def test_saved_places_come_newest_first() -> None:
    store = store_with("p1", "p2", "p3")
    for minutes, pid in enumerate(["p1", "p2", "p3"]):
        assert await store.save("alice", pid, T0 + timedelta(minutes=minutes))
    assert await saved_ids(store, "alice") == ["p3", "p2", "p1"]
    first = (await store.saved("alice"))[-1]
    assert first.saved_at == T0


async def test_saving_again_keeps_the_first_time() -> None:
    store = store_with("p1", "p2")
    await store.save("alice", "p1", T0)
    await store.save("alice", "p2", T0 + timedelta(minutes=1))
    await store.save("alice", "p1", T0 + timedelta(minutes=5))
    assert await saved_ids(store, "alice") == ["p2", "p1"]


async def test_a_place_the_store_does_not_know_is_not_saved() -> None:
    store = store_with("p1")
    assert await store.save("alice", "nope", T0) is False
    assert await saved_ids(store, "alice") == []


async def test_the_list_is_private_to_the_user() -> None:
    store = store_with("p1")
    await store.save("alice", "p1", T0)
    assert await saved_ids(store, "bob") == []
    await store.remove("bob", "p1")
    assert await saved_ids(store, "alice") == ["p1"]


async def test_remove_drops_only_that_place_and_ignores_an_unsaved_one() -> None:
    store = store_with("p1", "p2")
    await store.save("alice", "p1", T0)
    await store.save("alice", "p2", T0 + timedelta(minutes=1))
    await store.remove("alice", "p1")
    await store.remove("alice", "p1")
    assert await saved_ids(store, "alice") == ["p2"]
```

- [ ] **Step 2: the route tests.** Create `backend/tests/api/test_bookmarks.py`:

```python
import asyncio
from collections.abc import Sequence
from datetime import datetime

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import create_app
from app.places.service import SearchService
from app.services import Services
from app.store.bookmarks import InMemoryBookmarkStore, SavedPlace
from app.store.cache import CachedPlace, InMemoryPlaceCache, StoredSearch
from app.store.users import InMemoryUserStore
from tests.fakes import FakeFhrs, FakePlaces, gplace

ALICE = {"x-ms-client-principal-id": "alice-oid"}
BOB = {"x-ms-client-principal-id": "bob-oid"}


class SlowSaveCache(InMemoryPlaceCache):
    async def save(self, search: StoredSearch, places: Sequence[CachedPlace]) -> None:
        await asyncio.sleep(0.05)
        await super().save(search, places)


class BrokenBookmarks:
    async def saved(self, user_id: str) -> list[SavedPlace]:
        raise OSError("database down")

    async def save(self, user_id: str, place_id: str, now: datetime) -> bool:
        raise OSError("database down")

    async def remove(self, user_id: str, place_id: str) -> None:
        raise OSError("database down")


class HangingBookmarks:
    async def saved(self, user_id: str) -> list[SavedPlace]:
        await asyncio.sleep(5)
        return []

    async def save(self, user_id: str, place_id: str, now: datetime) -> bool:
        await asyncio.sleep(5)
        return True

    async def remove(self, user_id: str, place_id: str) -> None:
        await asyncio.sleep(5)


class Harness:
    def __init__(self, cache: InMemoryPlaceCache | None = None) -> None:
        self.cache = cache or InMemoryPlaceCache()
        self.places = FakePlaces([gplace("p1"), gplace("p2", rating=4.9)])
        self.services = Services(
            search=SearchService(self.places, FakeFhrs(), self.cache),
            users=InMemoryUserStore(),
            bookmarks=InMemoryBookmarkStore(self.cache.places),
        )
        self.app = create_app("api", self.services)

    def client(self) -> AsyncClient:
        return AsyncClient(transport=ASGITransport(app=self.app), base_url="http://t")


async def search(c: AsyncClient, headers: dict[str, str] = ALICE) -> None:
    r = await c.post("/api/searches", json={"query": "ramen"}, headers=headers)
    assert r.status_code == 200


async def set_saved(
    c: AsyncClient, place_id: str, saved: bool, headers: dict[str, str] = ALICE
):
    return await c.post(
        "/api/bookmarks", json={"placeId": place_id, "saved": saved}, headers=headers
    )


async def saved_ids(c: AsyncClient, headers: dict[str, str] = ALICE) -> list[str]:
    r = await c.get("/api/bookmarks", headers=headers)
    assert r.status_code == 200
    return [p["id"] for p in r.json()["places"]]


async def test_a_saved_place_comes_back_as_a_card_and_can_be_removed() -> None:
    h = Harness()
    async with h.client() as c:
        await search(c)
        r = await set_saved(c, "p1", True)
        assert r.status_code == 200
        assert r.json() == {"placeId": "p1", "saved": True}
        listed = (await c.get("/api/bookmarks", headers=ALICE)).json()["places"]
        assert [p["id"] for p in listed] == ["p1"]
        assert listed[0]["name"] == "Place p1"
        assert listed[0]["overview"]["rating"] == 4.5
        removed = await set_saved(c, "p1", False)
        assert removed.json() == {"placeId": "p1", "saved": False}
        assert await saved_ids(c) == []
        assert (await set_saved(c, "p1", False)).status_code == 200


async def test_saving_right_after_a_search_waits_for_the_search_to_be_stored() -> None:
    h = Harness(SlowSaveCache())
    async with h.client() as c:
        await search(c)
        assert "p1" not in h.cache.places
        r = await set_saved(c, "p1", True)
    assert r.status_code == 200
    assert "p1" in h.cache.places


async def test_an_unknown_place_is_404_and_not_listed() -> None:
    h = Harness()
    async with h.client() as c:
        r = await set_saved(c, "never-searched", True)
        assert r.status_code == 404
        assert r.json() == {"error": "unknown place"}
        assert await saved_ids(c) == []


async def test_each_user_sees_only_their_own_list() -> None:
    h = Harness()
    async with h.client() as c:
        await search(c)
        await set_saved(c, "p1", True)
        assert await saved_ids(c, BOB) == []
        await set_saved(c, "p1", False, BOB)
        assert await saved_ids(c) == ["p1"]


@pytest.mark.parametrize(
    "payload",
    [
        {},
        {"placeId": "p1"},
        {"saved": True},
        {"placeId": "", "saved": True},
        {"placeId": "x" * 301, "saved": True},
        {"placeId": 5, "saved": True},
        {"placeId": "p1", "saved": "yes"},
        {"placeId": "p1", "saved": 1},
    ],
)
async def test_an_invalid_body_is_422(payload: dict) -> None:
    h = Harness()
    async with h.client() as c:
        r = await c.post("/api/bookmarks", json=payload, headers=ALICE)
    assert r.status_code == 422
    assert set(r.json()) == {"error"}


@pytest.mark.parametrize(
    ("method", "body"),
    [("GET", None), ("POST", {"placeId": "p1", "saved": True})],
)
async def test_a_request_without_a_principal_is_401(
    method: str, body: dict | None
) -> None:
    h = Harness()
    async with h.client() as c:
        r = await c.request(method, "/api/bookmarks", json=body)
    assert r.status_code == 401


async def test_a_store_that_hangs_is_503_after_the_timeout() -> None:
    h = Harness()
    h.services.bookmarks = HangingBookmarks()
    h.services.bookmark_timeout_s = 0.05
    async with h.client() as c:
        listed = await c.get("/api/bookmarks", headers=ALICE)
        saved = await set_saved(c, "p1", True)
        removed = await set_saved(c, "p1", False)
    for r in (listed, saved, removed):
        assert r.status_code == 503
        assert r.json() == {"error": "bookmarks unavailable"}


async def test_a_failing_store_is_503_without_detail() -> None:
    h = Harness()
    h.services.bookmarks = BrokenBookmarks()
    async with h.client() as c:
        listed = await c.get("/api/bookmarks", headers=ALICE)
        saved = await set_saved(c, "p1", True)
        removed = await set_saved(c, "p1", False)
    for r in (listed, saved, removed):
        assert r.status_code == 503
        assert r.json() == {"error": "bookmarks unavailable"}
```

- [ ] **Step 3: adapt the three existing tests.**
  - `backend/tests/api/test_routes.py`: add the import `from app.store.bookmarks import InMemoryBookmarkStore` after `from app.services import Services`, and in `Harness.__init__` add `bookmarks=InMemoryBookmarkStore({}),` after `users=self.users,`.
  - `backend/tests/agent/test_agent.py`: add the same import after `from app.services import Services`, and replace `self.services = Services(search=self.search, users=InMemoryUserStore())` with
    ```python
            self.services = Services(
                search=self.search,
                users=InMemoryUserStore(),
                bookmarks=InMemoryBookmarkStore(self.cache.places),
            )
    ```
  - `backend/tests/test_apply_schema.py`: in `test_dry_run_prints_names_only_without_variables_or_connection` add `"004_bookmarks.sql",` after `"003_backend_identity.sql",`; in `test_check_prints_every_batch_without_variables_or_connection` replace `assert headers[-1] == "-- 003_backend_identity.sql batch 2/2"` with `assert headers[-1] == "-- 004_bookmarks.sql batch 3/3"` and `assert len(headers) == 9` with `assert len(headers) == 12`.

- [ ] **Step 4: run, expect red.**

```bash
cd backend && poetry run pytest -q
```

Expected: collection errors, `ModuleNotFoundError: No module named 'app.store.bookmarks'` (four test files).

## Task 2: schema, shared names and the store

**Files:** `backend/sql/004_bookmarks.sql` (new), `backend/app/store/cache.py`, `backend/app/store/bookmarks.py` (new)

- [ ] **Step 1: the schema file.** Create `backend/sql/004_bookmarks.sql`:

```sql
-- A user's saved places ("Want to try"), private to the user: one row per
-- user and place, newest first. Idempotent; applied by the owner with
-- ./scripts/apply-schema.sh (the apps never run DDL).

IF OBJECT_ID('rr.bookmarks', 'U') IS NULL
CREATE TABLE rr.bookmarks (
    user_id  NVARCHAR(64)  NOT NULL,
    place_id NVARCHAR(300) NOT NULL
        CONSTRAINT fk_rr_bookmarks_place REFERENCES rr.places (id),
    saved_at DATETIME2     NOT NULL,
    CONSTRAINT pk_rr_bookmarks PRIMARY KEY (user_id, place_id)
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_rr_bookmarks_user')
    CREATE INDEX ix_rr_bookmarks_user ON rr.bookmarks (user_id, saved_at DESC);
GO

-- The schema-wide grant in 003 has no DELETE; removing a bookmark needs it,
-- on this one table only.
GRANT DELETE ON OBJECT::rr.bookmarks TO [id-restaurant-researcher-backend];
GO
```

- [ ] **Step 2: make the place-row helpers public.** In `backend/app/store/cache.py` replace every `_PLACE_COLUMNS` with `PLACE_COLUMNS` (3 places: the definition, `get_places`, the `MERGE` in `save`) and every `_row_to_place` with `row_to_place` (2 places: the definition and `get_places`).
- [ ] **Step 3: the store.** Create `backend/app/store/bookmarks.py`:

```python
"""A user's saved places ("Want to try"): private, newest first.

The store holds only the user, the place id and the time saved; the card data
comes from the shared place rows (`rr.places`), so whatever later enriches a
place shows on the saved list as well.
"""

import asyncio
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Protocol, TypeVar

from app.store.cache import PLACE_COLUMNS, CachedPlace, row_to_place
from app.store.database import Connect

T = TypeVar("T")


@dataclass(frozen=True)
class SavedPlace:
    cached: CachedPlace
    saved_at: datetime


class BookmarkStore(Protocol):
    async def saved(self, user_id: str) -> list[SavedPlace]: ...

    async def save(self, user_id: str, place_id: str, now: datetime) -> bool:
        """Idempotent. False when the place is not in the place rows."""
        ...

    async def remove(self, user_id: str, place_id: str) -> None: ...


class InMemoryBookmarkStore:
    def __init__(self, places: Mapping[str, CachedPlace]) -> None:
        self._places = places
        self._saved: dict[tuple[str, str], datetime] = {}

    async def saved(self, user_id: str) -> list[SavedPlace]:
        mine = [
            (place_id, at)
            for (owner, place_id), at in self._saved.items()
            if owner == user_id and place_id in self._places
        ]
        by_id = sorted(mine)
        newest_first = sorted(by_id, key=lambda item: item[1], reverse=True)
        return [SavedPlace(self._places[place_id], at) for place_id, at in newest_first]

    async def save(self, user_id: str, place_id: str, now: datetime) -> bool:
        if place_id not in self._places:
            return False
        self._saved.setdefault((user_id, place_id), now)
        return True

    async def remove(self, user_id: str, place_id: str) -> None:
        self._saved.pop((user_id, place_id), None)


class SqlBookmarkStore:
    def __init__(self, connect: Connect) -> None:
        self._connect = connect

    async def _run(self, work: Callable[[Any], T]) -> T:
        def job() -> T:
            conn: Any = self._connect()
            try:
                result = work(conn.cursor())
                conn.commit()
                return result
            finally:
                conn.close()

        return await asyncio.to_thread(job)

    async def saved(self, user_id: str) -> list[SavedPlace]:
        def work(cur: Any) -> list[SavedPlace]:
            cur.execute(
                f"SELECT {PLACE_COLUMNS}, b.saved_at FROM rr.bookmarks b"
                " JOIN rr.places p ON p.id = b.place_id WHERE b.user_id = ?"
                " ORDER BY b.saved_at DESC, b.place_id",
                (user_id,),
            )
            return [
                SavedPlace(row_to_place(row), row[-1].replace(tzinfo=UTC))
                for row in cur.fetchall()
            ]

        return await self._run(work)

    async def save(self, user_id: str, place_id: str, now: datetime) -> bool:
        stamp = now.replace(tzinfo=None)

        def work(cur: Any) -> bool:
            cur.execute("SELECT 1 FROM rr.places WHERE id = ?", (place_id,))
            if cur.fetchone() is None:
                return False
            cur.execute(
                "MERGE rr.bookmarks WITH (HOLDLOCK) AS t"
                " USING (SELECT ? AS user_id, ? AS place_id) AS s"
                " ON t.user_id = s.user_id AND t.place_id = s.place_id"
                " WHEN NOT MATCHED THEN INSERT (user_id, place_id, saved_at)"
                " VALUES (?, ?, ?);",
                (user_id, place_id, user_id, place_id, stamp),
            )
            return True

        return await self._run(work)

    async def remove(self, user_id: str, place_id: str) -> None:
        def work(cur: Any) -> None:
            cur.execute(
                "DELETE FROM rr.bookmarks WHERE user_id = ? AND place_id = ?",
                (user_id, place_id),
            )

        await self._run(work)
```

## Task 3: the service, the routes and the wiring

**Files:** `backend/app/places/service.py`, `backend/app/services.py`, `backend/app/api/routes.py`, `backend/app/main.py`

- [ ] **Step 1: `service.py`.** In `SearchService`, replace

```python
    async def drain(self) -> None:
        """Wait for background saves (tests and shutdown)."""
```

with

```python
    async def cards(self, cached: Sequence[CachedPlace]) -> list[dict[str, Any]]:
        """Cards for place rows read from the store, in the given order."""
        return await self._cards(cached, self._clock())

    async def drain(self) -> None:
        """Wait for background saves (tests, shutdown, and a bookmark save,
        which needs the place row of a search that has just answered)."""
```

- [ ] **Step 2: `services.py`.** Add `from app.store.bookmarks import BookmarkStore` after `from app.places.service import SearchService`, the field `bookmarks: BookmarkStore` directly after `users: UserStore`, and, after the line `sse_max_s: float = 1800.0`, the field

```python
    # A bookmark call that waits longer (a paused database resuming) answers 503.
    bookmark_timeout_s: float = 20.0
```
- [ ] **Step 3: `routes.py`.**
  - Imports: add `import logging` after `import asyncio`; change `from pydantic import BaseModel, StringConstraints` to `from pydantic import BaseModel, StrictBool, StringConstraints`; add `from app.store.cache import utcnow` after `from app.services import Services`.
  - After the `Origin = ...` line add:
    ```python
    PlaceId = Annotated[str, StringConstraints(min_length=1, max_length=300)]

    logger = logging.getLogger(__name__)
    ```
  - After `class SearchRequest` add:
    ```python
    class BookmarkRequest(BaseModel):
        placeId: PlaceId
        saved: StrictBool
    ```
  - In the module docstring, after the `GET /api/searches/{id}/events` bullet add:
    ```
    - `GET /api/bookmarks` returns `{places}`: the user's saved places as cards,
      newest saved first. `POST /api/bookmarks` `{placeId, saved}` saves or
      removes one place (idempotent) and returns `{placeId, saved}`; 404 for a
      place the store has never seen. Both are private to the signed-in user.
    ```
  - In `mount_api`, before `@router.get("/searches/{search_id}/events")` add:
    ```python
        @router.get("/bookmarks")
        async def list_bookmarks(principal: Principal = signed_in):
            try:
                saved = await asyncio.wait_for(
                    services.bookmarks.saved(principal.id), services.bookmark_timeout_s
                )
            except Exception as error:  # noqa: BLE001
                logger.warning("bookmarks read failed: %s", type(error).__name__)
                return JSONResponse({"error": "bookmarks unavailable"}, status_code=503)
            return {"places": await services.search.cards([s.cached for s in saved])}

        @router.post("/bookmarks")
        async def set_bookmark(body: BookmarkRequest, principal: Principal = signed_in):
            try:
                if body.saved:
                    # A search saves its place rows in the background; wait, so a
                    # tap right after the answer finds the row.
                    await services.search.drain()
                    if not await asyncio.wait_for(
                        services.bookmarks.save(principal.id, body.placeId, utcnow()),
                        services.bookmark_timeout_s,
                    ):
                        return JSONResponse({"error": "unknown place"}, status_code=404)
                else:
                    await asyncio.wait_for(
                        services.bookmarks.remove(principal.id, body.placeId),
                        services.bookmark_timeout_s,
                    )
            except Exception as error:  # noqa: BLE001
                logger.warning("bookmark write failed: %s", type(error).__name__)
                return JSONResponse({"error": "bookmarks unavailable"}, status_code=503)
            return {"placeId": body.placeId, "saved": body.saved}
    ```

- [ ] **Step 4: `main.py`.** Add after `from app.services import Services`:

```python
from app.store.bookmarks import (
    BookmarkStore,
    InMemoryBookmarkStore,
    SqlBookmarkStore,
)
```

In `build_services`: add `bookmarks: BookmarkStore` after `users: UserStore`; after `users = SqlUserStore(connect)` add `bookmarks = SqlBookmarkStore(connect)`; replace

```python
        cache = InMemoryPlaceCache()
        users = InMemoryUserStore()
```

with

```python
        memory = InMemoryPlaceCache()
        cache = memory
        users = InMemoryUserStore()
        bookmarks = InMemoryBookmarkStore(memory.places)
```

and add `bookmarks=bookmarks,` after `users=users,` in the `Services(...)` call.

- [ ] **Step 5: run, expect green, then the whole backend gate.**

```bash
cd backend && poetry run pytest tests/store/test_bookmarks.py tests/api/test_bookmarks.py -q
```

Expected: `21 passed`.

```bash
cd backend && poetry run pytest -q && poetry run ruff check . && poetry run ruff format --check . && poetry run pyright
```

Expected: `198 passed`; `All checks passed!`; `45 files already formatted`; `0 errors, 0 warnings, 0 informations`. If `ruff format --check` reports a file, run `poetry run ruff format` on it and keep its output.

- [ ] **Step 6: the schema runner still reads the new file (offline).**

```bash
./scripts/apply-schema.sh --check | grep -c '^-- 004_bookmarks.sql batch'
```

Expected: `3`.

## Task 4: docs

**Files:** `docs/development.md`, `AGENTS.md`

- [ ] **Step 1: `docs/development.md`.** Before the paragraph that begins `The schema scripts in \`backend/sql/\` are idempotent`, add:

```markdown
Saved places ("Want to try"): `GET /api/bookmarks` returns the signed-in user's saved places as cards, newest saved first; `POST /api/bookmarks` with `{"placeId": "...", "saved": true|false}` saves or removes one place (idempotent; `404` for a place no search has returned yet, `503` when the database fails or does not answer within 20 seconds). The list is private to the user and kept in `rr.bookmarks` (`backend/sql/004_bookmarks.sql`, which also grants the backend identity `DELETE` on that table). Run `./scripts/apply-schema.sh` before deploying a backend that serves it: without the table both routes answer `503`. A save first waits for the background saves of searches in the same process, so a tap right after a search finds its place row; in the worst case a save therefore takes about 40 seconds (up to 20 for the search's own save, then up to 20 for the store). A call answered `503` after the limit may still be written later by its thread; the page shows the server's list again on its next load.
```

- [ ] **Step 1b: `docs/development.md`, the Entra admin sentence.** In the paragraph that begins `The schema scripts in \`backend/sql/\``, replace `` `003_backend_identity.sql` needs the signed-in user to be the server's Microsoft Entra admin. `` with `` `003_backend_identity.sql` and the grant in `004_bookmarks.sql` need the signed-in user to be the server's Microsoft Entra admin. ``
- [ ] **Step 2: `AGENTS.md`.** In the `backend/` bullet of "What this is", replace `` `api` serves `/api/searches` (Google Places plus FSA hygiene ratings, cached) and its events stream; `` with `` `api` serves `/api/searches` (Google Places plus FSA hygiene ratings, cached) and its events stream, and `/api/bookmarks` (the user's saved places); ``.
- [ ] **Step 3: check the docs against the code.**

```bash
grep -n -E 'bookmarks' backend/app/api/routes.py | head -n 4
```

Expected: the two route lines and the docstring bullet.

## Task 5: gates, PR and the owner's steps

- [ ] **Step 1:** `./scripts/rules/run.sh` if `scripts/rules/` exists on the branch (`comment-count`: `004_bookmarks.sql` has two SQL comment blocks, `routes.py` one comment, `services.py` one comment and `bookmarks.py` a module docstring; each is a constraint or a security reason; add a `Comments:` line per file whose comment count grows). `./scripts/ci-local.sh` until green (outside a sandbox that cannot start Chromium).
- [ ] **Step 2:** run `auditing-branch-changes`; commit (two lines at most, no trailer); then, in a separate commit, delete every comment in the edited files that restates the code or narrates a change (read `cache.py`, `routes.py`, `service.py`, `services.py`, `main.py` whole; keep constraint and security comments) and every test the new ones make redundant; if there is nothing to delete, say so in the PR description; open a draft PR (`RR-79`, the spec path, the `Comments:` lines, the audit result, and the owner steps below); `gh pr ready` after the draft's own CI run has finished.
- [ ] **Step 3:** set the status lines of the spec and of this plan to `done (PR #n)` in the same PR only when both plans' PRs are merged; until then write `in progress (PR #n)`.

### Owner gate A (after this PR merges, before its Deploy)

From the repo root, signed in with `az login`, `SQL_SERVER` and `SQL_DATABASE` set, your IP on the SQL server firewall (the same as for the first schema run):

```bash
./scripts/apply-schema.sh
./scripts/apply-schema.sh --verify
```

Expected: the first prints `apply 004_bookmarks.sql batch 1/3` to `3/3` after the earlier files (they are idempotent) and ends `done: 12 batches in 4 files`; the second lists `bookmarks` among the tables with row count `0` and the three schema rights for the backend identity as `GRANT`. `--verify` lists schema-level rights only, so it does not show the new table-level `DELETE`; what proves it is batch `3/3` of `004` (the `GRANT`) succeeding in the first command, and then step 5 of the live check in the frontend plan (removing a bookmark works; without the grant the remove answers `503` and the page puts the place back with the alert). Only then press **Deploy** for the merged commit.
