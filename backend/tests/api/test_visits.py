import asyncio
from datetime import UTC, datetime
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
    async with h.client() as c:
        await search(c)
        await set_saved(c, "p1", True)

        r = await save(c, visit())

        assert (r.status_code, r.json()) == (200, {"visit": visit()})
        assert await listed(c) == [visit()]
        assert await saved_ids(c) == []
        places = (await c.get("/api/visits/places", headers=ALICE)).json()["places"]
        assert [p["id"] for p in places] == ["p1"]

        r = await delete(c, V1)

        assert (r.status_code, r.json()) == (200, {"id": V1})
        assert await listed(c) == []


async def test_rating_right_after_a_search_waits_for_the_search_to_be_stored() -> None:
    h = Harness(SlowSaveCache())
    async with h.client() as c:
        await search(c)
        assert "p1" not in h.cache.places
        assert (await save(c, visit())).status_code == 200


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
    lines = [
        {"kind": "dish", "name": "  ", "stars": None},
        {"kind": "dish", "name": " Gyoza ", "stars": 5},
    ]
    async with h.client() as c:
        await search(c)
        stored = (await save(c, visit(note="  ", items=lines))).json()["visit"]
    assert stored["note"] is None
    assert stored["items"] == [{"kind": "dish", "name": "Gyoza", "stars": 5}]


@pytest.mark.parametrize(
    ("day", "status"),
    [("2026-12-20", 200), ("2026-12-21", 422)],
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
        (visit(visitedOn="2026-02-30"), "visitedOn"),
        (visit(restaurant=0), "restaurant"),
        (visit(service=6), "service"),
        (without("vibe"), "vibe"),
        (visit(note="x" * 2001), "note"),
        (visit(items=line()["items"] * 41), "items"),
        (visit(**line(kind="wine")), "kind"),
        (visit(**line(name="x" * 201)), "name"),
        (visit(**line(name=" ")), "name"),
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
