"""The visit routes of the `api` role, private to the signed-in user.

- `GET /api/visits` returns `{visits}` with their lines, newest first.
- `GET /api/visits/places` returns `{places}`: the visited places as cards, the
  latest visit first.
- `POST /api/visits` `{isNew, visit}` creates or replaces one visit and returns
  `{visit}` as stored. The browser makes the id and sends `isNew: true` with
  every attempt to save a new visit, so a retry never adds a second one. 404
  `not found` for an edit of a visit that is gone or an id of someone else, 404
  `unknown place`, 422 `invalid placeId` for a move to another place.
- `POST /api/visits/delete` `{id}` returns `{id}`, also when nothing was there.

Every key of a visit is required, null where empty: a save replaces the whole
visit, so a forgotten key would erase what was stored.
"""

import asyncio
import logging
from datetime import date, timedelta
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from pydantic import (
    AfterValidator,
    BaseModel,
    Field,
    StrictBool,
    StringConstraints,
    ValidationInfo,
    field_validator,
)

from app.services import Services
from app.store.cache import utcnow
from app.store.users import Principal
from app.store.visits import ItemKind, Visit, VisitItem

logger = logging.getLogger(__name__)

REFUSALS = {
    "no visit": (404, "not found"),
    "unknown place": (404, "unknown place"),
    "other place": (422, "invalid placeId"),
}


def _not_in_the_future(day: date) -> date:
    # Somewhere it is already tomorrow; the server does not know the time zone.
    if day > utcnow().date() + timedelta(days=1):
        raise ValueError("in the future")
    return day


Stars = Annotated[int, Field(ge=1, le=5)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
Note = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]


class ItemBody(BaseModel):
    kind: ItemKind
    stars: Stars | None
    name: Name

    @field_validator("name")
    @classmethod
    def _stars_need_a_name(cls, name: str, info: ValidationInfo) -> str:
        if not name and info.data.get("stars") is not None:
            raise ValueError("stars without a name")
        return name


class VisitBody(BaseModel):
    id: UUID
    placeId: Annotated[str, StringConstraints(min_length=1, max_length=300)]
    visitedOn: Annotated[date, AfterValidator(_not_in_the_future)]
    restaurant: Stars | None
    vibe: Stars | None
    staff: Stars | None
    service: Stars | None
    note: Note | None
    items: Annotated[list[ItemBody], Field(max_length=40)]

    def to_visit(self) -> Visit:
        return Visit(
            id=str(self.id),
            place_id=self.placeId,
            visited_on=self.visitedOn,
            restaurant=self.restaurant,
            vibe=self.vibe,
            staff=self.staff,
            service=self.service,
            note=self.note or None,
            items=tuple(
                VisitItem(i.kind, i.name, i.stars) for i in self.items if i.name
            ),
        )


class SaveVisitRequest(BaseModel):
    isNew: StrictBool
    visit: VisitBody


class DeleteVisitRequest(BaseModel):
    id: UUID


def _to_json(visit: Visit) -> dict[str, Any]:
    return {
        "id": visit.id,
        "placeId": visit.place_id,
        "visitedOn": visit.visited_on.isoformat(),
        "restaurant": visit.restaurant,
        "vibe": visit.vibe,
        "staff": visit.staff,
        "service": visit.service,
        "note": visit.note,
        "items": [
            {"kind": i.kind, "name": i.name, "stars": i.stars} for i in visit.items
        ],
    }


def _unavailable(what: str, error: Exception) -> JSONResponse:
    logger.warning("%s failed: %s", what, type(error).__name__)
    return JSONResponse({"error": "visits unavailable"}, status_code=503)


def add_visit_routes(router: APIRouter, services: Services, signed_in: Any) -> None:
    @router.get("/visits")
    async def list_visits(principal: Principal = signed_in):
        try:
            visits = await asyncio.wait_for(
                services.visits.visits(principal.id), services.store_timeout_s
            )
        except Exception as error:  # noqa: BLE001
            return _unavailable("visits read", error)
        return {"visits": [_to_json(visit) for visit in visits]}

    @router.get("/visits/places")
    async def list_visited_places(principal: Principal = signed_in):
        try:
            places = await asyncio.wait_for(
                services.visits.places(principal.id), services.store_timeout_s
            )
        except Exception as error:  # noqa: BLE001
            return _unavailable("visited places read", error)
        return {"places": await services.search.cards(places)}

    @router.post("/visits")
    async def save_visit(body: SaveVisitRequest, principal: Principal = signed_in):
        visit = body.visit.to_visit()
        try:
            # A search saves its place rows in the background; wait, so a
            # rating right after the answer finds the row.
            await services.search.drain()
            outcome = await asyncio.wait_for(
                services.visits.save(principal.id, visit, body.isNew, utcnow()),
                services.store_timeout_s,
            )
        except Exception as error:  # noqa: BLE001
            return _unavailable("visit save", error)
        if outcome != "saved":
            status, message = REFUSALS[outcome]
            return JSONResponse({"error": message}, status_code=status)
        return {"visit": _to_json(visit)}

    @router.post("/visits/delete")
    async def delete_visit(body: DeleteVisitRequest, principal: Principal = signed_in):
        visit_id = str(body.id)
        try:
            await asyncio.wait_for(
                services.visits.delete(principal.id, visit_id),
                services.store_timeout_s,
            )
        except Exception as error:  # noqa: BLE001
            return _unavailable("visit delete", error)
        return {"id": visit_id}
