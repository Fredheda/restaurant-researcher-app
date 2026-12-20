import asyncio
import logging
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from app.places.models import GooglePlace
from app.store.cache import (
    PLACE_COLUMNS,
    CachedPlace,
    InMemoryPlaceCache,
    SqlPlaceCache,
    StoredSearch,
    TimeoutCache,
    row_to_place,
)
from app.store.database import DEV_SCHEMA
from tests.store.test_visits import SqlDatabase

T0 = datetime(2026, 11, 1, 12, 0, tzinfo=UTC)


class Clock:
    def __init__(self, now: datetime = T0) -> None:
        self.now = now

    def __call__(self) -> datetime:
        return self.now


def place(pid: str, name: str = "Koya") -> CachedPlace:
    google = GooglePlace(
        id=pid,
        name=name,
        address="",
        postcode=None,
        neighbourhood=None,
        lat=None,
        lng=None,
        rating=4.5,
        review_count=100,
        price_tier="££",
        open_now=True,
        photo_ref=None,
        type_label=None,
        types=(),
    )
    return CachedPlace(
        place=google, hygiene_rating=5, fetched_at=T0, hygiene_checked_at=T0
    )


def search(sid: str, user: str = "u1", key: str = "ramen|", at: datetime = T0):
    return StoredSearch(
        id=sid,
        user_id=user,
        query="ramen",
        origin=None,
        key=key,
        created_at=at,
        place_ids=("p1", "p2"),
    )


async def test_get_search_honours_max_age() -> None:
    cache = InMemoryPlaceCache()
    await cache.save(search("s1", at=T0 - timedelta(hours=25)), [])
    assert await cache.get_search("ramen|", timedelta(hours=24), now=T0) is None
    await cache.save(search("s2", at=T0 - timedelta(hours=1)), [])
    found = await cache.get_search("ramen|", timedelta(hours=24), now=T0)
    assert found is not None and found.id == "s2"


async def test_get_search_is_shared_across_users() -> None:
    cache = InMemoryPlaceCache()
    await cache.save(search("s1", user="alice"), [])
    found = await cache.get_search("ramen|", timedelta(hours=24), now=T0)
    assert found is not None and found.user_id == "alice"


async def test_get_search_by_id_only_for_its_owner() -> None:
    cache = InMemoryPlaceCache()
    await cache.save(search("s1", user="alice"), [])
    assert await cache.get_search_by_id("s1", "bob") is None
    found = await cache.get_search_by_id("s1", "alice")
    assert found is not None and found.place_ids == ("p1", "p2")


async def test_save_same_place_twice_keeps_one_row() -> None:
    cache = InMemoryPlaceCache()
    await cache.save(search("s1"), [place("p1", "Old")])
    await cache.save(search("s2"), [place("p1", "New")])
    assert len(cache.places) == 1
    assert cache.places["p1"].place.name == "New"


async def test_get_places_omits_unknown_ids() -> None:
    cache = InMemoryPlaceCache()
    await cache.save(search("s1"), [place("p1")])
    found = await cache.get_places(["p1", "nope"])
    assert list(found) == ["p1"]


class SlowCache(InMemoryPlaceCache):
    async def get_places(self, ids):
        await asyncio.sleep(5)
        return {}

    async def get_search(self, key, max_age, now=None):
        await asyncio.sleep(5)
        return None

    async def get_search_by_id(self, search_id, user_id):
        await asyncio.sleep(5)
        return None


class RaisingCache(InMemoryPlaceCache):
    async def get_places(self, ids):
        raise ConnectionError("db at host secret-server down")

    async def get_search(self, key, max_age, now=None):
        raise ConnectionError("db at host secret-server down")

    async def get_search_by_id(self, search_id, user_id):
        raise ConnectionError("db at host secret-server down")


async def test_timeout_cache_returns_empty_when_inner_hangs() -> None:
    cache = TimeoutCache(SlowCache(), read_timeout_s=0.05, lookup_timeout_s=0.05)
    loop = asyncio.get_running_loop()
    start = loop.time()
    assert await cache.get_places(["p1"]) == {}
    assert await cache.get_search("k", timedelta(hours=1)) is None
    assert await cache.get_search_by_id("s1", "u1") is None
    assert loop.time() - start < 1


async def test_timeout_cache_logs_only_the_exception_class(
    caplog: pytest.LogCaptureFixture,
) -> None:
    cache = TimeoutCache(RaisingCache(), read_timeout_s=1, lookup_timeout_s=1)
    with caplog.at_level(logging.WARNING):
        assert await cache.get_places(["p1"]) == {}
        assert await cache.get_search("k", timedelta(hours=1)) is None
        assert await cache.get_search_by_id("s1", "u1") is None
    assert "ConnectionError" in caplog.text
    assert "secret-server" not in caplog.text


class FlakyCache(InMemoryPlaceCache):
    """Hangs while `down` is set, counting the reads that reached it."""

    def __init__(self) -> None:
        super().__init__()
        self.down = True
        self.reads = 0

    async def get_places(self, ids):
        self.reads += 1
        if self.down:
            await asyncio.sleep(5)
        return await super().get_places(ids)

    async def save(self, search, places):
        if self.down:
            await asyncio.sleep(5)
        await super().save(search, places)


async def test_after_a_failed_read_later_reads_miss_at_once() -> None:
    clock = Clock()
    inner = FlakyCache()
    cache = TimeoutCache(
        inner, read_timeout_s=0.1, lookup_timeout_s=0.1, trip_s=30, clock=clock
    )
    loop = asyncio.get_running_loop()
    assert await cache.get_places(["p1"]) == {}
    start = loop.time()
    assert await cache.get_places(["p1"]) == {}
    assert await cache.get_search("k", timedelta(hours=1)) is None
    assert loop.time() - start < 0.05
    assert inner.reads == 1

    inner.down = False
    clock.now = T0 + timedelta(seconds=31)
    await cache.get_places(["p1"])
    assert inner.reads == 2


async def test_timeout_cache_passes_results_through() -> None:
    inner = InMemoryPlaceCache()
    cache = TimeoutCache(inner, read_timeout_s=1, lookup_timeout_s=1)
    await cache.save(search("s1"), [place("p1")])
    assert list(await cache.get_places(["p1"])) == ["p1"]
    assert await cache.get_search_by_id("s1", "u1") is not None


async def test_timeout_cache_stores_one_place() -> None:
    inner = InMemoryPlaceCache()
    cache = TimeoutCache(inner, read_timeout_s=1, lookup_timeout_s=1)

    await cache.save_place(place("p1"))

    assert list(inner.places) == ["p1"]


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


async def test_a_stored_search_is_read_by_its_owner_only(tmp_path: Path) -> None:
    database = SqlDatabase(tmp_path)
    with database.connect() as conn:
        conn.execute(
            f"INSERT INTO {DEV_SCHEMA}.searches"
            " (id, user_id, query, search_key, created_at)"
            " VALUES ('s1', 'alice', 'ramen', 'ramen|', ?)",
            (T0.replace(tzinfo=None),),
        )
    conn.close()
    cache = SqlPlaceCache(database.connect, DEV_SCHEMA)
    assert await cache.get_search_by_id("s1", "bob") is None
    assert await cache.get_search_by_id("s1", "alice") is not None
