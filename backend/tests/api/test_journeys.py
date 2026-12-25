from dataclasses import replace

import pytest

from tests.api.test_routes import ALICE, Harness
from tests.fakes import FakePlaces, FakeTfl, gplace


@pytest.fixture
def tfl() -> FakeTfl:
    return FakeTfl()


@pytest.fixture
def h(tfl: FakeTfl) -> Harness:
    return Harness(tfl=tfl)


async def test_a_found_place_gets_its_journey(h: Harness, tfl: FakeTfl) -> None:
    async with h.client() as c:
        await c.post("/api/searches", json={"query": "ramen"}, headers=ALICE)
        r = await c.post("/api/journeys", json={"placeId": "p1"}, headers=ALICE)
    assert r.status_code == 200
    assert r.json()["journey"]["totalMinutes"] == 9
    assert tfl.calls == [("940GZZLUCYF", "51.50000,-0.13000")]


async def test_each_refusal_has_its_own_answer(h: Harness, tfl: FakeTfl) -> None:
    tfl.fail = True
    h.places.places = FakePlaces([gplace("p1"), replace(gplace("p2"), lat=None)]).places
    async with h.client() as c:
        await c.post("/api/searches", json={"query": "ramen"}, headers=ALICE)

        async def status(body: dict, headers: dict[str, str] = ALICE) -> int:
            r = await c.post("/api/journeys", json=body, headers=headers)
            return r.status_code

        assert await status({"placeId": "p1"}) == 503
        assert await status({"placeId": "p2"}) == 404
        assert await status({"placeId": "nope"}) == 404
        assert await status({"placeId": "p1", "startId": "1 Home Street"}) == 422
        assert await status({"placeId": "p1"}, headers={}) == 401
