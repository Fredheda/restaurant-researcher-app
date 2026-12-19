# Hygiene ratings: retry failed lookups and match more names: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Spec:** `../specs/2026-12-19-hygiene-lookups.md`

## TL;DR

- A refused or failed hygiene lookup is logged and tried again after 5 minutes, instead of showing "not rated" for 30 days.
- After a 403 or 429 the api sends no hygiene lookup for 5 minutes.
- A failed lookup keeps the last known rating.
- Names match despite accents, one extra lead word or a short first word. "The" or "New" alone no longer matches another business.
- One PR, backend and docs only, after RR-92's code PR. No schema, infra or dependency change.
- Owner actions: local run or merge, a deploy yes, and yes or no to the one-time recheck of stored places.
- Cost: none.

## Cost

The FSA api is free and needs no key. No Google call is added.

## Schematic

Source: `diagrams/2026-12-19-hygiene-lookups.mmd`.

```mermaid
flowchart TB
    subgraph browser [Browser]
        P[Page: search and Refresh]
    end
    subgraph web [Web app]
        X[api proxy]
    end
    subgraph backend [Backend]
        S[SearchService: keeps the last rating, retries after 5 min, pauses after a refusal]
        F[FSA client: raises on failure, new name rules]
    end
    subgraph data [Data]
        D[(rr.places)]
    end
    subgraph external [External]
        A[FSA ratings api]
    end
    P --> X
    X --> S
    S --> D
    S --> F
    F --> A
    F -->|FhrsError| S
    classDef new fill:#c8f0c8,stroke:#2e7d32
    classDef changed fill:#ffe8b3,stroke:#8a6d00
    classDef same fill:#eeeeee,stroke:#888888
    class S,F changed
    class P,X,D,A same
    linkStyle 0,1,2,3,4 stroke:#888888
    linkStyle 5 stroke:#2e7d32
    subgraph legend [Legend]
        L1[new]:::new
        L2[changed]:::changed
        L3[unchanged]:::same
    end
```

## Global Constraints

- Never log a place name, address or postcode.
- A search still answers when every hygiene lookup fails.
- A reused search makes no Google call and keeps each place's `fetched_at`.
- Tests and checks never call the FSA.
- No new dependency.

## Review Focus

- A wrong rating is worse than none: the name rules must not accept a different business.
- A failed lookup must never be stored as a completed check.

The code below passed all 258 backend tests, ruff and pyright in a scratch copy of `main` with RR-92's code.

---

### Task 1: The FSA client reports failures and matches more names

**Files:**
- Modify: `backend/app/places/fhrs.py`
- Test: `backend/tests/places/test_fhrs.py`

- [ ] **Step 1: Write the failing tests**

In `backend/tests/places/test_fhrs.py` the import becomes:

```python
from app.places.fhrs import FhrsError, HttpFhrsClient
```

Replace `test_http_error_returns_none` (with its `parametrize`) and `test_network_error_returns_none` with:

```python
@pytest.mark.parametrize(
    ("google", "fsa"),
    [
        ("Ñañito's", "Nanito's"),
        ("Chatica", "La chatica"),
        ("The Chatica", "Chatica"),
        ("Kumasi Market", "New kumasi market"),
        ("B Bagel Soho", "B Bagel Bakery Bar"),
    ],
)
async def test_accents_lead_words_and_short_first_words_match(
    google: str, fsa: str
) -> None:
    client = _client([_est("Other Place", rating="1"), _est(fsa, rating="4")])
    assert await client.rating_for(google, "W1D 4SQ") == 4


@pytest.mark.parametrize(
    ("google", "fsa"),
    [
        ("The Blue Door", "The Red Lion"),
        ("New Loon Fung", "New Kumasi Market"),
        ("The Market", "New Market"),
        ("Market", "Kumasi Market"),
        ("B Bagel Soho", "B Burger Soho"),
        ("La Bodega", "La Chatica"),
    ],
)
async def test_another_business_at_the_postcode_does_not_match(
    google: str, fsa: str
) -> None:
    assert await _client([_est(fsa)]).rating_for(google, "W1D 4SQ") is None


@pytest.mark.parametrize(
    ("answer", "message", "refused"),
    [
        (httpx.Response(403), "FSA returned HTTP 403", True),
        (httpx.Response(429), "FSA returned HTTP 429", True),
        (httpx.Response(500), "FSA returned HTTP 500", False),
        (httpx.Response(200, text="not json"), "FSA returned a bad body", False),
        (httpx.ConnectTimeout("detail"), "FSA failed: ConnectTimeout", False),
    ],
)
async def test_a_failed_lookup_raises(
    answer: httpx.Response | httpx.ConnectTimeout, message: str, refused: bool
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if isinstance(answer, httpx.ConnectTimeout):
            raise answer
        return answer

    client = HttpFhrsClient(httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    with pytest.raises(FhrsError) as caught:
        await client.rating_for("Koya", "W1D 4SQ")
    assert str(caught.value) == message
    assert caught.value.refused is refused
```

So that the tests can be collected, add the error class to `backend/app/places/fhrs.py` before `class FhrsClient(Protocol):`:

```python
class FhrsError(Exception):
    """No answer from the FSA. The message is safe to log; `refused` means
    the FSA is limiting this client."""

    def __init__(self, message: str, refused: bool = False) -> None:
        super().__init__(message)
        self.refused = refused
```

- [ ] **Step 2: Run them**

Run: `cd backend && poetry run pytest -q tests/places/test_fhrs.py`
Expected: 12 failed: the five matching names, "The Blue Door" and "New Loon Fung", and the five cases of `test_a_failed_lookup_raises`. The other four "another business" names pass already; they guard the new rules.

- [ ] **Step 3: Implement**

In `backend/app/places/fhrs.py` the end of the module docstring becomes:

```python
exact, then one name a prefix of the other, then the FSA name starting with
Google's first telling word, then equal apart from one lead word ("La").
An ambiguous tier gives no rating rather than a wrong one. A lookup that gets
no answer raises FhrsError, so it is never mistaken for "not rated".
"""

import re
import unicodedata
```

After `MIN_PREFIX = 3`:

```python
LEAD_WORDS = frozenset("the new la le les el los las il lo".split())
```

`_words` becomes, with two new functions after it:

```python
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
```

`_tier` becomes:

```python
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
```

`HttpFhrsClient.rating_for` becomes:

```python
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
```

- [ ] **Step 4: Run them again**

Run: `cd backend && poetry run pytest -q tests/places/test_fhrs.py`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add backend
git commit -m "RR-94: report failed FSA lookups and match more names"
```

### Task 2: The service retries, pauses and keeps the last rating

**Files:**
- Modify: `backend/app/places/service.py`, `docs/development.md`
- Test: `backend/tests/fakes.py`, `backend/tests/places/test_service.py`

- [ ] **Step 1: Write the failing tests**

`backend/tests/fakes.py`: add `from app.places.fhrs import FhrsError` before the `app.places.google` import. `FakeFhrs` becomes:

```python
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
```

`backend/tests/places/test_service.py`: add `from app.places.fhrs import FhrsError` before the `app.places.models` import. Replace `test_hygiene_failure_leaves_the_badge_absent` and `test_failed_hygiene_lookup_is_retried_on_the_next_search` with:

```python
async def test_a_failed_hygiene_lookup_is_logged_and_retried_after_five_minutes(
    caplog: pytest.LogCaptureFixture,
) -> None:
    fhrs = FakeFhrs(error=FhrsError("FSA returned HTTP 500"))
    service, places, _, cache, clock = make(fhrs=fhrs)
    [card] = (await service.search("ramen", None, "alice")).places
    await service.drain()
    assert "hygieneRating" not in card
    assert "hygiene lookup failed: FSA returned HTTP 500" in caplog.messages
    fhrs.error = None
    clock.now = T0 + timedelta(minutes=4)
    await service.search("ramen", None, "alice")
    assert len(fhrs.calls) == 1
    clock.now = T0 + timedelta(minutes=5)
    [card] = (await service.search("ramen", None, "alice")).places
    await service.drain()
    assert card["hygieneRating"] == 5
    assert len(places.search_calls) == 1
    assert cache.places["p1"].hygiene_checked_at == clock.now
    assert cache.places["p1"].fetched_at == T0


@pytest.mark.parametrize(("refused", "calls"), [(True, 1), (False, 2)])
async def test_only_a_refusal_pauses_lookups_for_other_places(
    refused: bool, calls: int
) -> None:
    fhrs = FakeFhrs(error=FhrsError("FSA failed", refused=refused))
    service, places, *_ = make(fhrs=fhrs)
    await service.search("ramen", None, "alice")
    places.places = [gplace("p2")]
    await service.search("pizza", None, "alice")
    assert len(fhrs.calls) == calls


async def test_a_failed_recheck_keeps_the_last_known_rating() -> None:
    cache = InMemoryPlaceCache()
    aged = T0 - timedelta(days=31)
    cache.places = {"p1": CachedPlace(gplace("p1"), 4, aged, aged)}
    fhrs = FakeFhrs(error=FhrsError("FSA returned HTTP 500"))
    service, *_ = make(fhrs=fhrs, cache=cache)
    [card] = (await service.search("ramen", None, "alice")).places
    await service.drain()
    assert card["hygieneRating"] == 4
    assert cache.places["p1"].hygiene_checked_at == aged
```

- [ ] **Step 2: Run them**

Run: `cd backend && poetry run pytest -q tests/places/test_service.py`
Expected: 3 failed: the first and third test above, and the `True-1` case of the second.

- [ ] **Step 3: Implement**

`backend/app/places/service.py`:

In the module docstring, step 1 ends:

```python
   24 hours, whose place rows are all under 30 days old, is reused: no
   Google call. A hygiene lookup that failed is tried again.
```

The import becomes `from app.places.fhrs import FhrsClient, FhrsError`.

Before `PHOTO_TTL`:

```python
HYGIENE_RETRY = timedelta(minutes=5)
```

In `SearchService.__init__`, after `self._photos`:

```python
        self._hygiene_retry: dict[str, datetime] = {}
        self._hygiene_paused_until: datetime | None = None
```

In `search`:

```python
        if cached is None:
            cached = rank(await self._from_google(query, origin, now))
        else:
            cached = await self._recheck_hygiene(cached, now)
```

`_with_hygiene` becomes these three methods:

```python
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
```

`docs/development.md`, section "Backend", after the paragraph that ends "Both serve `/health`.", add:

```markdown
A hygiene rating is kept for 30 days. A lookup the FSA refuses or that fails is logged as `hygiene lookup failed: <reason>`, never stored as "not rated", and tried again after 5 minutes by the next search that returns the place or by Refresh; after a 403 or 429 no lookup is sent for 5 minutes. The name rules are in `backend/app/places/fhrs.py`.
```

- [ ] **Step 4: Run all backend checks**

Run: `cd backend && poetry run pytest -q && poetry run ruff check . && poetry run ruff format --check . && poetry run pyright`
Expected: 258 passed, then no findings.

- [ ] **Step 5: Commit**

```bash
git add backend docs/development.md
git commit -m "RR-94: retry failed hygiene lookups and keep the last rating"
```

### Task 3: Finish

- [ ] **Step 1:** Run `auditing-branch-changes`, then `./scripts/ci-local.sh`.
- [ ] **Step 2:** Open a draft PR. Its description has the line `Comments: backend/app/places/fhrs.py: what a refusal means and why some words do not match alone`.
- [ ] **Step 3:** Set the spec to `Status: done (PR #<n>)`, tick this plan, commit.

## Owner gates

- Local run: search for "Kumasi Market Peckham". Its card shows hygiene rating 2, the FSA's value on 2026-12-19, and not "not rated".
- A refusal is proven by the tests only; provoking one would block the address for a while.

## After the deploy: one-time recheck

Only on the owner's yes for this statement, run by the coordinator with the owner's login. First count, then change:

```sql
SELECT COUNT(*) FROM rr.places
WHERE hygiene_checked_at IS NOT NULL
  AND (hygiene_rating IS NULL
       OR LEFT(name, CHARINDEX(' ', name + ' ') - 1)
          IN ('The', 'New', 'La', 'Le', 'Les', 'El', 'Los', 'Las', 'Il', 'Lo'));

UPDATE rr.places SET hygiene_checked_at = NULL
WHERE hygiene_checked_at IS NOT NULL
  AND (hygiene_rating IS NULL
       OR LEFT(name, CHARINDEX(' ', name + ' ') - 1)
          IN ('The', 'New', 'La', 'Le', 'Les', 'El', 'Los', 'Las', 'Il', 'Lo'));
```

Expected: the second statement changes as many rows as the first counts. Each badge returns with the next search or Refresh that covers the place.
