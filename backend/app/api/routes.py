"""REST and SSE routes of the `api` role.

- `POST /api/searches` `{query, origin?}` returns `{id, query, places}`.
- `GET /api/searches/{id}` returns the same body to the user who ran it.
- `GET /api/searches/{id}/events` is the progress stream for later phases;
  for now it only sends keep-alive comments, then closes after
  `sse_max_s` (the browser's EventSource reconnects).
- `GET /api/bookmarks` returns `{places}`: the user's saved places as cards,
  newest saved first. `POST /api/bookmarks` `{placeId, saved}` saves or
  removes one place (idempotent) and returns `{placeId, saved}`; 404 for a
  place the store has never seen. Both are private to the signed-in user.
- `POST /api/bookmarks/refresh` `{placeId}` fetches one saved or visited place
  from Google again and returns `{place}`; 404 unless the user has saved or
  visited it.
- `/api/visits` is in `app/api/visits.py`, `/api/journeys` in
  `app/api/journeys.py`.
"""

import asyncio
import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Annotated

from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, StrictBool, StringConstraints

from app.api.fields import PlaceId
from app.api.journeys import add_journey_routes
from app.api.principal import principal_from_headers
from app.api.visits import add_visit_routes
from app.places.service import SearchError
from app.services import Services
from app.store.cache import utcnow
from app.store.users import Principal

Query = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)
]
Origin = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]

logger = logging.getLogger(__name__)

KEEPALIVE = ": keep-alive\n\n"


class SearchRequest(BaseModel):
    query: Query
    origin: Origin | None = None


class BookmarkRequest(BaseModel):
    placeId: PlaceId
    saved: StrictBool


class RefreshRequest(BaseModel):
    placeId: PlaceId


async def keepalive_stream(
    is_disconnected: Callable[[], Awaitable[bool]], interval_s: float, max_s: float
) -> AsyncIterator[str]:
    """One comment at once (so proxies flush the headers), then one every
    `interval_s`, until the client goes or `max_s` passes."""
    loop = asyncio.get_running_loop()
    deadline = loop.time() + max_s
    yield KEEPALIVE
    while loop.time() < deadline:
        await asyncio.sleep(interval_s)
        if await is_disconnected():
            return
        yield KEEPALIVE


def _validation_error(_: Request, error: Exception) -> JSONResponse:
    errors = error.errors() if isinstance(error, RequestValidationError) else []
    field = str(errors[0]["loc"][-1]) if errors else "body"
    return JSONResponse({"error": f"invalid {field}"[:100]}, status_code=422)


def mount_api(app: FastAPI, services: Services) -> None:
    # async: FastAPI runs a sync dependency in a thread, where the
    # background touch could not be scheduled.
    async def current_principal(request: Request) -> Principal:
        principal = principal_from_headers(request.headers, services.local)
        services.touch(principal)
        return principal

    router = APIRouter(prefix="/api", dependencies=[])
    signed_in = Depends(current_principal)

    @router.post("/searches")
    async def create_search(body: SearchRequest, principal: Principal = signed_in):
        try:
            result = await services.search.search(
                body.query, body.origin or None, principal.id
            )
        except SearchError:
            return JSONResponse({"error": "search unavailable"}, status_code=502)
        return result.to_json()

    @router.get("/searches/{search_id}")
    async def get_search(search_id: str, principal: Principal = signed_in):
        result = await services.search.get(search_id, principal.id)
        if result is None:
            return JSONResponse({"error": "not found"}, status_code=404)
        return result.to_json()

    @router.get("/bookmarks")
    async def list_bookmarks(principal: Principal = signed_in):
        try:
            saved = await asyncio.wait_for(
                services.bookmarks.saved(principal.id), services.store_timeout_s
            )
        except Exception as error:  # noqa: BLE001
            logger.warning("bookmarks read failed: %s", type(error).__name__)
            return JSONResponse({"error": "bookmarks unavailable"}, status_code=503)
        return {"places": await services.search.cards([s.cached for s in saved])}

    @router.post("/bookmarks")
    async def set_bookmark(body: BookmarkRequest, principal: Principal = signed_in):
        try:
            if body.saved:
                # A search saves its place rows in the background; wait, so a
                # tap right after the answer finds the row.
                await services.search.drain()
                if not await asyncio.wait_for(
                    services.bookmarks.save(principal.id, body.placeId, utcnow()),
                    services.store_timeout_s,
                ):
                    return JSONResponse({"error": "unknown place"}, status_code=404)
            else:
                await asyncio.wait_for(
                    services.bookmarks.remove(principal.id, body.placeId),
                    services.store_timeout_s,
                )
        except Exception as error:  # noqa: BLE001
            logger.warning("bookmark write failed: %s", type(error).__name__)
            return JSONResponse({"error": "bookmarks unavailable"}, status_code=503)
        return {"placeId": body.placeId, "saved": body.saved}

    @router.post("/bookmarks/refresh")
    async def refresh_bookmark(body: RefreshRequest, principal: Principal = signed_in):
        try:
            saved = await asyncio.wait_for(
                services.bookmarks.saved(principal.id), services.store_timeout_s
            )
            row = next(
                (s.cached for s in saved if s.cached.place.id == body.placeId), None
            )
            if row is None:
                row = await asyncio.wait_for(
                    services.visits.rated(principal.id, body.placeId),
                    services.store_timeout_s,
                )
            if row is None:
                return JSONResponse({"error": "not saved"}, status_code=404)
            refreshed = await services.search.refresh(row)
        except Exception as error:  # noqa: BLE001
            logger.warning("bookmark refresh failed: %s", type(error).__name__)
            return JSONResponse({"error": "refresh unavailable"}, status_code=503)
        return {"place": (await services.search.cards([refreshed]))[0]}

    @router.get("/searches/{search_id}/events")
    async def search_events(
        search_id: str, request: Request, principal: Principal = signed_in
    ):
        if await services.search.get(search_id, principal.id) is None:
            return JSONResponse({"error": "not found"}, status_code=404)
        return StreamingResponse(
            keepalive_stream(
                request.is_disconnected, services.keepalive_s, services.sse_max_s
            ),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    add_visit_routes(router, services, signed_in)
    add_journey_routes(router, services, signed_in)
    app.include_router(router)
    app.add_exception_handler(RequestValidationError, _validation_error)
