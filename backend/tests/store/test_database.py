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
    setattr(driver, "connect", driver_connect)
    setattr(driver, "OperationalError", OperationalError)
    monkeypatch.setitem(sys.modules, "mssql_python", driver)

    connect = make_connect("server", "db", None, sleep=lambda _: None)
    if connects == 3:
        assert connect() == "connection"
    else:
        with pytest.raises(type(failure)):
            connect()
    assert len(calls) == connects
