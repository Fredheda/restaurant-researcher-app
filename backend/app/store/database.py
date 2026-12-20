"""Passwordless Azure SQL connections with `mssql-python` (no ODBC package).

Deployed, `AZURE_CLIENT_ID` names the app's user-assigned identity and
`ActiveDirectoryMSI` is used; locally, `ActiveDirectoryDefault` picks up
`az login`.

A paused serverless database resumes on the first connect and fails that
attempt while it does, so `make_connect` retries the connect (never a query).
"""

import asyncio
import logging
import threading
import time
from collections.abc import Callable
from typing import Any, TypeVar

logger = logging.getLogger(__name__)

Connect = Callable[[], Any]
T = TypeVar("T")

LIVE_SCHEMA = "rr"
# Local runs only. The deployed apps' identity has no grant on it.
DEV_SCHEMA = "rr_dev"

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


def is_transient_connect_error(error: Exception) -> bool:
    is_operational = any(
        cls.__name__ == "OperationalError" for cls in type(error).__mro__
    )
    return is_operational and not is_config_error(error)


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

    return with_retry(connect, is_transient_connect_error, sleep)


async def run_transaction(
    connect: Connect, work: Callable[[Any], T], undo_if_cancelled: bool = False
) -> T:
    """`work(cursor)` in one transaction, in a thread because the driver is
    synchronous. Closing without a commit rolls back. A cancelled wait does not
    stop the thread: with `undo_if_cancelled` it then rolls back, else it still
    commits."""
    cancelled = threading.Event()

    def job() -> T:
        conn = connect()
        try:
            result = work(conn.cursor())
            if undo_if_cancelled and cancelled.is_set():
                raise TimeoutError("given up before the commit")
            conn.commit()
            return result
        finally:
            conn.close()

    try:
        return await asyncio.to_thread(job)
    except asyncio.CancelledError:
        cancelled.set()
        raise
