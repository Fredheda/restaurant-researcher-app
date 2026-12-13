# A search save that is not cut short (plan)

- **Ticket:** RR-81
- **Repo:** `restaurant-researcher-app`
- **Tier:** small
- **Spec:** `docs/specs/2026-12-13-save-without-caller-timeout.md`
- **Status:** draft, no code before the owner confirms the direction (item 706)
- **Date:** 2026-12-13
- **Schematic:** `diagrams/2026-12-13-save-without-caller-timeout.mmd`

## TL;DR

- A background search save gets no caller time limit; only the agent's `wait_for_save` keeps 20 s, and its log says the save may still land.
- One PR: 5 files (2 source, 2 test, 1 doc), about 60 changed lines. Tests first: 2 new, 1 removed.
- No new dependency, resource, schema or setting. Cost: none.
- Owner actions: merge, then the Deploy (his yes) and the live check in the spec.

## Architecture schematic

`diagrams/2026-12-13-save-without-caller-timeout.mmd` (amber changed, grey unchanged).

## Facts

1. `asyncio.wait_for(asyncio.to_thread(...), t)` cancels the wait, not the thread.
2. `TimeoutCache` is used only in `app/main.py`; `save_timeout_s` is passed only in `tests/store/test_cache.py`.
3. `SearchService.drain()` waits for the background save tasks; `POST /api/bookmarks` calls it.
4. Verified on a scratch copy of `backend/` (2026-12-13): the two new tests failed first, then 199 passed (198, one removed, two added), `ruff` and `pyright` clean; putting the limit back on the background save fails exactly the first new test.

Run commands from the worktree root unless they say `cd backend`. Branch `rr-81-save-timeout` from `origin/main`.

## Task 1: tests first

- [ ] **Step 1:** `backend/tests/places/test_service.py`: add `import time` after `import asyncio`, and `from app.places import service as service_module` before `from app.places.models import LatLng`. After the `T0 = ...` line add:

```python
class ThreadedSaveCache(InMemoryPlaceCache):
    async def save(self, search, places) -> None:
        def write() -> None:
            time.sleep(0.2)
            for cached in places:
                self.places[cached.place.id] = cached
            self.searches[search.id] = search

        await asyncio.to_thread(write)
```

and before `async def test_ranking_rating_then_review_count_unrated_last` add:

```python
async def test_a_background_save_is_not_cut_short_and_drain_waits_for_the_write(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(service_module, "SAVE_TIMEOUT_S", 0.05)
    cache = ThreadedSaveCache()
    service, _, _, _, _ = make(cache=cache)
    result = await service.search("ramen", None, "alice")
    assert await cache.get_search_by_id(result.id, "alice") is None
    await service.drain()
    assert await cache.get_search_by_id(result.id, "alice") is not None


async def test_wait_for_save_gives_up_at_the_limit_and_the_write_still_lands(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(service_module, "SAVE_TIMEOUT_S", 0.05)
    cache = ThreadedSaveCache()
    service, _, _, _, _ = make(cache=cache)
    result = await service.search("ramen", None, "alice", wait_for_save=True)
    assert result.saved is False
    assert "may still land" in caplog.text
    for _ in range(40):
        if await cache.get_search_by_id(result.id, "alice") is not None:
            break
        await asyncio.sleep(0.05)
    assert await cache.get_search_by_id(result.id, "alice") is not None
```

- [ ] **Step 2:** `backend/tests/store/test_cache.py`: delete `test_save_is_bounded_and_raises_on_timeout` (the limit moves to the service, where the second new test covers it).
- [ ] **Step 3:** `cd backend && poetry run pytest -q tests/places` — expected: `2 failed`, both `AttributeError: ... has no attribute 'SAVE_TIMEOUT_S'`.

## Task 2: the change

- [ ] **Step 1:** `backend/app/places/service.py`, after `LOOKUP_TIMEOUT_S = 1.0`:

```python
# Only for a caller that waits for the save (the agent). A background save has
# no limit: the connect retry bounds it, and cancelling the wait would not stop
# its thread, only report a save that still lands as failed.
SAVE_TIMEOUT_S = 20.0
```

- [ ] **Step 2:** same file, in `search` replace

```python
            saved = await self._save(stored, cached)
        else:
            task = asyncio.create_task(self._save(stored, cached))
```

with

```python
            saved = await self._save(stored, cached, SAVE_TIMEOUT_S)
        else:
            task = asyncio.create_task(self._save(stored, cached, None))
```

- [ ] **Step 3:** same file, replace

```python
    async def _save(self, stored: StoredSearch, cached: list[CachedPlace]) -> bool:
        try:
            await self._cache.save(stored, cached)
        except Exception as error:  # noqa: BLE001 - the answer is already out
```

with

```python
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
```

- [ ] **Step 4:** `backend/app/store/cache.py`, in the `TimeoutCache` docstring replace

```
    - `save_timeout_s` bounds a save; a timeout raises, so the caller knows
      the row is not stored.
```

with

```
    - A save is not bounded here: the caller decides, because cancelling the
      wait does not stop the write.
```

- [ ] **Step 5:** same file: delete the parameter line `save_timeout_s: float = 20.0,` and the line `self._save = save_timeout_s`, and replace `await asyncio.wait_for(self._inner.save(search, places), self._save)` with `await self._inner.save(search, places)`.
- [ ] **Step 6:** `cd backend && poetry run pytest -q && poetry run ruff check . && poetry run ruff format --check . && poetry run pyright` — expected: `199 passed`, `All checks passed!`, `45 files already formatted`, `0 errors`.

## Task 3: docs

- [ ] **Step 1:** `docs/development.md`, in the "Saved places" paragraph replace

`in the worst case a save therefore takes about 40 seconds (up to 20 for the search's own save, then up to 20 for the store).`

with

`while the database resumes after a pause, a save therefore waits for it (the connect retry, about 36 seconds of waits plus each attempt's login time), then up to 20 seconds for the store; the web app gives up after 60 seconds and rolls the button back, and the write still lands.`

- [ ] **Step 2:** `grep -rn "save_timeout_s" backend docs/development.md AGENTS.md` — expected: no output.

## Task 4: gates

- [ ] Set this plan's and the spec's `Status` to `done (PR #n)`.
- [ ] Branch audit (`auditing-branch-changes`), `./scripts/ci-local.sh`, draft PR with `Comments: backend/app/places/service.py: why only the waiting caller has a save limit` and `Comments: backend/app/store/cache.py: docstring says where the limit went`, ready after the draft CI, hand over.
- [ ] Owner gate (after the Deploy): the spec's "Live check".
