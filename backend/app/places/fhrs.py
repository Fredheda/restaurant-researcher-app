"""UK Food Standards Agency hygiene ratings (FHRS), free and keyless.

The lookup asks for every establishment at the place's postcode, then picks
the one whose name matches Google's. Google and the FSA spell names
differently ("Koya Soho" vs "KOYA" or "Koya-Ko"), so the match runs in tiers:
exact, then one name a prefix of the other, then the FSA name starting with
Google's first telling word, then equal apart from one lead word ("La").
An ambiguous tier gives no rating rather than a wrong one. A lookup that gets
no answer raises FhrsError, so it is never mistaken for "not rated".
"""

import re
import unicodedata
from typing import Any, Protocol

import httpx

ESTABLISHMENTS_URL = "https://api.ratings.food.gov.uk/Establishments"
PAGE_SIZE = 100
MIN_PREFIX = 3
LEAD_WORDS = frozenset("the new la le les el los las il lo".split())


class FhrsError(Exception):
    """No answer from the FSA. The message is safe to log; `refused` means
    the FSA is limiting this client."""

    def __init__(self, message: str, refused: bool = False) -> None:
        super().__init__(message)
        self.refused = refused


class FhrsClient(Protocol):
    async def rating_for(self, name: str, postcode: str | None) -> int | None: ...


def _words(name: str) -> list[str]:
    decomposed = unicodedata.normalize("NFKD", name.lower())
    plain = "".join(c for c in decomposed if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", plain).split()


def _head(words: list[str]) -> str:
    """The start of the name up to its first telling word: "koya", "theivy",
    "bbagel". A lead word or a single letter alone would match strangers."""
    head = ""
    for word in words:
        head += word
        if word not in LEAD_WORDS and len(head) >= MIN_PREFIX:
            return head
    return ""


def _without_lead(words: list[str]) -> str:
    return "".join(words[1:] if words[0] in LEAD_WORDS else words)


def _postcode(value: str) -> str:
    return re.sub(r"\s+", "", value).upper()


def _tier(google: list[str], fsa: list[str]) -> int | None:
    """1 exact, 2 prefix either way, 3 FSA name starts with Google's head,
    4 equal once one of the two loses its lead word."""
    gs, fs = "".join(google), "".join(fsa)
    if not gs or not fs:
        return None
    if gs == fs:
        return 1
    if min(len(gs), len(fs)) >= MIN_PREFIX and (gs.startswith(fs) or fs.startswith(gs)):
        return 2
    head = _head(google)
    if head and fs.startswith(head):
        return 3
    if _without_lead(google) == fs or gs == _without_lead(fsa):
        return 4
    return None


def _rating(value: Any) -> int | None:
    if isinstance(value, str) and value.isdigit() and 0 <= int(value) <= 5:
        return int(value)
    return None


def pick_rating(name: str, postcode: str, establishments: list[dict]) -> int | None:
    google = _words(name)
    wanted = _postcode(postcode)
    best: dict[int, set[int | None]] = {}
    for est in establishments:
        if _postcode(str(est.get("PostCode") or "")) != wanted:
            continue
        tier = _tier(google, _words(str(est.get("BusinessName") or "")))
        if tier is not None:
            best.setdefault(tier, set()).add(_rating(est.get("RatingValue")))
    if not best:
        return None
    ratings = best[min(best)]
    return ratings.pop() if len(ratings) == 1 else None


class HttpFhrsClient:
    def __init__(self, client: httpx.AsyncClient) -> None:
        self._client = client

    async def rating_for(self, name: str, postcode: str | None) -> int | None:
        if not postcode:
            return None
        try:
            response = await self._client.get(
                ESTABLISHMENTS_URL,
                params={"address": postcode, "pageSize": PAGE_SIZE},
                headers={"x-api-version": "2", "accept": "application/json"},
            )
        except httpx.HTTPError as error:
            raise FhrsError(f"FSA failed: {type(error).__name__}") from None
        status = response.status_code
        if status != 200:
            raise FhrsError(f"FSA returned HTTP {status}", refused=status in (403, 429))
        try:
            establishments = response.json().get("establishments") or []
        except (ValueError, AttributeError):
            raise FhrsError("FSA returned a bad body") from None
        return pick_rating(name, postcode, establishments)
