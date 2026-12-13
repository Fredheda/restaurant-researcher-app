# A search save that is not cut short while the database resumes

- **Ticket:** RR-81
- **Repo:** `restaurant-researcher-app`
- **Tier:** small (coordinator review; the owner decides the direction, item 706)
- **Status:** approved (owner chose direction A, item 706)
- **Date:** 2026-12-13
- **Plan:** `../plans/2026-12-13-save-without-caller-timeout.md`
- **Schematic:** `../plans/diagrams/2026-12-13-save-without-caller-timeout.mmd`

## TL;DR

- Today the first search after the database paused logs `cache save failed: TimeoutError`, although the save is not lost: it lands about a minute later.
- Cause: `TimeoutCache.save` cancels the caller's wait after 20 s, but the write runs in a worker thread that keeps retrying the connect and then commits. Nobody learns the real outcome.
- Direction A (recommended): a background save gets no caller limit; only a caller that waits for the save (the agent) keeps a 20 s limit, and its log says the save may still land. `drain()` then waits for the real write, so a Save tapped right after a post-pause search no longer answers 404.
- Shortening the resume wait itself (waking the database when the site opens) is separate work, RR-83.
- Cost: none. Behaviour the owner may notice: in that rare window a Save waits for the database to resume (the web proxy gives up after 60 s, then the page shows the existing alert and rolls back).

## Diagnosis (2026-12-13, evidence on the ticket)

1. `TimeoutCache.save` is `asyncio.wait_for(inner.save(...), 20 s)`. `SqlPlaceCache._run` connects and writes inside `asyncio.to_thread`. Cancelling the wait does not stop a started thread.
2. `with_retry` waits 3, 6, 12 and 15 s between five attempts (36 s of waiting, plus the login time of each attempt, not measured here). A resume can outlast 20 s, so the limit always fires first on a paused database.
3. A scratch probe with the app's own retry and cache classes and a connect that fails three times (times scaled by 10) showed: the caller gets `TimeoutError` at the limit, the thread's fourth attempt succeeds later and commits. The search is cached late, not lost.
4. Effects: a misleading `cache save failed` log; the agent path (`wait_for_save=True`) tells the model the board could not be updated although the row lands; and `drain()` (used by `POST /api/bookmarks`) returns when the background save gave up, not when the write landed, so a Save in that window can answer 404 "unknown place" (the page rolls back with the alert; the next tap works).
5. The 1 s fast-path read limit and its 30 s trip are by design and stay.

## Decision

1. **The limit moves to the caller that needs it.** `TimeoutCache.save` no longer bounds the save. `SearchService._save(stored, cached, limit)` wraps the call in `asyncio.wait_for(..., limit)`; the background save passes `None` (no limit), the agent's `wait_for_save` path passes `SAVE_TIMEOUT_S` (20 s).
2. **Why the background save may run unbounded.** The connect retry bounds the work (five attempts with their login timeouts); a failure ends in the existing `cache save failed` log. The answer to the user never waits for it.
3. **Truthful log.** A save that outlasts the agent's limit logs `cache save not finished after 20 s; it may still land` (not `failed`). The agent's `NOT_STORED` text is unchanged: it must not call `show_places` for a search the api app cannot yet read.
4. **Bookmarks.** `drain()` now waits for the real write, so the 404 window closes. A Save in a resume window waits for it; the web proxy aborts a request after 60 s (`HEADER_TIMEOUT_MS`), after which the page shows its existing alert and rolls back; the write still lands (the known late-write limit of RR-79 decision 7).
5. **Alternatives rejected.** B, a save limit as long as the retry budget: the agent's chat would wait that long for a board update it can do without. C, accepting it: leaves the 404 window and a log that says failed for a save that succeeded.

## Not verified here

The real resume time and the login timeout of the driver: nothing was run against Azure. The longest wait a user sees is the web proxy's 60 s; behind it a save may take longer, an estimate from the retry waits (36 s) and the live log of 2026-12-12. The SQL path is not run offline; the owner's live check covers it.

## Live check (owner, after the Deploy)

With the database paused (it pauses after about an hour idle), search for a place type, then watch the api log: a line `sql connect attempt 1..n failed`, and then **no** `cache save failed`; search the same query again after a minute: the second answer is faster (no Google call) because the first save landed. A Save tapped within the resume window may wait, then works.
