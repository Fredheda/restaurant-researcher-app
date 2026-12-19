# Ratings, PR 1: storage and API: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

- **Ticket:** RR-25
- **Spec:** `../specs/2026-12-19-ratings.md`
- **Status:** approved by the specialist (2026-12-19); open for the owner: a deleted visit that can come back (see "Known limits")
- **Order:** first of two PRs. Branch from `main` after the docs PR merged. Run commands from the repo root unless they start with `cd backend`.

## TL;DR

- Ships the server side of ratings: two tables (`006_visits.sql`), an in-memory and a SQL visit store, four `/api/visits` routes, and a refresh route that also accepts rated places.
- Nothing changes on screen. The screens are PR 2.
- 21 files, about 1,420 changed lines, half of them tests. 70 new test cases, all offline.
- No new dependency, infra or workflow change.
- Owner actions: merge. No deploy for this PR alone. If something else must be deployed before PR 2, apply the live schema first (see "Owner steps").
- Cost: none from this PR, because nothing calls the new routes yet. See below for PR 2.

## Cost estimate

No new Azure resource. `GET /api/visits/places` makes one Google photo call per card whose photo is not cached (a photo link is kept for 1 hour per process). `GET /api/visits` makes none.

| Use, once PR 2 is live | Photo calls a month | Cost if the 1,000 free calls are used up by search |
|---|---|---|
| 20 places, opened 30 times | 600 | $4.20 |
| 50 places, opened 30 times | 1,500 | $10.50 |

Unit price: $7.00 per 1,000 above 1,000 free a month, from Google's [price page](https://developers.google.com/maps/billing-and-pricing/pricing) as read for the spec on 2026-12-08. The page could not be read again while writing this plan: read it before PR 2 merges. The project's limit of 50 photo requests a day caps the bill at about 1,550 calls a month, and it also means that Been with more than 50 uncached photos shows some cards without one.

## Architecture diagram

Source: `diagrams/2026-12-19-ratings-backend.mmd`.

```mermaid
flowchart TB
  subgraph browser["Browser"]
    UI["Been tab and rating form (PR 2)"]
  end

  subgraph web["Web app"]
    PROXY["/api/* proxy: GET and POST only"]
  end

  subgraph backend["Backend api app"]
    VROUTES["api/visits.py: four /api/visits routes"]
    ROUTES["api/routes.py: refresh also takes a rated place"]
    SERVICES["services.py and main.py: visits store, shared time limit"]
    VSTORE["store/visits.py: in-memory and SQL visit stores"]
    BSTORE["store/bookmarks.py: delete_bookmark shared"]
    SEARCH["places/service.py: cards, refresh, drain (two comments change)"]
    CACHE["store/cache.py and store/users.py: use run_transaction"]
    DB["store/database.py: run_transaction"]
  end

  subgraph data["Data (the owner applies 006 first)"]
    VISITS[("rr.visits: stars, date, note")]
    ITEMS[("rr.visit_items: one row per dish or cocktail")]
    BM[("rr.bookmarks: Want to try")]
    PLACES[("rr.places")]
  end

  UI --> PROXY
  PROXY --> VROUTES
  PROXY --> ROUTES
  VROUTES --> SERVICES
  ROUTES --> SERVICES
  VROUTES -->|"cards, wait for background saves"| SEARCH
  ROUTES --> SEARCH
  SERVICES --> VSTORE
  SERVICES --> BSTORE
  VSTORE -->|"same transaction"| BSTORE
  SEARCH --> CACHE
  VSTORE --> DB
  BSTORE --> DB
  CACHE --> DB
  DB --> VISITS
  DB --> ITEMS
  DB --> BM
  DB --> PLACES

  classDef new fill:#c8e6c9,stroke:#2e7d32,color:#000
  classDef changed fill:#ffe0b2,stroke:#ef6c00,color:#000
  classDef unchanged fill:#eeeeee,stroke:#757575,color:#000
  class VROUTES,VSTORE,VISITS,ITEMS new
  class ROUTES,SERVICES,BSTORE,SEARCH,CACHE,DB changed
  class UI,PROXY,BM,PLACES unchanged
  LEGEND["Legend: green new, amber changed, grey unchanged"]:::unchanged
```

## Decisions

1. **One transaction.** `SqlVisitStore.save` writes the visit, its lines and the removal from Want to try on one connection with one commit. `run_transaction` in `database.py` replaces the copies of that code in `cache.py`, `bookmarks.py` and `users.py`. The driver rolls back on a close without a commit (read in `mssql-python` 1.12.0, `Connection.close`).
2. **The in-memory store** gets the in-memory bookmark store in its constructor and calls its `remove`. Neither method ever waits for anything, so no other request runs in between and the result is the same as a transaction.
3. **The same id posted twice at once.** `save` and `delete` first read the visit's row `WITH (UPDLOCK, HOLDLOCK)`. For an id that does not exist yet this locks the key range, and two such locks (`RangeS-U`) exclude each other ([Microsoft's lock table](https://learn.microsoft.com/sql/relational-databases/sql-server-transaction-locking-and-row-versioning-guide#key-range-locking)). The second save waits for the first commit, finds the row and replaces it. So: one visit, lines of one attempt, no key violation. If the wait passes 20 seconds the answer is `503` and the next retry works.
4. **A late attempt loses.** `updated_at` holds the time the request arrived, taken before any waiting. An attempt older than the stored row changes nothing. Without this, a first attempt that was stuck while connecting could land after `Keep it there` or after an edit, and undo it. All requests go through one api replica, so one clock decides.
5. **Order of checks in `save`:** id of someone else or a missing visit on an edit (`404 not found`), then another `placeId` (`422`), then, only for a visit that does not exist yet, an unknown place (`404 unknown place`).
6. **Refresh** asks for the saved places first and for the visit only when the place is not saved. A missing `rr.visits` therefore cannot break a saved place.
7. **Visits and lines are read with one statement.** Two statements could pair a visit with the lines of its next version.
8. **`bookmark_timeout_s` becomes `store_timeout_s`**: it now limits both stores.
9. **`006` in the dev copy.** `--dev` renames `rr` to `rr_dev` and drops every batch that contains `GRANT`, `DENY`, `REVOKE` or the identity's name, comments included. The two grants therefore have their own batch, and no comment above a table uses those words.

## API contract for PR 2

- `POST /api/visits` body: `{"isNew": bool, "visit": {id, placeId, visitedOn, restaurant, vibe, staff, service, note, items}}`. Every key is required, `null` where empty: a save replaces the whole visit, so a forgotten key must fail instead of erasing data.
- The answer holds the visit that was sent, cleaned: id in lower case, names and note trimmed, an empty note as `null`, empty lines dropped. That is also what is stored, with one exception: an older attempt that lands after a newer one is discarded, yet answers `200` with its own visit. `GET /api/visits` shows the stored one.
- A save that the page reported as failed can still be stored later by its thread. A new visit then also takes the place off Want to try.

| Answer | When |
|---|---|
| `200 {"visit": ...}` | saved |
| `200 {"id": ...}` | deleted, also when nothing was there |
| `404 {"error": "not found"}` | edit of a deleted visit, or an id of someone else |
| `404 {"error": "unknown place"}` | new visit for a place the database does not have |
| `422 {"error": "invalid <field>"}` | bad value; `invalid placeId` also for a move to another place |
| `401` | no signed-in person |
| `503 {"error": "visits unavailable"}` | database failing, waking, or silent for 20 seconds |

- Saving first waits, without a limit of its own, for the search's background save, as saving a bookmark does. The web proxy gives up after 60 seconds with `502 {"error": "service unavailable"}`. Repeat a save on `502` as well as on `503`.

## What was proven, and what was not

Proven on 2026-12-19 in a scratch worktree of `main` at `aad4634`, by applying the code below task by task:

- Each task's tests failed first as written below, then passed. At the end: 328 passed (258 before), `ruff check`, `ruff format --check` and `pyright` clean, deploy script tests passed.
- The store tests run every case on both stores. The SQL store runs on SQLite (Python's own module) with the tables that `apply-schema.sh --dev` would create, so the column names, the checks, the foreign keys, the sort order, the commit and the rollback are exercised. The test also refuses a table name without its schema, which SQLite alone would accept.
- 28 deliberate bugs, one at a time, each made at least one test fail (see "What each test catches").
- A local server on `127.0.0.1` gave the answers shown in Task 3, Step 7.

Not proven, because it needs a real SQL Server:

- That SQL Server accepts `006_visits.sql` and the queries. The owner's `--dev` run and local test before PR 2 merges are the first proof.
- That the lock hints make two saves at once wait for each other. SQLite has no such hints; the test only checks that they are there. The owner's local run on `rr_dev` before PR 2 merges checks it: two parallel `POST /api/visits` with the same new id and different lines, then `GET /api/visits`. Expected: no `503`, one visit, and the lines of one attempt only.
- The `DELETE` grant. Only the live check proves it.

## Task 1: one helper for a database transaction

**Files:** modify `backend/app/store/database.py`, `backend/app/store/cache.py`, `backend/app/store/bookmarks.py`, `backend/app/store/users.py`

**Produces:** `run_transaction(connect, work)` and `delete_bookmark(cur, schema, user_id, place_id)`. No behaviour changes, so the existing tests are the check.

- [ ] **Step 1: `database.py`**

````diff
diff --git a/backend/app/store/database.py b/backend/app/store/database.py
--- a/backend/app/store/database.py
+++ b/backend/app/store/database.py
@@ -8,14 +8,16 @@ A paused serverless database resumes on the first connect and fails that
 attempt while it does, so `make_connect` retries the connect (never a query).
 """
 
+import asyncio
 import logging
 import time
 from collections.abc import Callable
-from typing import Any
+from typing import Any, TypeVar
 
 logger = logging.getLogger(__name__)
 
 Connect = Callable[[], Any]
+T = TypeVar("T")
 
 LIVE_SCHEMA = "rr"
 # Local runs only. The deployed apps' identity has no grant on it.
@@ -90,3 +92,19 @@ def make_connect(
         return mssql_python.connect(conn_str)
 
     return with_retry(connect, is_transient_connect_error, sleep)
+
+
+async def run_transaction(connect: Connect, work: Callable[[Any], T]) -> T:
+    """`work(cursor)` in one transaction, in a thread because the driver is
+    synchronous. Closing without a commit rolls back."""
+
+    def job() -> T:
+        conn = connect()
+        try:
+            result = work(conn.cursor())
+            conn.commit()
+            return result
+        finally:
+            conn.close()
+
+    return await asyncio.to_thread(job)
````

- [ ] **Step 2: `cache.py`**

````diff
diff --git a/backend/app/store/cache.py b/backend/app/store/cache.py
--- a/backend/app/store/cache.py
+++ b/backend/app/store/cache.py
@@ -16,7 +16,7 @@ from datetime import UTC, datetime, timedelta
 from typing import Any, Protocol, TypeVar
 
 from app.places.models import GooglePlace
-from app.store.database import Connect
+from app.store.database import Connect, run_transaction
 
 logger = logging.getLogger(__name__)
 
@@ -179,8 +179,6 @@ class TimeoutCache:
         await self._inner.save_place(cached)
 
 
-# The SQL driver is synchronous, so every call runs in a thread.
-
 PLACE_COLUMNS = (
     "id, name, address, postcode, neighbourhood, lat, lng, rating, review_count,"
     " price_tier, open_now, photo_ref, type_label, types, hygiene_rating, fetched_at,"
@@ -224,18 +222,6 @@ class SqlPlaceCache:
         self._connect = connect
         self._schema = schema
 
-    async def _run(self, work: Callable[[Any], T]) -> T:
-        def job() -> T:
-            conn = self._connect()
-            try:
-                result = work(conn.cursor())
-                conn.commit()
-                return result
-            finally:
-                conn.close()
-
-        return await asyncio.to_thread(job)
-
     async def get_places(self, ids: Sequence[str]) -> dict[str, CachedPlace]:
         if not ids:
             return {}
@@ -249,7 +235,7 @@ class SqlPlaceCache:
             )
             return {row[0]: row_to_place(row) for row in cur.fetchall()}
 
-        return await self._run(work)
+        return await run_transaction(self._connect, work)
 
     def _search(self, cur: Any, row: Sequence[Any] | None) -> StoredSearch | None:
         if row is None:
@@ -284,7 +270,7 @@ class SqlPlaceCache:
             )
             return self._search(cur, cur.fetchone())
 
-        return await self._run(work)
+        return await run_transaction(self._connect, work)
 
     async def get_search_by_id(
         self, search_id: str, user_id: str
@@ -297,7 +283,7 @@ class SqlPlaceCache:
             )
             return self._search(cur, cur.fetchone())
 
-        return await self._run(work)
+        return await run_transaction(self._connect, work)
 
     def _upsert_place(self, cur: Any, cached: CachedPlace) -> None:
         p = cached.place
@@ -341,7 +327,9 @@ class SqlPlaceCache:
         )
 
     async def save_place(self, cached: CachedPlace) -> None:
-        await self._run(lambda cur: self._upsert_place(cur, cached))
+        await run_transaction(
+            self._connect, lambda cur: self._upsert_place(cur, cached)
+        )
 
     async def save(self, search: StoredSearch, places: Sequence[CachedPlace]) -> None:
         def work(cur: Any) -> None:
@@ -370,4 +358,4 @@ class SqlPlaceCache:
                     (search.id, place_id, rank),
                 )
 
-        await self._run(work)
+        await run_transaction(self._connect, work)
````

- [ ] **Step 3: `bookmarks.py`**

````diff
diff --git a/backend/app/store/bookmarks.py b/backend/app/store/bookmarks.py
--- a/backend/app/store/bookmarks.py
+++ b/backend/app/store/bookmarks.py
@@ -5,16 +5,13 @@ comes from the shared place rows (`rr.places`), so whatever later enriches a
 place shows on the saved list as well.
 """
 
-import asyncio
-from collections.abc import Callable, Mapping
+from collections.abc import Mapping
 from dataclasses import dataclass
 from datetime import UTC, datetime
-from typing import Any, Protocol, TypeVar
+from typing import Any, Protocol
 
 from app.store.cache import PLACE_COLUMNS, CachedPlace, row_to_place
-from app.store.database import Connect
-
-T = TypeVar("T")
+from app.store.database import Connect, run_transaction
 
 
 @dataclass(frozen=True)
@@ -58,23 +55,18 @@ class InMemoryBookmarkStore:
         self._saved.pop((user_id, place_id), None)
 
 
+def delete_bookmark(cur: Any, schema: str, user_id: str, place_id: str) -> None:
+    cur.execute(
+        f"DELETE FROM {schema}.bookmarks WHERE user_id = ? AND place_id = ?",
+        (user_id, place_id),
+    )
+
+
 class SqlBookmarkStore:
     def __init__(self, connect: Connect, schema: str) -> None:
         self._connect = connect
         self._schema = schema
 
-    async def _run(self, work: Callable[[Any], T]) -> T:
-        def job() -> T:
-            conn: Any = self._connect()
-            try:
-                result = work(conn.cursor())
-                conn.commit()
-                return result
-            finally:
-                conn.close()
-
-        return await asyncio.to_thread(job)
-
     async def saved(self, user_id: str) -> list[SavedPlace]:
         def work(cur: Any) -> list[SavedPlace]:
             cur.execute(
@@ -89,7 +81,7 @@ class SqlBookmarkStore:
                 for row in cur.fetchall()
             ]
 
-        return await self._run(work)
+        return await run_transaction(self._connect, work)
 
     async def save(self, user_id: str, place_id: str, now: datetime) -> bool:
         stamp = now.replace(tzinfo=None)
@@ -110,14 +102,10 @@ class SqlBookmarkStore:
             )
             return True
 
-        return await self._run(work)
+        return await run_transaction(self._connect, work)
 
     async def remove(self, user_id: str, place_id: str) -> None:
-        def work(cur: Any) -> None:
-            cur.execute(
-                f"DELETE FROM {self._schema}.bookmarks"
-                " WHERE user_id = ? AND place_id = ?",
-                (user_id, place_id),
-            )
-
-        await self._run(work)
+        await run_transaction(
+            self._connect,
+            lambda cur: delete_bookmark(cur, self._schema, user_id, place_id),
+        )
````

- [ ] **Step 4: `users.py`**

````diff
diff --git a/backend/app/store/users.py b/backend/app/store/users.py
--- a/backend/app/store/users.py
+++ b/backend/app/store/users.py
@@ -5,13 +5,12 @@ at most once a day, so a busy session costs one write a day, not one per
 request.
 """
 
-import asyncio
 from collections.abc import Callable
 from dataclasses import dataclass, replace
 from datetime import UTC, datetime, timedelta
-from typing import Any, Protocol
+from typing import Protocol
 
-from app.store.database import Connect
+from app.store.database import Connect, run_transaction
 
 TOUCH_EVERY = timedelta(days=1)
 Clock = Callable[[], datetime]
@@ -88,28 +87,23 @@ class SqlUserStore(_Throttled):
     async def _upsert(self, principal: Principal, now: datetime) -> None:
         stamp = now.replace(tzinfo=None)
 
-        def job() -> None:
-            conn: Any = self._connect()
-            try:
-                conn.cursor().execute(
-                    f"MERGE {self._schema}.users WITH (HOLDLOCK) AS t"
-                    " USING (SELECT ? AS id) AS s"
-                    " ON t.id = s.id"
-                    " WHEN MATCHED THEN UPDATE SET display_name = ?, last_seen_at = ?"
-                    " WHEN NOT MATCHED THEN INSERT (id, display_name, created_at,"
-                    " last_seen_at) VALUES (?, ?, ?, ?);",
-                    (
-                        principal.id,
-                        principal.name,
-                        stamp,
-                        principal.id,
-                        principal.name,
-                        stamp,
-                        stamp,
-                    ),
-                )
-                conn.commit()
-            finally:
-                conn.close()
-
-        await asyncio.to_thread(job)
+        await run_transaction(
+            self._connect,
+            lambda cur: cur.execute(
+                f"MERGE {self._schema}.users WITH (HOLDLOCK) AS t"
+                " USING (SELECT ? AS id) AS s"
+                " ON t.id = s.id"
+                " WHEN MATCHED THEN UPDATE SET display_name = ?, last_seen_at = ?"
+                " WHEN NOT MATCHED THEN INSERT (id, display_name, created_at,"
+                " last_seen_at) VALUES (?, ?, ?, ?);",
+                (
+                    principal.id,
+                    principal.name,
+                    stamp,
+                    principal.id,
+                    principal.name,
+                    stamp,
+                    stamp,
+                ),
+            ),
+        )
````

- [ ] **Step 5: run**

Run: `cd backend && poetry install && poetry run pytest -q`
Expected: `258 passed`.

- [ ] **Step 6: commit**

```bash
git add backend/app/store
git commit -m "RR-25: share one transaction helper between the SQL stores"
```

## Task 2: tables and visit store

**Files:** create `backend/sql/006_visits.sql`, `backend/app/store/visits.py`, `backend/tests/store/test_visits.py`; modify `backend/tests/test_apply_schema.py`

**Consumes:** `run_transaction`, `delete_bookmark`.
**Produces:** `Visit`, `VisitItem`, `VisitStore` (`visits`, `places`, `rated`, `save`, `delete`), `InMemoryVisitStore(places, bookmarks)`, `SqlVisitStore(connect, schema)`. `save` returns `"saved"`, `"no visit"`, `"other place"` or `"unknown place"`.

- [ ] **Step 1: the store tests.** Create `backend/tests/store/test_visits.py`:

```python
import re
import sqlite3
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

from app.store.bookmarks import (
    BookmarkStore,
    InMemoryBookmarkStore,
    SqlBookmarkStore,
)
from app.store.cache import CachedPlace
from app.store.database import DEV_SCHEMA
from app.store.visits import (
    InMemoryVisitStore,
    SqlVisitStore,
    Visit,
    VisitItem,
    VisitStore,
)
from tests.fakes import gplace
from tools.apply_schema import SQL_DIR, dev_plan, load_plan

T0 = datetime(2026, 12, 19, 20, 0, tzinfo=UTC)
LOCK = " WITH (UPDLOCK, HOLDLOCK)"
PLACES = ("p1", "p2", "p3")

NEGRONI = VisitItem("cocktail", "Negroni", 5)
RAMEN = VisitItem("dish", "Ramen", None)


def visit(vid: str = "v1", place: str = "p1", day: int = 10, **changes: Any) -> Visit:
    first = Visit(
        id=vid,
        place_id=place,
        visited_on=date(2026, 12, day),
        restaurant=4,
        vibe=None,
        staff=3,
        service=5,
        note="By the window",
        items=(NEGRONI, RAMEN),
    )
    return replace(first, **changes)


def at(minutes: int) -> datetime:
    return T0 + timedelta(minutes=minutes)


class World:
    """Places p1 to p3 and p1 on alice's and bob's Want to try."""

    def __init__(
        self,
        visits: VisitStore,
        bookmarks: BookmarkStore,
        save_again: Callable[[], None],
    ) -> None:
        self.visits = visits
        self.bookmarks = bookmarks
        self.save_again = save_again

    async def save(
        self, v: Visit, is_new: bool = True, user: str = "alice", minutes: int = 0
    ) -> str:
        return await self.visits.save(user, v, is_new, at(minutes))

    async def ids(self, user: str = "alice") -> list[str]:
        return [v.id for v in await self.visits.visits(user)]

    async def wanted(self, user: str = "alice") -> list[str]:
        return [s.cached.place.id for s in await self.bookmarks.saved(user)]


def memory_world() -> World:
    places = {pid: CachedPlace(gplace(pid), 5, T0, T0) for pid in PLACES}
    bookmarks = InMemoryBookmarkStore(places)

    def save_again() -> None:
        for user in ("alice", "bob"):
            bookmarks._saved[(user, "p1")] = T0

    save_again()
    return World(InMemoryVisitStore(places, bookmarks), bookmarks, save_again)


class SqliteCursor:
    """Runs the store's queries on SQLite, which has no lock hints."""

    def __init__(self, cursor: sqlite3.Cursor, log: list[str]) -> None:
        self._cursor = cursor
        self._log = log

    def execute(self, sql: str, parameters: tuple = ()) -> None:
        # SQLite would also find a table without its schema; SQL Server would not.
        for table in re.findall(r"\b(?:FROM|JOIN|INTO|UPDATE)\s+([^\s(]+)", sql):
            assert table.startswith(f"{DEV_SCHEMA}."), sql
        self._log.append(sql)
        self._cursor.execute(sql.replace(LOCK, ""), parameters)

    def fetchone(self) -> Any:
        return self._cursor.fetchone()

    def fetchall(self) -> list[Any]:
        return self._cursor.fetchall()


class SqliteConnection:
    def __init__(self, conn: sqlite3.Connection, log: list[str]) -> None:
        self._conn = conn
        self._log = log

    def cursor(self) -> SqliteCursor:
        return SqliteCursor(self._conn.cursor(), self._log)

    def commit(self) -> None:
        self._log.append("COMMIT")
        self._conn.commit()

    def close(self) -> None:
        self._conn.close()


class SqlDatabase:
    """The tables of `backend/sql/`, renamed to rr_dev as `--dev` does."""

    def __init__(self, folder: Path) -> None:
        self._folder = folder
        self.log: list[str] = []
        with self._open() as conn:
            for _, batches in dev_plan(load_plan(SQL_DIR)):
                for batch in batches:
                    if "CREATE TABLE" in batch:
                        table = batch[batch.index("CREATE TABLE") :]
                        conn.execute(
                            table.replace(f"REFERENCES {DEV_SCHEMA}.", "REFERENCES ")
                        )
            for column in ("photo_author", "photo_author_url", "photo_maps_url"):
                conn.execute(f"ALTER TABLE {DEV_SCHEMA}.places ADD COLUMN {column}")
            conn.executemany(
                f"INSERT INTO {DEV_SCHEMA}.places (id, name, fetched_at)"
                " VALUES (?, ?, ?)",
                [(pid, pid, T0.replace(tzinfo=None)) for pid in PLACES],
            )
        conn.close()
        self.save_again()

    def save_again(self) -> None:
        with self._open() as conn:
            conn.executemany(
                f"INSERT INTO {DEV_SCHEMA}.bookmarks VALUES (?, 'p1', ?)"
                " ON CONFLICT DO NOTHING",
                [(user, T0.replace(tzinfo=None)) for user in ("alice", "bob")],
            )
        conn.close()

    def _open(self) -> sqlite3.Connection:
        conn = sqlite3.connect(
            self._folder / "main.db", detect_types=sqlite3.PARSE_DECLTYPES
        )
        conn.execute(f"ATTACH DATABASE '{self._folder / 'schema.db'}' AS {DEV_SCHEMA}")
        conn.execute("PRAGMA foreign_keys = ON")
        return conn

    def connect(self) -> SqliteConnection:
        return SqliteConnection(self._open(), self.log)


@pytest.fixture
def database(tmp_path: Path) -> SqlDatabase:
    sqlite3.register_adapter(datetime, lambda value: value.isoformat(" "))
    sqlite3.register_adapter(date, lambda value: value.isoformat())
    sqlite3.register_converter(
        "DATETIME2", lambda raw: datetime.fromisoformat(raw.decode())
    )
    sqlite3.register_converter("DATE", lambda raw: date.fromisoformat(raw.decode()))
    return SqlDatabase(tmp_path)


def sql_world(database: SqlDatabase) -> World:
    return World(
        SqlVisitStore(database.connect, DEV_SCHEMA),
        SqlBookmarkStore(database.connect, DEV_SCHEMA),
        database.save_again,
    )


@pytest.fixture(params=["memory", "sql"])
def w(request: pytest.FixtureRequest) -> World:
    if request.param == "memory":
        return memory_world()
    return sql_world(request.getfixturevalue("database"))


async def test_a_visit_comes_back_whole_with_its_lines_in_order(w: World) -> None:
    many = tuple(VisitItem("dish", f"Dish {n}", 1 + n % 5) for n in range(12))
    bare = visit(
        "v2", restaurant=None, staff=None, service=None, note=None, items=(), day=9
    )
    assert await w.save(visit(items=many)) == "saved"
    assert await w.save(bare) == "saved"
    assert await w.visits.visits("alice") == [visit(items=many), bare]


async def test_visits_and_places_come_latest_first(w: World) -> None:
    await w.save(visit("a", "p1", day=10), minutes=0)
    await w.save(visit("b", "p2", day=12), minutes=1)
    await w.save(visit("c", "p3", day=12), minutes=2)
    await w.save(visit("d", "p1", day=1), minutes=3)
    assert await w.ids() == ["c", "b", "a", "d"]
    assert [c.place.id for c in await w.visits.places("alice")] == ["p3", "p2", "p1"]


async def test_a_new_visit_takes_only_that_place_off_only_that_list(w: World) -> None:
    await w.save(visit("a", "p2"))
    assert await w.wanted() == ["p1"]
    await w.save(visit("b", "p1"))
    assert await w.wanted() == []
    assert await w.wanted("bob") == ["p1"]


async def test_a_retry_updates_the_visit_and_clears_want_to_try_again(
    w: World,
) -> None:
    await w.save(visit("a"), minutes=0)
    await w.save(visit("b"), minutes=1)
    w.save_again()
    retried = visit("a", items=(RAMEN,))
    assert await w.save(retried, minutes=2) == "saved"
    assert await w.visits.visits("alice") == [visit("b"), retried]
    assert await w.wanted() == []


async def test_an_edit_replaces_everything_and_leaves_want_to_try(w: World) -> None:
    await w.save(visit())
    w.save_again()
    edited = visit(day=2, restaurant=None, note=None, items=(RAMEN,))
    assert await w.save(edited, is_new=False, minutes=1) == "saved"
    assert await w.visits.visits("alice") == [edited]
    assert await w.wanted() == ["p1"]


async def test_an_edit_of_a_deleted_visit_does_not_bring_it_back(w: World) -> None:
    await w.save(visit())
    await w.visits.delete("alice", "v1")
    await w.visits.delete("alice", "v1")
    assert await w.save(visit(), is_new=False, minutes=1) == "no visit"
    assert await w.ids() == []


@pytest.mark.parametrize("is_new", [True, False])
async def test_an_id_of_someone_else_changes_nothing(w: World, is_new: bool) -> None:
    await w.save(visit())
    stolen = visit(note="mine now")
    assert await w.save(stolen, is_new, user="bob", minutes=1) == "no visit"
    await w.visits.delete("bob", "v1")
    assert await w.visits.visits("alice") == [visit()]
    assert await w.ids("bob") == []
    assert await w.visits.places("bob") == []
    assert await w.wanted("bob") == ["p1"]


@pytest.mark.parametrize("is_new", [True, False])
async def test_a_visit_cannot_move_to_another_place(w: World, is_new: bool) -> None:
    await w.save(visit(place="p2"))
    moved = visit(place="p1")
    assert await w.save(moved, is_new, minutes=1) == "other place"
    assert await w.visits.visits("alice") == [visit(place="p2")]
    assert await w.wanted() == ["p1"]


async def test_a_visit_to_an_unknown_place_is_refused(w: World) -> None:
    assert await w.save(visit(place="nope")) == "unknown place"
    assert await w.ids() == []


async def test_an_attempt_that_lands_after_a_newer_one_changes_nothing(
    w: World,
) -> None:
    await w.save(visit(note="second"), minutes=1)
    w.save_again()
    assert await w.save(visit(note="first"), minutes=0) == "saved"
    assert await w.visits.visits("alice") == [visit(note="second")]
    assert await w.wanted() == ["p1"]


async def test_a_rated_place_is_found_for_its_visitor_only(w: World) -> None:
    await w.save(visit())
    found = await w.visits.rated("alice", "p1")
    assert found is not None and found.place.id == "p1"
    assert await w.visits.rated("alice", "p2") is None
    assert await w.visits.rated("bob", "p1") is None


async def test_delete_removes_one_visit_and_its_lines(
    database: SqlDatabase,
) -> None:
    w = sql_world(database)
    await w.save(visit("a"))
    await w.save(visit("b"), minutes=1)
    await w.visits.delete("alice", "a")
    assert await w.visits.visits("alice") == [visit("b")]
    cursor = database.connect().cursor()
    cursor.execute(f"SELECT DISTINCT visit_id FROM {DEV_SCHEMA}.visit_items")
    assert cursor.fetchall() == [("b",)]


async def test_a_save_that_fails_on_the_last_line_changes_nothing(
    database: SqlDatabase,
) -> None:
    w = sql_world(database)
    await w.save(visit())
    w.save_again()
    broken = visit(note="half", items=(RAMEN, VisitItem("dish", "Gyoza", 6)))
    with pytest.raises(sqlite3.IntegrityError):
        await w.save(broken, minutes=1)
    assert await w.visits.visits("alice") == [visit()]
    assert await w.wanted() == ["p1"]


@pytest.mark.parametrize("field", ["restaurant", "vibe", "staff", "service"])
@pytest.mark.parametrize("stars", [0, 6])
async def test_the_table_refuses_stars_outside_1_to_5(
    database: SqlDatabase, field: str, stars: int
) -> None:
    changes: dict[str, Any] = {field: stars}
    with pytest.raises(sqlite3.IntegrityError):
        await sql_world(database).save(visit(**changes))


async def test_save_and_delete_lock_the_visit_first_and_commit_once(
    database: SqlDatabase,
) -> None:
    w = sql_world(database)
    for work in (w.save(visit()), w.visits.delete("alice", "v1")):
        database.log.clear()
        await work
        assert f"{DEV_SCHEMA}.visits{LOCK} WHERE id = ?" in database.log[0]
        assert database.log.count("COMMIT") == 1
        assert database.log[-1] == "COMMIT"
```

- [ ] **Step 2: the pinned file list and batch count**

````diff
diff --git a/backend/tests/test_apply_schema.py b/backend/tests/test_apply_schema.py
--- a/backend/tests/test_apply_schema.py
+++ b/backend/tests/test_apply_schema.py
@@ -347,6 +347,7 @@ def test_dry_run_prints_names_only_without_variables_or_connection() -> None:
         "003_backend_identity.sql",
         "004_bookmarks.sql",
         "005_photo_credit.sql",
+        "006_visits.sql",
     ]
     assert run.conn_strs == []
 
@@ -358,8 +359,8 @@ def test_check_prints_every_batch_without_variables_or_connection() -> None:
         line for line in run.out.getvalue().splitlines() if line.startswith("-- 0")
     ]
     assert headers[0] == "-- 001_rr_schema.sql batch 1/6"
-    assert headers[-1] == "-- 005_photo_credit.sql batch 1/1"
-    assert len(headers) == 13
+    assert headers[-1] == "-- 006_visits.sql batch 4/4"
+    assert len(headers) == 17
     assert run.conn_strs == []
 
 
````

- [ ] **Step 3: run, expect red**

Run: `cd backend && poetry run pytest tests/store/test_visits.py -q; poetry run pytest tests/test_apply_schema.py -q`
Expected: first `ModuleNotFoundError: No module named 'app.store.visits'`, `1 error`; then `2 failed, 49 passed` (the file list and the batch count).

- [ ] **Step 4: the tables.** Create `backend/sql/006_visits.sql`:

```sql
-- A user's visits and the dishes of each, private to the user. Idempotent;
-- applied by the owner with ./scripts/apply-schema.sh (the apps never run DDL).
-- name and note have room for twice their limit in the api: it counts
-- characters, and NVARCHAR counts an emoji as two.

IF OBJECT_ID('rr.visits', 'U') IS NULL
CREATE TABLE rr.visits (
    id         NVARCHAR(36)   NOT NULL CONSTRAINT pk_rr_visits PRIMARY KEY,
    user_id    NVARCHAR(64)   NOT NULL,
    place_id   NVARCHAR(300)  NOT NULL
        CONSTRAINT fk_rr_visits_place REFERENCES rr.places (id),
    visited_on DATE           NOT NULL,
    restaurant TINYINT        NULL
        CONSTRAINT ck_rr_visits_restaurant CHECK (restaurant BETWEEN 1 AND 5),
    vibe       TINYINT        NULL
        CONSTRAINT ck_rr_visits_vibe CHECK (vibe BETWEEN 1 AND 5),
    staff      TINYINT        NULL
        CONSTRAINT ck_rr_visits_staff CHECK (staff BETWEEN 1 AND 5),
    service    TINYINT        NULL
        CONSTRAINT ck_rr_visits_service CHECK (service BETWEEN 1 AND 5),
    note       NVARCHAR(4000) NULL,
    created_at DATETIME2      NOT NULL,
    updated_at DATETIME2      NOT NULL
);
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_rr_visits_user'
               AND object_id = OBJECT_ID('rr.visits'))
    CREATE INDEX ix_rr_visits_user ON rr.visits (user_id, visited_on DESC);
GO

IF OBJECT_ID('rr.visit_items', 'U') IS NULL
CREATE TABLE rr.visit_items (
    visit_id NVARCHAR(36)  NOT NULL
        CONSTRAINT fk_rr_visit_items_visit REFERENCES rr.visits (id),
    position INT           NOT NULL,
    kind     NVARCHAR(10)  NOT NULL
        CONSTRAINT ck_rr_visit_items_kind CHECK (kind IN ('dish', 'cocktail')),
    name     NVARCHAR(400) NOT NULL,
    stars    TINYINT       NULL
        CONSTRAINT ck_rr_visit_items_stars CHECK (stars BETWEEN 1 AND 5),
    CONSTRAINT pk_rr_visit_items PRIMARY KEY (visit_id, position)
);
GO

-- The schema-wide grant in 003 has no DELETE; deleting a visit and replacing
-- its lines need it, on these two tables only.
GRANT DELETE ON OBJECT::rr.visits TO [id-restaurant-researcher-backend];
GRANT DELETE ON OBJECT::rr.visit_items TO [id-restaurant-researcher-backend];
GO
```

- [ ] **Step 5: the store.** Create `backend/app/store/visits.py`:

```python
"""A user's visits ("Been"): stars for the place and for each dish.

Visits sort by visit date, then by when they were created, newest first. Both
stores give the same answers: `tests/store/test_visits.py` runs on each.
"""

from collections.abc import Mapping
from dataclasses import dataclass, replace
from datetime import date, datetime
from typing import Any, Literal, Protocol

from app.store.bookmarks import InMemoryBookmarkStore, delete_bookmark
from app.store.cache import PLACE_COLUMNS, CachedPlace, row_to_place
from app.store.database import Connect, run_transaction

ItemKind = Literal["dish", "cocktail"]
SaveOutcome = Literal["saved", "no visit", "other place", "unknown place"]


@dataclass(frozen=True)
class VisitItem:
    kind: ItemKind
    name: str
    stars: int | None


@dataclass(frozen=True)
class Visit:
    id: str
    place_id: str
    visited_on: date
    restaurant: int | None
    vibe: int | None
    staff: int | None
    service: int | None
    note: str | None
    items: tuple[VisitItem, ...]


class VisitStore(Protocol):
    async def visits(self, user_id: str) -> list[Visit]: ...

    async def places(self, user_id: str) -> list[CachedPlace]:
        """The visited places, the one with the latest visit first."""
        ...

    async def rated(self, user_id: str, place_id: str) -> CachedPlace | None:
        """The place, if the user has a visit there."""
        ...

    async def save(
        self, user_id: str, visit: Visit, is_new: bool, now: datetime
    ) -> SaveOutcome:
        """Create or replace one visit. With `is_new` the place also leaves
        Want to try; without it a missing visit is "no visit", as is an id of
        someone else. `now` is when the request arrived: an attempt that lands
        after a newer one changes nothing."""
        ...

    async def delete(self, user_id: str, visit_id: str) -> None: ...


@dataclass(frozen=True)
class _Row:
    user_id: str
    visit: Visit
    created_at: datetime
    updated_at: datetime


class InMemoryVisitStore:
    def __init__(
        self, places: Mapping[str, CachedPlace], bookmarks: InMemoryBookmarkStore
    ) -> None:
        self._places = places
        self._bookmarks = bookmarks
        self._rows: dict[str, _Row] = {}

    async def visits(self, user_id: str) -> list[Visit]:
        mine = [row for row in self._rows.values() if row.user_id == user_id]
        by_id = sorted(mine, key=lambda row: row.visit.id)
        newest_first = sorted(
            by_id, key=lambda row: (row.visit.visited_on, row.created_at), reverse=True
        )
        return [row.visit for row in newest_first]

    async def places(self, user_id: str) -> list[CachedPlace]:
        ids = dict.fromkeys(v.place_id for v in await self.visits(user_id))
        return [self._places[place_id] for place_id in ids]

    async def rated(self, user_id: str, place_id: str) -> CachedPlace | None:
        visited = {v.place_id for v in await self.visits(user_id)}
        return self._places[place_id] if place_id in visited else None

    async def save(
        self, user_id: str, visit: Visit, is_new: bool, now: datetime
    ) -> SaveOutcome:
        row = self._rows.get(visit.id)
        if row is None:
            if not is_new:
                return "no visit"
            if visit.place_id not in self._places:
                return "unknown place"
            self._rows[visit.id] = _Row(user_id, visit, now, now)
        else:
            if row.user_id != user_id:
                return "no visit"
            if row.visit.place_id != visit.place_id:
                return "other place"
            if row.updated_at > now:
                return "saved"
            self._rows[visit.id] = replace(row, visit=visit, updated_at=now)
        if is_new:
            await self._bookmarks.remove(user_id, visit.place_id)
        return "saved"

    async def delete(self, user_id: str, visit_id: str) -> None:
        row = self._rows.get(visit_id)
        if row is not None and row.user_id == user_id:
            del self._rows[visit_id]


class SqlVisitStore:
    def __init__(self, connect: Connect, schema: str) -> None:
        self._connect = connect
        self._schema = schema

    async def visits(self, user_id: str) -> list[Visit]:
        def work(cur: Any) -> list[Visit]:
            # One statement, so an edit that commits meanwhile cannot pair a
            # visit with the lines of its other version.
            cur.execute(
                "SELECT v.id, v.place_id, v.visited_on, v.restaurant, v.vibe,"
                " v.staff, v.service, v.note, i.kind, i.name, i.stars"
                f" FROM {self._schema}.visits v"
                f" LEFT JOIN {self._schema}.visit_items i ON i.visit_id = v.id"
                " WHERE v.user_id = ?"
                " ORDER BY v.visited_on DESC, v.created_at DESC, v.id, i.position",
                (user_id,),
            )
            found: dict[str, Visit] = {}
            for row in cur.fetchall():
                visit = found.get(row[0]) or Visit(*row[:8], items=())
                if row[8] is not None:
                    item = VisitItem(row[8], row[9], row[10])
                    visit = replace(visit, items=(*visit.items, item))
                found[visit.id] = visit
            return list(found.values())

        return await run_transaction(self._connect, work)

    async def places(self, user_id: str) -> list[CachedPlace]:
        def work(cur: Any) -> list[CachedPlace]:
            cur.execute(
                f"SELECT {PLACE_COLUMNS} FROM {self._schema}.places p"
                " JOIN (SELECT id AS visit_id, place_id, visited_on, created_at,"
                " ROW_NUMBER() OVER (PARTITION BY place_id"
                " ORDER BY visited_on DESC, created_at DESC, id) AS newest"
                f" FROM {self._schema}.visits WHERE user_id = ?) v"
                " ON v.place_id = p.id AND v.newest = 1"
                " ORDER BY v.visited_on DESC, v.created_at DESC, v.visit_id",
                (user_id,),
            )
            return [row_to_place(row) for row in cur.fetchall()]

        return await run_transaction(self._connect, work)

    async def rated(self, user_id: str, place_id: str) -> CachedPlace | None:
        def work(cur: Any) -> CachedPlace | None:
            cur.execute(
                f"SELECT {PLACE_COLUMNS} FROM {self._schema}.places"
                f" WHERE id = ? AND EXISTS (SELECT 1 FROM {self._schema}.visits"
                " WHERE user_id = ? AND place_id = ?)",
                (place_id, user_id, place_id),
            )
            row = cur.fetchone()
            return row_to_place(row) if row is not None else None

        return await run_transaction(self._connect, work)

    def _lock(self, cur: Any, visit_id: str) -> Any:
        # Held until the commit, also when the id does not exist yet: a second
        # save of the same id waits here and then finds the first one's row.
        cur.execute(
            f"SELECT user_id, place_id, updated_at FROM {self._schema}.visits"
            " WITH (UPDLOCK, HOLDLOCK) WHERE id = ?",
            (visit_id,),
        )
        return cur.fetchone()

    async def save(
        self, user_id: str, visit: Visit, is_new: bool, now: datetime
    ) -> SaveOutcome:
        stamp = now.replace(tzinfo=None)
        values = (
            visit.visited_on,
            visit.restaurant,
            visit.vibe,
            visit.staff,
            visit.service,
            visit.note,
            stamp,
        )

        def work(cur: Any) -> SaveOutcome:
            row = self._lock(cur, visit.id)
            if row is None:
                if not is_new:
                    return "no visit"
                cur.execute(
                    f"SELECT 1 FROM {self._schema}.places WHERE id = ?",
                    (visit.place_id,),
                )
                if cur.fetchone() is None:
                    return "unknown place"
                cur.execute(
                    f"INSERT INTO {self._schema}.visits (id, user_id, place_id,"
                    " visited_on, restaurant, vibe, staff, service, note,"
                    " updated_at, created_at)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (visit.id, user_id, visit.place_id, *values, stamp),
                )
            else:
                if row[0] != user_id:
                    return "no visit"
                if row[1] != visit.place_id:
                    return "other place"
                if row[2] > stamp:
                    return "saved"
                cur.execute(
                    f"UPDATE {self._schema}.visits SET visited_on = ?,"
                    " restaurant = ?, vibe = ?, staff = ?, service = ?, note = ?,"
                    " updated_at = ? WHERE id = ? AND user_id = ?",
                    (*values, visit.id, user_id),
                )
                self._delete_items(cur, visit.id)
            for position, item in enumerate(visit.items):
                cur.execute(
                    f"INSERT INTO {self._schema}.visit_items"
                    " (visit_id, position, kind, name, stars)"
                    " VALUES (?, ?, ?, ?, ?)",
                    (visit.id, position, item.kind, item.name, item.stars),
                )
            if is_new:
                delete_bookmark(cur, self._schema, user_id, visit.place_id)
            return "saved"

        return await run_transaction(self._connect, work)

    def _delete_items(self, cur: Any, visit_id: str) -> None:
        cur.execute(
            f"DELETE FROM {self._schema}.visit_items WHERE visit_id = ?", (visit_id,)
        )

    async def delete(self, user_id: str, visit_id: str) -> None:
        def work(cur: Any) -> None:
            row = self._lock(cur, visit_id)
            if row is None or row[0] != user_id:
                return
            self._delete_items(cur, visit_id)
            cur.execute(
                f"DELETE FROM {self._schema}.visits WHERE id = ? AND user_id = ?",
                (visit_id, user_id),
            )

        await run_transaction(self._connect, work)
```

- [ ] **Step 6: run, expect green**

Run: `cd backend && poetry run pytest tests/store/test_visits.py tests/test_apply_schema.py -q && poetry run pytest -q`
Expected: `88 passed`, then `295 passed`.

- [ ] **Step 7: the schema tool reads the file (offline)**

```bash
./scripts/apply-schema.sh --check | grep -c '^-- 006_visits.sql batch'
./scripts/apply-schema.sh --check --dev | grep -c '^-- 006_visits.sql batch'
```

Expected: `4`, then `3` (the dev copy drops the grants).

- [ ] **Step 8: commit**

```bash
git add backend
git commit -m "RR-25: add the visit tables and their store"
```

## Task 3: routes and wiring

**Files:** create `backend/app/api/visits.py`, `backend/tests/api/test_visits.py`; modify `backend/app/api/routes.py`, `backend/app/main.py`, `backend/app/services.py`, `backend/app/places/service.py` (two comments), `backend/tests/api/test_bookmarks.py`, `backend/tests/api/test_routes.py`, `backend/tests/agent/test_agent.py`, `backend/tests/store/test_schema.py`

**Consumes:** the store from Task 2.
**Produces:** `add_visit_routes(router, services, signed_in)`, `Services.visits`, `Services.store_timeout_s`.

- [ ] **Step 1: the route tests.** Create `backend/tests/api/test_visits.py`:

```python
import asyncio
import json
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient, Response

from app.api import visits as visit_routes
from app.store.cache import CachedPlace
from app.store.visits import InMemoryVisitStore, Visit
from tests.api.test_bookmarks import (
    ALICE,
    BOB,
    Harness,
    SlowSaveCache,
    refresh,
    saved_ids,
    search,
    set_saved,
)
from tests.fakes import gplace

V1 = "0b7e2f5c-8f0e-4b0a-9a57-3d1c6e2f4a11"
V2 = "5d0c9a3e-1c52-4a7f-8e4d-7b9f0a6c2d22"
NOW = datetime(2026, 12, 19, 23, 30, tzinfo=UTC)


@pytest.fixture(autouse=True)
def clock(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(visit_routes, "utcnow", lambda: NOW)


def visit(**changes: Any) -> dict[str, Any]:
    return {
        "id": V1,
        "placeId": "p1",
        "visitedOn": "2026-12-14",
        "restaurant": 4,
        "vibe": None,
        "staff": 3,
        "service": 5,
        "note": "By the window",
        "items": [
            {"kind": "cocktail", "name": "Negroni", "stars": 5},
            {"kind": "dish", "name": "Ramen", "stars": None},
        ],
        **changes,
    }


def without(key: str) -> dict[str, Any]:
    return {k: v for k, v in visit().items() if k != key}


async def save(
    c: AsyncClient, body: Any, is_new: Any = True, headers: dict[str, str] = ALICE
) -> Response:
    return await c.post(
        "/api/visits", json={"isNew": is_new, "visit": body}, headers=headers
    )


async def delete(
    c: AsyncClient, visit_id: Any, headers: dict[str, str] = ALICE
) -> Response:
    return await c.post("/api/visits/delete", json={"id": visit_id}, headers=headers)


async def listed(c: AsyncClient, headers: dict[str, str] = ALICE) -> list[Any]:
    r = await c.get("/api/visits", headers=headers)
    assert r.status_code == 200
    return r.json()["visits"]


async def call_all(c: AsyncClient, headers: dict[str, str]) -> list[Response]:
    return [
        await c.get("/api/visits", headers=headers),
        await c.get("/api/visits/places", headers=headers),
        await save(c, visit(), headers=headers),
        await delete(c, V1, headers),
    ]


class BrokenVisits:
    async def visits(self, user_id: str) -> list[Visit]:
        raise OSError("database down")

    async def places(self, user_id: str) -> list[CachedPlace]:
        raise OSError("database down")

    async def rated(self, user_id: str, place_id: str) -> CachedPlace | None:
        raise OSError("database down")

    async def save(self, user_id: str, visit: Visit, is_new: bool, now: datetime):
        raise OSError("database down")

    async def delete(self, user_id: str, visit_id: str) -> None:
        raise OSError("database down")


class HangingVisits(InMemoryVisitStore):
    async def visits(self, user_id: str) -> list[Visit]:
        await asyncio.sleep(5)
        return []

    async def places(self, user_id: str) -> list[CachedPlace]:
        await asyncio.sleep(5)
        return []

    async def save(self, user_id: str, visit: Visit, is_new: bool, now: datetime):
        await asyncio.sleep(5)
        return "saved"

    async def delete(self, user_id: str, visit_id: str) -> None:
        await asyncio.sleep(5)


async def test_a_visit_moves_the_place_from_want_to_try_to_been() -> None:
    h = Harness()
    h.places.places = [gplace("p1", photo="places/p1/photos/a"), gplace("p2")]
    async with h.client() as c:
        await search(c)
        await set_saved(c, "p1", True)
        h.places.photo_calls.clear()

        r = await save(c, visit())

        assert (r.status_code, r.json()) == (200, {"visit": visit()})
        assert await listed(c) == [visit()]
        assert await saved_ids(c) == []
        assert h.places.photo_calls == []
        places = (await c.get("/api/visits/places", headers=ALICE)).json()["places"]
        assert [(p["id"], p["source"]) for p in places] == [("p1", "google")]

        r = await delete(c, V1)

        assert (r.status_code, r.json()) == (200, {"id": V1})
        assert await listed(c) == []


async def test_rating_right_after_a_search_waits_for_the_search_to_be_stored() -> None:
    h = Harness(SlowSaveCache())
    async with h.client() as c:
        await search(c)
        assert "p1" not in h.cache.places
        assert (await save(c, visit())).status_code == 200


async def test_a_save_counts_from_when_its_request_arrived(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    clock = [NOW]
    stamps: list[datetime] = []

    class RecordingVisits(InMemoryVisitStore):
        async def save(self, user_id: str, visit: Visit, is_new: bool, now: datetime):
            stamps.append(now)
            return "saved"

    async def slow_drain() -> None:
        clock[0] += timedelta(minutes=1)

    h = Harness()
    h.services.visits = RecordingVisits({}, h.bookmarks)
    monkeypatch.setattr(visit_routes, "utcnow", lambda: clock[0])
    monkeypatch.setattr(h.services.search, "drain", slow_drain)
    async with h.client() as c:
        assert (await save(c, visit())).status_code == 200
    assert stamps == [NOW]


async def test_each_refusal_has_its_own_answer() -> None:
    h = Harness()
    async with h.client() as c:
        await search(c)
        unknown = await save(c, visit(placeId="never-searched"))
        await save(c, visit())
        moved = await save(c, visit(placeId="p2"), is_new=False)
        gone = await save(c, visit(id=V2), is_new=False)
        foreign = await save(c, visit(), headers=BOB)
        assert await listed(c) == [visit()]
    assert (unknown.status_code, unknown.json()) == (404, {"error": "unknown place"})
    assert (moved.status_code, moved.json()) == (422, {"error": "invalid placeId"})
    for r in (gone, foreign):
        assert (r.status_code, r.json()) == (404, {"error": "not found"})


async def test_deleting_the_visit_of_someone_else_looks_like_a_repeated_delete() -> (
    None
):
    h = Harness()
    async with h.client() as c:
        await search(c)
        await save(c, visit())
        r = await delete(c, V1, BOB)
        assert (r.status_code, r.json()) == (200, {"id": V1})
        assert await listed(c) == [visit()]
        assert await listed(c, BOB) == []


async def test_text_is_trimmed_and_empty_lines_are_dropped() -> None:
    h = Harness()
    empty = {"kind": "dish", "name": "  ", "stars": None}
    full = [{"kind": "dish", "name": f"Dish {n}", "stars": 1} for n in range(40)]
    sent = visit(
        id=V1.upper(),
        note="  ",
        items=[empty, {"kind": "dish", "name": " Gyoza ", "stars": 5}, *full[1:]],
    )
    async with h.client() as c:
        await search(c)
        r = await save(c, sent)
    stored = r.json()["visit"]
    assert (stored["id"], stored["note"]) == (V1, None)
    assert stored["items"][0] == {"kind": "dish", "name": "Gyoza", "stars": 5}
    assert len(stored["items"]) == 40


async def test_half_an_emoji_is_dropped_instead_of_failing_the_save() -> None:
    h = Harness()
    line = {"kind": "dish", "name": "Pie \ud83c", "stars": 5}
    async with h.client() as c:
        await search(c)
        body = {"isNew": True, "visit": visit(note="Great \ud83d", items=[line])}
        # httpx cannot send a lone surrogate itself; a browser escapes it.
        headers = {**ALICE, "content-type": "application/json"}
        r = await c.post("/api/visits", content=json.dumps(body), headers=headers)
    assert r.status_code == 200
    stored = r.json()["visit"]
    assert (stored["note"], stored["items"][0]["name"]) == ("Great", "Pie")


@pytest.mark.parametrize(
    ("day", "status"),
    [("2026-12-20", 200), ("2026-12-21", 422), ("1999-01-01", 200)],
)
async def test_a_visit_is_at_most_one_day_after_the_utc_date(
    day: str, status: int
) -> None:
    h = Harness()
    async with h.client() as c:
        await search(c)
        r = await save(c, visit(visitedOn=day))
    assert r.status_code == status
    if status == 422:
        assert r.json() == {"error": "invalid visitedOn"}


def line(**changes: Any) -> dict[str, Any]:
    return {"items": [{"kind": "dish", "name": "Ramen", "stars": 5, **changes}]}


@pytest.mark.parametrize(
    ("body", "field"),
    [
        (visit(id="not-a-uuid"), "id"),
        (visit(placeId=""), "placeId"),
        (visit(visitedOn="2026-12-14T00:00:00"), "visitedOn"),
        (visit(visitedOn="2026-02-30"), "visitedOn"),
        (visit(visitedOn=0), "visitedOn"),
        (visit(restaurant=0), "restaurant"),
        (visit(vibe=6), "vibe"),
        (visit(staff=4.5), "staff"),
        (visit(service=True), "service"),
        (without("vibe"), "vibe"),
        (without("items"), "items"),
        (visit(note="x" * 2001), "note"),
        (visit(items=line()["items"] * 41), "items"),
        (visit(**line(kind="wine")), "kind"),
        (visit(**line(name="x" * 201)), "name"),
        (visit(**line(name=" ")), "name"),
        (visit(**line(stars=6)), "stars"),
    ],
)
async def test_an_invalid_visit_is_422_naming_the_field(
    body: dict[str, Any], field: str
) -> None:
    h = Harness()
    async with h.client() as c:
        await search(c)
        r = await save(c, body)
        assert (r.status_code, r.json()) == (422, {"error": f"invalid {field}"})
        assert await listed(c) == []


async def test_is_new_and_the_id_to_delete_are_checked() -> None:
    h = Harness()
    async with h.client() as c:
        assert (await save(c, visit(), is_new="yes")).status_code == 422
        assert (await delete(c, "v1")).status_code == 422


async def test_every_route_needs_a_principal() -> None:
    h = Harness()
    async with h.client() as c:
        assert [r.status_code for r in await call_all(c, {})] == [401] * 4


@pytest.mark.parametrize("hangs", [False, True])
async def test_a_failing_or_hanging_store_is_503_without_detail(hangs: bool) -> None:
    h = Harness()
    h.services.visits = HangingVisits({}, h.bookmarks) if hangs else BrokenVisits()
    h.services.store_timeout_s = 0.05
    async with h.client() as c:
        for r in await call_all(c, ALICE):
            assert (r.status_code, r.json()) == (503, {"error": "visits unavailable"})


async def test_a_rated_place_can_be_refreshed_by_its_visitor_only() -> None:
    h = Harness()
    async with h.client() as c:
        await search(c)
        await save(c, visit())
        h.places.details = gplace("p1", rating=3.1)
        refused = await refresh(c, "p1", BOB)
        assert (refused.status_code, refused.json()) == (404, {"error": "not saved"})
        assert h.places.details_calls == []
        r = await refresh(c, "p1")
    assert r.status_code == 200
    assert r.json()["place"]["overview"]["rating"] == 3.1


async def test_a_saved_place_is_refreshed_without_the_visits_table() -> None:
    h = Harness()
    h.services.visits = BrokenVisits()
    async with h.client() as c:
        await search(c)
        await set_saved(c, "p1", True)
        h.places.details = gplace("p1")
        assert (await refresh(c, "p1")).status_code == 200
```

- [ ] **Step 2: the existing test setups**

````diff
diff --git a/backend/tests/api/test_bookmarks.py b/backend/tests/api/test_bookmarks.py
--- a/backend/tests/api/test_bookmarks.py
+++ b/backend/tests/api/test_bookmarks.py
@@ -12,6 +12,7 @@ from app.services import Services
 from app.store.bookmarks import InMemoryBookmarkStore, SavedPlace
 from app.store.cache import CachedPlace, InMemoryPlaceCache, StoredSearch, utcnow
 from app.store.users import InMemoryUserStore
+from app.store.visits import InMemoryVisitStore
 from tests.fakes import FakeFhrs, FakePlaces, gplace
 
 ALICE = {"x-ms-client-principal-id": "alice-oid"}
@@ -53,10 +54,12 @@ class Harness:
         self.cache = cache or InMemoryPlaceCache()
         self.places = FakePlaces([gplace("p1"), gplace("p2", rating=4.9)])
         self.fhrs = FakeFhrs()
+        self.bookmarks = InMemoryBookmarkStore(self.cache.places)
         self.services = Services(
             search=SearchService(self.places, self.fhrs, self.cache),
             users=InMemoryUserStore(),
-            bookmarks=InMemoryBookmarkStore(self.cache.places),
+            bookmarks=self.bookmarks,
+            visits=InMemoryVisitStore(self.cache.places, self.bookmarks),
         )
         self.app = create_app("api", self.services)
 
@@ -166,7 +169,7 @@ async def test_a_request_without_a_principal_is_401(
 async def test_a_store_that_hangs_is_503_after_the_timeout() -> None:
     h = Harness()
     h.services.bookmarks = HangingBookmarks()
-    h.services.bookmark_timeout_s = 0.05
+    h.services.store_timeout_s = 0.05
     async with h.client() as c:
         listed = await c.get("/api/bookmarks", headers=ALICE)
         saved = await set_saved(c, "p1", True)
````

````diff
diff --git a/backend/tests/api/test_routes.py b/backend/tests/api/test_routes.py
--- a/backend/tests/api/test_routes.py
+++ b/backend/tests/api/test_routes.py
@@ -10,6 +10,7 @@ from app.services import Services
 from app.store.bookmarks import InMemoryBookmarkStore
 from app.store.cache import InMemoryPlaceCache
 from app.store.users import InMemoryUserStore
+from app.store.visits import InMemoryVisitStore
 from tests.fakes import FakeFhrs, FakePlaces, gplace
 
 ALICE = {"x-ms-client-principal-id": "alice-oid", "x-ms-client-principal-name": "A"}
@@ -21,10 +22,12 @@ class Harness:
         self.places = FakePlaces([gplace("p1"), gplace("p2", rating=4.9)])
         self.search = SearchService(self.places, FakeFhrs(), InMemoryPlaceCache())
         self.users = InMemoryUserStore()
+        bookmarks = InMemoryBookmarkStore({})
         self.services = Services(
             search=self.search,
             users=self.users,
-            bookmarks=InMemoryBookmarkStore({}),
+            bookmarks=bookmarks,
+            visits=InMemoryVisitStore({}, bookmarks),
             keepalive_s=0.02,
             sse_max_s=sse_max_s,
         )
````

````diff
diff --git a/backend/tests/agent/test_agent.py b/backend/tests/agent/test_agent.py
--- a/backend/tests/agent/test_agent.py
+++ b/backend/tests/agent/test_agent.py
@@ -16,6 +16,7 @@ from app.services import Services
 from app.store.bookmarks import InMemoryBookmarkStore
 from app.store.cache import InMemoryPlaceCache
 from app.store.users import InMemoryUserStore
+from app.store.visits import InMemoryVisitStore
 from tests.agent.scripted_model import Call, ScriptedChatModel
 from tests.fakes import FakeFhrs, FakePlaces, gplace
 
@@ -69,10 +70,12 @@ class Harness:
         self.places = FakePlaces([gplace("p1"), gplace("p2", rating=4.9)])
         self.cache = SlowSaveCache()
         self.search = SearchService(self.places, FakeFhrs(), self.cache)
+        bookmarks = InMemoryBookmarkStore(self.cache.places)
         self.services = Services(
             search=self.search,
             users=InMemoryUserStore(),
-            bookmarks=InMemoryBookmarkStore(self.cache.places),
+            bookmarks=bookmarks,
+            visits=InMemoryVisitStore(self.cache.places, bookmarks),
         )
         self.model = ScriptedChatModel(script=script)
         self.graph = build_graph(self.model, self.search)
````

````diff
diff --git a/backend/tests/store/test_schema.py b/backend/tests/store/test_schema.py
--- a/backend/tests/store/test_schema.py
+++ b/backend/tests/store/test_schema.py
@@ -66,8 +66,9 @@ async def test_every_query_stays_in_the_schema_of_the_run(
     await services.bookmarks.saved("u")
     await services.bookmarks.save("u", "p1", T0)
     await services.bookmarks.remove("u", "p1")
+    await services.visits.visits("u")
 
-    assert len(conn.executed) == 13
+    assert len(conn.executed) == 14
     for sql in conn.executed:
         assert re.search(rf"\b{schema}\.", sql), sql
         assert not re.search(rf"\b{other}\.", sql), sql
````

- [ ] **Step 3: run, expect red**

Run: `cd backend && poetry run pytest -q; poetry run pytest tests/store/test_schema.py -q`
Expected: first `ImportError: cannot import name 'visits' from 'app.api'`, `1 error`; then `2 failed` (`'Services' object has no attribute 'visits'`).

- [ ] **Step 4: the routes.** Create `backend/app/api/visits.py`:

```python
"""The visit routes of the `api` role, private to the signed-in user.

- `GET /api/visits` returns `{visits}` with their lines, newest first.
- `GET /api/visits/places` returns `{places}`: the visited places as cards, the
  latest visit first.
- `POST /api/visits` `{isNew, visit}` creates or replaces one visit and returns
  `{visit}` with its texts trimmed. The browser makes the id and sends `isNew: true` with
  every attempt to save a new visit, so a retry never adds a second one. 404
  `not found` for an edit of a visit that is gone or an id of someone else, 404
  `unknown place`, 422 `invalid placeId` for a move to another place.
- `POST /api/visits/delete` `{id}` returns `{id}`, also when nothing was there.

Every key of a visit is required, null where empty: a save replaces the whole
visit, so a forgotten key would erase what was stored.
"""

import asyncio
import logging
import re
from datetime import date, timedelta
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    Field,
    StrictBool,
    StringConstraints,
    ValidationInfo,
    field_validator,
)

from app.services import Services
from app.store.cache import utcnow
from app.store.users import Principal
from app.store.visits import ItemKind, Visit, VisitItem

MAX_ITEMS = 40

logger = logging.getLogger(__name__)

REFUSALS = {
    "no visit": (404, "not found"),
    "unknown place": (404, "unknown place"),
    "other place": (422, "invalid placeId"),
}


def _whole_characters(value: object) -> object:
    """Without half an emoji, which a browser's length limit can leave behind
    and neither the database nor the answer can encode."""
    if isinstance(value, str):
        return value.encode("utf-8", "ignore").decode("utf-8")
    return value


def _visit_day(value: object) -> date:
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ValueError("expected YYYY-MM-DD")
    day = date.fromisoformat(value)
    # Somewhere it is already tomorrow; the server does not know the time zone.
    if day > utcnow().date() + timedelta(days=1):
        raise ValueError("in the future")
    return day


Stars = Annotated[int, Field(strict=True, ge=1, le=5)]
Name = Annotated[
    str,
    BeforeValidator(_whole_characters),
    StringConstraints(strip_whitespace=True, max_length=200),
]
Note = Annotated[
    str,
    BeforeValidator(_whole_characters),
    StringConstraints(strip_whitespace=True, max_length=2000),
]


class ItemBody(BaseModel):
    kind: ItemKind
    stars: Stars | None
    name: Name

    @field_validator("name")
    @classmethod
    def _stars_need_a_name(cls, name: str, info: ValidationInfo) -> str:
        if not name and info.data.get("stars") is not None:
            raise ValueError("stars without a name")
        return name


def _filled(items: list[ItemBody]) -> list[ItemBody]:
    kept = [item for item in items if item.name]
    if len(kept) > MAX_ITEMS:
        raise ValueError("too many lines")
    return kept


class VisitBody(BaseModel):
    id: UUID
    placeId: Annotated[str, StringConstraints(min_length=1, max_length=300)]
    visitedOn: Annotated[date, BeforeValidator(_visit_day)]
    restaurant: Stars | None
    vibe: Stars | None
    staff: Stars | None
    service: Stars | None
    note: Note | None
    items: Annotated[list[ItemBody], AfterValidator(_filled)]

    def to_visit(self) -> Visit:
        return Visit(
            id=str(self.id),
            place_id=self.placeId,
            visited_on=self.visitedOn,
            restaurant=self.restaurant,
            vibe=self.vibe,
            staff=self.staff,
            service=self.service,
            note=self.note or None,
            items=tuple(VisitItem(i.kind, i.name, i.stars) for i in self.items),
        )


class SaveVisitRequest(BaseModel):
    isNew: StrictBool
    visit: VisitBody


class DeleteVisitRequest(BaseModel):
    id: UUID


def _to_json(visit: Visit) -> dict[str, Any]:
    return {
        "id": visit.id,
        "placeId": visit.place_id,
        "visitedOn": visit.visited_on.isoformat(),
        "restaurant": visit.restaurant,
        "vibe": visit.vibe,
        "staff": visit.staff,
        "service": visit.service,
        "note": visit.note,
        "items": [
            {"kind": i.kind, "name": i.name, "stars": i.stars} for i in visit.items
        ],
    }


def _unavailable(what: str, error: Exception) -> JSONResponse:
    logger.warning("%s failed: %s", what, type(error).__name__)
    return JSONResponse({"error": "visits unavailable"}, status_code=503)


def add_visit_routes(router: APIRouter, services: Services, signed_in: Any) -> None:
    @router.get("/visits")
    async def list_visits(principal: Principal = signed_in):
        try:
            visits = await asyncio.wait_for(
                services.visits.visits(principal.id), services.store_timeout_s
            )
        except Exception as error:  # noqa: BLE001
            return _unavailable("visits read", error)
        return {"visits": [_to_json(visit) for visit in visits]}

    @router.get("/visits/places")
    async def list_visited_places(principal: Principal = signed_in):
        try:
            places = await asyncio.wait_for(
                services.visits.places(principal.id), services.store_timeout_s
            )
        except Exception as error:  # noqa: BLE001
            return _unavailable("visited places read", error)
        return {"places": await services.search.cards(places)}

    @router.post("/visits")
    async def save_visit(body: SaveVisitRequest, principal: Principal = signed_in):
        now = utcnow()
        visit = body.visit.to_visit()
        try:
            # A search saves its place rows in the background; wait, so a
            # rating right after the answer finds the row.
            await services.search.drain()
            outcome = await asyncio.wait_for(
                services.visits.save(principal.id, visit, body.isNew, now),
                services.store_timeout_s,
            )
        except Exception as error:  # noqa: BLE001
            return _unavailable("visit save", error)
        if outcome != "saved":
            status, message = REFUSALS[outcome]
            return JSONResponse({"error": message}, status_code=status)
        return {"visit": _to_json(visit)}

    @router.post("/visits/delete")
    async def delete_visit(body: DeleteVisitRequest, principal: Principal = signed_in):
        visit_id = str(body.id)
        try:
            await asyncio.wait_for(
                services.visits.delete(principal.id, visit_id),
                services.store_timeout_s,
            )
        except Exception as error:  # noqa: BLE001
            return _unavailable("visit delete", error)
        return {"id": visit_id}
```

- [ ] **Step 5: refresh and wiring**

````diff
diff --git a/backend/app/api/routes.py b/backend/app/api/routes.py
--- a/backend/app/api/routes.py
+++ b/backend/app/api/routes.py
@@ -9,8 +9,10 @@
   newest saved first. `POST /api/bookmarks` `{placeId, saved}` saves or
   removes one place (idempotent) and returns `{placeId, saved}`; 404 for a
   place the store has never seen. Both are private to the signed-in user.
-- `POST /api/bookmarks/refresh` `{placeId}` fetches one saved place from
-  Google again and returns `{place}`; 404 unless the user has saved it.
+- `POST /api/bookmarks/refresh` `{placeId}` fetches one saved or visited place
+  from Google again and returns `{place}`; 404 unless the user has saved or
+  visited it.
+- `/api/visits` is in `app/api/visits.py`.
 """
 
 import asyncio
@@ -24,6 +26,7 @@ from fastapi.responses import JSONResponse, StreamingResponse
 from pydantic import BaseModel, StrictBool, StringConstraints
 
 from app.api.principal import principal_from_headers
+from app.api.visits import add_visit_routes
 from app.places.service import SearchError
 from app.services import Services
 from app.store.cache import utcnow
@@ -107,7 +110,7 @@ def mount_api(app: FastAPI, services: Services) -> None:
     async def list_bookmarks(principal: Principal = signed_in):
         try:
             saved = await asyncio.wait_for(
-                services.bookmarks.saved(principal.id), services.bookmark_timeout_s
+                services.bookmarks.saved(principal.id), services.store_timeout_s
             )
         except Exception as error:  # noqa: BLE001
             logger.warning("bookmarks read failed: %s", type(error).__name__)
@@ -123,13 +126,13 @@ def mount_api(app: FastAPI, services: Services) -> None:
                 await services.search.drain()
                 if not await asyncio.wait_for(
                     services.bookmarks.save(principal.id, body.placeId, utcnow()),
-                    services.bookmark_timeout_s,
+                    services.store_timeout_s,
                 ):
                     return JSONResponse({"error": "unknown place"}, status_code=404)
             else:
                 await asyncio.wait_for(
                     services.bookmarks.remove(principal.id, body.placeId),
-                    services.bookmark_timeout_s,
+                    services.store_timeout_s,
                 )
         except Exception as error:  # noqa: BLE001
             logger.warning("bookmark write failed: %s", type(error).__name__)
@@ -140,11 +143,16 @@ def mount_api(app: FastAPI, services: Services) -> None:
     async def refresh_bookmark(body: RefreshRequest, principal: Principal = signed_in):
         try:
             saved = await asyncio.wait_for(
-                services.bookmarks.saved(principal.id), services.bookmark_timeout_s
+                services.bookmarks.saved(principal.id), services.store_timeout_s
             )
             row = next(
                 (s.cached for s in saved if s.cached.place.id == body.placeId), None
             )
+            if row is None:
+                row = await asyncio.wait_for(
+                    services.visits.rated(principal.id, body.placeId),
+                    services.store_timeout_s,
+                )
             if row is None:
                 return JSONResponse({"error": "not saved"}, status_code=404)
             refreshed = await services.search.refresh(row)
@@ -167,5 +175,6 @@ def mount_api(app: FastAPI, services: Services) -> None:
             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
         )
 
+    add_visit_routes(router, services, signed_in)
     app.include_router(router)
     app.add_exception_handler(RequestValidationError, _validation_error)
````

````diff
diff --git a/backend/app/services.py b/backend/app/services.py
--- a/backend/app/services.py
+++ b/backend/app/services.py
@@ -14,6 +14,7 @@ from typing import Any
 from app.places.service import SearchService
 from app.store.bookmarks import BookmarkStore
 from app.store.users import Principal, UserStore
+from app.store.visits import VisitStore
 
 logger = logging.getLogger(__name__)
 
@@ -23,14 +24,16 @@ class Services:
     search: SearchService
     users: UserStore
     bookmarks: BookmarkStore
+    visits: VisitStore
     # Local dev without Easy Auth: a fixed dev principal when headers are
     # absent. `load_settings` refuses it next to a real database.
     local: bool = False
     keepalive_s: float = 15.0
     # An events stream is closed after this long; the browser reconnects.
     sse_max_s: float = 1800.0
-    # A bookmark call that waits longer (a paused database resuming) answers 503.
-    bookmark_timeout_s: float = 20.0
+    # A bookmark or visit call that waits longer (a paused database resuming)
+    # answers 503.
+    store_timeout_s: float = 20.0
     _pending: set[asyncio.Task[None]] = field(default_factory=set, repr=False)
 
     def touch(self, principal: Principal) -> None:
````

````diff
diff --git a/backend/app/main.py b/backend/app/main.py
--- a/backend/app/main.py
+++ b/backend/app/main.py
@@ -26,6 +26,7 @@ from app.store.bookmarks import (
 from app.store.cache import InMemoryPlaceCache, PlaceCache, SqlPlaceCache, TimeoutCache
 from app.store.database import make_connect
 from app.store.users import InMemoryUserStore, SqlUserStore, UserStore
+from app.store.visits import InMemoryVisitStore, SqlVisitStore, VisitStore
 
 GOOGLE_TIMEOUT_S = 5.0
 FHRS_TIMEOUT_S = 1.0
@@ -39,6 +40,7 @@ def build_services(settings: Settings) -> Services:
     cache: PlaceCache
     users: UserStore
     bookmarks: BookmarkStore
+    visits: VisitStore
     if settings.sql_server and settings.sql_database:
         connect = make_connect(
             settings.sql_server, settings.sql_database, settings.azure_client_id
@@ -51,11 +53,14 @@ def build_services(settings: Settings) -> Services:
         )
         users = SqlUserStore(connect, schema)
         bookmarks = SqlBookmarkStore(connect, schema)
+        visits = SqlVisitStore(connect, schema)
     else:
         memory = InMemoryPlaceCache()
         cache = memory
         users = InMemoryUserStore()
-        bookmarks = InMemoryBookmarkStore(memory.places)
+        saved = InMemoryBookmarkStore(memory.places)
+        bookmarks = saved
+        visits = InMemoryVisitStore(memory.places, saved)
     places = HttpGooglePlacesClient(
         settings.google_places_api_key, httpx.AsyncClient(timeout=GOOGLE_TIMEOUT_S)
     )
@@ -64,6 +69,7 @@ def build_services(settings: Settings) -> Services:
         search=SearchService(places, fhrs, cache),
         users=users,
         bookmarks=bookmarks,
+        visits=visits,
         local=settings.app_env == "local",
     )
 
````

````diff
diff --git a/backend/app/places/service.py b/backend/app/places/service.py
--- a/backend/app/places/service.py
+++ b/backend/app/places/service.py
@@ -216,7 +216,7 @@ class SearchService:
         except PlacesError as error:
             logger.warning("place details failed: %s", error)
             raise SearchError("refresh unavailable") from None
-        # Google may answer with a newer id; the bookmark points at the old one.
+        # Google may answer with a newer id; bookmarks and visits point at the old one.
         cached = await self._with_hygiene(
             replace(found, id=row.place.id), row, self._clock()
         )
@@ -224,8 +224,9 @@ class SearchService:
         return cached
 
     async def drain(self) -> None:
-        """Wait for background saves (tests, shutdown, and a bookmark save,
-        which needs the place row of a search that has just answered)."""
+        """Wait for background saves (tests, shutdown, and a bookmark or
+        visit save, which needs the place row of a search that has just
+        answered)."""
         while self._pending:
             await asyncio.gather(*list(self._pending), return_exceptions=True)
 
````

- [ ] **Step 6: run, expect green, then all backend checks**

Run: `cd backend && poetry run pytest tests/api/test_visits.py -q && poetry run pytest -q && poetry run ruff check . && poetry run ruff format --check . && poetry run pyright`
Expected: `33 passed`; `328 passed`; `All checks passed!`; `50 files already formatted`; `0 errors, 0 warnings, 0 informations`.

- [ ] **Step 7: try it locally.** No database and no Google call; the key is a dummy. Start the server as a background task:

```bash
cd backend && env -u SQL_SERVER -u SQL_DATABASE APP_ROLE=api APP_ENV=local GOOGLE_PLACES_API_KEY=unused \
  .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8011
```

Then:

```bash
U=http://127.0.0.1:8011/api/visits
V='{"id":"0b7e2f5c-8f0e-4b0a-9a57-3d1c6e2f4a11","placeId":"nope","visitedOn":"2026-12-14","restaurant":4,"vibe":null,"staff":null,"service":null,"note":null,"items":[]}'
J='content-type: application/json'
curl -s $U; echo
curl -s $U/places; echo
curl -s $U -H "$J" -d "{\"isNew\":true,\"visit\":$V}"; echo
curl -s $U -H "$J" -d "{\"isNew\":false,\"visit\":$V}"; echo
curl -s $U/delete -H "$J" -d '{"id":"0b7e2f5c-8f0e-4b0a-9a57-3d1c6e2f4a11"}'; echo
```

Expected, in order: `{"visits":[]}`, `{"places":[]}`, `{"error":"unknown place"}`, `{"error":"not found"}`, `{"id":"0b7e2f5c-8f0e-4b0a-9a57-3d1c6e2f4a11"}`. Stop the server.

- [ ] **Step 8: commit**

```bash
git add backend
git commit -m "RR-25: add the visit routes and refresh for rated places"
```

## Task 4: docs

**Files:** modify `AGENTS.md`, `docs/development.md`, `deployment/README.md`. `README.md` describes the screens and changes in PR 2.

- [ ] **Step 1: `AGENTS.md`**

````diff
diff --git a/AGENTS.md b/AGENTS.md
--- a/AGENTS.md
+++ b/AGENTS.md
@@ -5,7 +5,7 @@ Website for the `restaurant-researcher` skill: venue research as a card board wi
 ## Layout
 
 - `frontend/`: Next.js app and its two proxies. Read `frontend/AGENTS.md` before changing it.
-- `backend/`: FastAPI, one codebase and image for two apps. `APP_ROLE=api` serves search and bookmarks, `APP_ROLE=agent` serves the LangGraph agent over AG-UI.
+- `backend/`: FastAPI, one codebase and image for two apps. `APP_ROLE=api` serves search, bookmarks and visits, `APP_ROLE=agent` serves the LangGraph agent over AG-UI.
 - `backend/app/main.py`: `create_app(role, services, graph)` is the factory, `app_from_env()` builds it from the environment. Startup calls no remote service.
 - `infra/` (Bicep), `scripts/` (build, deploy, access), `deployment/` (how to run them).
 
````

- [ ] **Step 2: `docs/development.md`**

````diff
diff --git a/docs/development.md b/docs/development.md
--- a/docs/development.md
+++ b/docs/development.md
@@ -61,11 +61,13 @@ With the in-memory store, a search the agent ran is not visible to a separate lo
 
 A paused serverless database fails or times out the first connect while it resumes (error 40613 or a connection timeout; generally under a minute). The backend retries only the connect, up to 5 attempts with waits of 3, 6, 12 and 15 seconds (36 seconds of waiting, plus the driver's login timeout for each failed attempt: about 15 seconds, the ODBC default, not measured for this driver), and only for a driver `OperationalError` whose text is not `Invalid authorization specification` or `Server rejected the connection` (wrong login, missing database or access: never retried). Queries are never retried. Each retry logs the attempt number and the exception class. A search's database reads give up after 1 second and the answer comes from Google; saving a search for the agent and reading a search back by id can wait up to 20 seconds, while the background save of a search has no limit of its own. A failed write of the signed-in user is tried again on the next request. The schema tool (`./scripts/apply-schema.sh`) uses the same rule for its own connect retry (8 attempts, 15 seconds apart): it retries any driver `OperationalError` except the two configuration errors, and prints `database is resuming, attempt N/8` for each retry.
 
-Saved places ("Want to try"): `GET /api/bookmarks` returns the signed-in user's saved places as cards, newest saved first; `POST /api/bookmarks` with `{"placeId": "...", "saved": true|false}` saves or removes one place (idempotent; `404` for a place no search has returned yet, `503` when the database fails or does not answer within 20 seconds). While the list answers `503`, the page says "Waking up your saved places…" and loads it again 3 seconds after each `503`; it starts no new load once 90 seconds have passed since the first, then shows the error with "Try again". The list is private to the user and kept in `rr.bookmarks` (`backend/sql/004_bookmarks.sql`, which also grants the backend identity `DELETE` on that table). Run `./scripts/apply-schema.sh` before deploying a backend that serves it: without the table both routes answer `503`. A save first waits for the background saves of searches in the same process, so a tap right after a search finds its place row; while the database resumes after a pause, a save therefore waits for it (the connect retry, about 36 seconds of waits plus each attempt's login time), then up to 20 seconds for the store; the web app gives up after 60 seconds and rolls the button back, and the write still lands. A call answered `503` after the limit may still be written later by its thread; the page shows the server's list again on its next load. `POST /api/bookmarks/refresh` with `{"placeId": "..."}` fetches one saved place from Google Place Details again and returns `{"place": card}` (`404` unless the user has saved it, `503` when Google or the database fails); each call is billed. A card whose photo lookup failed carries `"photoUnavailable": true` instead of `photo`, so a refresh keeps the photo already shown; the api logs `photo lookup failed: <reason>` (for a refusal, the HTTP status) and asks Google for that photo again after 5 minutes.
+Saved places ("Want to try"): `GET /api/bookmarks` returns the signed-in user's saved places as cards, newest saved first; `POST /api/bookmarks` with `{"placeId": "...", "saved": true|false}` saves or removes one place (idempotent; `404` for a place no search has returned yet, `503` when the database fails or does not answer within 20 seconds). While the list answers `503`, the page says "Waking up your saved places…" and loads it again 3 seconds after each `503`; it starts no new load once 90 seconds have passed since the first, then shows the error with "Try again". The list is private to the user and kept in `rr.bookmarks` (`backend/sql/004_bookmarks.sql`, which also grants the backend identity `DELETE` on that table). Run `./scripts/apply-schema.sh` before deploying a backend that serves it: without the table both routes answer `503`. A save first waits for the background saves of searches in the same process, so a tap right after a search finds its place row; while the database resumes after a pause, a save therefore waits for it (the connect retry, about 36 seconds of waits plus each attempt's login time), then up to 20 seconds for the store; the web app gives up after 60 seconds and rolls the button back, and the write still lands. A call answered `503` after the limit may still be written later by its thread; the page shows the server's list again on its next load. `POST /api/bookmarks/refresh` with `{"placeId": "..."}` fetches one saved or visited place from Google Place Details again and returns `{"place": card}` (`404` unless the user has saved or visited it, `503` when Google or the database fails); each call is billed. A card whose photo lookup failed carries `"photoUnavailable": true` instead of `photo`, so a refresh keeps the photo already shown; the api logs `photo lookup failed: <reason>` (for a refusal, the HTTP status) and asks Google for that photo again after 5 minutes.
+
+Visits: `GET /api/visits` returns the signed-in user's visits with their dishes and cocktails, latest visit date first; `GET /api/visits/places` returns the visited places as cards and makes one Google photo call per card whose photo is not cached. `POST /api/visits` with `{"isNew": true|false, "visit": {...}}` creates or replaces one visit; the fields are listed in `backend/app/api/visits.py`, and every one must be present, `null` where empty. The browser makes the visit's UUID and sends `isNew: true` with every attempt to save a new visit: a retry after a `503` updates the same visit, also while the first attempt is still running, and an attempt that lands after a newer one changes nothing (it answers `200` with the visit it sent, while the newer one stays stored). A save that the page reported as failed can still be stored later by its thread; a new visit then also takes the place off "Want to try". A new visit also takes the place off "Want to try", in the same transaction. An edit (`isNew: false`) leaves that list alone and answers `404 {"error": "not found"}` when the visit is gone. `POST /api/visits/delete` with `{"id": "..."}` deletes one visit and may be repeated. An attempt to create a visit that is still running when the user deletes that visit can bring it back; deleting again removes it. All four routes answer `503 {"error": "visits unavailable"}` when the database fails or does not answer within 20 seconds. Visits are private to the user and kept in `rr.visits` and `rr.visit_items` (`backend/sql/006_visits.sql`, which also grants the backend identity `DELETE` on both). Without these tables the four routes answer `503`; refreshing a saved place still works.
 
 Google's rules for showing Places data without a map: cards, the detail view and compare say "Google Maps", and a card photo names its author (`app/google-attribution.tsx`). A photo cached before `backend/sql/005_photo_credit.sql` has no author and is not shown until the place is fetched again. Apply the schema (`./scripts/apply-schema.sh`, `--dev` for local runs) before deploying or running a backend that reads these columns: without them the saved list fails and searches bypass the cache.
 
-The schema scripts in `backend/sql/` are idempotent and applied by the owner before the first deploy with `./scripts/apply-schema.sh`: it needs `az login`, `SQL_SERVER` and `SQL_DATABASE` in the shell and the caller's IP on the SQL server firewall, and on macOS Homebrew OpenSSL (`brew install openssl@3`; the script checks that its `lib/libssl.3.dylib` exists, sets `DYLD_LIBRARY_PATH` to that folder for the one run of the virtualenv's Python, and stops with one line naming `brew install openssl@3` when it is missing: the SQL driver opens OpenSSL by a fixed path under a Homebrew folder that no longer holds openssl@3, and macOS drops `DYLD_*` variables when poetry's launcher starts, so the script does not go through `poetry run` there); `--dry-run` and `--check` need none of them, and `--verify` only reads. `003_backend_identity.sql` and the grant in `004_bookmarks.sql` need the signed-in user to be the server's Microsoft Entra admin. The apps never run DDL. With `--dev` the same scripts build `rr_dev` for local runs, without any grant, and `--verify --dev` fails if anyone has been given access to it.
+The schema scripts in `backend/sql/` are idempotent and applied by the owner before the first deploy with `./scripts/apply-schema.sh`: it needs `az login`, `SQL_SERVER` and `SQL_DATABASE` in the shell and the caller's IP on the SQL server firewall, and on macOS Homebrew OpenSSL (`brew install openssl@3`; the script checks that its `lib/libssl.3.dylib` exists, sets `DYLD_LIBRARY_PATH` to that folder for the one run of the virtualenv's Python, and stops with one line naming `brew install openssl@3` when it is missing: the SQL driver opens OpenSSL by a fixed path under a Homebrew folder that no longer holds openssl@3, and macOS drops `DYLD_*` variables when poetry's launcher starts, so the script does not go through `poetry run` there); `--dry-run` and `--check` need none of them, and `--verify` only reads. `003_backend_identity.sql` and the grants in `004_bookmarks.sql` and `006_visits.sql` need the signed-in user to be the server's Microsoft Entra admin. The apps never run DDL. With `--dev` the same scripts build `rr_dev` for local runs, without any grant, and `--verify --dev` fails if anyone has been given access to it.
 
 ## Install and run
 
````

- [ ] **Step 3: `deployment/README.md`**

````diff
diff --git a/deployment/README.md b/deployment/README.md
--- a/deployment/README.md
+++ b/deployment/README.md
@@ -25,7 +25,7 @@ The app scales to zero, so the first request after idle takes about 15-40 second
 | Only build and push an image | `./scripts/build-push.sh [sha]` (skips an image that exists) |
 | Roll to an already-pushed image, including a rollback | `./scripts/redeploy.sh [sha]` |
 | Approve a new user | `./scripts/approve-user.sh <email>` |
-| SQL schema and the backend identity's database user (owner only; needs `az login`, `SQL_SERVER` and `SQL_DATABASE` in the shell, and your IP on the SQL server firewall; on macOS also Homebrew OpenSSL: `brew install openssl@3`, which the script finds itself) | `./scripts/apply-schema.sh` (idempotent, re-run freely); `--dry-run` lists the files and `--check` prints the batches, both offline; `--verify` is read only and fails when the backend identity lacks its rights on schema `rr` (schema level only: the table-level `DELETE` on `rr.bookmarks` from `004` is not listed) |
+| SQL schema and the backend identity's database user (owner only; needs `az login`, `SQL_SERVER` and `SQL_DATABASE` in the shell, and your IP on the SQL server firewall; on macOS also Homebrew OpenSSL: `brew install openssl@3`, which the script finds itself) | `./scripts/apply-schema.sh` (idempotent, re-run freely); `--dry-run` lists the files and `--check` prints the batches, both offline; `--verify` is read only and fails when the backend identity lacks its rights on schema `rr` (schema level only: the table-level `DELETE` on `rr.bookmarks` from `004` and on `rr.visits` and `rr.visit_items` from `006` is not listed) |
 | Auth setup or secret rotation | `./scripts/setup-easyauth.sh` (idempotent, resets the secret) |
 
 ## Deploy button
````

- [ ] **Step 4: commit**

```bash
git add AGENTS.md docs/development.md deployment/README.md
git commit -m "RR-25: describe the visit routes and tables"
```

## Task 5: checks and PR

- [ ] **Step 1:** Read every edited file. Delete comments that restate the code and tests the new ones make redundant, in a separate commit. If there are none, say so in the PR description.
- [ ] **Step 2:** Run `auditing-branch-changes`, push the branch and open a draft PR that names the spec and the owner steps. Add a line `Comments: <path>: <reason>` for `database.py`, `006_visits.sql`, `store/visits.py`, `api/visits.py` and the two new test files.
- [ ] **Step 3:** Run `./scripts/ci-local.sh`. Expected last line: `ci-local: all checks passed`.
- [ ] **Step 4:** When the draft's CI is green, run `gh pr ready`. Leave the spec's status to PR 2; set this plan's status to `done (PR #<n>)`.

## Owner steps

1. Merge. Nothing is deployed and no schema is applied for this PR alone.
2. If another change has to be deployed before PR 2: first run `./scripts/apply-schema.sh`, as in `deployment/README.md`. Expected last line: `done: 17 batches in 6 files`. Without the tables, saved places and their refresh still work; only the new routes answer `503`.
3. The development copy, the live schema and the live check belong to PR 2 (spec, "PRs and order").

## What each test catches

Store tests; the first eleven run on both stores.

| Test | The bug only it catches |
|---|---|
| `a_visit_comes_back_whole_with_its_lines_in_order` | a field lost or swapped, lines in another order, a visit without lines missing from the list |
| `visits_and_places_come_latest_first` | a wrong sort, or a place listed twice or by an older visit |
| `a_new_visit_takes_only_that_place_off_only_that_list` | another place, or the same place on someone else's list, removed too |
| `a_retry_updates_the_visit_and_clears_want_to_try_again` | a retry that adds a visit, moves it in the order, or skips Want to try |
| `an_edit_replaces_everything_and_leaves_want_to_try` | old lines or values kept; an edit that clears Want to try |
| `an_edit_of_a_deleted_visit_does_not_bring_it_back` | an edit that creates; a repeated delete that fails |
| `an_id_of_someone_else_changes_nothing` | overwriting or deleting another person's visit |
| `a_visit_cannot_move_to_another_place` | a changed `placeId` accepted |
| `a_visit_to_an_unknown_place_is_refused` | a database error instead of a clear answer |
| `an_attempt_that_lands_after_a_newer_one_changes_nothing` | a late first attempt undoing a newer save or `Keep it there` |
| `a_rated_place_is_found_for_its_visitor_only` | refresh opened by another person's visit |
| `delete_removes_one_visit_and_its_lines` | another visit's lines deleted too. With foreign keys on, this test and the others that delete or save also fail when a visit is deleted before its lines or lines are stored before their visit |
| `a_save_that_fails_on_the_last_line_changes_nothing` | more than one transaction; no check on a line's stars |
| `the_table_refuses_stars_outside_1_to_5` | a missing check on one of the four star columns |
| `save_and_delete_lock_the_visit_first_and_commit_once` | a removed lock hint, so two saves at once collide |

Route tests.

| Test | The bug only it catches |
|---|---|
| `a_visit_moves_the_place_from_want_to_try_to_been` | stores wired apart, a wrong JSON shape, a photo call from `GET /api/visits` |
| `rating_right_after_a_search_waits_for_the_search_to_be_stored` | `404` for a place that was just found |
| `a_save_counts_from_when_its_request_arrived` | the time taken after the wait for the search's save, so a stuck first attempt would count as the newest |
| `each_refusal_has_its_own_answer` | refusals mapped to the wrong status or text |
| `deleting_the_visit_of_someone_else_looks_like_a_repeated_delete` | an answer that reveals that the id exists |
| `text_is_trimmed_and_empty_lines_are_dropped` | empty lines stored or counted towards the 40; an id in capitals stored as another id |
| `half_an_emoji_is_dropped_instead_of_failing_the_save` | a text cut inside an emoji that can never be saved |
| `a_visit_is_at_most_one_day_after_the_utc_date` | future dates accepted, or today refused east of UTC |
| `an_invalid_visit_is_422_naming_the_field` | one row per limit: ids, dates, stars, missing keys, lengths, 41 lines, stars without a name |
| `is_new_and_the_id_to_delete_are_checked` | `"yes"` read as `true`; a delete id that is no UUID |
| `every_route_needs_a_principal` | a route without sign-in |
| `a_failing_or_hanging_store_is_503_without_detail` | a `500`, a leaked error text, or a route without a time limit |
| `a_rated_place_can_be_refreshed_by_its_visitor_only` | a place losing Refresh by moving to Been; a billed call for someone else |
| `a_saved_place_is_refreshed_without_the_visits_table` | visits asked before the saved places |

Changed tests: `test_schema.py` catches a visit store built without the run's schema; `test_apply_schema.py` pins the new file and its four batches.

## Spec check

| Spec | Where |
|---|---|
| Rule 1, stars 1 to 5 or empty, a visit with only a date | `Stars` in `api/visits.py`, table checks |
| Rule 2, each time its own visit; order | `visits` in both stores |
| Rule 3, no future date, one day of tolerance | `_visit_day` |
| Rule 4, lines and limits | `ItemBody`, `_filled`, `Name`, `Note` |
| Rule 5, Want to try on a new visit only | `save` |
| Rule 6, 8, delete, edit, last save wins | `delete`, `save` |
| Storage: tables, index, no foreign key to users, `DELETE` on two tables, no prices | `006_visits.sql` |
| API: four routes, `isNew`, `401`, `404`, `422`, `503`, one transaction | Tasks 2 and 3 |
| Refresh for a rated place, saved places first | `routes.py` |
| Privacy: filter on the person | every read and write; a save first reads who owns the id, to answer `404` |
| Screens, rule 7, `Keep it there` message | PR 2 |

## Known limits

- An attempt to create a visit that is still running when the user deletes that visit can bring it back. Deleting again removes it.
- For a place that is neither saved nor rated, refresh answers `503` instead of `404` while `rr.visits` does not exist.
