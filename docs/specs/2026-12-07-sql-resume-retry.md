# The first database use after a pause: retry the connect, and retry a failed user write

- **Ticket:** RR-76
- **Repo:** `restaurant-researcher-app`
- **Tier:** non-trivial (small)
- **Status:** done (PR #85); approved by the specialist after three edits (comment on RR-76, 2026-12-07)
- **Date:** 2026-12-07
- **Plan:** `../plans/2026-12-07-sql-resume-retry.md`
- **Decision:** route A, a bounded connect retry in our own code with no dependency change (coordinator, 2026-12-07)

## Problem

In the live check after the first deploy, the owner's first search hit the serverless database while it resumed from pause. The api logged `cache get_search missed: TimeoutError`, `cache save failed: OperationalError` and `user touch failed: OperationalError`. The search still answered 200 from Google, and later searches cached. But `rr.users` stayed empty.

Two causes:

1. **Bug.** `_Throttled.touch` (`backend/app/store/users.py`) records `self._last[principal.id] = now` before `_upsert`. A failed upsert counts as done, so the user is not written again for `TOUCH_EVERY` (one day) or until the process restarts.
2. **Resume.** A paused serverless database resumes on the first connect, and that attempt fails (error 40613) or times out (the owner's own connect in the RR-36 live run, step 5, failed with a TCP timeout, code 258) while the resume runs; Microsoft says databases generally resume in less than one minute (Microsoft Learn, "Auto-pause and auto-resume in the serverless compute tier"). The backend makes one connect attempt per query, so the first queries fail instead of waiting.

## Decisions

1. **`touch` records `_last` only after `_upsert` succeeds.** Two concurrent first requests may both write; the `MERGE` is idempotent, so that is harmless.
2. **A bounded retry around `mssql_python.connect`** in `backend/app/store/database.py` (`with_retry`), used by `make_connect`:
   - 5 attempts in total; waits of 3, 6, 12 and 15 seconds between them (doubling, capped at 15), 36 seconds of waiting at most. The waiting is not the whole bound: each failed attempt also takes up to the driver's login timeout. The connection string sets none, so the Microsoft ODBC driver's default of 15 seconds applies (Microsoft Learn, "Connection options for mssql-django"; the value for `mssql-python` 1.12.0 itself was not checked). The worst case is therefore about 36 s plus 5 attempts of up to 15 s, 111 s.
   - Retries only `mssql_python.OperationalError`, and not when its text names a configuration error: `Invalid authorization specification` (login failed) or `Server rejected the connection` (missing database or no access). These two texts are the ones Microsoft Learn ("Retry logic and connection resiliency with mssql-python") lists as never retried. Driver 1.12.0 has no `sqlstate` attribute (added in 1.19.0), so the text is the only handle.
   - Each retry logs one warning with the attempt number and the exception class only (a driver message can name the server).
   - The retry sleeps in the worker thread that `asyncio.to_thread` already uses, never on the event loop. The callers' own timeouts stay: the fast search path gives up on the cache after `read_timeout_s` and answers from Google; a save waits at most 20 s. A retry that outlives its caller's timeout finishes in its thread, runs its statement and closes its connection: a save whose caller gave up at 20 s is still written later. That is harmless: the caller treats the save as not stored, and a late write only fills the cache.
3. **No dependency change.** Route B (bump `mssql-python` to 1.19.0 and pass `RetryPolicy`) is a separate ticket later: it needs the owner's yes, its release is not yet 14 days old (1.19.0, 2026-11-27), and it retries only connects too.
4. **Not changed:** the login timeout (the `mssql-python` connection-string page recommends at least 60 s for a paused serverless database, because a shorter timeout can expire before the resume ends; an expired attempt is `OperationalError` `HYT00`/`HYT01`, which the retry covers, so a short attempt costs only time), the cache's timeouts and circuit window, and queries (never retried: Learn says retrying statements needs idempotency checks).
5. **Not changed, a second retry:** `backend/tools/apply_schema.py` (the owner's schema tool) has its own connect retry that matches only the text `40613` (`DATABASE_RESUMING`); it did not catch the TCP timeout 258 in RR-36 step 5. It stays as it is in this PR: it is owner-run tooling outside the app's request path, it connects with an access token the app code does not use, and sharing one rule needs its own tests and its own review. The duplicate is a recorded decision; the coordinator opens a follow-up ticket to make the schema tool use the same rule.

## Tests (offline, red first)

- `touch`: a store whose first upsert fails and second succeeds: the second request writes the user (decision 1).
- `with_retry`, with a fake connect and a recorded sleep: retries until success with waits 3 then 6; gives up after 5 attempts with waits 3, 6, 12, 15 and raises the last error.
- `make_connect`, which holds the production rule, with a fake `mssql_python` module in `sys.modules` (an `OperationalError` class and a `connect` that fails twice) and a replaced sleep: three connects for a plain `OperationalError`; one connect for each of the two configuration texts; one connect for another exception type.

## Not verified here

- That the real driver raises `OperationalError` for a paused database in every form it takes, and that its text does not contain the two configuration texts. Evidence so far: the api logged `OperationalError` during the resume, and the owner's own connect in RR-36 step 5 failed with a TCP timeout (258), not with 40613; that is why the rule is "any `OperationalError` except the two configuration texts", not a match on 40613. No database was paused in this work; the next live check after a pause (owner, RR-36 follow-up) proves it, and until then the retry is exercised only by fakes.
- That the bound is enough: about 36 s of waiting plus up to 5 attempts of the login timeout, against Microsoft's "generally less than one minute" for a resume. A long resume can still fail the first queries. Raising the bound is one constant.

## Risks

- A retried connect holds a worker thread for up to 36 s plus the attempts' own time. The cache's circuit window already stops a flood of cache reads while the database is down; whether the default thread pool stays free under real traffic is unmeasured, and the bound is one constant to lower.
- Matching on message text is brittle across driver versions; route B replaces it with SQLSTATE.
