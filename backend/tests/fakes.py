"""Counting fakes for the Places and hygiene clients, shared by the tests."""

import asyncio
from dataclasses import replace

from app.journeys.tfl import TflError
from app.places.fhrs import FhrsError
from app.places.google import PlacesError
from app.places.models import GooglePlace, LatLng


def gplace(
    pid: str,
    rating: float | None = 4.5,
    reviews: int | None = 100,
    photo: str | None = None,
    open_now: bool | None = True,
    postcode: str | None = "W1D 4SQ",
) -> GooglePlace:
    return GooglePlace(
        id=pid,
        name=f"Place {pid}",
        address=f"1 Street, London {postcode or ''}".strip(),
        postcode=postcode,
        neighbourhood="Soho",
        lat=51.5,
        lng=-0.13,
        rating=rating,
        review_count=reviews,
        price_tier="££",
        open_now=open_now,
        photo_ref=photo,
        type_label="Ramen restaurant",
        types=("ramen_restaurant", "restaurant"),
        photo_author="Ann" if photo else None,
    )


class FakePlaces:
    def __init__(self, places: list[GooglePlace] | None = None) -> None:
        self.places = places if places is not None else [gplace("p1")]
        self.search_calls: list[tuple[str, LatLng | None]] = []
        self.photo_calls: list[str] = []
        self.fail = False
        self.photo_fail = False
        self.delay = 0.0
        self.details: GooglePlace | None = None
        self.details_calls: list[str] = []

    async def search_text(self, query: str, origin: LatLng | None):
        self.search_calls.append((query, origin))
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.fail:
            raise PlacesError("text search returned HTTP 500")
        return [replace(p) for p in self.places]

    async def place_details(self, place_id: str) -> GooglePlace:
        self.details_calls.append(place_id)
        if self.fail or self.details is None:
            raise PlacesError("place details returned HTTP 500")
        return replace(self.details)

    async def photo_url(self, photo_ref: str, max_width: int = 800) -> str | None:
        self.photo_calls.append(photo_ref)
        if self.photo_fail:
            raise PlacesError("photo returned HTTP 429")
        return f"https://photos.example/{photo_ref.rsplit('/', 1)[-1]}"


class FakeFhrs:
    def __init__(self, rating: int | None = 5, error: FhrsError | None = None) -> None:
        self.rating = rating
        self.error = error
        self.calls: list[str] = []

    async def rating_for(self, name: str, postcode: str | None) -> int | None:
        self.calls.append(name)
        if self.error:
            raise self.error
        return self.rating


def leg(mode: str, to: str, minutes: int, line: str | None = None) -> dict:
    found = {"mode": mode, "from": "Somewhere", "to": to, "minutes": minutes}
    return found if line is None else {**found, "line": line}


class FakeTfl:
    def __init__(self) -> None:
        self.options: list[dict] = [
            {"minutes": 9, "legs": [leg("tube", "Bank Underground Station", 9)]}
        ]
        self.calls: list[tuple[str, str]] = []
        self.fail = False
        self.gate: asyncio.Event | None = None

    async def journeys(self, origin: str, destination: str) -> list[dict]:
        self.calls.append((origin, destination))
        if self.gate is not None:
            await self.gate.wait()
        if self.fail:
            raise TflError("plan_journey failed: ConnectError")
        return self.options
