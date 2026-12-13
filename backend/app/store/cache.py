"""The place and search cache, in memory (no database set) or in SQL.

Place rows and search result lists are shared across users; a search row
(its id) belongs to the user who ran it. `TimeoutCache` makes sure the
database never blocks the first paint: a slow or failing read counts as a
miss, and only the exception class is logged (a driver message can name the
server).
"""

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Protocol, TypeVar

from app.places.models import GooglePlace
from app.store.database import Connect

logger = logging.getLogger(__name__)

T = TypeVar("T")


def utcnow() -> datetime:
    return datetime.now(UTC)


@dataclass(frozen=True)
class CachedPlace:
    place: GooglePlace
    hygiene_rating: int | None  # None with a check time = not rated
    fetched_at: datetime  # when the Google fields were fetched
    hygiene_checked_at: datetime | None  # None = lookup failed, retry


@dataclass(frozen=True)
class StoredSearch:
    id: str
    user_id: str
    query: str
    origin: str | None
    key: str
    created_at: datetime
    place_ids: tuple[str, ...]


class PlaceCache(Protocol):
    async def get_places(self, ids: Sequence[str]) -> dict[str, CachedPlace]: ...

    async def get_search(
        self, key: str, max_age: timedelta, now: datetime | None = None
    ) -> StoredSearch | None: ...

    async def get_search_by_id(
        self, search_id: str, user_id: str
    ) -> StoredSearch | None: ...

    async def save(
        self, search: StoredSearch, places: Sequence[CachedPlace]
    ) -> None: ...

    async def save_place(self, cached: CachedPlace) -> None: ...


class InMemoryPlaceCache:
    def __init__(self) -> None:
        self.places: dict[str, CachedPlace] = {}
        self.searches: dict[str, StoredSearch] = {}

    async def get_places(self, ids: Sequence[str]) -> dict[str, CachedPlace]:
        return {pid: self.places[pid] for pid in ids if pid in self.places}

    async def get_search(
        self, key: str, max_age: timedelta, now: datetime | None = None
    ) -> StoredSearch | None:
        cutoff = (now or utcnow()) - max_age
        matches = [
            s for s in self.searches.values() if s.key == key and s.created_at > cutoff
        ]
        return max(matches, key=lambda s: s.created_at, default=None)

    async def get_search_by_id(
        self, search_id: str, user_id: str
    ) -> StoredSearch | None:
        found = self.searches.get(search_id)
        return found if found is not None and found.user_id == user_id else None

    async def save(self, search: StoredSearch, places: Sequence[CachedPlace]) -> None:
        for cached in places:
            self.places[cached.place.id] = cached
        self.searches[search.id] = search

    async def save_place(self, cached: CachedPlace) -> None:
        self.places[cached.place.id] = cached


class TimeoutCache:
    """Reads that time out or fail are misses.

    - `read_timeout_s` bounds the reads on the fast search path. After one
      such read fails, fast-path reads miss at once for `trip_s`, so a
      paused database costs one timeout per window, not one per read.
    - `lookup_timeout_s` bounds fetching a search by id, which may wait for
      a paused database to resume; it ignores the trip.
    - A save is not bounded here: the caller decides, because cancelling the
      wait does not stop the write.
    """

    def __init__(
        self,
        inner: PlaceCache,
        read_timeout_s: float,
        lookup_timeout_s: float,
        trip_s: float = 30.0,
        clock: Callable[[], datetime] = utcnow,
    ) -> None:
        self._inner = inner
        self._read = read_timeout_s
        self._lookup = lookup_timeout_s
        self._trip = timedelta(seconds=trip_s)
        self._clock = clock
        self._tripped_until: datetime | None = None

    @property
    def inner(self) -> PlaceCache:
        return self._inner

    async def _guard(
        self,
        what: str,
        call: Callable[[], Awaitable[T]],
        timeout: float,
        miss: T,
        fast: bool,
    ) -> T:
        if fast and self._tripped_until and self._clock() < self._tripped_until:
            return miss
        try:
            return await asyncio.wait_for(call(), timeout)
        except Exception as error:  # noqa: BLE001 - any failure is a miss
            logger.warning("cache %s missed: %s", what, type(error).__name__)
            if fast:
                self._tripped_until = self._clock() + self._trip
            return miss

    async def get_places(self, ids: Sequence[str]) -> dict[str, CachedPlace]:
        return await self._guard(
            "get_places", lambda: self._inner.get_places(ids), self._read, {}, True
        )

    async def get_search(
        self, key: str, max_age: timedelta, now: datetime | None = None
    ) -> StoredSearch | None:
        return await self._guard(
            "get_search",
            lambda: self._inner.get_search(key, max_age, now),
            self._read,
            None,
            True,
        )

    async def get_search_by_id(
        self, search_id: str, user_id: str
    ) -> StoredSearch | None:
        return await self._guard(
            "get_search_by_id",
            lambda: self._inner.get_search_by_id(search_id, user_id),
            self._lookup,
            None,
            False,
        )

    async def save(self, search: StoredSearch, places: Sequence[CachedPlace]) -> None:
        await self._inner.save(search, places)

    async def save_place(self, cached: CachedPlace) -> None:
        await self._inner.save_place(cached)


# The SQL driver is synchronous, so every call runs in a thread.

PLACE_COLUMNS = (
    "id, name, address, postcode, neighbourhood, lat, lng, rating, review_count,"
    " price_tier, open_now, photo_ref, type_label, types, hygiene_rating, fetched_at,"
    " hygiene_checked_at, photo_author, photo_author_url, photo_maps_url"
)


def _utc(value: datetime | None) -> datetime | None:
    return value.replace(tzinfo=UTC) if value is not None else None


def _naive(value: datetime | None) -> datetime | None:
    return value.replace(tzinfo=None) if value is not None else None


def row_to_place(row: Sequence[Any]) -> CachedPlace:
    google = GooglePlace(
        id=row[0],
        name=row[1],
        address=row[2] or "",
        postcode=row[3],
        neighbourhood=row[4],
        lat=row[5],
        lng=row[6],
        rating=float(row[7]) if row[7] is not None else None,
        review_count=row[8],
        price_tier=row[9],
        open_now=bool(row[10]) if row[10] is not None else None,
        photo_ref=row[11],
        type_label=row[12],
        types=tuple(json.loads(row[13] or "[]")),
        photo_author=row[17],
        photo_author_url=row[18],
        photo_maps_url=row[19],
    )
    return CachedPlace(google, row[14], row[15].replace(tzinfo=UTC), _utc(row[16]))


class SqlPlaceCache:
    def __init__(self, connect: Connect, schema: str) -> None:
        self._connect = connect
        self._schema = schema

    async def _run(self, work: Callable[[Any], T]) -> T:
        def job() -> T:
            conn = self._connect()
            try:
                result = work(conn.cursor())
                conn.commit()
                return result
            finally:
                conn.close()

        return await asyncio.to_thread(job)

    async def get_places(self, ids: Sequence[str]) -> dict[str, CachedPlace]:
        if not ids:
            return {}
        marks = ",".join("?" for _ in ids)

        def work(cur: Any) -> dict[str, CachedPlace]:
            cur.execute(
                f"SELECT {PLACE_COLUMNS} FROM {self._schema}.places"
                f" WHERE id IN ({marks})",
                tuple(ids),
            )
            return {row[0]: row_to_place(row) for row in cur.fetchall()}

        return await self._run(work)

    def _search(self, cur: Any, row: Sequence[Any] | None) -> StoredSearch | None:
        if row is None:
            return None
        cur.execute(
            f"SELECT place_id FROM {self._schema}.search_results"
            " WHERE search_id = ? ORDER BY rank",
            (row[0],),
        )
        return StoredSearch(
            id=row[0],
            user_id=row[1],
            query=row[2],
            origin=row[3],
            key=row[4],
            created_at=row[5].replace(tzinfo=UTC),
            place_ids=tuple(r[0] for r in cur.fetchall()),
        )

    async def get_search(
        self, key: str, max_age: timedelta, now: datetime | None = None
    ) -> StoredSearch | None:
        cutoff = ((now or utcnow()) - max_age).replace(tzinfo=None)

        def work(cur: Any) -> StoredSearch | None:
            cur.execute(
                "SELECT TOP 1 id, user_id, query, origin, search_key, created_at"
                f" FROM {self._schema}.searches"
                " WHERE search_key = ? AND created_at > ?"
                " ORDER BY created_at DESC",
                (key, cutoff),
            )
            return self._search(cur, cur.fetchone())

        return await self._run(work)

    async def get_search_by_id(
        self, search_id: str, user_id: str
    ) -> StoredSearch | None:
        def work(cur: Any) -> StoredSearch | None:
            cur.execute(
                "SELECT id, user_id, query, origin, search_key, created_at"
                f" FROM {self._schema}.searches WHERE id = ? AND user_id = ?",
                (search_id, user_id),
            )
            return self._search(cur, cur.fetchone())

        return await self._run(work)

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
            p.photo_author,
            p.photo_author_url,
            p.photo_maps_url,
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
            " hygiene_checked_at = ?, photo_author = ?, photo_author_url = ?,"
            " photo_maps_url = ?"
            f" WHEN NOT MATCHED THEN INSERT ({PLACE_COLUMNS})"
            f" VALUES ({', '.join('?' for _ in values)});",
            (p.id, *values[1:], *values),
        )

    async def save_place(self, cached: CachedPlace) -> None:
        await self._run(lambda cur: self._upsert_place(cur, cached))

    async def save(self, search: StoredSearch, places: Sequence[CachedPlace]) -> None:
        def work(cur: Any) -> None:
            # Upserting in id order keeps two overlapping saves from taking
            # their row locks in opposite orders (a deadlock).
            for cached in sorted(places, key=lambda c: c.place.id):
                self._upsert_place(cur, cached)
            cur.execute(
                f"INSERT INTO {self._schema}.searches"
                " (id, user_id, query, origin, search_key,"
                " created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (
                    search.id,
                    search.user_id,
                    search.query,
                    search.origin,
                    search.key,
                    search.created_at.replace(tzinfo=None),
                ),
            )
            for rank, place_id in enumerate(search.place_ids):
                cur.execute(
                    f"INSERT INTO {self._schema}.search_results"
                    " (search_id, place_id, rank)"
                    " VALUES (?, ?, ?)",
                    (search.id, place_id, rank),
                )

        await self._run(work)
