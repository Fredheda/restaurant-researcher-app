"""`POST /api/journeys` `{placeId, startId?}` returns `{journey}`, the TfL route
to one place; 404 for a place the store does not know or that has no location,
503 when TfL gives no route in time. A POST, so that neither place nor start
stands in an address that a server logs.
"""

from typing import Annotated, Any

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from pydantic import BaseModel, StringConstraints

from app.api.fields import PlaceId
from app.journeys.service import DEFAULT_START_ID
from app.services import Services
from app.store.users import Principal


class JourneyRequest(BaseModel):
    placeId: PlaceId
    startId: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9]{1,30}$")] = (
        DEFAULT_START_ID
    )


def add_journey_routes(router: APIRouter, services: Services, signed_in: Any) -> None:
    @router.post("/journeys")
    async def plan_journey(body: JourneyRequest, _: Principal = signed_in):
        to = await services.search.location(body.placeId)
        if to is None:
            return JSONResponse({"error": "unknown place"}, status_code=404)
        journey = await services.journeys.journey(body.startId, to)
        if journey is None:
            return JSONResponse({"error": "journey unavailable"}, status_code=503)
        return {"journey": journey}
