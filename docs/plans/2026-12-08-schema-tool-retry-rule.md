# The schema tool retries a database resume with the app's rule (plan)

- **Ticket:** RR-78
- **Repo:** `restaurant-researcher-app`
- **Tier:** small
- **Spec:** `docs/specs/2026-12-08-schema-tool-retry-rule.md`
- **Status:** done (PR #95); approved by the coordinator, 2026-12-08
- **Date:** 2026-12-08
- **Schematic:** `diagrams/2026-12-08-schema-tool-retry-rule.mmd`
- **Order:** one code PR, branched from `main` after this docs PR merges. Run each command from the worktree root unless it says `cd backend`.

## TL;DR

- Ships one shared predicate, `is_transient_connect_error` in `backend/app/store/database.py`, used by the app's connect retry (`make_connect`) and now by the schema tool (`backend/tools/apply_schema.py`), which until now retried only the text `40613` and missed the timeout 258 of RR-36 step 5.
- One PR, 4 files (`database.py`, `apply_schema.py`, `tests/test_apply_schema.py`, `docs/development.md`) plus the status lines of this spec and plan, about 90 changed lines. Tests first: 3 loop tests adapted, 5 cases through `main`, of which one (timeout 258) fails today.
- No new dependency, no infra, no workflow change. Nothing connects to a database.
- Owner actions: merge. No deploy needed for the tool (it runs from the repo); the backend apps get the same predicate on their next Deploy (behaviour unchanged for them).
- Cost: none.

## Cost estimate

No paid API, no new Azure resource, no new connection attempts beyond the tool's existing 8.

## Architecture schematic

`diagrams/2026-12-08-schema-tool-retry-rule.mmd` (Mermaid `flowchart TB`: laptop, backend code, data; amber changed, grey unchanged, with a legend).

## Facts that bind the code (checked 2026-12-08, main eeb0cad)

1. `connect_with_retry(connect, conn_str, say, sleep, wait)` in `backend/tools/apply_schema.py` retries when `DATABASE_RESUMING` (`"40613"`) is in the error text, 8 attempts; `main` calls it once. `DATABASE_RESUMING` is used nowhere else.
2. `make_connect` in `backend/app/store/database.py` builds its predicate as a closure that imports `mssql_python` and uses `isinstance`. `database.py` imports only the standard library.
3. The driver's class is `mssql_python.exceptions.OperationalError` (bases `DatabaseError`, ...), seen on 1.12.0. `tools/` and `app/` are top-level packages of `backend/`, and the tool runs as `python -m tools.apply_schema` from `backend/` (`scripts/apply-schema.sh`), so `from app.store.database import ...` resolves.
4. Verified 2026-12-08 on a scratch copy of `main` (no repo change): with the tests below, 4 failed against the old code (3 loop tests: the new required argument; the timeout-258 case through `main`: the bug); with the code below 177 backend tests passed, `ruff check`, `ruff format --check` and `pyright` were clean, `python -m tools.apply_schema --dry-run` still ran from `backend/`, and putting the old `40613` rule back made the timeout-258 case fail, so the wiring through `main` is covered. The real driver and a real resume were not exercised.

## Task 1: tests first

**Files:** `backend/tests/test_apply_schema.py`

- [ ] **Step 1: replace the three retry tests.** In `backend/tests/test_apply_schema.py`, replace everything from `def test_resuming_database_is_retried_with_the_given_wait() -> None:` through the end of `test_retry_gives_up_after_eight_attempts` (the three tests that follow the `Flaky` class) with:

```python
class OperationalError(Exception):
    pass


def retry_all(error: Exception) -> bool:
    return True


def retry_none(error: Exception) -> bool:
    return False


def test_retriable_connect_errors_are_retried_with_the_given_wait() -> None:
    waits: list[float] = []
    lines: list[str] = []
    flaky = Flaky(["boom", "boom"])
    assert (
        connect_with_retry(flaky, "cs", lines.append, waits.append, 7.5, retry_all)
        == "connection"
    )
    assert flaky.calls == 3
    assert waits == [7.5, 7.5]
    assert lines == [
        "database is resuming, attempt 1/8",
        "database is resuming, attempt 2/8",
    ]


def test_errors_the_predicate_rejects_are_not_retried() -> None:
    flaky = Flaky(["error 40615 (firewall)"])
    with pytest.raises(RuntimeError, match="40615"):
        connect_with_retry(flaky, "cs", print, lambda _: None, 0, retry_none)
    assert flaky.calls == 1


def test_retry_gives_up_after_eight_attempts() -> None:
    flaky = Flaky(["boom"] * 20)
    with pytest.raises(RuntimeError, match="boom"):
        connect_with_retry(flaky, "cs", print, lambda _: None, 0, retry_all)
    assert flaky.calls == 8


@pytest.mark.parametrize(
    ("failure", "connects", "code"),
    [
        (OperationalError("Database not currently available (40613)"), 3, 0),
        (OperationalError("[HYT00] Login timeout expired (258)"), 3, 0),
        (OperationalError("[08004] Server rejected the connection (4060)"), 1, 1),
        (OperationalError("Invalid authorization specification"), 1, 1),
        (RuntimeError("login to the server failed"), 1, 1),
    ],
)
def test_main_retries_the_same_errors_as_the_app(
    failure: Exception, connects: int, code: int
) -> None:
    conn_strs: list[str] = []

    def connect(conn_str: str) -> FakeConnection:
        conn_strs.append(conn_str)
        if len(conn_strs) <= 2:
            raise failure
        return FakeConnection()

    result = main(
        ["--verify"],
        env=ENV,
        connect=connect,
        sleep=lambda _: None,
        wait=0,
        out=io.StringIO(),
        err=io.StringIO(),
    )
    assert result == code
    assert len(conn_strs) == connects
```

- [ ] **Step 2: run it, expect red.**

```bash
cd backend && poetry run pytest tests/test_apply_schema.py -q
```

Expected: `4 failed, 34 passed`: the three loop tests with `TypeError: connect_with_retry() takes 5 positional arguments but 6 were given`, and `test_main_retries_the_same_errors_as_the_app[failure1-3-0]` (the timeout 258 is not retried today).

## Task 2: the shared predicate

**Files:** `backend/app/store/database.py`, `backend/tools/apply_schema.py`

- [ ] **Step 1: the predicate.** In `backend/app/store/database.py`, add this function between `is_config_error` and `with_retry`:

```python
def is_transient_connect_error(error: Exception) -> bool:
    is_operational = any(
        cls.__name__ == "OperationalError" for cls in type(error).__mro__
    )
    return is_operational and not is_config_error(error)
```

and in `make_connect` replace

```python
    def retriable(error: Exception) -> bool:
        import mssql_python

        return isinstance(error, mssql_python.OperationalError) and not (
            is_config_error(error)
        )

    return with_retry(connect, retriable, sleep)
```

with

```python
    return with_retry(connect, is_transient_connect_error, sleep)
```

- [ ] **Step 2: the tool.** In `backend/tools/apply_schema.py`:
  - delete the line `DATABASE_RESUMING = "40613"`;
  - after the line `from typing import Any, TextIO` add a blank line and `from app.store.database import is_transient_connect_error`;
  - in `connect_with_retry`, add the parameter `retriable: Callable[[Exception], bool],` after `wait: float,` and replace `if DATABASE_RESUMING not in str(exc):` with `if not retriable(exc):`;
  - in `main`, replace the call

```python
        conn = connect_with_retry(
            connect, conn_str, lambda line: print(line, file=out), sleep, wait
        )
```

with

```python
        conn = connect_with_retry(
            connect,
            conn_str,
            lambda line: print(line, file=out),
            sleep,
            wait,
            is_transient_connect_error,
        )
```

- [ ] **Step 3: run, expect green, then the whole backend gate.**

```bash
cd backend && poetry run pytest tests/test_apply_schema.py tests/store -q
```

Expected: all pass (the existing `make_connect` cases in `tests/store/test_database.py` still pass).

```bash
cd backend && poetry run pytest -q && poetry run ruff check . && poetry run ruff format --check . && poetry run pyright
```

Expected: 177 passed; `All checks passed!`; `42 files already formatted`; `0 errors, 0 warnings, 0 informations`.

- [ ] **Step 4: the tool still starts the way the wrapper starts it.**

```bash
cd backend && poetry run python -m tools.apply_schema --dry-run
```

Expected: `001_rr_schema.sql`, `002_users.sql`, `003_backend_identity.sql`, exit 0.

## Task 3: docs

**Files:** `docs/development.md`

- [ ] **Step 1: edit.** At the end of the paragraph that begins `A paused serverless database fails or times out the first connect while it resumes`, append: ` The schema tool (`./scripts/apply-schema.sh`) uses the same rule for its own connect retry (8 attempts, 15 seconds apart): it retries any driver `OperationalError` except the two configuration errors, and prints `database is resuming, attempt N/8` for each retry.`
- [ ] **Step 2: check the claim against the code.**

```bash
grep -n -E '^CONNECT_(ATTEMPTS|WAIT_SECONDS)' backend/tools/apply_schema.py
```

Expected: `CONNECT_ATTEMPTS = 8`, `CONNECT_WAIT_SECONDS = 15.0`.

## Task 4: the PR

- [ ] **Step 1:** `./scripts/rules/run.sh` if `scripts/rules/` exists on the branch (`comment-count`: this change adds no comment); `./scripts/ci-local.sh` until green (outside a sandbox that cannot start Chromium).
- [ ] **Step 2:** run `auditing-branch-changes`; commit (two lines at most, no trailer); open a draft PR whose description names RR-78 and the spec path and carries the audit result; `gh pr ready` after the draft's own CI has finished.
- [ ] **Step 3:** set the spec and plan `Status:` to `done (PR #n)` in the same PR; ticket to `In Progress` with the PR link.
