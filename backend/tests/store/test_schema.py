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
    await services.visits.visits("u")

    assert len(conn.executed) == 14
    for sql in conn.executed:
        assert re.search(rf"\b{schema}\.", sql), sql
        assert not re.search(rf"\b{other}\.", sql), sql
