# The schema tool retries a database resume with the app's rule

- **Ticket:** RR-78
- **Repo:** `restaurant-researcher-app`
- **Tier:** small (coordinator reviews spec and plan)
- **Status:** done (PR #95); approved by the coordinator, 2026-12-08
- **Date:** 2026-12-08
- **Plan:** `../plans/2026-12-08-schema-tool-retry-rule.md`
- **Parent:** `2026-12-07-sql-resume-retry.md` (RR-76), "Not changed" decision 5

## Problem

`backend/tools/apply_schema.py`, which the owner runs through `scripts/apply-schema.sh`, has its own connect retry. It retries only when the error text contains `40613`. In RR-36 step 5 the paused serverless database failed the first connect with a TCP timeout (code 258), not with 40613. The tool did not retry, and the owner had to run step 5 again by hand.

The backend apps since RR-76 retry the connect with a different rule: any driver `OperationalError`, except the two configuration errors (`Invalid authorization specification`, `Server rejected the connection`). Two rules for the same event is a bug waiting to repeat.

## Decisions

1. **One predicate.** `backend/app/store/database.py` gets a module-level function `is_transient_connect_error(error)`: true for an exception whose class, or a base class, is named `OperationalError`, unless its text names one of the two configuration errors. `make_connect` passes it to `with_retry` (the same rule as before, moved out of the closure). The schema tool imports it.
2. **The check is by class name, not by `isinstance` against the driver.** The tool's offline tests and the app's tests must not load `mssql_python`, and the predicate runs on every connect error, including a plain `RuntimeError` in the tool's tests. The driver's class is `mssql_python.exceptions.OperationalError` (its bases are `DatabaseError` and up; checked on 1.12.0), so the name matches it and its subclasses. A class named `OperationalError` from any other library would match too; neither library is a dependency here.
3. **The tool keeps its own loop**: 8 attempts, a fixed wait between them (15 s by default, injectable), the printed line `database is resuming, attempt N/8`. It is owner-run tooling that may wait longer than a request; sharing only the predicate is what the ticket asks for ("if possible, share one predicate"). `connect_with_retry` takes the predicate as a required argument; `main` passes the shared one. The printed line now also appears for a timeout, where "resuming" is the likely cause, not a proven one. The constant `DATABASE_RESUMING` is deleted.
4. **Not changed:** the attempts, the wait, the scrubbing of the server name from errors, `--check` and `--dry-run` (offline, never connect).

## Tests (offline, red first)

- `connect_with_retry`, with the predicate injected: a retriable error is retried with the given wait and the printed lines; an error the predicate rejects is raised at once; it gives up after 8 attempts.
- Through `main`, so the production wiring is covered: the fake `connect` fails twice, then succeeds. An `OperationalError` with 40613 text and one with a timeout 258 text are retried (exit 0, 3 connects); the two configuration errors are not (exit 1, 1 connect); a plain `RuntimeError` is not (exit 1, 1 connect). Against today's code the timeout case fails, which is the bug.
- The existing `make_connect` cases in `tests/store/test_database.py` keep covering the same predicate from the app side.

## Not verified here

- That the real driver raises `OperationalError` for the 258 timeout. Evidence: RR-76's analysis of the RR-36 step 5 failure and the api's log of `OperationalError` during a resume; the next real resume proves it. A timeout the driver raises as another class stays unretried.
- The tool's behaviour against a real database: offline only, as before.

## Risks

- The shared predicate is now imported by tooling; a later change to it changes the tool too. That is the point, and the tests for both sides sit on it.
- Retrying any `OperationalError` could retry a permanent failure other than the two configuration texts for up to 8 attempts of 15 s (2 minutes), then fail with the same message as before. Acceptable for an owner-run tool.
