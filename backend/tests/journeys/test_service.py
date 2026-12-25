import asyncio
from datetime import UTC, datetime, timedelta

import pytest

from app.journeys.service import JourneyService
from app.places.models import LatLng
from tests.fakes import FakeTfl, leg

SOHO = LatLng(51.5, -0.13)
NOW = datetime(2026, 12, 25, 19, 0, tzinfo=UTC)


async def test_the_shortest_option_becomes_the_journey_of_the_card() -> None:
    tfl = FakeTfl()
    tfl.options = [
        {"minutes": 40, "legs": [leg("bus", "Soho", 40, "277")]},
        {
            "minutes": 31,
            "legs": [
                leg("walking", "Canary Wharf DLR Station", 4),
                leg("dlr", "Bank DLR Station", 11, "DLR"),
                leg("tube", "Oxford Circus Underground Station", 9, "Central"),
                leg("overground", "Euston Rail Station", 3, "Lioness"),
                leg("hovercraft", "Soho", 2, "New"),
            ],
        },
    ]
    journey = await JourneyService(tfl).journey("940GZZLUCYF", SOHO)
    assert journey is not None
    assert journey["totalMinutes"] == 31
    assert [
        (x["mode"], x["line"], x["lineColor"], x["to"], x["durationMinutes"])
        for x in journey["legs"]
    ] == [
        ("walking", "Walk", "#61686B", "Canary Wharf", 4),
        ("dlr", "DLR", "#00AFAD", "Bank", 11),
        ("tube", "Central line", "#DC241F", "Oxford Circus", 9),
        ("overground", "Lioness line", "#FFA600", "Euston", 3),
        ("other", "New", "#61686B", "Soho", 2),
    ]


async def test_an_answer_is_shared_for_ten_minutes_per_start_and_place() -> None:
    tfl = FakeTfl()
    now = [NOW]
    service = JourneyService(tfl, clock=lambda: now[0])
    await asyncio.gather(*(service.journey("A", SOHO) for _ in range(3)))
    now[0] += timedelta(minutes=9)
    await service.journey("A", SOHO)
    assert len(tfl.calls) == 1
    await service.journey("B", SOHO)
    await service.journey("A", LatLng(51.6, -0.13))
    now[0] += timedelta(minutes=2)
    await service.journey("A", SOHO)
    assert len(tfl.calls) == 4


async def test_a_failure_is_not_kept() -> None:
    tfl = FakeTfl()
    tfl.fail = True
    service = JourneyService(tfl)
    assert await service.journey("A", SOHO) is None
    tfl.fail = False
    assert await service.journey("A", SOHO) is not None


@pytest.mark.parametrize("options", [[], [{"minutes": 5, "legs": []}]])
async def test_an_answer_without_a_route_is_no_journey(options: list[dict]) -> None:
    tfl = FakeTfl()
    tfl.options = options
    assert await JourneyService(tfl).journey("A", SOHO) is None


async def test_calls_waiting_for_a_slot_give_up_in_time() -> None:
    tfl = FakeTfl()
    tfl.gate = asyncio.Event()
    service = JourneyService(tfl, answer_within_s=0.05)
    found = await asyncio.wait_for(
        asyncio.gather(*(service.journey(f"S{n}", SOHO) for n in range(6))), 1
    )
    assert found == [None] * 6
    assert len(tfl.calls) == 4
