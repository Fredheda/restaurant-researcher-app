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
