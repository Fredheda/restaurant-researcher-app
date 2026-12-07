# The first database use after a pause: retry the connect, and retry a failed user write

- **Ticket:** RR-76
- **Repo:** `restaurant-researcher-app`
- **Tier:** non-trivial (small)
- **Status:** draft, for the coordinator's review
- **Date:** 2026-12-07
- **Plan:** `../plans/2026-12-07-sql-resume-retry.md`
- **Decision:** route A, a bounded connect retry in our own code with no dependency change (coordinator, 2026-12-07)

## Problem

In the live check after the first deploy, the owner's first search hit the serverless database while it resumed from pause. The api logged `cache get_search missed: TimeoutError`, `cache save failed: OperationalError` and `user touch failed: OperationalError`. The search still answered 200 from Google, and later searches cached. But `rr.users` stayed empty.

Two causes:

1. **Bug.** `_Throttled.touch` (`backend/app/store/users.py`) records `self._last[principal.id] = now` before `_upsert`. A failed upsert counts as done, so the user is not written again for `TOUCH_EVERY` (one day) or until the process restarts.
2. **Resume.** A paused serverless database resumes on the first connect, and that attempt fails with error 40613 while the resume runs; Microsoft says databases generally resume in less than one minute (Microsoft Learn, "Auto-pause and auto-resume in the serverless compute tier"). The backend makes one connect attempt per query, so the first queries fail instead of waiting.

## Decisions

1. **`touch` records `_last` only after `_upsert` succeeds.** Two concurrent first requests may both write; the `MERGE` is idempotent, so that is harmless.
2. **A bounded retry around `mssql_python.connect`** in `backend/app/store/database.py` (`with_retry`), used by `make_connect`:
   - 5 attempts in total; waits of 3, 6, 12 and 15 seconds between them (doubling, capped at 15), 36 seconds of waiting at most.
   - Retries only `mssql_python.OperationalError`, and not when its text names a configuration error: `Invalid authorization specification` (login failed) or `Server rejected the connection` (missing database or no access). These two texts are the ones Microsoft Learn ("Retry logic and connection resiliency with mssql-python") lists as never retried. Driver 1.12.0 has no `sqlstate` attribute (added in 1.19.0), so the text is the only handle.
   - Each retry logs one warning with the attempt number and the exception class only (a driver message can name the server).
   - The retry sleeps in the worker thread that `asyncio.to_thread` already uses, never on the event loop. The callers' own timeouts stay: the fast search path gives up on the cache after `read_timeout_s` and answers from Google; a save waits at most 20 s. A retry that outlives its caller's timeout finishes in its thread and closes its connection.
3. **No dependency change.** Route B (bump `mssql-python` to 1.19.0 and pass `RetryPolicy`) is a separate ticket later: it needs the owner's yes, its release is not yet 14 days old (1.19.0, 2026-11-27), and it retries only connects too.
4. **Not changed:** the login timeout (the `mssql-python` connection-string page recommends at least 60 s for a paused serverless database, because a shorter timeout can expire before the resume ends; an expired attempt is `OperationalError` `HYT00`/`HYT01`, which the retry covers, so a short attempt costs only time), the cache's timeouts and circuit window, and queries (never retried: Learn says retrying statements needs idempotency checks).

## Tests (offline, red first)

- `touch`: a store whose first upsert fails and second succeeds: the second request writes the user (decision 1).
- `with_retry`, with a fake connect and a recorded sleep: retries until success with waits 3 then 6; gives up after 5 attempts with waits 3, 6, 12, 15 and raises the last error; does not retry an error the predicate rejects; does not retry a configuration error text.

## Not verified here

- That the real driver raises `OperationalError` with error 40613 for a paused database, and that its text does not contain the two configuration texts: no database was paused in this work. The next live check after a pause (owner, RR-36 follow-up) proves it; until then the retry is exercised only by fakes.
- That 36 s of waiting is enough: Microsoft gives "generally less than one minute", so a long resume can still fail the first queries. Raising the bound is one constant.

## Risks

- A retried connect holds a worker thread for up to 36 s plus the attempts' own time. The cache's circuit window already stops a flood of cache reads while the database is down; whether the default thread pool stays free under real traffic is unmeasured, and the bound is one constant to lower.
- Matching on message text is brittle across driver versions; route B replaces it with SQLSTATE.
