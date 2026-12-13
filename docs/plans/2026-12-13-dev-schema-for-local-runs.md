# A dev schema for local runs (plan)

- **Ticket:** RR-84
- **Repo:** `restaurant-researcher-app`
- **Spec:** `docs/specs/2026-12-13-dev-schema-for-local-runs.md`
- **Tier:** non-trivial
- **Status:** draft, waiting for specialist approval
- **Date:** 2026-12-13
- **Schematic:** `diagrams/2026-12-13-dev-schema-for-local-runs.mmd`

## TL;DR

- `APP_ENV=local` sends every SQL query to `rr_dev` and is refused in a deployed app. Outside a deployed app the database settings need it, so only deployed apps use `rr`.
- `./scripts/apply-schema.sh --dev` builds `rr_dev` from the same scripts, without grants; `--verify --dev` fails on any access.
- One PR, 16 files. Tests first. No new dependency, no Bicep change, no deploy.
- Owner actions: merge; run `--dev` and `--verify --dev` once; the local-run live check.
- Cost: none new (no new resource).

## Cost

No new Azure resource and no new paid call type. `rr_dev` lives in the existing database. A local search makes the same Google Places request a live search makes; with an empty dev cache it may repeat one the live cache would have saved, a few per local run.

## Architecture schematic

`diagrams/2026-12-13-dev-schema-for-local-runs.mmd` (green new, amber changed, grey unchanged).

## Facts

1. `rr.` appears only in `backend/app/store/{cache,users,bookmarks}.py`, `backend/sql/` and `backend/tools/apply_schema.py`.
2. `CONTAINER_APP_NAME` is added by Azure Container Apps to every app (Microsoft Learn, "Manage environment variables", built-in variables, 2026-12-13). `infra/main.bicep` sets `AZURE_CLIENT_ID` on both backend apps and no `APP_ENV`.
3. No existing test builds a SQL store directly, so a required `schema` argument breaks none.
4. Verified on a scratch copy of `backend/` (2026-12-13): the new tests failed first; then 215 passed, `ruff` and `pyright` clean. Before the index-guard edit the dev-apply test failed: unscoped guards find the `rr` index and skip the `rr_dev` one.

Work on branch `rr-84-code` from `origin/main`. Commands run from the repo root unless they say `cd backend`.

## Task 1: tests first

- [x] **Step 1:** create `backend/tests/store/test_schema.py`:

```python
import re
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from app import main as main_module
from app.config import load_settings
from app.places.models import GooglePlace
from app.store.cache import CachedPlace, StoredSearch, TimeoutCache
from app.store.users import Principal

T0 = datetime(2026, 11, 1, 12, 0, tzinfo=UTC)
SQL_ENV = {"GOOGLE_PLACES_API_KEY": "k", "SQL_SERVER": "s", "SQL_DATABASE": "d"}


class RecordingConnection:
    def __init__(self) -> None:
        self.executed: list[str] = []

    def cursor(self) -> "RecordingConnection":
        return self

    def execute(self, sql: str, parameters: Any = ()) -> None:
        self.executed.append(sql)

    def fetchone(self) -> tuple[Any, ...]:
        return ("s1", "u", "ramen", None, "ramen|", T0.replace(tzinfo=None))

    def fetchall(self) -> list[tuple[Any, ...]]:
        return []

    def commit(self) -> None:
        pass

    def close(self) -> None:
        pass


@pytest.mark.parametrize(
    ("extra", "schema", "other"),
    [
        ({"APP_ENV": "local"}, "rr_dev", "rr"),
        ({"CONTAINER_APP_NAME": "api"}, "rr", "rr_dev"),
    ],
)
async def test_every_query_stays_in_the_schema_of_the_run(
    monkeypatch: pytest.MonkeyPatch, extra: dict[str, str], schema: str, other: str
) -> None:
    conn = RecordingConnection()
    monkeypatch.setattr(main_module, "make_connect", lambda *_: lambda: conn)
    services = main_module.build_services(load_settings({**SQL_ENV, **extra}, "api"))
    timed = services.search.cache
    assert isinstance(timed, TimeoutCache)
    cache = timed.inner
    place = GooglePlace(
        "p1", "Kiln", "", None, None, None, None, None, None, None, None, None, None, ()
    )
    search = StoredSearch("s1", "u", "ramen", None, "ramen|", T0, ("p1",))

    await cache.get_places(["p1"])
    await cache.get_search("ramen|", timedelta(hours=24), T0)
    await cache.get_search_by_id("s1", "u")
    await cache.save(search, [CachedPlace(place, None, T0, None)])
    await services.users.touch(Principal("u", None, None))
    await services.bookmarks.saved("u")
    await services.bookmarks.save("u", "p1", T0)
    await services.bookmarks.remove("u", "p1")

    assert len(conn.executed) == 13
    for sql in conn.executed:
        assert re.search(rf"\b{schema}\.", sql), sql
        assert not re.search(rf"\b{other}\.", sql), sql
```

- [x] **Step 2:** `backend/tests/api/test_principal.py`: replace `test_local_mode_with_sql_server_is_refused` with:

```python
@pytest.mark.parametrize("marker", ["CONTAINER_APP_NAME", "AZURE_CLIENT_ID"])
def test_local_mode_in_a_deployed_app_is_refused(marker: str) -> None:
    env = {"GOOGLE_PLACES_API_KEY": "k", "APP_ENV": "local", marker: "x"}
    with pytest.raises(ConfigError, match="APP_ENV=local"):
        load_settings(env, "api")


@pytest.mark.parametrize("extra", [{}, {"AZURE_CLIENT_ID": "x"}])
def test_a_database_outside_a_deployed_app_needs_local_mode(
    extra: dict[str, str],
) -> None:
    env = {"GOOGLE_PLACES_API_KEY": "k", "SQL_SERVER": "s", "SQL_DATABASE": "d"}
    with pytest.raises(ConfigError, match="APP_ENV=local"):
        load_settings({**env, **extra}, "api")
```

  In `backend/tests/test_build.py`, `test_with_sql_server_the_stores_are_sql_behind_timeouts`, the `env` becomes:

```python
    env = {
        **BASE,
        "SQL_SERVER": "srv",
        "SQL_DATABASE": "db",
        "CONTAINER_APP_NAME": "api",
    }
```

- [x] **Step 3:** `backend/tests/test_apply_schema.py`:
  - add `DEV_ACCESS_QUERY,` to the `from tools.apply_schema import (...)` list, after `DATABASE_NAME_QUERY,`;
  - in `FakeCursor.execute` replace the whole `elif sql == TABLE_COUNTS_QUERY:` branch with

```python
        elif sql == DEV_ACCESS_QUERY:
            self.description = [("name",), ("permission_name",), ("state_desc",)]
            self.rows = self.conn.access
        elif "row_count" in sql:
            self.description = [("table_name",), ("row_count",)]
            self.rows = self.conn.tables
```

  - in `FakeConnection.__init__` add the parameters `access: list[tuple[str, str, str]] | None = None,` and `tables: list[tuple[str, int]] | None = None,` after `grants`, and after `self.grants = ...` the lines `self.access = access or []` and `self.tables = [("users", 2)] if tables is None else tables`;
  - in `test_run_applies_batches_in_order_on_one_connection_and_closes_it` add `"Target schema: rr",` after `"Target database: appdb",`;
  - in `test_verify_queries_are_read_only` replace the `for` line with

```python
    for query in (
        DATABASE_NAME_QUERY,
        TABLE_COUNTS_QUERY,
        SCHEMA_GRANTS_QUERY,
        DEV_ACCESS_QUERY,
    ):
```

  - append:

```python
def test_dev_apply_builds_every_table_and_index_in_rr_dev_and_grants_nothing() -> None:
    live = "\n".join(Run(["--check"], {}).out.getvalue().splitlines())
    run = Run(["--dev"], ENV)
    assert run.code == 0
    assert "Target schema: rr_dev" in run.out.getvalue()
    dev = "\n".join(run.conn.executed)
    tables = re.findall(r"CREATE TABLE rr\.(\w+)", live)
    assert tables
    assert re.findall(r"CREATE TABLE rr_dev\.(\w+)", dev) == tables
    assert not re.search(r"\brr\b", dev)
    assert not re.search(r"\b(GRANT|CREATE USER)\b|" + BACKEND_IDENTITY, dev)
    indexes = [b for b in run.conn.executed if "CREATE INDEX" in b]
    assert len(indexes) == live.count("CREATE INDEX")
    for batch in indexes:
        assert "object_id = OBJECT_ID('rr_dev." in batch


@pytest.mark.parametrize(
    "batch",
    [
        "IF 1 = 1 GRANT SELECT ON SCHEMA::rr TO [someone];",
        "EXEC('GRANT SELECT ON rr.a TO [someone]');",
        f"EXEC sp_addrolemember 'db_datareader', '{BACKEND_IDENTITY}';",
    ],
)
def test_dev_apply_drops_a_batch_that_could_give_access(
    tmp_path: Path, batch: str
) -> None:
    write_sql(tmp_path, {"001_a.sql": f"CREATE TABLE rr.a (x INT);\nGO\n{batch}"})
    run = Run(["--dev"], ENV, sql_dir=tmp_path)
    assert run.conn.executed == ["CREATE TABLE rr_dev.a (x INT);", DEV_ACCESS_QUERY]


def test_dev_apply_fails_when_the_database_already_gives_access() -> None:
    access = [(BACKEND_IDENTITY, "SELECT", "GRANT")]
    run = Run(["--dev"], ENV, conn=FakeConnection(access=access))
    assert run.code == 1
    assert "UNEXPECTED access" in run.err.getvalue()


def test_dev_verify_fails_when_rr_dev_has_no_tables() -> None:
    run = Run(["--verify", "--dev"], ENV, conn=FakeConnection(tables=[]))
    assert run.code == 1
    assert "no tables in rr_dev" in run.err.getvalue()


@pytest.mark.parametrize(
    ("access", "code"),
    [
        ([], 0),
        ([(BACKEND_IDENTITY, "SELECT", "DENY")], 0),
        ([("admin", "db_owner", "ROLE")], 0),
        ([(BACKEND_IDENTITY, "SELECT", "GRANT")], 1),
        ([("public", "SELECT", "GRANT_WITH_GRANT_OPTION")], 1),
        ([("someone", "db_datareader", "ROLE")], 1),
    ],
)
def test_dev_verify_fails_when_anyone_was_given_access_to_rr_dev(
    access: list[tuple[str, str, str]], code: int
) -> None:
    run = Run(["--verify", "--dev"], ENV, conn=FakeConnection(access=access))
    assert run.code == code
    assert ("UNEXPECTED access" in run.err.getvalue()) is bool(code)
    assert "SCHEMA_ID('rr_dev')" in run.conn.executed[1]
    assert BACKEND_IDENTITY not in run.conn.executed[1]
```

- [x] **Step 4:** `cd backend && poetry run pytest -q` — expected: collection error for `tests/test_apply_schema.py` (`cannot import name 'DEV_ACCESS_QUERY'`).
- [x] **Step 5:** `cd backend && poetry run pytest -q tests/store/test_schema.py tests/api/test_principal.py` — expected: `5 failed, 7 passed` (the live-schema case already passes).

## Task 2: the switch and the stores

- [x] **Step 1:** `backend/app/store/database.py`, after `Connect = Callable[[], Any]` and its blank line:

```python
LIVE_SCHEMA = "rr"
# Local runs only. The deployed apps' identity has no grant on it.
DEV_SCHEMA = "rr_dev"
```

- [x] **Step 2:** `backend/app/config.py`: add `from app.store.database import DEV_SCHEMA, LIVE_SCHEMA` below the `typing` import block; in `Settings` after `app_env: str` add

```python
    @property
    def sql_schema(self) -> str:
        return DEV_SCHEMA if self.app_env == "local" else LIVE_SCHEMA
```

and replace

```python
    if app_env == "local" and sql_server:
        raise ConfigError("APP_ENV=local is refused when SQL_SERVER is set")
```

with

```python
    # CONTAINER_APP_NAME is set by Azure Container Apps itself.
    deployed = env.get("CONTAINER_APP_NAME") or env.get("AZURE_CLIENT_ID")
    if app_env == "local" and deployed:
        raise ConfigError("APP_ENV=local is refused in a deployed app")
```

and after the two lines that raise `SQL_DATABASE is required when SQL_SERVER is set` add

```python
    # Only the platform variable counts: a laptop may well set AZURE_CLIENT_ID.
    if sql_server and app_env != "local" and not env.get("CONTAINER_APP_NAME"):
        raise ConfigError("SQL_SERVER needs APP_ENV=local outside a deployed app")
```

- [x] **Step 3:** `backend/app/main.py`, in `build_services` replace the `cache = TimeoutCache(...)`, `users = ...` and `bookmarks = ...` statements of the SQL branch with

```python
        schema = settings.sql_schema
        cache = TimeoutCache(
            SqlPlaceCache(connect, schema),
            CACHE_READ_TIMEOUT_S,
            CACHE_LOOKUP_TIMEOUT_S,
        )
        users = SqlUserStore(connect, schema)
        bookmarks = SqlBookmarkStore(connect, schema)
```

- [x] **Step 4:** `backend/app/store/cache.py`, `SqlPlaceCache`: the constructor becomes

```python
    def __init__(self, connect: Connect, schema: str) -> None:
        self._connect = connect
        self._schema = schema
```

and each SQL string changes as follows (old line, new lines):

```python
# get_places
f"SELECT {PLACE_COLUMNS} FROM rr.places WHERE id IN ({marks})",
# ->
f"SELECT {PLACE_COLUMNS} FROM {self._schema}.places"
f" WHERE id IN ({marks})",

# _search
"SELECT place_id FROM rr.search_results WHERE search_id = ? ORDER BY rank",
# ->
f"SELECT place_id FROM {self._schema}.search_results"
" WHERE search_id = ? ORDER BY rank",

# get_search
" FROM rr.searches WHERE search_key = ? AND created_at > ?"
# ->
f" FROM {self._schema}.searches"
" WHERE search_key = ? AND created_at > ?"

# get_search_by_id
" FROM rr.searches WHERE id = ? AND user_id = ?",
# ->
f" FROM {self._schema}.searches WHERE id = ? AND user_id = ?",

# save, places
"MERGE rr.places WITH (HOLDLOCK) AS t USING (SELECT ? AS id) AS s"
# ->
f"MERGE {self._schema}.places WITH (HOLDLOCK) AS t"
" USING (SELECT ? AS id) AS s"

# save, searches
"INSERT INTO rr.searches (id, user_id, query, origin, search_key,"
# ->
f"INSERT INTO {self._schema}.searches"
" (id, user_id, query, origin, search_key,"

# save, results
"INSERT INTO rr.search_results (search_id, place_id, rank)"
# ->
f"INSERT INTO {self._schema}.search_results"
" (search_id, place_id, rank)"
```

- [x] **Step 5:** `backend/app/store/users.py`, `SqlUserStore`: delete its docstring (`"""Not testable offline; checked by the live gate."""`, no longer true); the constructor becomes

```python
    def __init__(self, connect: Connect, schema: str, clock: Clock = utcnow) -> None:
        super().__init__(clock)
        self._connect = connect
        self._schema = schema
```

and `"MERGE rr.users WITH (HOLDLOCK) AS t USING (SELECT ? AS id) AS s"` becomes

```python
f"MERGE {self._schema}.users WITH (HOLDLOCK) AS t"
" USING (SELECT ? AS id) AS s"
```

- [x] **Step 6:** `backend/app/store/bookmarks.py`, `SqlBookmarkStore`: the constructor becomes

```python
    def __init__(self, connect: Connect, schema: str) -> None:
        self._connect = connect
        self._schema = schema
```

and:

```python
# saved
f"SELECT {PLACE_COLUMNS}, b.saved_at FROM rr.bookmarks b"
" JOIN rr.places p ON p.id = b.place_id WHERE b.user_id = ?"
# ->
f"SELECT {PLACE_COLUMNS}, b.saved_at FROM {self._schema}.bookmarks b"
f" JOIN {self._schema}.places p ON p.id = b.place_id"
" WHERE b.user_id = ?"

# save, the existence check
cur.execute("SELECT 1 FROM rr.places WHERE id = ?", (place_id,))
# ->
cur.execute(
    f"SELECT 1 FROM {self._schema}.places WHERE id = ?", (place_id,)
)

# save, the merge
"MERGE rr.bookmarks WITH (HOLDLOCK) AS t"
# ->
f"MERGE {self._schema}.bookmarks WITH (HOLDLOCK) AS t"

# remove
"DELETE FROM rr.bookmarks WHERE user_id = ? AND place_id = ?",
# ->
f"DELETE FROM {self._schema}.bookmarks"
" WHERE user_id = ? AND place_id = ?",
```

## Task 3: the schema tool

- [x] **Step 1:** `backend/sql/001_rr_schema.sql`, the two index guards become

```sql
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_rr_searches_key'
               AND object_id = OBJECT_ID('rr.searches'))
```

```sql
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_rr_searches_user'
               AND object_id = OBJECT_ID('rr.searches'))
```

- [x] **Step 2:** `backend/sql/004_bookmarks.sql`, the index guard becomes

```sql
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_rr_bookmarks_user'
               AND object_id = OBJECT_ID('rr.bookmarks'))
```

- [x] **Step 3:** `backend/tools/apply_schema.py`. The import becomes `from app.store.database import DEV_SCHEMA, LIVE_SCHEMA, is_transient_connect_error`. After `SCHEMA_GRANTS_QUERY` add

```python
LIVE_NAME = re.compile(rf"\b{LIVE_SCHEMA}\b")
ACCESS_STATEMENT = re.compile(
    r"\b(GRANT|DENY|REVOKE|CREATE\s+USER|ALTER\s+ROLE)\b", re.IGNORECASE
)
DEV_TABLE_COUNTS_QUERY = LIVE_NAME.sub(DEV_SCHEMA, TABLE_COUNTS_QUERY)
# Everything that would let a principal use the dev schema without being a
# database admin: a grant on it or on one of its objects, a database-wide
# permission other than connecting and viewing definitions, or a role.
DEV_ACCESS_QUERY = (
    "SELECT pr.name, pe.permission_name, pe.state_desc "
    "FROM sys.database_permissions pe JOIN sys.database_principals pr "
    "ON pr.principal_id = pe.grantee_principal_id "
    f"WHERE (pe.class = 3 AND pe.major_id = SCHEMA_ID('{DEV_SCHEMA}')) "
    f"OR (pe.class = 1 AND OBJECT_SCHEMA_NAME(pe.major_id) = '{DEV_SCHEMA}') "
    "OR (pe.class = 0 AND pe.permission_name <> 'CONNECT' "
    "AND pe.permission_name NOT LIKE 'VIEW %') "
    "UNION ALL SELECT m.name, r.name, 'ROLE' "
    "FROM sys.database_role_members rm "
    "JOIN sys.database_principals r ON r.principal_id = rm.role_principal_id "
    "JOIN sys.database_principals m ON m.principal_id = rm.member_principal_id"
)
```

Before `def scrub` add

```python
def dev_plan(plan: Plan) -> Plan:
    """The same tables and indexes in the dev schema, without any grant."""
    renamed = [
        (
            name,
            [
                LIVE_NAME.sub(DEV_SCHEMA, batch)
                for batch in batches
                if not ACCESS_STATEMENT.search(batch) and BACKEND_IDENTITY not in batch
            ],
        )
        for name, batches in plan
    ]
    return [(name, batches) for name, batches in renamed if batches]
```

Before `def read_settings` add

```python
def check_dev_access(conn: Any, out: TextIO, err: TextIO) -> int:
    access = execute(conn, DEV_ACCESS_QUERY)
    if access is None:
        return 0
    print_rows(access, out)
    given = sorted(
        {
            name
            for name, permission, state in access[1]
            if state != "DENY" and (state, permission) != ("ROLE", "db_owner")
        }
    )
    if given:
        print(f"UNEXPECTED access to {DEV_SCHEMA}: {', '.join(given)}", file=err)
        return 1
    return 0


def verify_dev(conn: Any, out: TextIO, err: TextIO) -> int:
    database = execute(conn, DATABASE_NAME_QUERY)
    name = database[1][0][0] if database else "unknown"
    print(f"Connected. Database reached: {name}", file=out)
    code = check_dev_access(conn, out, err)
    counts = execute(conn, DEV_TABLE_COUNTS_QUERY)
    if counts is not None:
        print_rows(counts, out)
    if not counts or not counts[1]:
        print(f"MISSING: no tables in {DEV_SCHEMA}; run --dev first", file=err)
        return 1
    return code
```

Replace `parse_mode` with

```python
def parse_mode(argv: Sequence[str]) -> tuple[str, bool] | None:
    parser = argparse.ArgumentParser(prog="apply-schema.sh")
    group = parser.add_mutually_exclusive_group()
    for flag in ("dry-run", "check", "verify"):
        group.add_argument(f"--{flag}", dest="mode", action="store_const", const=flag)
    parser.add_argument("--dev", action="store_true")
    try:
        args = parser.parse_args(argv)
    except SystemExit:
        return None
    return args.mode or "apply", args.dev
```

In `main` replace

```python
    mode = parse_mode(argv)
    if mode is None:
        return 2
```

with

```python
    parsed = parse_mode(argv)
    if parsed is None:
        return 2
    mode, dev = parsed
```

after the `try/except SchemaError` block that loads the plan add

```python
    if dev:
        plan = dev_plan(plan)
```

replace `            return verify(conn, out, err)` with `            return (verify_dev if dev else verify)(conn, out, err)`, replace `        return apply_plan(conn, plan, settings, out, err)` with

```python
        code = apply_plan(conn, plan, settings, out, err)
        if code == 0 and dev:
            return check_dev_access(conn, out, err)
        return code
```

and after `        print(f"Target database: {settings.database}", file=out)` add

```python
        print(f"Target schema: {DEV_SCHEMA if dev else LIVE_SCHEMA}", file=out)
```

- [x] **Step 4:** `scripts/apply-schema.sh`: the usage comment becomes `# Usage: ./scripts/apply-schema.sh [--dry-run | --check | --verify] [--dev]`.
- [x] **Step 5:** `cd backend && poetry run pytest -q && poetry run ruff check . && poetry run ruff format --check . && poetry run pyright` — expected: `215 passed`, `All checks passed!`, `46 files already formatted`, `0 errors`.
- [x] **Step 6:** `./scripts/apply-schema.sh --dry-run --dev` — expected: `001_rr_schema.sql`, `002_users.sql`, `004_bookmarks.sql`. `./scripts/apply-schema.sh --check --dev | grep -c -E 'GRANT|rr\.'` — expected: `0`.

## Task 4: docs

- [x] **Step 1:** `docs/development.md`, replace the two table rows with

```markdown
| `SQL_SERVER`, `SQL_DATABASE` | optional | Azure SQL cache and user store (schema `rr` in a deployed app, `rr_dev` with `APP_ENV=local`; outside a deployed app they are refused without `APP_ENV=local`); unset means in memory |
```

```markdown
| `APP_ENV` | optional | `local` is for local runs: a request without the Easy Auth headers becomes a fixed dev user and, with `SQL_SERVER` set, every read and write goes to schema `rr_dev`, never `rr`. Refused in a deployed app (`CONTAINER_APP_NAME` or `AZURE_CLIENT_ID` set) |
```

- [x] **Step 2:** same file, after the `curl` code block of the local api, add

````markdown
A local run with the database uses `rr_dev`, built once by the owner (`./scripts/apply-schema.sh --dev`). With `SQL_SERVER`, `SQL_DATABASE` and the Places key in the shell, after `az login`, from `backend/` (on macOS the SQL driver needs Homebrew OpenSSL, hence the variable and the direct `python`):

```bash
APP_ROLE=api APP_ENV=local DYLD_LIBRARY_PATH="$(brew --prefix openssl@3)/lib" \
  .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

and from `frontend/`: `API_URL=http://127.0.0.1:8000 ALLOW_ANONYMOUS=true npm run dev -- -H 127.0.0.1 --port 3000`.
````

- [x] **Step 3:** same file, in the paragraph "The schema scripts in `backend/sql/` are idempotent ..." append: ` With \`--dev\` the same scripts build \`rr_dev\` for local runs, without any grant, and \`--verify --dev\` fails if anyone has been given access to it.`
- [x] **Step 4:** `AGENTS.md`, the gotcha starting `` - `backend/sql/` scripts ``: after "`--verify` checks the backend identity's rights" add "; `--dev` targets `rr_dev`, the schema of local runs, which has no grants".
- [x] **Step 5:** `grep -rn "refused when .SQL_SERVER" backend docs/development.md AGENTS.md` — expected: no output.

## Task 5: gates

- [ ] Set this plan's and the spec's `Status` to `done (PR #n)`.
- [ ] Branch audit (`auditing-branch-changes`), `./scripts/ci-local.sh`, draft PR with `Comments:` lines for `backend/app/store/database.py` (why the dev schema is safe), `backend/app/config.py` (who sets the variable), `backend/tools/apply_schema.py` (what the query must catch), ready after the draft CI, hand over.
- [ ] **Next Deploy:** the deployed apps now refuse to start without `CONTAINER_APP_NAME`. Microsoft Learn documents it, and its presence in the two apps is first proved by this Deploy's health check. A revision failing with "SQL_SERVER needs APP_ENV=local outside a deployed app" means it is missing; the previous revision keeps serving.
- [ ] **Owner gate 1** (after merge, `SQL_SERVER` and `SQL_DATABASE` in the shell): `./scripts/apply-schema.sh --dev` prints `Target schema: rr_dev` and `done: 9 batches in 3 files`, then the access check, exit 0; `./scripts/apply-schema.sh --verify --dev` shows no access rows except `db_owner` members, the five tables, exit 0.
- [ ] **Owner gate 2** (local run, the spec's "Live check"): a search and a Save work without any header; `--verify --dev` shows rows; `--verify` shows the same `bookmarks` count as before.
