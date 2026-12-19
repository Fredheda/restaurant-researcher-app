# Refresh keeps the photo when its lookup fails: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Spec:** `../specs/2026-12-19-photo-kept-on-refresh.md`

## TL;DR

- Refresh on a saved place no longer removes its photo when Google refuses the photo request.
- A refusal appears in the api log with its HTTP status.
- A failed photo is tried again after 5 minutes, not after an hour.
- One PR: backend, page and one docs sentence. No schema, infra or dependency change.
- Owner actions: local run or merge, then a deploy yes.
- Cost: none new; see below.

## Cost

No new kind of call. A photo that failed can be asked for again after 5 minutes instead of an hour, but the project's limit of 50 photo requests a day still caps the total, and that limit does not change.

## Schematic

Source: `diagrams/2026-12-19-photo-kept-on-refresh.mmd`.

```mermaid
flowchart TB
    subgraph browser [Browser]
        P[Page: refreshSaved keeps the photo on photoUnavailable]
    end
    subgraph web [Web app]
        X[api proxy]
    end
    subgraph backend [Backend]
        R[POST /api/bookmarks/refresh]
        S[SearchService: photo result, 1 h or 5 min]
        G[Places client: photo_url raises on failure]
    end
    subgraph external [External]
        M[Google photo media]
    end
    P --> X
    X --> R
    R --> S
    S --> G
    G --> M
    S -->|photoUnavailable| P
    classDef new fill:#c8f0c8,stroke:#2e7d32
    classDef changed fill:#ffe8b3,stroke:#8a6d00
    classDef same fill:#eeeeee,stroke:#888888
    class P,S,G changed
    class X,R,M same
    linkStyle 0,1,2,3,4 stroke:#888888
    linkStyle 5 stroke:#2e7d32
    subgraph legend [Legend]
        L1[new]:::new
        L2[changed]:::changed
        L3[unchanged]:::same
    end
```

## Global Constraints

- The card field is exactly `photoUnavailable`, and it is either `true` or absent.
- Never log the key, the request URL or Google's answer. `PlacesError` messages are safe to log.
- A card still renders when its photo lookup fails.
- No new dependency.

## Review Focus

- "No photo" and "lookup failed" must not be mixed up in either direction.
- A failed lookup must not cause a Google request on every view.

The code below passed all backend and frontend unit tests, ruff, pyright, `tsc` and eslint in a scratch copy of `caae739`. The browser tests were not run there.

---

### Task 1: The api tells a failed photo lookup from a missing photo

**Files:**
- Modify: `backend/app/places/google.py`, `backend/app/places/service.py`, `docs/development.md`
- Test: `backend/tests/fakes.py`, `backend/tests/places/test_google.py`, `backend/tests/places/test_service.py`

- [ ] **Step 1: Write the failing tests**

`backend/tests/fakes.py`, `FakePlaces.__init__`, after `self.fail = False`:

```python
        self.photo_fail = False
```

`FakePlaces.photo_url` becomes:

```python
    async def photo_url(self, photo_ref: str, max_width: int = 800) -> str | None:
        self.photo_calls.append(photo_ref)
        if self.photo_fail:
            raise PlacesError("photo returned HTTP 429")
        return f"https://photos.example/{photo_ref.rsplit('/', 1)[-1]}"
```

`backend/tests/places/test_google.py`: replace `test_photo_url_returns_none_on_error` and its `parametrize` with:

```python
@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(200, json={}),
        httpx.Response(200, json={"photoUri": "http://insecure.example/p"}),
    ],
)
async def test_photo_url_is_none_without_a_usable_link(
    response: httpx.Response,
) -> None:
    client = _client(lambda r: response)
    assert await client.photo_url("places/x/photos/y") is None


@pytest.mark.parametrize(
    ("answer", "message"),
    [
        (httpx.Response(429, text="quota detail"), "photo returned HTTP 429"),
        (httpx.Response(200, text="not json"), "photo returned a bad body"),
        (httpx.ConnectError("upstream detail"), "photo failed: ConnectError"),
    ],
)
async def test_a_failed_photo_lookup_raises(
    answer: httpx.Response | httpx.ConnectError, message: str
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if isinstance(answer, httpx.ConnectError):
            raise answer
        return answer

    with pytest.raises(PlacesError) as caught:
        await _client(handler).photo_url("places/x/photos/y")
    assert str(caught.value) == message
```

`backend/tests/places/test_service.py`: in `test_minimal_place_renders_with_nulls`, replace `assert "photo" not in card` with:

```python
    assert "photo" not in card and "photoUnavailable" not in card
```

and add after `test_photo_links_are_cached_for_an_hour`:

```python
async def test_a_refused_photo_is_logged_marked_and_retried_after_five_minutes(
    caplog: pytest.LogCaptureFixture,
) -> None:
    places = FakePlaces([gplace("p1", photo="places/p1/photos/a")])
    places.photo_fail = True
    service, _, _, _, clock = make(places)
    [card] = (await service.search("ramen", None, "alice")).places
    assert card["photoUnavailable"] is True and "photo" not in card
    assert "photo lookup failed: photo returned HTTP 429" in caplog.messages
    places.photo_fail = False
    clock.now = T0 + timedelta(minutes=4)
    await service.search("ramen", None, "alice")
    assert len(places.photo_calls) == 1
    clock.now = T0 + timedelta(minutes=5)
    [card] = (await service.search("ramen", None, "alice")).places
    assert card["photo"] == "https://photos.example/a"
    assert "photoUnavailable" not in card
```

- [ ] **Step 2: Run them**

Run: `cd backend && poetry run pytest -q`
Expected: 4 failed (the three cases of `test_a_failed_photo_lookup_raises`, and the service test with `KeyError: 'photoUnavailable'`), 239 passed.

- [ ] **Step 3: Implement**

`backend/app/places/google.py`, `HttpGooglePlacesClient.photo_url` becomes:

```python
    async def photo_url(self, photo_ref: str, max_width: int = 800) -> str | None:
        """A short-lived https link to the photo, or None when it has no
        usable link. Raises PlacesError when the lookup itself fails."""
        if not _PHOTO_REF.match(photo_ref):
            return None
        try:
            response = await self._client.get(
                MEDIA_URL.format(name=photo_ref),
                params={"maxWidthPx": max_width, "skipHttpRedirect": "true"},
                headers={"X-Goog-Api-Key": self._key},
            )
        except httpx.HTTPError as error:
            raise PlacesError(f"photo failed: {type(error).__name__}") from None
        if response.status_code != 200:
            raise PlacesError(f"photo returned HTTP {response.status_code}")
        try:
            uri = response.json().get("photoUri")
        except (ValueError, AttributeError):
            raise PlacesError("photo returned a bad body") from None
        if isinstance(uri, str) and uri.startswith("https://"):
            return uri
        return None
```

`backend/app/places/service.py`:

After `PHOTO_TTL = timedelta(hours=1)`:

```python
PHOTO_RETRY = timedelta(minutes=5)
```

After the `Search` class:

```python
@dataclass(frozen=True)
class _Photo:
    url: str | None
    failed: bool
    until: datetime
```

In `SearchService.__init__`:

```python
        self._photos: dict[str, _Photo] = {}
```

`SearchService._photo` becomes:

```python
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
```

The signature of `_card` becomes:

```python
def _card(cached: CachedPlace, photo: _Photo, now: datetime) -> dict[str, Any]:
```

and its photo block:

```python
    if photo.url:
        card["photo"] = photo.url
        card["photoCredit"] = {
            "author": p.photo_author,
            "authorUrl": p.photo_author_url,
            "mapsUrl": p.photo_maps_url,
        }
    elif photo.failed:
        card["photoUnavailable"] = True
```

`docs/development.md`, after "(`404` unless the user has saved it, `503` when Google or the database fails); each call is billed.", add:

```markdown
 A card whose photo lookup failed carries `"photoUnavailable": true` instead of `photo`, so a refresh keeps the photo already shown; the api logs `photo lookup failed: <reason>` (for a refusal, the HTTP status) and asks Google for that photo again after 5 minutes.
```

- [ ] **Step 4: Run all backend checks**

Run: `cd backend && poetry run pytest -q && poetry run ruff check . && poetry run ruff format --check . && poetry run pyright`
Expected: 243 passed, then no findings.

- [ ] **Step 5: Commit**

```bash
git add backend docs/development.md
git commit -m "RR-92: tell a failed photo lookup from a missing photo"
```

### Task 2: Refresh keeps the photo

**Files:**
- Modify: `frontend/app/types.ts`, `frontend/app/page.tsx`
- Test: `frontend/app/page-bookmarks.test.tsx`

- [ ] **Step 1: Write the failing test**

In `frontend/app/page-bookmarks.test.tsx`, after "refreshes a saved place in the open view and on the list" (which already proves that a place without a photo clears it):

```tsx
  it("keeps the photo and its credit when the photo lookup failed", async () => {
    stubApi((url) =>
      url === "/api/bookmarks/refresh"
        ? Response.json({ place: { ...fresh, photo: undefined, photoUnavailable: true } })
        : Response.json({ places: [older] }),
    );
    render(<Page />);
    const overlay = await openCard("kept-one");
    await userEvent.click(overlay.getByRole("button", { name: "Refresh" }));
    expect(await overlay.findByText("Updated 13 Dec 2026")).toBeInTheDocument();
    const card = screen.getByTestId("card-kept-one");
    expect(within(card).getByText(/Ann Author/)).toBeInTheDocument();
    expect(card.innerHTML).toContain("https://example.com/p.jpg");
  });
```

- [ ] **Step 2: Run it**

Run: `cd frontend && npm test -- app/page-bookmarks.test.tsx`
Expected: 1 failed ("Unable to find an element with the text: /Ann Author/"), 16 passed.

- [ ] **Step 3: Implement**

`frontend/app/types.ts`, after `photoCredit`:

```ts
  /** The photo lookup failed, so a missing `photo` does not mean there is none. */
  photoUnavailable?: true;
```

`frontend/app/page.tsx`, in `refreshSaved`, after `const fresh = await refreshBookmark(place.id);`:

```tsx
      const noPhoto = fresh.photoUnavailable ? {} : { photo: undefined, photoCredit: undefined };
```

and in `swap`:

```tsx
            ? { ...p, ...noPhoto, hygieneRating: undefined, ...fresh }
```

- [ ] **Step 4: Run the frontend checks**

Run: `cd frontend && npm test && npm run lint && npx tsc --noEmit`
Expected: 251 passed, no lint or type errors.

- [ ] **Step 5: Commit**

```bash
git add frontend
git commit -m "RR-92: refresh keeps the photo when its lookup failed"
```

### Task 3: Finish

- [ ] **Step 1:** Set the spec to `Status: done (PR #<n>)`, tick this plan, commit.
- [ ] **Step 2:** Run `auditing-branch-changes`, then `./scripts/ci-local.sh`, which includes the browser tests.
- [ ] **Step 3:** Open a draft PR. Its description has the line `Comments: frontend/app/types.ts: why a missing photo can be ambiguous`.

## Owner gates

- Local run: open a saved place that shows a photo and press Refresh. The "Updated" date becomes today's and the photo stays. This uses one Place Details call and at most one photo request.
- The refusal itself is proven by the tests only. Showing it live would need the day's 50 photo requests used up.
