"""The journey from a start station to a place, as the card shows it.

A route follows live disruption and the next departures, so an answer is kept
for ten minutes, in this process only. It holds nothing personal and is shared
by all users.
"""

import asyncio
import logging
import re
from collections import OrderedDict
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Any

from app.journeys.lines import describe
from app.journeys.tfl import TflClient, TflError
from app.places.models import LatLng
from app.store.cache import utcnow

logger = logging.getLogger(__name__)

# Canary Wharf Underground station.
DEFAULT_START_ID = "940GZZLUCYF"
KEEP = timedelta(minutes=10)
MAX_KEPT = 2000
# One search asks for up to 10 places at once.
MAX_PARALLEL = 4
# With the wait for a free slot; the web proxy gives up after 60 seconds.
ANSWER_WITHIN_S = 40.0

_STATION = re.compile(
    r"\s*\([^)]*\)|\s+(Underground|DLR|Rail|Overground|Elizabeth line)? ?Station\b.*$",
    re.IGNORECASE,
)

Key = tuple[str, str]


def station_name(name: str | None) -> str:
    """ "Canary Wharf Underground Station" becomes "Canary Wharf"."""
    return _STATION.sub("", name or "").strip() or (name or "")


def to_journey(options: list[dict]) -> dict[str, Any]:
    """The shortest option as the frontend's `Journey`."""
    try:
        best = min(options, key=lambda option: option["minutes"])
        legs = []
        for leg in best["legs"]:
            mode, line, colour = describe(leg["mode"], leg.get("line"))
            legs.append(
                {
                    "mode": mode,
                    "line": line,
                    "lineColor": colour,
                    "from": station_name(leg.get("from")),
                    "to": station_name(leg.get("to")),
                    "durationMinutes": int(leg["minutes"]),
                }
            )
        total = int(best["minutes"])
    except (KeyError, TypeError, ValueError):
        raise TflError("plan_journey gave a bad answer") from None
    if not legs:
        raise TflError("plan_journey gave no legs")
    return {"totalMinutes": total, "legs": legs}


class JourneyService:
    def __init__(
        self,
        tfl: TflClient,
        clock: Callable[[], datetime] = utcnow,
        answer_within_s: float = ANSWER_WITHIN_S,
    ) -> None:
        self._tfl = tfl
        self._clock = clock
        self._answer_within_s = answer_within_s
        self._slots = asyncio.Semaphore(MAX_PARALLEL)
        self._kept: OrderedDict[Key, tuple[datetime, dict[str, Any]]] = OrderedDict()
        self._running: dict[Key, asyncio.Task[dict[str, Any] | None]] = {}

    async def journey(self, start_id: str, to: LatLng) -> dict[str, Any] | None:
        """None when TfL gives no route in time."""
        key = (start_id, f"{to.lat:.5f},{to.lng:.5f}")
        kept = self._kept.get(key)
        if kept is not None and self._clock() < kept[0]:
            return kept[1]
        task = self._running.get(key)
        if task is None:
            task = asyncio.create_task(self._ask(key))
            self._running[key] = task
            task.add_done_callback(lambda _: self._running.pop(key, None))
        # Shielded: a browser that goes away does not lose the answer for others.
        return await asyncio.shield(task)

    async def _ask(self, key: Key) -> dict[str, Any] | None:
        try:
            async with asyncio.timeout(self._answer_within_s):
                async with self._slots:
                    found = to_journey(await self._tfl.journeys(*key))
        except (TflError, TimeoutError) as error:
            reason = error if isinstance(error, TflError) else "TimeoutError"
            logger.warning("journey failed: %s", reason)
            return None
        self._kept[key] = (self._clock() + KEEP, found)
        self._kept.move_to_end(key)
        while len(self._kept) > MAX_KEPT:
            self._kept.popitem(last=False)
        return found
