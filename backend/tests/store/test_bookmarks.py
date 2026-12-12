from datetime import UTC, datetime, timedelta

from app.store.bookmarks import InMemoryBookmarkStore
from app.store.cache import CachedPlace
from tests.fakes import gplace

T0 = datetime(2026, 12, 8, 9, 0, tzinfo=UTC)


def store_with(*ids: str) -> InMemoryBookmarkStore:
    return InMemoryBookmarkStore(
        {pid: CachedPlace(gplace(pid), 5, T0, T0) for pid in ids}
    )


async def saved_ids(store: InMemoryBookmarkStore, user_id: str) -> list[str]:
    return [s.cached.place.id for s in await store.saved(user_id)]


async def test_saved_places_come_newest_first() -> None:
    store = store_with("p1", "p2", "p3")
    for minutes, pid in enumerate(["p1", "p2", "p3"]):
        assert await store.save("alice", pid, T0 + timedelta(minutes=minutes))
    assert await saved_ids(store, "alice") == ["p3", "p2", "p1"]
    first = (await store.saved("alice"))[-1]
    assert first.saved_at == T0


async def test_saving_again_keeps_the_first_time() -> None:
    store = store_with("p1", "p2")
    await store.save("alice", "p1", T0)
    await store.save("alice", "p2", T0 + timedelta(minutes=1))
    await store.save("alice", "p1", T0 + timedelta(minutes=5))
    assert await saved_ids(store, "alice") == ["p2", "p1"]


async def test_a_place_the_store_does_not_know_is_not_saved() -> None:
    store = store_with("p1")
    assert await store.save("alice", "nope", T0) is False
    assert await saved_ids(store, "alice") == []


async def test_the_list_is_private_to_the_user() -> None:
    store = store_with("p1")
    await store.save("alice", "p1", T0)
    assert await saved_ids(store, "bob") == []
    await store.remove("bob", "p1")
    assert await saved_ids(store, "alice") == ["p1"]


async def test_remove_drops_only_that_place_and_ignores_an_unsaved_one() -> None:
    store = store_with("p1", "p2")
    await store.save("alice", "p1", T0)
    await store.save("alice", "p2", T0 + timedelta(minutes=1))
    await store.remove("alice", "p1")
    await store.remove("alice", "p1")
    assert await saved_ids(store, "alice") == ["p2"]
