import asyncio
import sqlite3
import threading
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest

from app.store.bookmarks import (
    BookmarkStore,
    InMemoryBookmarkStore,
    SqlBookmarkStore,
)
from app.store.cache import CachedPlace
from app.store.database import DEV_SCHEMA
from app.store.visits import (
    InMemoryVisitStore,
    SqlVisitStore,
    Visit,
    VisitItem,
    VisitStore,
)
from tests.fakes import gplace
from tools.apply_schema import SQL_DIR, dev_plan, load_plan

T0 = datetime(2026, 12, 19, 20, 0, tzinfo=UTC)
PLACES = ("p1", "p2", "p3")

NEGRONI = VisitItem("cocktail", "Negroni", 5)
RAMEN = VisitItem("dish", "Ramen", None)


def visit(vid: str = "v1", place: str = "p1", day: int = 10, **changes: Any) -> Visit:
    first = Visit(
        id=vid,
        place_id=place,
        visited_on=date(2026, 12, day),
        restaurant=4,
        vibe=None,
        staff=3,
        service=5,
        note="By the window",
        items=(NEGRONI, RAMEN),
    )
    return replace(first, **changes)


def at(minutes: int) -> datetime:
    return T0 + timedelta(minutes=minutes)


class World:
    """Places p1 to p3 and p1 on alice's and bob's Want to try."""

    def __init__(
        self,
        visits: VisitStore,
        bookmarks: BookmarkStore,
        save_again: Callable[[], None],
    ) -> None:
        self.visits = visits
        self.bookmarks = bookmarks
        self.save_again = save_again

    async def save(
        self, v: Visit, is_new: bool = True, user: str = "alice", minutes: int = 0
    ) -> str:
        return await self.visits.save(user, v, is_new, at(minutes))

    async def ids(self, user: str = "alice") -> list[str]:
        return [v.id for v in await self.visits.visits(user)]

    async def wanted(self, user: str = "alice") -> list[str]:
        return [s.cached.place.id for s in await self.bookmarks.saved(user)]


def memory_world() -> World:
    places = {pid: CachedPlace(gplace(pid), 5, T0, T0) for pid in PLACES}
    bookmarks = InMemoryBookmarkStore(places)

    def save_again() -> None:
        for user in ("alice", "bob"):
            bookmarks._saved[(user, "p1")] = T0

    save_again()
    return World(InMemoryVisitStore(places, bookmarks), bookmarks, save_again)


class SqlDatabase:
    """The tables of `backend/sql/`, renamed to rr_dev as `--dev` does."""

    def __init__(self, folder: Path) -> None:
        self._folder = folder
        with self.connect() as conn:
            for _, batches in dev_plan(load_plan(SQL_DIR)):
                for batch in batches:
                    if "CREATE TABLE" in batch:
                        table = batch[batch.index("CREATE TABLE") :]
                        conn.execute(
                            table.replace(f"REFERENCES {DEV_SCHEMA}.", "REFERENCES ")
                        )
            for column in ("photo_author", "photo_author_url", "photo_maps_url"):
                conn.execute(f"ALTER TABLE {DEV_SCHEMA}.places ADD COLUMN {column}")
            conn.executemany(
                f"INSERT INTO {DEV_SCHEMA}.places (id, name, fetched_at)"
                " VALUES (?, ?, ?)",
                [(pid, pid, T0.replace(tzinfo=None)) for pid in PLACES],
            )
        conn.close()
        self.save_again()

    def save_again(self) -> None:
        with self.connect() as conn:
            conn.executemany(
                f"INSERT INTO {DEV_SCHEMA}.bookmarks VALUES (?, 'p1', ?)"
                " ON CONFLICT DO NOTHING",
                [(user, T0.replace(tzinfo=None)) for user in ("alice", "bob")],
            )
        conn.close()

    def connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(
            self._folder / "main.db", detect_types=sqlite3.PARSE_DECLTYPES
        )
        conn.execute(f"ATTACH DATABASE '{self._folder / 'schema.db'}' AS {DEV_SCHEMA}")
        conn.execute("PRAGMA foreign_keys = ON")
        return conn


@pytest.fixture
def database(tmp_path: Path) -> SqlDatabase:
    sqlite3.register_adapter(datetime, lambda value: value.isoformat(" "))
    sqlite3.register_adapter(date, lambda value: value.isoformat())
    sqlite3.register_converter(
        "DATETIME2", lambda raw: datetime.fromisoformat(raw.decode())
    )
    sqlite3.register_converter("DATE", lambda raw: date.fromisoformat(raw.decode()))
    return SqlDatabase(tmp_path)


def sql_world(database: SqlDatabase) -> World:
    return World(
        SqlVisitStore(database.connect, DEV_SCHEMA),
        SqlBookmarkStore(database.connect, DEV_SCHEMA),
        database.save_again,
    )


@pytest.fixture(params=["memory", "sql"])
def w(request: pytest.FixtureRequest) -> World:
    if request.param == "memory":
        return memory_world()
    return sql_world(request.getfixturevalue("database"))


async def test_a_visit_comes_back_whole_with_its_lines_in_order(w: World) -> None:
    many = tuple(VisitItem("dish", f"Dish {n}", 1 + n % 5) for n in range(12))
    bare = visit(
        "v2", restaurant=None, staff=None, service=None, note=None, items=(), day=9
    )
    assert await w.save(visit(items=many)) == "saved"
    assert await w.save(bare) == "saved"
    assert await w.visits.visits("alice") == [visit(items=many), bare]


async def test_visits_and_places_come_latest_first(w: World) -> None:
    await w.save(visit("a", "p1", day=10), minutes=0)
    await w.save(visit("b", "p2", day=12), minutes=1)
    await w.save(visit("c", "p3", day=12), minutes=2)
    await w.save(visit("d", "p1", day=1), minutes=3)
    assert await w.ids() == ["c", "b", "a", "d"]
    assert [c.place.id for c in await w.visits.places("alice")] == ["p3", "p2", "p1"]


async def test_a_new_visit_takes_only_that_place_off_only_that_list(w: World) -> None:
    await w.save(visit("a", "p2"))
    assert await w.wanted() == ["p1"]
    await w.save(visit("b", "p1"))
    assert await w.wanted() == []
    assert await w.wanted("bob") == ["p1"]


async def test_a_retry_updates_the_visit_and_clears_want_to_try_again(
    w: World,
) -> None:
    await w.save(visit("a"), minutes=0)
    await w.save(visit("b"), minutes=1)
    w.save_again()
    retried = visit("a", items=(RAMEN,))
    assert await w.save(retried, minutes=2) == "saved"
    assert await w.visits.visits("alice") == [visit("b"), retried]
    assert await w.wanted() == []


async def test_an_edit_replaces_only_that_visit_and_leaves_want_to_try(
    w: World,
) -> None:
    await w.save(visit("other", day=20))
    await w.save(visit())
    w.save_again()
    edited = visit(day=2, restaurant=None, note=None, items=(RAMEN,))
    assert await w.save(edited, is_new=False, minutes=1) == "saved"
    assert await w.visits.visits("alice") == [visit("other", day=20), edited]
    assert await w.wanted() == ["p1"]


async def test_delete_removes_only_that_visit(w: World) -> None:
    await w.save(visit("a"))
    await w.save(visit("b"), minutes=1)
    await w.visits.delete("alice", "a")
    assert await w.visits.visits("alice") == [visit("b")]


async def test_a_visit_cannot_move_to_another_place(w: World) -> None:
    await w.save(visit(place="p2"))
    assert await w.save(visit(place="p1"), minutes=1) == "other place"
    assert await w.visits.visits("alice") == [visit(place="p2")]
    assert await w.wanted() == ["p1"]


async def test_an_edit_of_a_deleted_visit_does_not_bring_it_back(w: World) -> None:
    await w.save(visit())
    await w.visits.delete("alice", "v1")
    await w.visits.delete("alice", "v1")
    assert await w.save(visit(), is_new=False, minutes=1) == "no visit"
    assert await w.ids() == []


@pytest.mark.parametrize("is_new", [True, False])
async def test_an_id_of_someone_else_changes_nothing(w: World, is_new: bool) -> None:
    await w.save(visit())
    stolen = visit(note="mine now")
    assert await w.save(stolen, is_new, user="bob", minutes=1) == "no visit"
    await w.visits.delete("bob", "v1")
    assert await w.visits.visits("alice") == [visit()]
    assert await w.ids("bob") == []
    assert await w.visits.places("bob") == []
    assert await w.wanted("bob") == ["p1"]


async def test_a_visit_to_an_unknown_place_is_refused(w: World) -> None:
    assert await w.save(visit(place="nope")) == "unknown place"
    assert await w.ids() == []


async def test_a_rated_place_is_found_for_its_visitor_only(w: World) -> None:
    await w.save(visit())
    found = await w.visits.rated("alice", "p1")
    assert found is not None and found.place.id == "p1"
    assert await w.visits.rated("alice", "p2") is None
    assert await w.visits.rated("bob", "p1") is None


async def test_a_save_that_fails_on_the_last_line_changes_nothing(
    database: SqlDatabase,
) -> None:
    w = sql_world(database)
    await w.save(visit())
    w.save_again()
    broken = visit(note="half", items=(RAMEN, VisitItem("dish", "Gyoza", 6)))
    with pytest.raises(sqlite3.IntegrityError):
        await w.save(broken, minutes=1)
    assert await w.visits.visits("alice") == [visit()]
    assert await w.wanted() == ["p1"]


@pytest.mark.parametrize("call", ["save", "delete"])
async def test_a_call_that_was_given_up_changes_nothing(
    database: SqlDatabase, call: str
) -> None:
    w = sql_world(database)
    await w.save(visit())
    w.save_again()
    awake = threading.Event()

    def connect_when_awake() -> sqlite3.Connection:
        awake.wait()
        return database.connect()

    waking = SqlVisitStore(connect_when_awake, DEV_SCHEMA)
    work = (
        waking.save("alice", visit(note="late"), True, at(1))
        if call == "save"
        else waking.delete("alice", "v1")
    )
    with pytest.raises(TimeoutError):
        await asyncio.wait_for(work, 0.05)
    awake.set()
    await asyncio.get_running_loop().shutdown_default_executor()

    conn = database.connect()
    notes = conn.execute(f"SELECT note FROM {DEV_SCHEMA}.visits").fetchall()
    wanted = conn.execute(f"SELECT user_id FROM {DEV_SCHEMA}.bookmarks").fetchall()
    conn.close()
    assert notes == [("By the window",)]
    assert sorted(wanted) == [("alice",), ("bob",)]
