"""A user's saved places ("Want to try"): private, newest first.

The store holds only the user, the place id and the time saved; the card data
comes from the shared place rows (`rr.places`), so whatever later enriches a
place shows on the saved list as well.
"""

import asyncio
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Protocol, TypeVar

from app.store.cache import PLACE_COLUMNS, CachedPlace, row_to_place
from app.store.database import Connect

T = TypeVar("T")


@dataclass(frozen=True)
class SavedPlace:
    cached: CachedPlace
    saved_at: datetime


class BookmarkStore(Protocol):
    async def saved(self, user_id: str) -> list[SavedPlace]: ...

    async def save(self, user_id: str, place_id: str, now: datetime) -> bool:
        """Idempotent. False when the place is not in the place rows."""
        ...

    async def remove(self, user_id: str, place_id: str) -> None: ...


class InMemoryBookmarkStore:
    def __init__(self, places: Mapping[str, CachedPlace]) -> None:
        self._places = places
        self._saved: dict[tuple[str, str], datetime] = {}

    async def saved(self, user_id: str) -> list[SavedPlace]:
        mine = [
            (place_id, at)
            for (owner, place_id), at in self._saved.items()
            if owner == user_id and place_id in self._places
        ]
        by_id = sorted(mine)
        newest_first = sorted(by_id, key=lambda item: item[1], reverse=True)
        return [SavedPlace(self._places[place_id], at) for place_id, at in newest_first]

    async def save(self, user_id: str, place_id: str, now: datetime) -> bool:
        if place_id not in self._places:
            return False
        self._saved.setdefault((user_id, place_id), now)
        return True

    async def remove(self, user_id: str, place_id: str) -> None:
        self._saved.pop((user_id, place_id), None)


class SqlBookmarkStore:
    def __init__(self, connect: Connect, schema: str) -> None:
        self._connect = connect
        self._schema = schema

    async def _run(self, work: Callable[[Any], T]) -> T:
        def job() -> T:
            conn: Any = self._connect()
            try:
                result = work(conn.cursor())
                conn.commit()
                return result
            finally:
                conn.close()

        return await asyncio.to_thread(job)

    async def saved(self, user_id: str) -> list[SavedPlace]:
        def work(cur: Any) -> list[SavedPlace]:
            cur.execute(
                f"SELECT {PLACE_COLUMNS}, b.saved_at FROM {self._schema}.bookmarks b"
                f" JOIN {self._schema}.places p ON p.id = b.place_id"
                " WHERE b.user_id = ?"
                " ORDER BY b.saved_at DESC, b.place_id",
                (user_id,),
            )
            return [
                SavedPlace(row_to_place(row), row[-1].replace(tzinfo=UTC))
                for row in cur.fetchall()
            ]

        return await self._run(work)

    async def save(self, user_id: str, place_id: str, now: datetime) -> bool:
        stamp = now.replace(tzinfo=None)

        def work(cur: Any) -> bool:
            cur.execute(
                f"SELECT 1 FROM {self._schema}.places WHERE id = ?", (place_id,)
            )
            if cur.fetchone() is None:
                return False
            cur.execute(
                f"MERGE {self._schema}.bookmarks WITH (HOLDLOCK) AS t"
                " USING (SELECT ? AS user_id, ? AS place_id) AS s"
                " ON t.user_id = s.user_id AND t.place_id = s.place_id"
                " WHEN NOT MATCHED THEN INSERT (user_id, place_id, saved_at)"
                " VALUES (?, ?, ?);",
                (user_id, place_id, user_id, place_id, stamp),
            )
            return True

        return await self._run(work)

    async def remove(self, user_id: str, place_id: str) -> None:
        def work(cur: Any) -> None:
            cur.execute(
                f"DELETE FROM {self._schema}.bookmarks"
                " WHERE user_id = ? AND place_id = ?",
                (user_id, place_id),
            )

        await self._run(work)
