import argparse
import os
import re
import struct
import sys
import time
from collections.abc import Callable, Mapping, Sequence
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TextIO

from app.store.database import DEV_SCHEMA, LIVE_SCHEMA, is_transient_connect_error

SQL_DIR = Path(__file__).resolve().parent.parent / "sql"
FILE_NAME = re.compile(r"^\d{3}_[a-z0-9_]+\.sql$")
GO_LINE = re.compile(r"^\s*go\s*$", re.IGNORECASE)
GO_WITH_ARGUMENT = re.compile(r"^\s*go\s+\S", re.IGNORECASE)

SQL_SCOPE = "https://database.windows.net/.default"
SQL_COPT_SS_ACCESS_TOKEN = 1256
CONNECT_ATTEMPTS = 8
CONNECT_WAIT_SECONDS = 15.0

BACKEND_IDENTITY = "id-restaurant-researcher-backend"
REQUIRED_PERMISSIONS = frozenset({"INSERT", "SELECT", "UPDATE"})

DATABASE_NAME_QUERY = "SELECT DB_NAME()"
TABLE_COUNTS_QUERY = (
    "SELECT t.name AS table_name, SUM(p.rows) AS row_count "
    "FROM sys.tables t JOIN sys.partitions p "
    "ON p.object_id = t.object_id AND p.index_id IN (0, 1) "
    "WHERE t.schema_id = SCHEMA_ID('rr') GROUP BY t.name ORDER BY t.name"
)
SCHEMA_GRANTS_QUERY = (
    "SELECT pr.name, pe.permission_name, pe.state_desc "
    "FROM sys.database_permissions pe JOIN sys.database_principals pr "
    "ON pr.principal_id = pe.grantee_principal_id "
    "WHERE pe.class = 3 AND pe.major_id = SCHEMA_ID('rr') "
    "ORDER BY pr.name, pe.permission_name"
)
LIVE_NAME = re.compile(rf"\b{LIVE_SCHEMA}\b")
ACCESS_STATEMENT = re.compile(
    r"\b(GRANT|DENY|REVOKE|CREATE\s+USER|ALTER\s+ROLE)\b", re.IGNORECASE
)
DEV_TABLE_COUNTS_QUERY = LIVE_NAME.sub(DEV_SCHEMA, TABLE_COUNTS_QUERY)
# Everything that would let a principal use the dev schema without being a
# database admin: a grant on it or on one of its objects, a database-wide
# permission other than connecting and viewing definitions, or a role.
DEV_ACCESS_QUERY = (
    # permission_name has the catalog's own collation; the role names it is
    # unioned with have the database's, and SQL Server refuses the mix.
    "SELECT pr.name, pe.permission_name COLLATE DATABASE_DEFAULT, pe.state_desc "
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

Connect = Callable[[str], Any]
Plan = list[tuple[str, list[str]]]


class SchemaError(Exception):
    pass


@dataclass(frozen=True)
class Settings:
    server: str
    database: str


def list_sql_files(directory: Path) -> list[Path]:
    files = sorted(p for p in directory.iterdir() if p.suffix == ".sql")
    if not files:
        raise SchemaError(f"no .sql files in {directory.name}/")
    prefixes: dict[str, str] = {}
    for path in files:
        if not FILE_NAME.match(path.name):
            raise SchemaError(f"bad file name {path.name}: expected NNN_name.sql")
        prefix = path.name[:3]
        if prefix in prefixes:
            raise SchemaError(
                f"{path.name} and {prefixes[prefix]} share the prefix {prefix}"
            )
        prefixes[prefix] = path.name
    return files


def split_batches(text: str, name: str) -> list[str]:
    batches: list[str] = []
    current: list[str] = []

    def flush() -> None:
        batch = "\n".join(current).strip()
        if batch:
            batches.append(batch)
        current.clear()

    for number, line in enumerate(text.splitlines(), start=1):
        if GO_LINE.match(line):
            flush()
        elif GO_WITH_ARGUMENT.match(line):
            raise SchemaError(
                f"{name} line {number}: GO with an argument is not supported"
            )
        else:
            current.append(line)
    flush()
    return batches


def load_plan(directory: Path) -> Plan:
    return [
        (path.name, split_batches(path.read_text(encoding="utf-8"), path.name))
        for path in list_sql_files(directory)
    ]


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


def scrub(message: str, server: str) -> str:
    host = server.removeprefix("tcp:").split(",")[0]
    for name in sorted({server, host}, key=len, reverse=True):
        if name:
            message = message.replace(name, "<server>")
    return message


def report_failure(step: str, exc: Exception, server: str, err: TextIO) -> int:
    message = scrub(str(exc), server)
    print(f"FAILED {step}: {type(exc).__name__}: {message}", file=err)
    return 1


def open_connection(conn_str: str) -> Any:
    import mssql_python  # imported here so tests never load the driver
    from azure.identity import AzureCliCredential

    token = AzureCliCredential().get_token(SQL_SCOPE).token.encode("UTF-16-LE")
    token_struct = struct.pack(f"<I{len(token)}s", len(token), token)
    return mssql_python.connect(
        conn_str,
        autocommit=True,
        attrs_before={SQL_COPT_SS_ACCESS_TOKEN: token_struct},
    )


def connect_with_retry(
    connect: Connect,
    conn_str: str,
    say: Callable[[str], None],
    sleep: Callable[[float], None],
    wait: float,
    retriable: Callable[[Exception], bool],
) -> Any:
    for attempt in range(1, CONNECT_ATTEMPTS):
        try:
            return connect(conn_str)
        except Exception as exc:
            if not retriable(exc):
                raise
            say(f"database is resuming, attempt {attempt}/{CONNECT_ATTEMPTS}")
            sleep(wait)
    return connect(conn_str)


def execute(conn: Any, sql: str) -> tuple[list[str], list[tuple[Any, ...]]] | None:
    cursor = conn.cursor()
    try:
        cursor.execute(sql)
        if cursor.description is None:
            return None
        columns = [column[0] for column in cursor.description]
        return columns, [tuple(row) for row in cursor.fetchall()]
    finally:
        cursor.close()


def print_rows(result: tuple[list[str], list[tuple[Any, ...]]], out: TextIO) -> None:
    columns, rows = result
    print("\t".join(columns), file=out)
    for row in rows:
        print("\t".join(str(value) for value in row), file=out)


def apply_plan(
    conn: Any, plan: Plan, settings: Settings, out: TextIO, err: TextIO
) -> int:
    total = 0
    for name, batches in plan:
        for number, batch in enumerate(batches, start=1):
            print(f"apply {name} batch {number}/{len(batches)}", file=out)
            try:
                result = execute(conn, batch)
            except Exception as exc:
                step = f"{name} batch {number}/{len(batches)}"
                return report_failure(step, exc, settings.server, err)
            if result is not None:
                print_rows(result, out)
            total += 1
    print(f"done: {total} batches in {len(plan)} files", file=out)
    return 0


def verify(conn: Any, out: TextIO, err: TextIO) -> int:
    database = execute(conn, DATABASE_NAME_QUERY)
    name = database[1][0][0] if database else "unknown"
    print(f"Connected. Database reached: {name}", file=out)
    counts = execute(conn, TABLE_COUNTS_QUERY)
    grants = execute(conn, SCHEMA_GRANTS_QUERY)
    for result in (counts, grants):
        if result is not None:
            print_rows(result, out)
    granted = {
        row[1]
        for row in (grants[1] if grants else [])
        if row[0] == BACKEND_IDENTITY and row[2] == "GRANT"
    }
    missing = sorted(REQUIRED_PERMISSIONS - granted)
    if missing:
        print(f"MISSING grants for {BACKEND_IDENTITY}: {', '.join(missing)}", file=err)
        return 1
    return 0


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


def read_settings(env: Mapping[str, str]) -> Settings | list[str]:
    missing = [key for key in ("SQL_SERVER", "SQL_DATABASE") if not env.get(key)]
    if missing:
        return missing
    return Settings(server=env["SQL_SERVER"], database=env["SQL_DATABASE"])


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


def main(
    argv: Sequence[str],
    env: Mapping[str, str] = os.environ,
    connect: Connect = open_connection,
    sql_dir: Path = SQL_DIR,
    sleep: Callable[[float], None] = time.sleep,
    wait: float = CONNECT_WAIT_SECONDS,
    out: TextIO = sys.stdout,
    err: TextIO = sys.stderr,
) -> int:
    parsed = parse_mode(argv)
    if parsed is None:
        return 2
    mode, dev = parsed

    try:
        plan = load_plan(sql_dir)
    except SchemaError as exc:
        print(f"ERROR: {exc}", file=err)
        return 1
    if dev:
        plan = dev_plan(plan)

    if mode == "dry-run":
        for name, _ in plan:
            print(name, file=out)
        return 0
    if mode == "check":
        for name, batches in plan:
            for number, batch in enumerate(batches, start=1):
                print(f"-- {name} batch {number}/{len(batches)}", file=out)
                print(batch, file=out)
        return 0

    settings = read_settings(env)
    if isinstance(settings, list):
        print(f"ERROR: set {', '.join(settings)} in the environment", file=err)
        return 2
    if mode == "apply":
        print(f"Target database: {settings.database}", file=out)
        print(f"Target schema: {DEV_SCHEMA if dev else LIVE_SCHEMA}", file=out)

    conn_str = f"Server={settings.server};Database={settings.database};Encrypt=yes;"
    try:
        conn = connect_with_retry(
            connect,
            conn_str,
            lambda line: print(line, file=out),
            sleep,
            wait,
            is_transient_connect_error,
        )
    except Exception as exc:
        return report_failure("connect", exc, settings.server, err)
    step = mode
    try:
        with closing(conn):
            if mode == "verify":
                return (verify_dev if dev else verify)(conn, out, err)
            code = apply_plan(conn, plan, settings, out, err)
            if code == 0 and dev:
                step = "access check"
                return check_dev_access(conn, out, err)
            return code
    except Exception as exc:
        return report_failure(step, exc, settings.server, err)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
