"""A user's visits ("Been"): stars for the place and for each dish.

Visits sort by visit date, then by when they were created, newest first. Both
stores give the same answers: `tests/store/test_visits.py` runs on each.
"""

from collections.abc import Mapping
from dataclasses import dataclass, replace
from datetime import date, datetime
from typing import Any, Literal, Protocol

from app.store.bookmarks import InMemoryBookmarkStore, delete_bookmark
from app.store.cache import PLACE_COLUMNS, CachedPlace, row_to_place
from app.store.database import Connect, run_transaction

ItemKind = Literal["dish", "cocktail"]
SaveOutcome = Literal["saved", "no visit", "other place", "unknown place"]


@dataclass(frozen=True)
class VisitItem:
    kind: ItemKind
    name: str
    stars: int | None


@dataclass(frozen=True)
class Visit:
    id: str
    place_id: str
    visited_on: date
    restaurant: int | None
    vibe: int | None
    staff: int | None
    service: int | None
    note: str | None
    items: tuple[VisitItem, ...]


class VisitStore(Protocol):
    async def visits(self, user_id: str) -> list[Visit]: ...

    async def places(self, user_id: str) -> list[CachedPlace]:
        """The visited places, the one with the latest visit first."""
        ...

    async def rated(self, user_id: str, place_id: str) -> CachedPlace | None:
        """The place, if the user has a visit there."""
        ...

    async def save(
        self, user_id: str, visit: Visit, is_new: bool, now: datetime
    ) -> SaveOutcome:
        """Create or replace one visit. With `is_new` the place also leaves
        Want to try; without it a missing visit is "no visit", as is an id of
        someone else. A cancelled save stores nothing."""
        ...

    async def delete(self, user_id: str, visit_id: str) -> None: ...


@dataclass(frozen=True)
class _Row:
    user_id: str
    visit: Visit
    created_at: datetime


class InMemoryVisitStore:
    def __init__(
        self, places: Mapping[str, CachedPlace], bookmarks: InMemoryBookmarkStore
    ) -> None:
        self._places = places
        self._bookmarks = bookmarks
        self._rows: dict[str, _Row] = {}

    async def visits(self, user_id: str) -> list[Visit]:
        mine = [row for row in self._rows.values() if row.user_id == user_id]
        by_id = sorted(mine, key=lambda row: row.visit.id)
        newest_first = sorted(
            by_id, key=lambda row: (row.visit.visited_on, row.created_at), reverse=True
        )
        return [row.visit for row in newest_first]

    async def places(self, user_id: str) -> list[CachedPlace]:
        ids = dict.fromkeys(v.place_id for v in await self.visits(user_id))
        return [self._places[place_id] for place_id in ids]

    async def rated(self, user_id: str, place_id: str) -> CachedPlace | None:
        visited = {v.place_id for v in await self.visits(user_id)}
        return self._places[place_id] if place_id in visited else None

    async def save(
        self, user_id: str, visit: Visit, is_new: bool, now: datetime
    ) -> SaveOutcome:
        row = self._rows.get(visit.id)
        if row is None:
            if not is_new:
                return "no visit"
            if visit.place_id not in self._places:
                return "unknown place"
            self._rows[visit.id] = _Row(user_id, visit, now)
        else:
            if row.user_id != user_id:
                return "no visit"
            if row.visit.place_id != visit.place_id:
                return "other place"
            self._rows[visit.id] = replace(row, visit=visit)
        if is_new:
            await self._bookmarks.remove(user_id, visit.place_id)
        return "saved"

    async def delete(self, user_id: str, visit_id: str) -> None:
        row = self._rows.get(visit_id)
        if row is not None and row.user_id == user_id:
            del self._rows[visit_id]


class SqlVisitStore:
    def __init__(self, connect: Connect, schema: str) -> None:
        self._connect = connect
        self._schema = schema

    async def visits(self, user_id: str) -> list[Visit]:
        def work(cur: Any) -> list[Visit]:
            # One statement, so an edit that commits meanwhile cannot pair a
            # visit with the lines of its other version.
            cur.execute(
                "SELECT v.id, v.place_id, v.visited_on, v.restaurant, v.vibe,"
                " v.staff, v.service, v.note, i.kind, i.name, i.stars"
                f" FROM {self._schema}.visits v"
                f" LEFT JOIN {self._schema}.visit_items i ON i.visit_id = v.id"
                " WHERE v.user_id = ?"
                " ORDER BY v.visited_on DESC, v.created_at DESC, v.id, i.position",
                (user_id,),
            )
            found: dict[str, Visit] = {}
            for row in cur.fetchall():
                visit = found.get(row[0]) or Visit(*row[:8], items=())
                if row[8] is not None:
                    item = VisitItem(row[8], row[9], row[10])
                    visit = replace(visit, items=(*visit.items, item))
                found[visit.id] = visit
            return list(found.values())

        return await run_transaction(self._connect, work)

    async def places(self, user_id: str) -> list[CachedPlace]:
        def work(cur: Any) -> list[CachedPlace]:
            cur.execute(
                f"SELECT {PLACE_COLUMNS} FROM {self._schema}.places p"
                " JOIN (SELECT id AS visit_id, place_id, visited_on, created_at,"
                " ROW_NUMBER() OVER (PARTITION BY place_id"
                " ORDER BY visited_on DESC, created_at DESC, id) AS newest"
                f" FROM {self._schema}.visits WHERE user_id = ?) v"
                " ON v.place_id = p.id AND v.newest = 1"
                " ORDER BY v.visited_on DESC, v.created_at DESC, v.visit_id",
                (user_id,),
            )
            return [row_to_place(row) for row in cur.fetchall()]

        return await run_transaction(self._connect, work)

    async def rated(self, user_id: str, place_id: str) -> CachedPlace | None:
        def work(cur: Any) -> CachedPlace | None:
            cur.execute(
                f"SELECT {PLACE_COLUMNS} FROM {self._schema}.places"
                f" WHERE id = ? AND EXISTS (SELECT 1 FROM {self._schema}.visits"
                " WHERE user_id = ? AND place_id = ?)",
                (place_id, user_id, place_id),
            )
            row = cur.fetchone()
            return row_to_place(row) if row is not None else None

        return await run_transaction(self._connect, work)

    async def save(
        self, user_id: str, visit: Visit, is_new: bool, now: datetime
    ) -> SaveOutcome:
        stamp = now.replace(tzinfo=None)
        values = (
            visit.visited_on,
            visit.restaurant,
            visit.vibe,
            visit.staff,
            visit.service,
            visit.note,
            stamp,
        )

        def work(cur: Any) -> SaveOutcome:
            cur.execute(
                f"SELECT user_id, place_id FROM {self._schema}.visits WHERE id = ?",
                (visit.id,),
            )
            row = cur.fetchone()
            if row is None:
                if not is_new:
                    return "no visit"
                cur.execute(
                    f"SELECT 1 FROM {self._schema}.places WHERE id = ?",
                    (visit.place_id,),
                )
                if cur.fetchone() is None:
                    return "unknown place"
                cur.execute(
                    f"INSERT INTO {self._schema}.visits (id, user_id, place_id,"
                    " visited_on, restaurant, vibe, staff, service, note,"
                    " updated_at, created_at)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (visit.id, user_id, visit.place_id, *values, stamp),
                )
            else:
                if row[0] != user_id:
                    return "no visit"
                if row[1] != visit.place_id:
                    return "other place"
                # First, so that a second edit of this visit waits here until the
                # commit and cannot mix its lines with these.
                cur.execute(
                    f"UPDATE {self._schema}.visits SET visited_on = ?,"
                    " restaurant = ?, vibe = ?, staff = ?, service = ?, note = ?,"
                    " updated_at = ? WHERE id = ? AND user_id = ?",
                    (*values, visit.id, user_id),
                )
                cur.execute(
                    f"DELETE FROM {self._schema}.visit_items WHERE visit_id = ?",
                    (visit.id,),
                )
            for position, item in enumerate(visit.items):
                cur.execute(
                    f"INSERT INTO {self._schema}.visit_items"
                    " (visit_id, position, kind, name, stars)"
                    " VALUES (?, ?, ?, ?, ?)",
                    (visit.id, position, item.kind, item.name, item.stars),
                )
            if is_new:
                delete_bookmark(cur, self._schema, user_id, visit.place_id)
            return "saved"

        return await run_transaction(self._connect, work, undo_if_cancelled=True)

    async def delete(self, user_id: str, visit_id: str) -> None:
        def work(cur: Any) -> None:
            cur.execute(
                f"DELETE FROM {self._schema}.visit_items WHERE visit_id IN"
                f" (SELECT id FROM {self._schema}.visits WHERE id = ? AND user_id = ?)",
                (visit_id, user_id),
            )
            cur.execute(
                f"DELETE FROM {self._schema}.visits WHERE id = ? AND user_id = ?",
                (visit_id, user_id),
            )

        await run_transaction(self._connect, work, undo_if_cancelled=True)
