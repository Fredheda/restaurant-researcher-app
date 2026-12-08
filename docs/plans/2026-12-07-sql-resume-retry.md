# The first database use after a pause: retry the connect, retry a failed user write (plan)

- **Ticket:** RR-76
- **Repo:** `restaurant-researcher-app`
- **Tier:** non-trivial (small)
- **Spec:** `docs/specs/2026-12-07-sql-resume-retry.md`
- **Status:** done (PR #85); approved by the specialist after three edits (comment on RR-76, 2026-12-07)
- **Date:** 2026-12-07
- **Schematic:** `diagrams/2026-12-07-sql-resume-retry.mmd`
- **Order:** one code PR, branched from `main` after this docs PR merges. Run each command from the worktree root unless it says `cd backend`.

## TL;DR

- Ships two backend fixes: `touch` records the user as written only after the upsert succeeds, and `make_connect` retries a failed connect (5 attempts, waits 3, 6, 12, 15 s) on `OperationalError`, never on a configuration error.
- One PR, 5 files (`users.py`, `database.py`, two test files, `docs/development.md`), about 120 changed lines. Tests first: 8 offline pytest cases (1 for `touch`, 2 for the retry loop, 5 through `make_connect`, which hold the production rule).
- No new dependency (route A). No infra, workflow or image-shape change; the backend image rebuilds on the next deploy.
- Owner actions: merge; later, after a deploy and a database pause, one search to prove it live (the user row appears in `rr.users`).
- Cost: none (no new resource; a retry loop adds no billed call, the database was already being woken by the first attempt).

## Cost estimate

No paid API and no new Azure resource. The first connect attempt is what wakes the serverless database; the retries add connection attempts while it is already resuming, which Azure SQL does not meter separately. Compute billing is unchanged (Microsoft Learn, "Serverless compute tier billing for Azure SQL Database").

## Architecture schematic

`diagrams/2026-12-07-sql-resume-retry.mmd` (Mermaid `flowchart TB`: browser, web app, backend, data, external; green new, amber changed, grey unchanged, with a legend).

## Facts that bind the code (checked 2026-12-07)

1. `mssql-python` is pinned to 1.12.0 (`backend/pyproject.toml`); `RetryPolicy`, `sqlstate` and `native_error` exist only from 1.19.0 (Microsoft Learn, "What's new in mssql-python"). Route A uses neither.
2. Microsoft Learn ("Retry logic and connection resiliency with mssql-python"): login failed shows as `OperationalError` with text `Invalid authorization specification`; a missing database or denied access as `OperationalError` with text `Server rejected the connection`. Never retried.
3. `make_connect` is called only when `SQL_SERVER` is set (`backend/app/main.py`), and the driver is imported lazily so the tests never load it; `with_retry` therefore takes the "is this retriable" decision as a function, and only `make_connect`'s own function imports the driver, and only after an error.
4. `SqlPlaceCache._run` and `SqlUserStore._upsert` call `connect()` inside `asyncio.to_thread`, so a sleep in the retry blocks a worker thread, not the event loop.

Verified 2026-12-07 on a scratch copy of `main` (no repo change): the Task 1 test failed with `assert 0 == 1`; with both fixes in place the store tests passed (20 in `tests/store`), `ruff check` and `ruff format --check` were clean and `pyright` reported 0 errors; with the `not` in `make_connect`'s rule removed, 4 of the 5 `make_connect` cases failed, so the production rule is covered. The real driver and a paused database were not exercised.

## Task 1: `touch` records the user after the write (criterion 1)

**Files:** `backend/tests/store/test_users.py`, `backend/app/store/users.py`

- [ ] **Step 1: write the failing test.** In `backend/tests/store/test_users.py`, add `import pytest` after the `from datetime import ...` line, with a blank line before it and a blank line before `from app.store.users import ...` (isort order: standard library, third party, app), and append:

```python
class FlakyStore(InMemoryUserStore):
    def __init__(self, clock: Clock) -> None:
        super().__init__(clock=clock)
        self.failures = 1

    async def _upsert(self, principal: Principal, now: datetime) -> None:
        if self.failures:
            self.failures -= 1
            raise OSError("database paused")
        await super()._upsert(principal, now)


async def test_a_failed_write_is_tried_again_on_the_next_request() -> None:
    store = FlakyStore(Clock())
    with pytest.raises(OSError):
        await store.touch(ALICE)
    await store.touch(ALICE)
    assert store.writes == 1
    assert "alice-oid" in store.rows
```

- [ ] **Step 2: run it, expect red.**

```bash
cd backend && poetry run pytest tests/store/test_users.py -q
```

Expected: `1 failed, 2 passed`; the failure is `assert 0 == 1` (the second `touch` returned early because `_last` was set before the failed write).

- [ ] **Step 3: fix.** In `backend/app/store/users.py`, replace

```python
        self._last[principal.id] = now
        await self._upsert(principal, now)
```

with

```python
        await self._upsert(principal, now)
        self._last[principal.id] = now
```

- [ ] **Step 4: run it, expect green.**

```bash
cd backend && poetry run pytest tests/store/test_users.py -q
```

Expected: `3 passed`.

## Task 2: the bounded connect retry (criterion 2)

**Files:** `backend/tests/store/test_database.py` (new), `backend/app/store/database.py`

- [ ] **Step 1: write the failing tests.** Create `backend/tests/store/test_database.py`:

```python
import sys
from collections.abc import Callable
from types import ModuleType
from typing import Any

import pytest

from app.store.database import make_connect, with_retry


class Paused(Exception):
    pass


class OperationalError(Exception):
    pass


def failing(times: int, error: Exception) -> tuple[Callable[[], Any], list[int]]:
    calls: list[int] = []

    def connect() -> Any:
        calls.append(1)
        if len(calls) <= times:
            raise error
        return "connection"

    return connect, calls


def test_retries_until_the_database_has_resumed() -> None:
    connect, calls = failing(2, Paused("Database not currently available"))
    waits: list[float] = []
    assert with_retry(connect, lambda e: isinstance(e, Paused), waits.append)() == (
        "connection"
    )
    assert len(calls) == 3
    assert waits == [3.0, 6.0]


def test_gives_up_after_five_attempts_and_raises_the_last_error() -> None:
    connect, calls = failing(99, Paused("Database not currently available"))
    waits: list[float] = []
    with pytest.raises(Paused):
        with_retry(connect, lambda e: isinstance(e, Paused), waits.append)()
    assert len(calls) == 5
    assert waits == [3.0, 6.0, 12.0, 15.0]


@pytest.mark.parametrize(
    ("failure", "connects"),
    [
        (OperationalError("Database not currently available"), 3),
        (OperationalError("[HYT00] Timeout expired (258)"), 3),
        (OperationalError("[08004] Server rejected the connection (4060)"), 1),
        (OperationalError("Invalid authorization specification"), 1),
        (KeyError("not a driver error"), 1),
    ],
)
def test_make_connect_retries_only_transient_operational_errors(
    monkeypatch: pytest.MonkeyPatch, failure: Exception, connects: int
) -> None:
    calls: list[str] = []

    def driver_connect(conn_str: str) -> str:
        calls.append(conn_str)
        if len(calls) <= 2:
            raise failure
        return "connection"

    driver = ModuleType("mssql_python")
    driver.connect = driver_connect  # type: ignore[attr-defined]
    driver.OperationalError = OperationalError  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "mssql_python", driver)

    connect = make_connect("server", "db", None, sleep=lambda _: None)
    if connects == 3:
        assert connect() == "connection"
    else:
        with pytest.raises(type(failure)):
            connect()
    assert len(calls) == connects
```

- [ ] **Step 2: run it, expect red.**

```bash
cd backend && poetry run pytest tests/store/test_database.py -q
```

Expected: collection error `ImportError: cannot import name 'with_retry' from 'app.store.database'`.

- [ ] **Step 3: implement.** Replace the whole of `backend/app/store/database.py` with:

```python
"""Passwordless Azure SQL connections with `mssql-python` (no ODBC package).

Deployed, `AZURE_CLIENT_ID` names the app's user-assigned identity and
`ActiveDirectoryMSI` is used; locally, `ActiveDirectoryDefault` picks up
`az login`.

A paused serverless database resumes on the first connect and fails that
attempt while it does, so `make_connect` retries the connect (never a query).
"""

import logging
import time
from collections.abc import Callable
from typing import Any

logger = logging.getLogger(__name__)

Connect = Callable[[], Any]

ATTEMPTS = 5
FIRST_WAIT_S = 3.0
MAX_WAIT_S = 15.0

# Driver 1.12.0 has no `sqlstate`, so these two texts, which Microsoft lists as
# never transient (login failed; missing database or no access), are the only
# way to tell a configuration error from a resume.
CONFIG_ERROR_TEXTS = (
    "Invalid authorization specification",
    "Server rejected the connection",
)


def connection_string(server: str, database: str, client_id: str | None) -> str:
    if client_id:
        auth = f"Authentication=ActiveDirectoryMSI;Uid={client_id};"
    else:
        auth = "Authentication=ActiveDirectoryDefault;"
    return f"Server={server};Database={database};{auth}Encrypt=yes;"


def is_config_error(error: Exception) -> bool:
    return any(text in str(error) for text in CONFIG_ERROR_TEXTS)


def with_retry(
    connect: Connect,
    retriable: Callable[[Exception], bool],
    sleep: Callable[[float], None] = time.sleep,
) -> Connect:
    def connect_with_retry() -> Any:
        wait = FIRST_WAIT_S
        for attempt in range(1, ATTEMPTS):
            try:
                return connect()
            except Exception as error:
                if not retriable(error):
                    raise
                logger.warning(
                    "sql connect attempt %d failed: %s", attempt, type(error).__name__
                )
                sleep(wait)
                wait = min(wait * 2, MAX_WAIT_S)
        return connect()

    return connect_with_retry


def make_connect(
    server: str,
    database: str,
    client_id: str | None,
    sleep: Callable[[float], None] = time.sleep,
) -> Connect:
    conn_str = connection_string(server, database, client_id)

    def connect() -> Any:
        import mssql_python  # imported here so tests never load the driver

        return mssql_python.connect(conn_str)

    def retriable(error: Exception) -> bool:
        import mssql_python

        return isinstance(error, mssql_python.OperationalError) and not (
            is_config_error(error)
        )

    return with_retry(connect, retriable, sleep)
```

- [ ] **Step 4: run, expect green; then the whole backend gate.**

```bash
cd backend && poetry run pytest tests/store/test_database.py -q
```

Expected: `7 passed` (2 for `with_retry`, 5 parametrized cases through `make_connect`).

```bash
cd backend && poetry run pytest -q && poetry run ruff check . && poetry run ruff format --check . && poetry run pyright
```

Expected: all tests pass; `All checks passed!`; `N files already formatted`; `0 errors, 0 warnings, 0 informations`. If `ruff format` wants a different wrap of the `return isinstance(...)` expression, run `poetry run ruff format app/store/database.py` and keep its output.

## Task 3: docs

**Files:** `docs/development.md`

- [ ] **Step 1: edit.** After the line `With the in-memory store, a search the agent ran is not visible to a separate local api process.` add a blank line and:

```markdown
A paused serverless database fails or times out the first connect while it resumes (error 40613 or a connection timeout; generally under a minute). The backend retries only the connect, up to 5 attempts with waits of 3, 6, 12 and 15 seconds (36 seconds of waiting, plus up to the driver's login timeout for each failed attempt, 15 seconds by the ODBC default), and only for a driver `OperationalError` whose text is not `Invalid authorization specification` or `Server rejected the connection` (wrong login, missing database or access: never retried). Queries are never retried. Each retry logs the attempt number and the exception class. A search does not wait for this: the cache gives up after its own timeout and the answer comes from Google. A failed write of the signed-in user is tried again on the next request.
```

- [ ] **Step 2: check the docs claim against the code.**

```bash
grep -n -E '^(ATTEMPTS|FIRST_WAIT_S|MAX_WAIT_S)' backend/app/store/database.py
```

Expected: `ATTEMPTS = 5`, `FIRST_WAIT_S = 3.0`, `MAX_WAIT_S = 15.0`.

## Task 4: the PR

- [ ] **Step 1:** `./scripts/rules/run.sh` if `scripts/rules/` exists on the branch (the `comment-count` rule: `database.py` gains one comment, the `# imported here` comment is kept as is; the PR description needs the line `Comments: backend/app/store/database.py: constraint comment on CONFIG_ERROR_TEXTS (driver 1.12.0 has no sqlstate)`); `./scripts/ci-local.sh` until green.
- [ ] **Step 2:** run `auditing-branch-changes`; commit (two lines at most, no trailer); open a draft PR whose description names RR-76 and the spec path, has the `Comments:` line and the branch-audit result; `gh pr ready` after the draft's own CI has finished.
- [ ] **Step 3:** set the spec and plan `Status:` to `done (PR #n)` in the same PR; ticket to `In Progress` with the PR link.

## Owner-runnable gate after the deploy

After the next Deploy and once the database has auto-paused (about an hour idle), sign in and run one search. In the api logs `az containerapp logs show` shows `sql connect attempt 1 failed: OperationalError` once or twice, then the search and its cache save succeed, and `rr.users` has one row (`./scripts/apply-schema.sh --verify` reads the counts). If the log shows five attempts and `user touch failed`, the resume outlasted the whole bound (36 s of waiting plus up to 5 attempt times): raise `ATTEMPTS`.
