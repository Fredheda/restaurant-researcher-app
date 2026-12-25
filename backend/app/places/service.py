"""The search behind the header bar and the agent's `search_places` tool.

Order of work for `search`:
1. A result list for the same normalised query and origin from the last
   24 hours, whose place rows are all under 30 days old, is reused: no
   Google call. A hygiene lookup that failed is tried again.
2. Otherwise Google Text Search runs, a second time inside the area when
   only areas come back; hygiene ratings are looked up only for
   places with no fresh row.
3. Cards are ranked (Google rating, then review count; places with fewer
   than 10 reviews dropped unless fewer than 5 would remain).
4. A new search row owned by the caller is saved in the background, so the
   database never delays the answer. The agent passes `wait_for_save=True`,
   because the frontend then reads that search from the other app.

Cards are the JSON shape of the frontend `PlaceResult` card fields.
"""

import asyncio
import logging
import re
import uuid
from collections import OrderedDict
from collections.abc import Callable, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Any

from app.places.fhrs import FhrsClient, FhrsError
from app.places.google import GooglePlacesClient, PlacesError
from app.places.models import GooglePlace, LatLng
from app.store.cache import CachedPlace, PlaceCache, StoredSearch, utcnow

logger = logging.getLogger(__name__)

SEARCH_MAX_AGE = timedelta(hours=24)
PLACE_MAX_AGE = timedelta(days=30)
OPEN_STATUS_MAX_AGE = timedelta(hours=1)
HYGIENE_RETRY = timedelta(minutes=5)
PHOTO_TTL = timedelta(hours=1)
PHOTO_RETRY = timedelta(minutes=5)
MIN_REVIEWS = 10
MIN_RESULTS = 5
LOOKUP_TIMEOUT_S = 1.0
# Only for a caller that waits for the save (the agent). A background save has
# no limit: the connect retry bounds it, and cancelling the wait would not stop
# its thread, only report a save that still lands as failed.
SAVE_TIMEOUT_S = 20.0
RECENT_SEARCHES = 200
# Column sizes of rr.searches; a longer value would abort the save.
MAX_QUERY = 300
MAX_ORIGIN = 200

_LAT_LNG = re.compile(r"^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$")


class SearchError(Exception):
    """The search could not be answered. The message is safe to show."""


@dataclass(frozen=True)
class Search:
    id: str
    query: str
    places: list[dict[str, Any]]
    # With wait_for_save: whether the search row reached the store. None
    # when the save runs in the background.
    saved: bool | None = None

    def to_json(self) -> dict[str, Any]:
        return {"id": self.id, "query": self.query, "places": self.places}


@dataclass(frozen=True)
class _Photo:
    url: str | None
    failed: bool
    until: datetime


def _normalise(text: str | None) -> str:
    return " ".join((text or "").lower().split())


def search_key(query: str, origin: str | None) -> str:
    return f"{_normalise(query)}|{_normalise(origin)}"


def parse_origin(origin: str | None) -> LatLng | None:
    """A "lat,lng" origin biases the search; any other text is ignored."""
    match = _LAT_LNG.match(origin or "")
    if not match:
        return None
    lat, lng = float(match.group(1)), float(match.group(2))
    if -90 <= lat <= 90 and -180 <= lng <= 180:
        return LatLng(lat, lng)
    return None


def rank(places: Sequence[CachedPlace]) -> list[CachedPlace]:
    enough = [c for c in places if (c.place.review_count or 0) >= MIN_REVIEWS]
    kept = enough if len(enough) >= MIN_RESULTS else list(places)
    return sorted(
        kept,
        key=lambda c: (
            c.place.rating is None,
            -(c.place.rating or 0.0),
            -(c.place.review_count or 0),
        ),
    )


def _only_areas(places: Sequence[GooglePlace]) -> bool:
    return bool(places) and all("political" in p.types for p in places)


class SearchService:
    def __init__(
        self,
        places: GooglePlacesClient,
        fhrs: FhrsClient,
        cache: PlaceCache,
        clock: Callable[[], datetime] = utcnow,
        new_id: Callable[[], str] = lambda: uuid.uuid4().hex,
    ) -> None:
        self._places = places
        self._fhrs = fhrs
        self._cache = cache
        self._clock = clock
        self._new_id = new_id
        self._photos: dict[str, _Photo] = {}
        self._hygiene_retry: dict[str, datetime] = {}
        self._hygiene_paused_until: datetime | None = None
        # Recent searches of this process, so a search can be read back
        # before its background save has reached the database.
        self._recent: OrderedDict[str, tuple[StoredSearch, list[CachedPlace]]] = (
            OrderedDict()
        )
        self._pending: set[asyncio.Task[bool]] = set()

    async def search(
        self,
        query: str,
        origin: str | None,
        user_id: str,
        wait_for_save: bool = False,
    ) -> Search:
        now = self._clock()
        query = query[:MAX_QUERY]
        origin = origin[:MAX_ORIGIN] if origin else None
        key = search_key(query, origin)
        cached = await self._from_stored_search(key, now)
        if cached is None:
            cached = rank(await self._from_google(query, origin, now))
        else:
            cached = await self._recheck_hygiene(cached, now)
        stored = StoredSearch(
            id=self._new_id(),
            user_id=user_id,
            query=query,
            origin=origin,
            key=key,
            created_at=now,
            place_ids=tuple(c.place.id for c in cached),
        )
        self._remember(stored, cached)
        saved: bool | None = None
        if wait_for_save:
            saved = await self._save(stored, cached, SAVE_TIMEOUT_S)
        else:
            task = asyncio.create_task(self._save(stored, cached, None))
            self._pending.add(task)
            task.add_done_callback(self._pending.discard)
        return Search(stored.id, query, await self._cards(cached, now), saved)

    async def get(self, search_id: str, user_id: str) -> Search | None:
        now = self._clock()
        recent = self._recent.get(search_id)
        if recent is not None:
            stored, cached = recent
            if stored.user_id != user_id:
                return None
        else:
            found = await self._cache.get_search_by_id(search_id, user_id)
            if found is None:
                return None
            stored = found
            rows = await self._cache.get_places(stored.place_ids)
            cached = [rows[pid] for pid in stored.place_ids if pid in rows]
        return Search(stored.id, stored.query, await self._cards(cached, now))

    @property
    def cache(self) -> PlaceCache:
        return self._cache

    async def place(self, place_id: str) -> dict[str, Any] | None:
        """One card by place id; None when unknown."""
        row = await self._row(place_id)
        return None if row is None else (await self.cards([row]))[0]

    async def location(self, place_id: str) -> LatLng | None:
        row = await self._row(place_id)
        if row is None or row.place.lat is None or row.place.lng is None:
            return None
        return LatLng(row.place.lat, row.place.lng)

    async def _row(self, place_id: str) -> CachedPlace | None:
        """From this process's recent searches or the shared place cache.
        Place rows are not personal."""
        for _, cached in reversed(self._recent.values()):
            for c in cached:
                if c.place.id == place_id:
                    return c
        return (await self._cache.get_places([place_id])).get(place_id)

    async def cards(self, cached: Sequence[CachedPlace]) -> list[dict[str, Any]]:
        return await self._cards(cached, self._clock())

    async def refresh(self, row: CachedPlace) -> CachedPlace:
        """One Place Details call for a place, stored over its row."""
        try:
            found = await self._places.place_details(row.place.id)
        except PlacesError as error:
            logger.warning("place details failed: %s", error)
            raise SearchError("refresh unavailable") from None
        # Google may answer with a newer id; bookmarks and visits point at the old one.
        cached = await self._with_hygiene(
            replace(found, id=row.place.id), row, self._clock()
        )
        await asyncio.wait_for(self._cache.save_place(cached), SAVE_TIMEOUT_S)
        return cached

    async def drain(self) -> None:
        """Wait for background saves (tests, shutdown, and a bookmark or
        visit save, which needs the place row of a search that has just
        answered)."""
        while self._pending:
            await asyncio.gather(*list(self._pending), return_exceptions=True)

    async def _from_stored_search(
        self, key: str, now: datetime
    ) -> list[CachedPlace] | None:
        stored = await self._cache.get_search(key, SEARCH_MAX_AGE, now)
        if stored is None:
            return None
        rows = await self._cache.get_places(stored.place_ids)
        if any(
            pid not in rows or now - rows[pid].fetched_at > PLACE_MAX_AGE
            for pid in stored.place_ids
        ):
            return None
        cached = [rows[pid] for pid in stored.place_ids]
        return None if _only_areas([c.place for c in cached]) else cached

    async def _from_google(
        self, query: str, origin: str | None, now: datetime
    ) -> list[CachedPlace]:
        at = parse_origin(origin)
        try:
            found = await self._places.search_text(query, at)
            if _only_areas(found):
                found = await self._places.search_text(
                    f"restaurants and bars in {query}", at
                )
        except PlacesError as error:
            logger.warning("places search failed: %s", error)
            raise SearchError("search unavailable") from None
        rows = await self._cache.get_places([p.id for p in found])
        return list(
            await asyncio.gather(
                *(self._with_hygiene(p, rows.get(p.id), now) for p in found)
            )
        )

    async def _with_hygiene(
        self, place: GooglePlace, row: CachedPlace | None, now: datetime
    ) -> CachedPlace:
        rating, checked = await self._hygiene(place, row, now)
        return CachedPlace(place, rating, now, checked)

    async def _recheck_hygiene(
        self, cached: list[CachedPlace], now: datetime
    ) -> list[CachedPlace]:
        found = await asyncio.gather(*(self._hygiene(c.place, c, now) for c in cached))
        return [
            replace(c, hygiene_rating=rating, hygiene_checked_at=checked)
            for c, (rating, checked) in zip(cached, found)
        ]

    async def _hygiene(
        self, place: GooglePlace, row: CachedPlace | None, now: datetime
    ) -> tuple[int | None, datetime | None]:
        """The rating and when it was checked. A check holds for 30 days; a
        failed lookup keeps what the row had, and without a check time the
        card hides the badge."""
        rating = row.hygiene_rating if row is not None else None
        checked = row.hygiene_checked_at if row is not None else None
        if checked is not None and now - checked <= PLACE_MAX_AGE:
            return rating, checked
        paused = self._hygiene_paused_until
        retry = self._hygiene_retry.get(place.id)
        if (paused and now < paused) or (retry and now < retry):
            return rating, checked
        try:
            found = await asyncio.wait_for(
                self._fhrs.rating_for(place.name, place.postcode), LOOKUP_TIMEOUT_S
            )
        except Exception as error:  # noqa: BLE001 - hygiene is decoration
            reason = error if isinstance(error, FhrsError) else type(error).__name__
            logger.warning("hygiene lookup failed: %s", reason)
            self._hygiene_retry[place.id] = now + HYGIENE_RETRY
            if isinstance(error, FhrsError) and error.refused:
                self._hygiene_paused_until = now + HYGIENE_RETRY
            return rating, checked
        return found, now

    async def _save(
        self, stored: StoredSearch, cached: list[CachedPlace], limit: float | None
    ) -> bool:
        try:
            await asyncio.wait_for(self._cache.save(stored, cached), limit)
        except TimeoutError:
            if limit is None:
                logger.warning("cache save failed: TimeoutError")
            else:
                logger.warning(
                    "cache save not finished after %.0f s; it may still land", limit
                )
            return False
        except Exception as error:  # noqa: BLE001 - the answer is already out
            logger.warning("cache save failed: %s", type(error).__name__)
            return False
        return True

    def _remember(self, stored: StoredSearch, cached: list[CachedPlace]) -> None:
        self._recent[stored.id] = (stored, cached)
        while len(self._recent) > RECENT_SEARCHES:
            self._recent.popitem(last=False)

    async def _photo(self, ref: str | None, now: datetime) -> _Photo:
        if not ref:
            return _Photo(None, failed=False, until=now)
        hit = self._photos.get(ref)
        if hit is not None and now < hit.until:
            return hit
        try:
            url = await asyncio.wait_for(self._places.photo_url(ref), LOOKUP_TIMEOUT_S)
            photo = _Photo(url, failed=False, until=now + PHOTO_TTL)
        except Exception as error:  # noqa: BLE001 - a card renders without a photo
            reason = error if isinstance(error, PlacesError) else type(error).__name__
            logger.warning("photo lookup failed: %s", reason)
            photo = _Photo(None, failed=True, until=now + PHOTO_RETRY)
        self._photos[ref] = photo
        return photo

    async def _cards(
        self, cached: Sequence[CachedPlace], now: datetime
    ) -> list[dict[str, Any]]:
        photos = await asyncio.gather(
            *(
                self._photo(
                    c.place.photo_ref if c.place.photo_author is not None else None,
                    now,
                )
                for c in cached
            )
        )
        return [_card(c, photo, now) for c, photo in zip(cached, photos)]


def _open_status(cached: CachedPlace, now: datetime) -> str:
    open_now = cached.place.open_now
    if open_now is None or now - cached.fetched_at > OPEN_STATUS_MAX_AGE:
        return ""
    return "Open now" if open_now else "Closed now"


def _card(cached: CachedPlace, photo: _Photo, now: datetime) -> dict[str, Any]:
    p = cached.place
    card: dict[str, Any] = {
        "id": p.id,
        "source": "google",
        "name": p.name,
        "type": p.type_label or "Restaurant",
        "neighbourhood": p.neighbourhood or "",
        "priceTier": p.price_tier,
        "updatedAt": cached.fetched_at.isoformat(),
        "overview": {
            "rating": p.rating,
            "reviewCount": p.review_count,
            "address": p.address,
            "openStatus": _open_status(cached, now),
            "reviewQuotes": [],
        },
    }
    if photo.url:
        card["photo"] = photo.url
        card["photoCredit"] = {
            "author": p.photo_author,
            "authorUrl": p.photo_author_url,
            "mapsUrl": p.photo_maps_url,
        }
    elif photo.failed:
        card["photoUnavailable"] = True
    if cached.hygiene_checked_at is not None:
        card["hygieneRating"] = cached.hygiene_rating
    return card
