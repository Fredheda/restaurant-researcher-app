import asyncio
from collections.abc import Sequence
from dataclasses import replace
from datetime import datetime, timedelta

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import create_app
from app.places.service import SearchService
from app.services import Services
from app.store.bookmarks import InMemoryBookmarkStore, SavedPlace
from app.store.cache import CachedPlace, InMemoryPlaceCache, StoredSearch, utcnow
from app.store.users import InMemoryUserStore
from app.store.visits import InMemoryVisitStore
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
        self.fhrs = FakeFhrs()
        self.bookmarks = InMemoryBookmarkStore(self.cache.places)
        self.services = Services(
            search=SearchService(self.places, self.fhrs, self.cache),
            users=InMemoryUserStore(),
            bookmarks=self.bookmarks,
            visits=InMemoryVisitStore(self.cache.places, self.bookmarks),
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
    h.services.store_timeout_s = 0.05
    async with h.client() as c:
        listed = await c.get("/api/bookmarks", headers=ALICE)
        saved = await set_saved(c, "p1", True)
        removed = await set_saved(c, "p1", False)
    for r in (listed, saved, removed):
        assert r.status_code == 503
        assert r.json() == {"error": "bookmarks unavailable"}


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
