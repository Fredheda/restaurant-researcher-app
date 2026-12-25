# TfL journeys: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

- **Ticket:** RR-26
- **Spec:** `../specs/2026-12-25-tfl-journeys.md`
- **Status:** accepted; PR 1 is built
- **Order:** starts after the docs PR has merged, which accepts the spec's recommendations. Run commands from the repo root unless they start with `cd`.

## TL;DR

- Five PRs. PR 1 (api), PR 2 (secrets and infra) and PR 3 (cards and route) give minutes and routes from Canary Wharf. PR 4 lets people change the start. PR 5 brings it to the chat.
- PRs 1 to 3 are written out below and were run in a scratch copy. PR 4 is specified, not yet run. PR 5 gets its own plan once RR-44 has merged.
- Owner actions: one check against the real tfl-mcp, two secrets, one infra run, two deploys, one schema run, merges.
- No visible change until PR 3 is deployed.
- Cost: inside the free amounts at the expected use; see the spec.

## PRs in order

| PR | Contents | Files that count | Needs |
|---|---|---|---|
| 1 | Journey service, MCP client, `POST /api/journeys` | 20 | this docs PR |
| 2 | Two secrets in Bicep, deploy script, workflow | 5, plus docs | nothing; may run beside PR 1 |
| 3 | Minutes on cards, route in the opened place, credit | 15 | PR 1 |
| 4 | `rr.settings`, start and station routes, start window | about 20 | PR 3 |
| 5 | Chat tools | own plan | PR 4, RR-66, RR-44 |

One ticket is one PR here, so RR-26 stays for PR 1 and each other PR needs its own ticket under RR-2. Creating them is the first step after this PR merges.

PR 3 and RR-66 both change `page.tsx`: whichever merges second takes in `main` first.

## Architecture diagram

Source: `diagrams/2026-12-25-tfl-journeys.mmd`.

```mermaid
flowchart TB
  subgraph browser["Browser"]
    PAGE["page.tsx, journeys.ts: ask per place, 4 at a time (PR 3)"]
    CARD["card, opened place, route strip (PR 3)"]
    START["start-picker.tsx: change the start (PR 4)"]
    CHAT["chat tools show_route, set_start_location (PR 5)"]
  end

  subgraph web["Web app"]
    PROXY["/api/* proxy: GET and POST only"]
  end

  subgraph backend["Backend, api and agent app"]
    ROUTE["api/journeys.py: POST /api/journeys (PR 1)"]
    SETR["api/settings.py: start and stations (PR 4)"]
    TOOLS["agent tools plan_journey, find_start (PR 5)"]
    SERVICE["journeys/service.py: shortest option, 10 min memory (PR 1)"]
    LINES["journeys/lines.py: names and colours (PR 1)"]
    CLIENT["journeys/tfl.py: MCP client with key (PR 1)"]
    SEARCH["places/service.py: coordinates of a place (PR 1)"]
  end

  subgraph data["Data (the owner applies 007 first)"]
    SETTINGS[("rr.settings: default start (PR 4)")]
    PLACES[("rr.places")]
  end

  subgraph outside["Outside"]
    MCP["tfl-mcp server"]
    TFL["TfL API"]
  end

  PAGE --> CARD
  START --> PAGE
  CHAT --> PAGE
  PAGE --> PROXY
  START --> PROXY
  PROXY --> ROUTE
  PROXY --> SETR
  ROUTE --> SEARCH
  ROUTE --> SERVICE
  TOOLS --> SERVICE
  TOOLS --> CLIENT
  SETR --> CLIENT
  SETR --> SETTINGS
  SERVICE --> LINES
  SERVICE --> CLIENT
  SEARCH --> PLACES
  CLIENT -->|"key header"| MCP
  MCP --> TFL

  classDef new fill:#c8e6c9,stroke:#2e7d32,color:#000
  classDef changed fill:#ffe0b2,stroke:#ef6c00,color:#000
  classDef unchanged fill:#eeeeee,stroke:#757575,color:#000
  class START,ROUTE,SETR,SERVICE,LINES,CLIENT,SETTINGS new
  class PAGE,CARD,CHAT,TOOLS,SEARCH changed
  class PROXY,PLACES,MCP,TFL unchanged
  LEGEND["Legend: green new, amber changed, grey unchanged"]:::unchanged
```

## Decisions

1. **One request per place.** `POST /api/journeys` answers one journey. The page sends at most 4 at once, newest search first, so a slow TfL cannot block saves.
2. **Coordinates as destination.** `plan_journey` takes `lat,lon`; the place row has both. `find_station` is used only for a typed start.
3. **One MCP session per call.** The library then sends four small requests: hello, ready, the call, and a list of tools with which it checks the answer. Keeping a session open would tie the app to one tfl-mcp instance.
4. **The app's client sits behind `TflClient`,** like the Google and FSA clients: tests pass `FakeTfl`. The MCP client itself is tested with `httpx.MockTransport`. That is the ticket's "seam".
5. **Only shape tells success from failure.** tfl-mcp answers a list or an object with a text. The text is never matched, shown or logged.
6. **Safe logs.** Errors become `TflError` with the tool and the class or HTTP status. The library's own logger is switched off, because it can log a traceback that names the server.
7. **Same place, same moment:** requests for one start and place share one call. It goes on when the browser that asked first leaves.
8. **The api sends names and colours ready to show.** The page and the chat then agree, and the page needs no colour table.
9. **No `useEffect`** for journeys: they are asked for by the search's answer, by opening a place and by a new start (RR-67).
10. **`startId` accepts letters and digits only,** so an address or a coordinate cannot be sent as a start.

## What was proven, and what was not

Run on 2026-12-25 in a scratch copy of `main` at `6cf9c7a`, PRs 1 to 3 on top of each other:

- Backend: 253 tests pass; `ruff check`, `ruff format --check` and `pyright` are clean. `poetry add` found `mcp` 1.30.0 inside the 14-day rule and added 11 packages without changing another version.
- The MCP client against a real MCP server from the same library on 127.0.0.1: a call, an answer without result, a time limit, a wrong key and a server that is down.
- Deploy-script tests pass with PR 2.
- Frontend: `tsc` and lint clean, unit tests pass, production build works, browser tests pass. One full browser run had one failure, caused by the fake api answering `503`; after the fix below, the three affected spec files were run again and pass. The route with 7 legs was looked at at 360 px.

The blocks of this plan, taken from this file and applied to `main`, give exactly the code that was run.

Not proven:

- **Nothing ran against the deployed tfl-mcp or TfL.** The owner's first check is that proof.
- Frontend runs used Node 22 with npm 12.2.2, not Node 26. `scripts/ci-local.sh` was not run.
- The Bicep file was not compiled: Bicep was not available.
- The tests were written with the code, not before it. The builder runs them red first, as in the steps.
- PR 4: nothing was run.

---

## PR 1: journey service and route

Branch from `main`. Nothing visible changes.

### Task 1.1: dependency and tests

- [ ] **Step 1:** `cd backend && poetry add "mcp==1.30.0"`. Expected: 11 installs, no update.
- [ ] **Step 2:** create the empty files `backend/app/journeys/__init__.py` and `backend/tests/journeys/__init__.py`, then the tests.

````diff
diff --git a/backend/tests/agent/test_agent.py b/backend/tests/agent/test_agent.py
index 7d81e48..1c0a416 100644
--- a/backend/tests/agent/test_agent.py
+++ b/backend/tests/agent/test_agent.py
@@ -10,6 +10,7 @@ from langgraph.checkpoint.base import BaseCheckpointSaver
 from app.agent import server
 from app.agent.graph import build_graph
 from app.agent.server import AGENT_NAME, AGENT_PATH
+from app.journeys.service import JourneyService
 from app.main import create_app
 from app.places.service import SearchService
 from app.services import Services
@@ -18,7 +19,7 @@ from app.store.cache import InMemoryPlaceCache
 from app.store.users import InMemoryUserStore
 from app.store.visits import InMemoryVisitStore
 from tests.agent.scripted_model import Call, ScriptedChatModel
-from tests.fakes import FakeFhrs, FakePlaces, gplace
+from tests.fakes import FakeFhrs, FakePlaces, FakeTfl, gplace
 
 ALICE = {"x-ms-client-principal-id": "alice-oid"}
 
@@ -76,6 +77,7 @@ class Harness:
             users=InMemoryUserStore(),
             bookmarks=bookmarks,
             visits=InMemoryVisitStore(self.cache.places, bookmarks),
+            journeys=JourneyService(FakeTfl()),
         )
         self.model = ScriptedChatModel(script=script)
         self.graph = build_graph(self.model, self.search)
diff --git a/backend/tests/api/test_bookmarks.py b/backend/tests/api/test_bookmarks.py
index a0f7019..da3facc 100644
--- a/backend/tests/api/test_bookmarks.py
+++ b/backend/tests/api/test_bookmarks.py
@@ -6,6 +6,7 @@ from datetime import datetime, timedelta
 import pytest
 from httpx import ASGITransport, AsyncClient
 
+from app.journeys.service import JourneyService
 from app.main import create_app
 from app.places.service import SearchService
 from app.services import Services
@@ -13,7 +14,7 @@ from app.store.bookmarks import InMemoryBookmarkStore, SavedPlace
 from app.store.cache import CachedPlace, InMemoryPlaceCache, StoredSearch, utcnow
 from app.store.users import InMemoryUserStore
 from app.store.visits import InMemoryVisitStore
-from tests.fakes import FakeFhrs, FakePlaces, gplace
+from tests.fakes import FakeFhrs, FakePlaces, FakeTfl, gplace
 
 ALICE = {"x-ms-client-principal-id": "alice-oid"}
 BOB = {"x-ms-client-principal-id": "bob-oid"}
@@ -60,6 +61,7 @@ class Harness:
             users=InMemoryUserStore(),
             bookmarks=self.bookmarks,
             visits=InMemoryVisitStore(self.cache.places, self.bookmarks),
+            journeys=JourneyService(FakeTfl()),
         )
         self.app = create_app("api", self.services)
 
diff --git a/backend/tests/api/test_routes.py b/backend/tests/api/test_routes.py
index 195ec19..95b5658 100644
--- a/backend/tests/api/test_routes.py
+++ b/backend/tests/api/test_routes.py
@@ -4,6 +4,7 @@ import pytest
 from httpx import ASGITransport, AsyncClient
 
 from app.api.routes import keepalive_stream
+from app.journeys.service import JourneyService
 from app.main import create_app
 from app.places.service import SearchService
 from app.services import Services
@@ -11,14 +12,14 @@ from app.store.bookmarks import InMemoryBookmarkStore
 from app.store.cache import InMemoryPlaceCache
 from app.store.users import InMemoryUserStore
 from app.store.visits import InMemoryVisitStore
-from tests.fakes import FakeFhrs, FakePlaces, gplace
+from tests.fakes import FakeFhrs, FakePlaces, FakeTfl, gplace
 
 ALICE = {"x-ms-client-principal-id": "alice-oid", "x-ms-client-principal-name": "A"}
 BOB = {"x-ms-client-principal-id": "bob-oid"}
 
 
 class Harness:
-    def __init__(self, sse_max_s: float = 0.1) -> None:
+    def __init__(self, sse_max_s: float = 0.1, tfl: FakeTfl | None = None) -> None:
         self.places = FakePlaces([gplace("p1"), gplace("p2", rating=4.9)])
         self.search = SearchService(self.places, FakeFhrs(), InMemoryPlaceCache())
         self.users = InMemoryUserStore()
@@ -28,6 +29,7 @@ class Harness:
             users=self.users,
             bookmarks=bookmarks,
             visits=InMemoryVisitStore({}, bookmarks),
+            journeys=JourneyService(tfl or FakeTfl()),
             keepalive_s=0.02,
             sse_max_s=sse_max_s,
         )
diff --git a/backend/tests/fakes.py b/backend/tests/fakes.py
index ee6876c..a87604d 100644
--- a/backend/tests/fakes.py
+++ b/backend/tests/fakes.py
@@ -3,6 +3,7 @@
 import asyncio
 from dataclasses import replace
 
+from app.journeys.tfl import TflError
 from app.places.fhrs import FhrsError
 from app.places.google import PlacesError
 from app.places.models import GooglePlace, LatLng
@@ -78,3 +79,29 @@ class FakeFhrs:
         if self.error:
             raise self.error
         return self.rating
+
+
+def leg(mode: str, to: str, minutes: int, line: str | None = None) -> dict:
+    found = {"mode": mode, "from": "Somewhere", "to": to, "minutes": minutes}
+    return found if line is None else {**found, "line": line}
+
+
+class FakeTfl:
+    def __init__(self) -> None:
+        self.options: list[dict] = [
+            {"minutes": 9, "legs": [leg("tube", "Bank Underground Station", 9)]}
+        ]
+        self.calls: list[tuple[str, str]] = []
+        self.fail = False
+        self.gate: asyncio.Event | None = None
+
+    async def journeys(self, origin: str, destination: str) -> list[dict]:
+        self.calls.append((origin, destination))
+        if self.gate is not None:
+            await self.gate.wait()
+        if self.fail:
+            raise TflError("plan_journey failed: ConnectError")
+        return self.options
+
+    async def stations(self, query: str) -> list[dict]:
+        return []
````

`backend/tests/journeys/test_tfl.py`, new file:

````python
import json
from collections.abc import Callable

import httpx
import pytest

from app.journeys.tfl import KEY_HEADER, McpTflClient, TflError

BASE = "https://tfl.example"
OPTIONS = [{"minutes": 5, "legs": []}]


def server(text: str, asked: list[httpx.Request]) -> Callable:
    """The part of an MCP server that one tool call needs."""

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(request)
        body = json.loads(request.content)
        if "id" not in body:
            return httpx.Response(202)
        results = {
            "initialize": {
                "protocolVersion": body.get("params", {}).get("protocolVersion"),
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "t", "version": "1"},
            },
            "tools/call": {"content": [{"type": "text", "text": text}]},
            "tools/list": {"tools": []},
        }
        return httpx.Response(
            200,
            json={
                "jsonrpc": "2.0",
                "id": body["id"],
                "result": results[body["method"]],
            },
        )

    return handler


def client(handler: Callable) -> McpTflClient:
    http = httpx.AsyncClient(
        transport=httpx.MockTransport(handler), headers={KEY_HEADER: "k"}
    )
    return McpTflClient(BASE + "/", http, timeout_s=5)


async def test_a_journey_is_asked_with_the_key_and_read() -> None:
    asked: list[httpx.Request] = []
    found = await client(server(json.dumps(OPTIONS), asked)).journeys("A", "51.5,-0.1")
    assert found == OPTIONS
    assert {r.headers[KEY_HEADER] for r in asked} == {"k"}
    assert {str(r.url) for r in asked} == {f"{BASE}/runtime/webhooks/mcp"}
    call = next(
        b for r in asked if (b := json.loads(r.content))["method"] == "tools/call"
    )
    assert call["params"]["name"] == "plan_journey"
    assert call["params"]["arguments"] == {"origin": "A", "destination": "51.5,-0.1"}


@pytest.mark.parametrize(
    ("handler", "message"),
    [
        (lambda _: httpx.Response(401), "plan_journey failed: HTTP 401"),
        (server('{"result": "Unable"}', []), "plan_journey gave no result"),
        (server("not json", []), "plan_journey failed: JSONDecodeError"),
    ],
)
async def test_a_failure_names_neither_server_nor_key(
    handler: Callable, message: str
) -> None:
    with pytest.raises(TflError) as caught:
        await client(handler).journeys("A", "B")
    assert str(caught.value) == message
````

`backend/tests/journeys/test_service.py`, new file:

````python
import asyncio
from datetime import UTC, datetime, timedelta

import pytest

from app.journeys.service import JourneyService
from app.places.models import LatLng
from tests.fakes import FakeTfl, leg

SOHO = LatLng(51.5, -0.13)
NOW = datetime(2026, 12, 25, 19, 0, tzinfo=UTC)


async def test_the_shortest_option_becomes_the_journey_of_the_card() -> None:
    tfl = FakeTfl()
    tfl.options = [
        {"minutes": 40, "legs": [leg("bus", "Soho", 40, "277")]},
        {
            "minutes": 31,
            "legs": [
                leg("walking", "Canary Wharf DLR Station", 4),
                leg("dlr", "Bank DLR Station", 11, "DLR"),
                leg("tube", "Oxford Circus Underground Station", 9, "Central"),
                leg("overground", "Euston Rail Station", 3, "Lioness"),
                leg("hovercraft", "Soho", 2, "New"),
            ],
        },
    ]
    journey = await JourneyService(tfl).journey("940GZZLUCYF", SOHO)
    assert journey is not None
    assert journey["totalMinutes"] == 31
    assert [
        (x["mode"], x["line"], x["lineColor"], x["to"], x["durationMinutes"])
        for x in journey["legs"]
    ] == [
        ("walking", "Walk", "#61686B", "Canary Wharf", 4),
        ("dlr", "DLR", "#00AFAD", "Bank", 11),
        ("tube", "Central line", "#DC241F", "Oxford Circus", 9),
        ("overground", "Lioness line", "#FFA600", "Euston", 3),
        ("other", "New", "#61686B", "Soho", 2),
    ]


async def test_an_answer_is_shared_for_ten_minutes_per_start_and_place() -> None:
    tfl = FakeTfl()
    now = [NOW]
    service = JourneyService(tfl, clock=lambda: now[0])
    await asyncio.gather(*(service.journey("A", SOHO) for _ in range(3)))
    now[0] += timedelta(minutes=9)
    await service.journey("A", SOHO)
    assert len(tfl.calls) == 1
    await service.journey("B", SOHO)
    await service.journey("A", LatLng(51.6, -0.13))
    now[0] += timedelta(minutes=2)
    await service.journey("A", SOHO)
    assert len(tfl.calls) == 4


async def test_a_failure_is_not_kept() -> None:
    tfl = FakeTfl()
    tfl.fail = True
    service = JourneyService(tfl)
    assert await service.journey("A", SOHO) is None
    tfl.fail = False
    assert await service.journey("A", SOHO) is not None


@pytest.mark.parametrize(
    "options", [[], [{"minutes": 5, "legs": []}], [{"minutes": None, "legs": []}]]
)
async def test_an_answer_without_a_route_is_no_journey(options: list[dict]) -> None:
    tfl = FakeTfl()
    tfl.options = options
    assert await JourneyService(tfl).journey("A", SOHO) is None


async def test_calls_waiting_for_a_slot_give_up_in_time() -> None:
    tfl = FakeTfl()
    tfl.gate = asyncio.Event()
    service = JourneyService(tfl, answer_within_s=0.05)
    found = await asyncio.wait_for(
        asyncio.gather(*(service.journey(f"S{n}", SOHO) for n in range(6))), 1
    )
    assert found == [None] * 6
    assert len(tfl.calls) == 4
````

`backend/tests/api/test_journeys.py`, new file:

````python
from dataclasses import replace

import pytest

from tests.api.test_routes import ALICE, Harness
from tests.fakes import FakePlaces, FakeTfl, gplace


@pytest.fixture
def tfl() -> FakeTfl:
    return FakeTfl()


@pytest.fixture
def h(tfl: FakeTfl) -> Harness:
    return Harness(tfl=tfl)


async def test_a_found_place_gets_its_journey(h: Harness, tfl: FakeTfl) -> None:
    async with h.client() as c:
        await c.post("/api/searches", json={"query": "ramen"}, headers=ALICE)
        r = await c.post("/api/journeys", json={"placeId": "p1"}, headers=ALICE)
    assert r.status_code == 200
    assert r.json()["journey"]["totalMinutes"] == 9
    assert tfl.calls == [("940GZZLUCYF", "51.50000,-0.13000")]


async def test_each_refusal_has_its_own_answer(h: Harness, tfl: FakeTfl) -> None:
    tfl.fail = True
    h.places.places = FakePlaces([gplace("p1"), replace(gplace("p2"), lat=None)]).places
    async with h.client() as c:
        await c.post("/api/searches", json={"query": "ramen"}, headers=ALICE)

        async def status(body: dict, headers: dict[str, str] = ALICE) -> int:
            r = await c.post("/api/journeys", json=body, headers=headers)
            return r.status_code

        assert await status({"placeId": "p1"}) == 503
        assert await status({"placeId": "p2"}) == 404
        assert await status({"placeId": "nope"}) == 404
        assert await status({"placeId": "p1", "startId": "1 Home Street"}) == 422
        assert await status({"placeId": "p1"}, headers={}) == 401
````

- [ ] **Step 3:** `cd backend && poetry run pytest -q`. Expected: import errors that name `app.journeys`.

### Task 1.2: the code

- [ ] **Step 1:** the new files.

`backend/app/journeys/tfl.py`, new file:

````python
"""TfL answers through the deployed tfl-mcp server.

Two of its tools are called by name with fixed arguments, so their schemas are
not fetched. Every failure becomes a `TflError` whose message is safe to log:
the text of the MCP library and of httpx names the server.
"""

import asyncio
import json
import logging
from typing import Any, Protocol

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from mcp.types import TextContent

MCP_PATH = "/runtime/webhooks/mcp"
KEY_HEADER = "x-functions-key"

# The library can log a traceback that names the server.
logging.getLogger("mcp").setLevel(logging.CRITICAL + 1)


class TflError(Exception):
    """No answer from TfL. The message is safe to log."""


class TflClient(Protocol):
    async def journeys(self, origin: str, destination: str) -> list[dict]: ...

    async def stations(self, query: str) -> list[dict]: ...


class NoTflClient:
    """Used when the app has no tfl-mcp address."""

    async def journeys(self, origin: str, destination: str) -> list[dict]:
        raise TflError("tfl-mcp is not configured")

    async def stations(self, query: str) -> list[dict]:
        raise TflError("tfl-mcp is not configured")


def _reason(error: BaseException) -> str:
    """The class, or the HTTP status, of the first real error: the library
    wraps it in exception groups."""
    while isinstance(error, BaseExceptionGroup):
        error = error.exceptions[0]
    if isinstance(error, httpx.HTTPStatusError):
        return f"HTTP {error.response.status_code}"
    return type(error).__name__


class McpTflClient:
    def __init__(self, base_url: str, client: httpx.AsyncClient, timeout_s: float):
        self._url = base_url.rstrip("/") + MCP_PATH
        self._client = client
        self._timeout_s = timeout_s

    async def journeys(self, origin: str, destination: str) -> list[dict]:
        return await self._call(
            "plan_journey", {"origin": origin, "destination": destination}
        )

    async def stations(self, query: str) -> list[dict]:
        return await self._call("find_station", {"query": query})

    async def _call(self, tool: str, arguments: dict[str, Any]) -> list[dict]:
        try:
            async with asyncio.timeout(self._timeout_s):
                text = await self._text(tool, arguments)
            answer = json.loads(text)
        except Exception as error:  # noqa: BLE001 - its text names the server
            raise TflError(f"{tool} failed: {_reason(error)}") from None
        # tfl-mcp answers a failure as an object, a success as a list.
        if not isinstance(answer, list):
            raise TflError(f"{tool} gave no result")
        return answer

    async def _text(self, tool: str, arguments: dict[str, Any]) -> str:
        async with streamable_http_client(self._url, http_client=self._client) as (
            read,
            write,
            _,
        ):
            async with ClientSession(read, write) as session:
                await session.initialize()
                result = await session.call_tool(tool, arguments)
        return "".join(c.text for c in result.content if isinstance(c, TextContent))
````

`backend/app/journeys/lines.py`, new file:

````python
"""Names and colours of TfL lines, from TfL's digital colour standard:
https://blog.tfl.gov.uk/2022/12/22/digital-colour-standard/
"""

LINE_COLOURS = {
    "bakerloo": "#B26300",
    "central": "#DC241F",
    "circle": "#FFC80A",
    "district": "#007D32",
    "hammersmith & city": "#F589A6",
    "jubilee": "#838D93",
    "metropolitan": "#9B0058",
    "northern": "#000000",
    "piccadilly": "#0019A8",
    "victoria": "#039BE5",
    "waterloo & city": "#76D0BD",
    "liberty": "#61686B",
    "lioness": "#FFA600",
    "mildmay": "#006FE6",
    "suffragette": "#18A95D",
    "weaver": "#9B0058",
    "windrush": "#DC241F",
    "elizabeth": "#60399E",
    "dlr": "#00AFAD",
}
OTHER_COLOUR = "#61686B"

# TfL mode id to the mode of the card contract and the label without a line.
MODES = {
    "walking": ("walking", "Walk"),
    "tube": ("tube", "Underground"),
    "dlr": ("dlr", "DLR"),
    "overground": ("overground", "Overground"),
    "elizabeth-line": ("elizabeth-line", "Elizabeth line"),
    "bus": ("bus", "Bus"),
    "replacement-bus": ("bus", "Replacement bus"),
    "national-rail": ("other", "Train"),
    "tram": ("other", "Tram"),
    "river-bus": ("other", "River bus"),
    "cable-car": ("other", "Cable car"),
}


def describe(tfl_mode: str | None, line: str | None) -> tuple[str, str, str]:
    """`(mode, label, colour)` of one leg."""
    mode, fallback = MODES.get(tfl_mode or "", ("other", "Other"))
    name = " ".join((line or "").split())
    key = name.lower().replace(" and ", " & ").removesuffix(" line")
    if mode in ("walking", "dlr", "elizabeth-line") or not name:
        label = fallback
    elif mode in ("tube", "overground"):
        label = f"{name.removesuffix(' line')} line"
    elif mode == "bus":
        label = f"Bus {name}"
    else:
        label = name
    if mode in ("dlr", "elizabeth-line"):
        key = mode.removesuffix("-line")
    known = mode in ("tube", "overground", "dlr", "elizabeth-line")
    return mode, label, LINE_COLOURS.get(key, OTHER_COLOUR) if known else OTHER_COLOUR
````

`backend/app/journeys/service.py`, new file:

````python
"""The journey from a start station to a place, as the card shows it.

A route follows live disruption and the next departures, so an answer is kept
for ten minutes, in this process only. It holds nothing personal and is shared
by all users.
"""

import asyncio
import logging
import re
from collections import OrderedDict
from collections.abc import Callable
from datetime import datetime, timedelta
from typing import Any

from app.journeys.lines import describe
from app.journeys.tfl import TflClient, TflError
from app.places.models import LatLng
from app.store.cache import utcnow

logger = logging.getLogger(__name__)

# Canary Wharf Underground station.
DEFAULT_START_ID = "940GZZLUCYF"
KEEP = timedelta(minutes=10)
MAX_KEPT = 2000
# One search asks for up to 10 places at once.
MAX_PARALLEL = 4
# With the wait for a free slot; the web proxy gives up after 60 seconds.
ANSWER_WITHIN_S = 40.0

_STATION = re.compile(
    r"\s*\([^)]*\)|\s+(Underground|DLR|Rail|Overground|Elizabeth line)? ?Station\b.*$",
    re.IGNORECASE,
)

Key = tuple[str, str]


def station_name(name: str | None) -> str:
    """ "Canary Wharf Underground Station" becomes "Canary Wharf"."""
    return _STATION.sub("", name or "").strip() or (name or "")


def to_journey(options: list[dict]) -> dict[str, Any]:
    """The shortest option as the frontend's `Journey`."""
    try:
        best = min(options, key=lambda option: option["minutes"])
        legs = []
        for leg in best["legs"]:
            mode, line, colour = describe(leg["mode"], leg.get("line"))
            legs.append(
                {
                    "mode": mode,
                    "line": line,
                    "lineColor": colour,
                    "from": station_name(leg.get("from")),
                    "to": station_name(leg.get("to")),
                    "durationMinutes": int(leg["minutes"]),
                }
            )
        total = int(best["minutes"])
    except (KeyError, TypeError, ValueError):
        raise TflError("plan_journey gave a bad answer") from None
    if not legs:
        raise TflError("plan_journey gave no legs")
    return {"totalMinutes": total, "legs": legs}


class JourneyService:
    def __init__(
        self,
        tfl: TflClient,
        clock: Callable[[], datetime] = utcnow,
        answer_within_s: float = ANSWER_WITHIN_S,
    ) -> None:
        self._tfl = tfl
        self._clock = clock
        self._answer_within_s = answer_within_s
        self._slots = asyncio.Semaphore(MAX_PARALLEL)
        self._kept: OrderedDict[Key, tuple[datetime, dict[str, Any]]] = OrderedDict()
        self._running: dict[Key, asyncio.Task[dict[str, Any] | None]] = {}

    async def journey(self, start_id: str, to: LatLng) -> dict[str, Any] | None:
        """None when TfL gives no route in time."""
        key = (start_id, f"{to.lat:.5f},{to.lng:.5f}")
        kept = self._kept.get(key)
        if kept is not None and self._clock() < kept[0]:
            return kept[1]
        task = self._running.get(key)
        if task is None:
            task = asyncio.create_task(self._ask(key))
            self._running[key] = task
            task.add_done_callback(lambda _: self._running.pop(key, None))
        # Shielded: a browser that goes away does not lose the answer for others.
        return await asyncio.shield(task)

    async def _ask(self, key: Key) -> dict[str, Any] | None:
        try:
            async with asyncio.timeout(self._answer_within_s):
                async with self._slots:
                    found = to_journey(await self._tfl.journeys(*key))
        except (TflError, TimeoutError) as error:
            reason = error if isinstance(error, TflError) else "TimeoutError"
            logger.warning("journey failed: %s", reason)
            return None
        self._kept[key] = (self._clock() + KEEP, found)
        self._kept.move_to_end(key)
        while len(self._kept) > MAX_KEPT:
            self._kept.popitem(last=False)
        return found
````

`backend/app/api/journeys.py`, new file:

````python
"""`POST /api/journeys` `{placeId, startId?}` returns `{journey}`, the TfL route
to one place; 404 for a place the store does not know or that has no location,
503 when TfL gives no route in time. A POST, so that neither place nor start
stands in an address that a server logs.
"""

from typing import Annotated, Any

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from pydantic import BaseModel, StringConstraints

from app.journeys.service import DEFAULT_START_ID
from app.services import Services
from app.store.users import Principal


class JourneyRequest(BaseModel):
    placeId: Annotated[str, StringConstraints(min_length=1, max_length=300)]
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
````

- [ ] **Step 2:** the wiring.

````diff
diff --git a/backend/app/api/routes.py b/backend/app/api/routes.py
index e7d69af..b251d68 100644
--- a/backend/app/api/routes.py
+++ b/backend/app/api/routes.py
@@ -12,7 +12,8 @@
 - `POST /api/bookmarks/refresh` `{placeId}` fetches one saved or visited place
   from Google again and returns `{place}`; 404 unless the user has saved or
   visited it.
-- `/api/visits` is in `app/api/visits.py`.
+- `/api/visits` is in `app/api/visits.py`, `/api/journeys` in
+  `app/api/journeys.py`.
 """
 
 import asyncio
@@ -25,6 +26,7 @@ from fastapi.exceptions import RequestValidationError
 from fastapi.responses import JSONResponse, StreamingResponse
 from pydantic import BaseModel, StrictBool, StringConstraints
 
+from app.api.journeys import add_journey_routes
 from app.api.principal import principal_from_headers
 from app.api.visits import add_visit_routes
 from app.places.service import SearchError
@@ -176,5 +178,6 @@ def mount_api(app: FastAPI, services: Services) -> None:
         )
 
     add_visit_routes(router, services, signed_in)
+    add_journey_routes(router, services, signed_in)
     app.include_router(router)
     app.add_exception_handler(RequestValidationError, _validation_error)
diff --git a/backend/app/config.py b/backend/app/config.py
index 665e22e..b000e77 100644
--- a/backend/app/config.py
+++ b/backend/app/config.py
@@ -30,6 +30,8 @@ class Settings:
     sql_database: str | None
     azure_client_id: str | None
     app_env: str
+    tfl_mcp_url: str | None = None
+    tfl_mcp_key: str | None = None
 
     @property
     def sql_schema(self) -> str:
@@ -73,6 +75,11 @@ def load_settings(env: Mapping[str, str], role: str) -> Settings:
     # Only the platform variable counts: a laptop may well set AZURE_CLIENT_ID.
     if sql_server and app_env != "local" and not env.get("CONTAINER_APP_NAME"):
         raise ConfigError("SQL_SERVER needs APP_ENV=local outside a deployed app")
+    # Optional: without them the app runs and answers "journey unavailable".
+    tfl_mcp_url = env.get("TFL_MCP_URL", "").strip() or None
+    tfl_mcp_key = env.get("TFL_MCP_KEY", "").strip() or None
+    if tfl_mcp_url and not tfl_mcp_key:
+        raise ConfigError("TFL_MCP_KEY is required when TFL_MCP_URL is set")
     return Settings(
         role=role,  # type: ignore[arg-type]
         google_places_api_key=google_key,
@@ -82,4 +89,6 @@ def load_settings(env: Mapping[str, str], role: str) -> Settings:
         sql_database=sql_database,
         azure_client_id=env.get("AZURE_CLIENT_ID") or None,
         app_env=app_env,
+        tfl_mcp_url=tfl_mcp_url,
+        tfl_mcp_key=tfl_mcp_key,
     )
diff --git a/backend/app/main.py b/backend/app/main.py
index fa30297..4eef49c 100644
--- a/backend/app/main.py
+++ b/backend/app/main.py
@@ -14,6 +14,8 @@ from app.agent.graph import build_graph, openai_model
 from app.agent.server import mount_agent
 from app.api.routes import mount_api
 from app.config import Role, Settings, load_settings, role_from_env
+from app.journeys.service import JourneyService
+from app.journeys.tfl import KEY_HEADER, McpTflClient, NoTflClient, TflClient
 from app.places.fhrs import HttpFhrsClient
 from app.places.google import HttpGooglePlacesClient
 from app.places.service import SearchService
@@ -30,6 +32,8 @@ from app.store.visits import InMemoryVisitStore, SqlVisitStore, VisitStore
 
 GOOGLE_TIMEOUT_S = 5.0
 FHRS_TIMEOUT_S = 1.0
+# tfl-mcp may start cold, and itself waits up to 10 seconds for TfL.
+TFL_TIMEOUT_S = 20.0
 # The fast path never waits longer than this for the database.
 CACHE_READ_TIMEOUT_S = 1.0
 # Reading a search back by id may wait for a paused database to resume.
@@ -65,11 +69,21 @@ def build_services(settings: Settings) -> Services:
         settings.google_places_api_key, httpx.AsyncClient(timeout=GOOGLE_TIMEOUT_S)
     )
     fhrs = HttpFhrsClient(httpx.AsyncClient(timeout=FHRS_TIMEOUT_S))
+    tfl: TflClient = NoTflClient()
+    if settings.tfl_mcp_url and settings.tfl_mcp_key:
+        tfl = McpTflClient(
+            settings.tfl_mcp_url,
+            httpx.AsyncClient(
+                timeout=TFL_TIMEOUT_S, headers={KEY_HEADER: settings.tfl_mcp_key}
+            ),
+            TFL_TIMEOUT_S,
+        )
     return Services(
         search=SearchService(places, fhrs, cache),
         users=users,
         bookmarks=bookmarks,
         visits=visits,
+        journeys=JourneyService(tfl),
         local=settings.app_env == "local",
     )
 
diff --git a/backend/app/places/service.py b/backend/app/places/service.py
index 418a779..bf113b7 100644
--- a/backend/app/places/service.py
+++ b/backend/app/places/service.py
@@ -194,17 +194,24 @@ class SearchService:
         return self._cache
 
     async def place(self, place_id: str) -> dict[str, Any] | None:
-        """One card by place id, from this process's recent searches or the
-        shared place cache; None when unknown. Place rows are not personal."""
-        now = self._clock()
+        """One card by place id; None when unknown."""
+        row = await self._row(place_id)
+        return None if row is None else (await self.cards([row]))[0]
+
+    async def location(self, place_id: str) -> LatLng | None:
+        row = await self._row(place_id)
+        if row is None or row.place.lat is None or row.place.lng is None:
+            return None
+        return LatLng(row.place.lat, row.place.lng)
+
+    async def _row(self, place_id: str) -> CachedPlace | None:
+        """From this process's recent searches or the shared place cache.
+        Place rows are not personal."""
         for _, cached in reversed(self._recent.values()):
             for c in cached:
                 if c.place.id == place_id:
-                    return (await self._cards([c], now))[0]
-        rows = await self._cache.get_places([place_id])
-        if place_id not in rows:
-            return None
-        return (await self._cards([rows[place_id]], now))[0]
+                    return c
+        return (await self._cache.get_places([place_id])).get(place_id)
 
     async def cards(self, cached: Sequence[CachedPlace]) -> list[dict[str, Any]]:
         return await self._cards(cached, self._clock())
diff --git a/backend/app/services.py b/backend/app/services.py
index a254cab..666c684 100644
--- a/backend/app/services.py
+++ b/backend/app/services.py
@@ -11,6 +11,7 @@ from collections.abc import Coroutine
 from dataclasses import dataclass, field
 from typing import Any
 
+from app.journeys.service import JourneyService
 from app.places.service import SearchService
 from app.store.bookmarks import BookmarkStore
 from app.store.users import Principal, UserStore
@@ -25,6 +26,7 @@ class Services:
     users: UserStore
     bookmarks: BookmarkStore
     visits: VisitStore
+    journeys: JourneyService
     # Local dev without Easy Auth: a fixed dev principal when headers are
     # absent. `load_settings` refuses it next to a real database.
     local: bool = False
````

- [ ] **Step 3:** `cd backend && poetry run pytest -q && poetry run ruff check . && poetry run ruff format --check . && poetry run pyright`. Expected: 253 passed (more if `main` has moved), no findings.
- [ ] **Step 4:** compare every colour in `lines.py` with TfL's [digital colour standard](https://blog.tfl.gov.uk/2022/12/22/digital-colour-standard/).

### Task 1.3: docs and PR

- [ ] `docs/development.md`: the two variables in the backend table (optional; both or none), a paragraph on `POST /api/journeys` with its answers, time limits and the 10 minutes, and `mcp` staying below 2 while tfl-mcp does.
- [ ] `AGENTS.md`: the api role also serves journeys.
- [ ] Commit, draft PR, `./scripts/ci-local.sh`, CI, ready. Comments to declare: `tfl.py`, `service.py`, `lines.py`, `api/journeys.py`, `main.py`.
- [ ] **Owner check before merge** ("Owner steps", 1).

---

## PR 2: secrets and infra

### Task 2.1

- [ ] **Step 1: tests**, then `./scripts/tests/test-deploy-scripts.sh`. Expected: failures that name the two variables, the third secure param and the key file.

````diff
diff --git a/scripts/tests/test-deploy-scripts.sh b/scripts/tests/test-deploy-scripts.sh
index b568460..897e818 100755
--- a/scripts/tests/test-deploy-scripts.sh
+++ b/scripts/tests/test-deploy-scripts.sh
@@ -337,7 +337,7 @@ web_declares_secrets() { resource_block frontend | grep -q 'secrets:'; }
 backends_are_internal() { resource_block backend | grep -q 'external: false'; }
 
 check "main.bicep declares no role assignment" not grep -q 'Microsoft\.Authorization' "$BICEP"
-check "main.bicep has exactly two secure params" test "$(grep -c '^@secure()' "$BICEP")" -eq 2
+check "main.bicep has exactly three secure params" test "$(grep -c '^@secure()' "$BICEP")" -eq 3
 check "the secure params have no default" test -z "$(secure_params_with_default)"
 check "the web app declares no secrets block" not web_declares_secrets
 check "the backend apps have internal ingress" backends_are_internal
@@ -347,9 +347,11 @@ check "the backend apps have internal ingress" backends_are_internal
 THIRD=3333333333333333333333333333333333333333
 MARK_G=marker-google
 MARK_O=marker-openai
+MARK_T=marker-tfl
+export TFL_MCP_URL=https://tfl.example.test TFL_MCP_KEY=$MARK_T
 export GOOGLE_PLACES_API_KEY=$MARK_G OPENAI_API_KEY=$MARK_O SQL_SERVER=sql.example.test SQL_DATABASE=db1
 
-for var in GOOGLE_PLACES_API_KEY OPENAI_API_KEY SQL_SERVER SQL_DATABASE; do
+for var in GOOGLE_PLACES_API_KEY OPENAI_API_KEY TFL_MCP_URL TFL_MCP_KEY SQL_SERVER SQL_DATABASE; do
   FAKE_IMAGES="$ALL_OLD" run env "$var=" ./infra/deploy.sh "$SHA"
   check "deploy.sh stops when $var is empty" test "$rc" -eq 2
   check "deploy.sh names $var" printed "$var"
@@ -364,7 +366,7 @@ FAKE_IMAGES="$ALL_OLD" run ./infra/deploy.sh "$SHA"
 check "deploy.sh succeeds with an argument tag" test "$rc" -eq 0
 check "deploy.sh puts the argument tag on all three apps" \
   called "webImageTag=$SHA apiImageTag=$SHA agentImageTag=$SHA"
-check "deploy.sh passes the SQL names" called "sqlServer=sql.example.test sqlDatabase=db1"
+check "deploy.sh passes the SQL names" called "sqlServer=sql.example.test sqlDatabase=db1 tflMcpUrl=https://tfl.example.test"
 check "deploy.sh makes no registry call" not called "acr "
 
 FAKE_IMAGES="$WEB_APP=$REG/$WEB:$OLD,$API_APP=$REG/$BACKEND:$OLDER,$AGENT_APP=$REG/$BACKEND:$THIRD" \
@@ -379,13 +381,14 @@ check "that stop names the app" printed "$API_APP"
 check "that stop deploys nothing" not called "deployment group"
 
 FAKE_IMAGES="$ALL_OLD" run ./infra/deploy.sh "$SHA"
-check "no az argument carries a key" not grep -q -e "$MARK_G" -e "$MARK_O" "$LOG"
-check "no output carries a key" not grep -q -e "$MARK_G" -e "$MARK_O" "$LOG.out"
-check "the key file holds both keys under their parameter names" \
+check "no az argument carries a key" not grep -q -e "$MARK_G" -e "$MARK_O" -e "$MARK_T" "$LOG"
+check "no output carries a key" not grep -q -e "$MARK_G" -e "$MARK_O" -e "$MARK_T" "$LOG.out"
+check "the key file holds the three keys under their parameter names" \
   python3 -c 'import json, sys
 p = json.load(open(sys.argv[1]))["parameters"]
-assert p["googlePlacesKey"]["value"] == sys.argv[2] and p["openaiApiKey"]["value"] == sys.argv[3]' \
-  "$LOG.params" "$MARK_G" "$MARK_O"
+assert p["googlePlacesKey"]["value"] == sys.argv[2] and p["openaiApiKey"]["value"] == sys.argv[3]
+assert p["tflMcpKey"]["value"] == sys.argv[4]' \
+  "$LOG.params" "$MARK_G" "$MARK_O" "$MARK_T"
 check "the key file is private to the owner" grep -qx 0o600 "$LOG.params-mode"
 
 GOOGLE_PLACES_API_KEY='a"b\c' FAKE_IMAGES="$ALL_OLD" run ./infra/deploy.sh "$SHA"
@@ -497,10 +500,10 @@ check "setup names the missing environment secrets" \
   bash -c "grep -q 'environment secret missing: GOOGLE_PLACES_API_KEY' '$LOG.out' && grep -q 'environment secret missing: SQL_DATABASE' '$LOG.out'"
 check "setup does not name an environment secret that is set" not printed "missing: OPENAI_API_KEY"
 check "setup never sets a key or a SQL name" \
-  bash -c "! grep -q -E 'secret set (GOOGLE_PLACES_API_KEY|OPENAI_API_KEY|SQL_SERVER|SQL_DATABASE)' '$LOG.gh'"
+  bash -c "! grep -q -E 'secret set (GOOGLE_PLACES_API_KEY|OPENAI_API_KEY|TFL_MCP_URL|TFL_MCP_KEY|SQL_SERVER|SQL_DATABASE)' '$LOG.gh'"
 
-FAKE_SECRETS="GOOGLE_PLACES_API_KEY,OPENAI_API_KEY,SQL_SERVER,SQL_DATABASE" run ./scripts/setup-github-deploy.sh
-check "setup stays quiet when all four environment secrets exist" not printed "environment secret missing"
+FAKE_SECRETS="GOOGLE_PLACES_API_KEY,OPENAI_API_KEY,TFL_MCP_URL,TFL_MCP_KEY,SQL_SERVER,SQL_DATABASE" run ./scripts/setup-github-deploy.sh
+check "setup stays quiet when all six environment secrets exist" not printed "environment secret missing"
 
 run ./scripts/apply-schema.sh --check
 check "apply-schema runs the module from backend/ and passes the flags on" \
````

- [ ] **Step 2: the change**, then the same command. Expected: `deploy script tests: all passed`.

````diff
diff --git a/.github/workflows/deploy-infra.yml b/.github/workflows/deploy-infra.yml
index f15bf8d..da91798 100644
--- a/.github/workflows/deploy-infra.yml
+++ b/.github/workflows/deploy-infra.yml
@@ -63,6 +63,8 @@ jobs:
         env:
           GOOGLE_PLACES_API_KEY: ${{ secrets.GOOGLE_PLACES_API_KEY }}
           OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
+          TFL_MCP_URL: ${{ secrets.TFL_MCP_URL }}
+          TFL_MCP_KEY: ${{ secrets.TFL_MCP_KEY }}
           SQL_SERVER: ${{ secrets.SQL_SERVER }}
           SQL_DATABASE: ${{ secrets.SQL_DATABASE }}
         run: ./infra/deploy.sh ${SHA:+"$SHA"}
diff --git a/infra/deploy.sh b/infra/deploy.sh
index cfd2513..7f16db0 100755
--- a/infra/deploy.sh
+++ b/infra/deploy.sh
@@ -11,7 +11,7 @@ cd "$(dirname "$0")/.."
 # shellcheck source=../scripts/lib/images.sh
 source scripts/lib/images.sh
 
-for var in GOOGLE_PLACES_API_KEY OPENAI_API_KEY SQL_SERVER SQL_DATABASE; do
+for var in GOOGLE_PLACES_API_KEY OPENAI_API_KEY TFL_MCP_URL TFL_MCP_KEY SQL_SERVER SQL_DATABASE; do
   if [ -z "${!var:-}" ]; then
     echo "ERROR: $var is not set." >&2
     exit 2
@@ -60,6 +60,7 @@ print(json.dumps({
     "parameters": {
         "googlePlacesKey": {"value": os.environ["GOOGLE_PLACES_API_KEY"]},
         "openaiApiKey": {"value": os.environ["OPENAI_API_KEY"]},
+        "tflMcpKey": {"value": os.environ["TFL_MCP_KEY"]},
     },
 }))' >"$keys_file"
 
@@ -69,5 +70,5 @@ az deployment group create \
   --template-file infra/main.bicep \
   --parameters "@$keys_file" \
     webImageTag="$web_tag" apiImageTag="$api_tag" agentImageTag="$agent_tag" \
-    sqlServer="$SQL_SERVER" sqlDatabase="$SQL_DATABASE" \
+    sqlServer="$SQL_SERVER" sqlDatabase="$SQL_DATABASE" tflMcpUrl="$TFL_MCP_URL" \
   --query "properties.provisioningState" -o tsv
diff --git a/infra/main.bicep b/infra/main.bicep
index 5ce5e0e..7ab36f4 100644
--- a/infra/main.bicep
+++ b/infra/main.bicep
@@ -56,6 +56,13 @@ param googlePlacesKey string
 @secure()
 param openaiApiKey string
 
+@description('Origin of the tfl-mcp server.')
+param tflMcpUrl string
+
+@description('System key of the tfl-mcp server.')
+@secure()
+param tflMcpKey string
+
 var loginServer = '${acrName}.azurecr.io'
 
 var backendApps = [
@@ -101,7 +108,10 @@ resource backend 'Microsoft.App/containerApps@2025-01-01' = [for app in backendA
         }
       ]
       secrets: concat(
-        [{ name: 'google-places-key', value: googlePlacesKey }],
+        [
+          { name: 'google-places-key', value: googlePlacesKey }
+          { name: 'tfl-mcp-key', value: tflMcpKey }
+        ],
         app.role == 'agent' ? [{ name: 'openai-api-key', value: openaiApiKey }] : []
       )
     }
@@ -118,6 +128,8 @@ resource backend 'Microsoft.App/containerApps@2025-01-01' = [for app in backendA
             [
               { name: 'APP_ROLE', value: app.role }
               { name: 'GOOGLE_PLACES_API_KEY', secretRef: 'google-places-key' }
+              { name: 'TFL_MCP_URL', value: tflMcpUrl }
+              { name: 'TFL_MCP_KEY', secretRef: 'tfl-mcp-key' }
               { name: 'SQL_SERVER', value: sqlServer }
               { name: 'SQL_DATABASE', value: sqlDatabase }
               { name: 'AZURE_CLIENT_ID', value: backendIdentity.properties.clientId }
diff --git a/scripts/setup-github-deploy.sh b/scripts/setup-github-deploy.sh
index e4f7787..2daff57 100755
--- a/scripts/setup-github-deploy.sh
+++ b/scripts/setup-github-deploy.sh
@@ -19,7 +19,7 @@ BACKEND_ID=id-restaurant-researcher-backend
 ISSUER=https://token.actions.githubusercontent.com
 INFRA_ROLE="Restaurant Researcher Infra Deployer"
 INFRA_ROLE_DESCRIPTION="Runs the Deploy infra workflow: deployments and Container Apps in this resource group, no role assignment, no identity creation."
-ENVIRONMENT_SECRETS=(GOOGLE_PLACES_API_KEY OPENAI_API_KEY SQL_SERVER SQL_DATABASE)
+ENVIRONMENT_SECRETS=(GOOGLE_PLACES_API_KEY OPENAI_API_KEY TFL_MCP_URL TFL_MCP_KEY SQL_SERVER SQL_DATABASE)
 
 # Explicit list, no wildcard: a compromised infra run must not be able to grant
 # itself access, create identities or add federated credentials, so nothing
````

- [ ] **Step 3: docs.** `deployment/README.md`: both apps also hold the tfl-mcp key; the environment secrets are six, not four, in every place that lists or counts them. `deployment/expirations.md`: the tfl-mcp key has no expiry date; after a new key, set the secret and run **Deploy infra**.
- [ ] **Step 4:** commit, draft PR, `./scripts/ci-local.sh`, CI, ready. Say in the PR that **Deploy infra** stops until the owner has set the two secrets.

---

## PR 3: minutes on the cards, route in the opened place

### Task 3.1: tests

- [ ] **Step 1:** the changes below. The fake api answers a long route for one place and a short one for the other: a `503` would fail the "no errors" browser test.

````diff
diff --git a/frontend/app/page-bookmarks.test.tsx b/frontend/app/page-bookmarks.test.tsx
index 78f9efa..eda16cd 100644
--- a/frontend/app/page-bookmarks.test.tsx
+++ b/frontend/app/page-bookmarks.test.tsx
@@ -311,7 +311,8 @@ describe("Page bookmarks", () => {
     await userEvent.click(first.getByRole("button", { name: "Close" }));
     const again = await openCard("kept-one");
     expect(again.getByRole("button", { name: "Refreshing…" })).toBeDisabled();
-    expect(bodies(fetchMock, "POST")).toHaveLength(1);
+    const refreshes = fetchMock.mock.calls.filter(([url]) => url === "/api/bookmarks/refresh");
+    expect(refreshes).toHaveLength(1);
     await act(async () => answer(Response.json({}, { status: 503 })));
     expect(again.getByRole("alert")).toHaveTextContent("Could not refresh Kept One. Try again.");
     expect(again.getByRole("button", { name: "Refresh" })).toBeEnabled();
diff --git a/frontend/app/route-layout.test.ts b/frontend/app/route-layout.test.ts
index 071c00e..a1c6202 100644
--- a/frontend/app/route-layout.test.ts
+++ b/frontend/app/route-layout.test.ts
@@ -1,20 +1,46 @@
 import { describe, expect, it } from "vitest";
-import { layoutRoute, routeLabels } from "./route-layout";
+import { layoutRoute, routeBox, routeLabels } from "./route-layout";
 import type { RouteLabel } from "./route-layout";
 import { PLACES } from "./fixtures/places";
+import type { Journey } from "./types";
 
-const HEIGHT = 120;
-const WIDTHS = [320, 640];
+const leg = (line: string, to: string, durationMinutes: number): Journey["legs"][number] => ({
+  mode: "tube",
+  line,
+  lineColor: "#000000",
+  from: "",
+  to,
+  durationMinutes,
+});
+
+const LONG = {
+  name: "The Good Egg Stoke Newington",
+  journey: {
+    totalMinutes: 80,
+    legs: [
+      leg("Walk", "Canary Wharf", 4),
+      leg("DLR", "Shadwell", 9),
+      leg("Walk", "Shadwell", 3),
+      leg("Windrush line", "Highbury & Islington", 21),
+      leg("Victoria line", "Finsbury Park", 5),
+      leg("Bus 253", "Stamford Hill Broadway", 11),
+      leg("Metropolitan line", "Wembley Park", 14),
+      leg("Bus 83", "Alperton", 8),
+      leg("Walk", "", 5),
+    ],
+  },
+};
 
 function intersects(a: RouteLabel["box"], b: RouteLabel["box"]): boolean {
   return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
 }
 
 describe("routeLabels", () => {
-  it("has no overlapping labels for any fixture journey at phone and desktop widths", () => {
-    for (const place of PLACES) {
-      for (const width of WIDTHS) {
-        const box = { width, height: HEIGHT };
+  it("has no overlapping labels for short and long journeys", () => {
+    for (const place of [...PLACES, LONG]) {
+      const box = routeBox(place.journey.legs);
+      for (const width of [box.width, 640]) {
+        box.width = width;
         const { points } = layoutRoute(place.journey.legs, box);
         const labels = routeLabels(place.journey.legs, points, "Canary Wharf", place.name, box);
         const all = [...labels.legs, ...labels.stops];
@@ -24,7 +50,7 @@ describe("routeLabels", () => {
           expect(b.left).toBeGreaterThanOrEqual(0);
           expect(b.right).toBeLessThanOrEqual(width);
           expect(b.top).toBeGreaterThanOrEqual(0);
-          expect(b.bottom).toBeLessThanOrEqual(HEIGHT);
+          expect(b.bottom).toBeLessThanOrEqual(box.height);
           for (let j = i + 1; j < all.length; j++) {
             expect(
               intersects(b, all[j].box),
diff --git a/frontend/e2e/fake-api.mjs b/frontend/e2e/fake-api.mjs
index 0ae964a..13a6c59 100644
--- a/frontend/e2e/fake-api.mjs
+++ b/frontend/e2e/fake-api.mjs
@@ -7,6 +7,7 @@
 // POST /api/bookmarks/refresh gives a saved or rated place a newer date.
 // /api/visits follows the real api: every key required, the visit answered as
 // stored, 404 for the edit of a visit that is gone.
+// POST /api/journeys answers a long journey for ramen-one and a short one for the rest.
 // Port: E2E_API_PORT (default 3918).
 import { createServer } from "node:http";
 
@@ -30,6 +31,23 @@ const place = (id, name) => ({
   },
 });
 
+const leg = (mode, line, lineColor, to, durationMinutes) => ({
+  mode, line, lineColor, from: "", to, durationMinutes,
+});
+const shortJourney = { totalMinutes: 6, legs: [leg("walking", "Walk", "#61686B", "", 6)] };
+const longJourney = {
+  totalMinutes: 58,
+  legs: [
+    leg("walking", "Walk", "#61686B", "Canary Wharf", 4),
+    leg("dlr", "DLR", "#00AFAD", "Shadwell", 9),
+    leg("walking", "Walk", "#61686B", "Shadwell", 3),
+    leg("overground", "Windrush line", "#DC241F", "Highbury & Islington", 21),
+    leg("tube", "Victoria line", "#039BE5", "Finsbury Park", 5),
+    leg("bus", "Bus 253", "#61686B", "Stamford Hill Broadway", 11),
+    leg("walking", "Walk", "#61686B", "", 5),
+  ],
+};
+
 function json(response, status, body) {
   response.writeHead(status, { "content-type": "application/json" });
   response.end(JSON.stringify(body));
@@ -155,6 +173,14 @@ const server = createServer((request, response) => {
   if (request.url === "/api/bookmarks" && ["GET", "POST"].includes(request.method ?? "")) {
     return bookmarks(request, response);
   }
+  if (request.method === "POST" && request.url === "/api/journeys") {
+    if (!request.headers["x-ms-client-principal-id"]) {
+      return json(response, 401, { error: "sign-in required" });
+    }
+    return withBody(request, response, ({ placeId }) =>
+      json(response, 200, { journey: placeId === "ramen-one" ? longJourney : shortJourney }),
+    );
+  }
   if (request.url?.startsWith("/api/visits")) return visitRoutes(request, response);
   if (request.method !== "POST" || request.url !== "/api/searches") {
     return json(response, 404, { error: "not found" });
diff --git a/frontend/e2e/mobile.spec.ts b/frontend/e2e/mobile.spec.ts
index 01f7832..9d19c1a 100644
--- a/frontend/e2e/mobile.spec.ts
+++ b/frontend/e2e/mobile.spec.ts
@@ -14,6 +14,7 @@ import {
   detailOverlay,
   openChatButton,
   routeMap,
+  searchInput,
   selectCheckbox,
 } from "./selectors";
 
@@ -80,3 +81,15 @@ test("phone layout: one column, chat sheet, overlay, route, and compare fit", as
   expect(compareBox.x + compareBox.width).toBeLessThanOrEqual(WIDTH);
   expect(await pageScrollsSideways(page)).toBe(false);
 });
+
+test("a long route fits the phone", async ({ page }) => {
+  await page.goto("/");
+  await searchInput(page).fill("ramen");
+  await searchInput(page).press("Enter");
+  await expect(card(page, "ramen-one")).toContainText("58 min");
+  await cardOpenButton(page, "ramen-one").click();
+  await expect(routeMap(page)).toBeVisible();
+  expect(await pageScrollsSideways(page)).toBe(false);
+  const panel = (await detailOverlay(page).boundingBox())!;
+  expect(panel.x + panel.width).toBeLessThanOrEqual(WIDTH);
+});
````

`frontend/app/page-journeys.test.tsx`, new file:

````tsx
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Page from "./page";
import { PLACES } from "./fixtures/places";
import type { PlaceResult } from "./types";

const { journey } = PLACES[0];

function place(id: string): PlaceResult {
  return { ...PLACES[2], id, name: id, source: "google", journey: undefined };
}

function stubApi(found: PlaceResult[], answer: (placeId: string) => Response | Promise<Response>) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/journeys") {
      const { placeId } = JSON.parse(String(init?.body));
      asked.push(placeId);
      return Promise.resolve(answer(placeId));
    }
    if (url === "/api/bookmarks") return Promise.resolve(Response.json({ places: [place("kept")] }));
    if (url === "/api/visits") return Promise.resolve(Response.json({ visits: [] }));
    return Promise.resolve(Response.json({ id: "s", query: "q", places: found }));
  });
  return asked;
}

afterEach(() => vi.unstubAllGlobals());

async function search() {
  await userEvent.type(screen.getByLabelText("Search places"), "ramen{Enter}");
}

describe("Page journeys", () => {
  it("shows the minutes on a result, and a failure only on its own card until Try again", async () => {
    let up = false;
    stubApi([place("near"), place("far")], (id) =>
      id === "near" || up ? Response.json({ journey }) : new Response("{}", { status: 503 }),
    );
    render(<Page />);
    await search();
    expect(await within(await screen.findByTestId("card-near")).findByText(/22 min/)).toBeVisible();
    const far = screen.getByTestId("card-far");
    expect(await within(far).findByText("No route right now")).toBeVisible();

    up = true;
    await userEvent.click(within(far).getByRole("button", { name: /^far/ }));
    expect(await screen.findByRole("img", { name: /to far, 22 minutes/ })).toBeVisible();
  });

  it("asks for a saved place only when it is opened, and once", async () => {
    const asked = stubApi([], () => Response.json({ journey }));
    render(<Page />);
    const kept = await screen.findByTestId("card-kept");
    expect(asked).toEqual([]);
    for (let i = 0; i < 2; i++) {
      await userEvent.click(within(kept).getByRole("button", { name: /^kept/ }));
      expect(await screen.findByRole("img", { name: /to kept/ })).toBeVisible();
      await userEvent.click(screen.getByRole("button", { name: "Close" }));
    }
    expect(asked).toEqual(["kept"]);
  });

  it("asks for four places at a time", async () => {
    const answers: (() => void)[] = [];
    const ids = ["a", "b", "c", "d", "e", "f"];
    const asked = stubApi(
      ids.map(place),
      () => new Promise((resolve) => answers.push(() => resolve(Response.json({ journey })))),
    );
    render(<Page />);
    await search();
    await waitFor(() => expect(asked).toEqual(["a", "b", "c", "d"]));
    answers[0]();
    await waitFor(() => expect(asked).toEqual(["a", "b", "c", "d", "e"]));
  });
});
````

- [ ] **Step 2:** `cd frontend && npm test`. Expected: `page-journeys.test.tsx` and `route-layout.test.ts` fail.

### Task 3.2: the code

- [ ] **Step 1:** the changes.

`frontend/app/journeys.ts`, new file:

````ts
import { useRef, useState } from "react";
import type { Journey, PlaceResult } from "./types";

const AT_ONCE = 4;
const FRESH_MS = 10 * 60_000;

type Known = { status: "loading" | "failed" } | { status: "loaded"; journey: Journey; at: number };

async function fetchJourney(placeId: string): Promise<Known> {
  const response = await fetch("/api/journeys", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ placeId }),
  });
  if (!response.ok) throw new Error(`journey failed: ${response.status}`);
  const body = (await response.json()) as { journey?: Journey };
  if (!body.journey) throw new Error("journey failed: bad body");
  return { status: "loaded", journey: body.journey, at: Date.now() };
}

function isDue(state: Known | undefined): boolean {
  if (state?.status === "loaded") return Date.now() - state.at > FRESH_MS;
  return state?.status !== "loading";
}

export function useJourneys() {
  const [byPlace, setByPlace] = useState<ReadonlyMap<string, Known>>(new Map());
  const known = useRef(new Map<string, Known>());
  const waiting = useRef<string[]>([]);
  const running = useRef(0);

  function set(placeId: string, state: Known) {
    known.current.set(placeId, state);
    setByPlace(new Map(known.current));
  }

  async function run(placeId: string) {
    running.current += 1;
    try {
      set(placeId, await fetchJourney(placeId));
    } catch {
      set(placeId, { status: "failed" });
    }
    running.current -= 1;
    startWaiting();
  }

  function startWaiting() {
    while (running.current < AT_ONCE) {
      const next = waiting.current.shift();
      if (next === undefined) return;
      void run(next);
    }
  }

  /** Asks for the places whose journey is missing, failed or old, before any still waiting. */
  function load(places: PlaceResult[]) {
    const wanted = places.filter(
      (place) => place.source === "google" && isDue(known.current.get(place.id)),
    );
    for (const place of wanted) set(place.id, { status: "loading" });
    waiting.current.unshift(...wanted.map((place) => place.id));
    startWaiting();
  }

  function withJourney(place: PlaceResult): PlaceResult {
    const state = byPlace.get(place.id);
    if (!state) return place;
    return state.status === "loaded"
      ? { ...place, journey: state.journey }
      : { ...place, journeyStatus: state.status };
  }

  return { load, withJourney };
}
````

````diff
diff --git a/frontend/app/board.tsx b/frontend/app/board.tsx
index a6bad84..6f819d5 100644
--- a/frontend/app/board.tsx
+++ b/frontend/app/board.tsx
@@ -160,6 +160,9 @@ export function Board({
             ))}
           </div>
         )}
+        {shown.some((place) => place.source === "google" && place.journey) && (
+          <p className="mt-3 text-xs text-muted">Powered by TfL Open Data</p>
+        )}
       </div>
       {selectedIds.length >= 2 && (
         <button
diff --git a/frontend/app/card.tsx b/frontend/app/card.tsx
index c29f09d..bf50f5f 100644
--- a/frontend/app/card.tsx
+++ b/frontend/app/card.tsx
@@ -83,7 +83,7 @@ export function Card({
 }) {
   const rateText = visits.length > 0 ? "Rate another visit" : "Rate a visit";
   const stars = ratingBadge(place.overview);
-  const route = routeSummary(place.journey);
+  const route = routeSummary(place);
 
   return (
     <div
diff --git a/frontend/app/detail-overlay.tsx b/frontend/app/detail-overlay.tsx
index 0f5699f..1d6e855 100644
--- a/frontend/app/detail-overlay.tsx
+++ b/frontend/app/detail-overlay.tsx
@@ -22,6 +22,7 @@ export function DetailOverlay({
   visitsStatus = "loading",
   visitActions,
   notice,
+  onRetryRoute,
 }: {
   place: PlaceResult;
   onClose: () => void;
@@ -34,6 +35,7 @@ export function DetailOverlay({
   visitsStatus?: LoadStatus;
   visitActions?: VisitActions;
   notice?: ReactNode;
+  onRetryRoute?: () => void;
 }) {
   return (
     <Modal
@@ -152,7 +154,27 @@ export function DetailOverlay({
             <span>Route from Canary Wharf</span>
             <span className="font-display text-xl text-ink">{place.journey.totalMinutes} min</span>
           </div>
-          <RouteMap journey={place.journey} from="Canary Wharf" to={place.name} />
+          <div className="overflow-x-auto">
+            <RouteMap journey={place.journey} from="Canary Wharf" to={place.name} />
+          </div>
+          {place.source === "google" && (
+            <p className="mt-1 text-xs text-muted">
+              Powered by TfL Open Data. Contains OS data © Crown copyright and database rights 2016
+              and Geomni UK Map data © and database rights 2019.
+            </p>
+          )}
+        </div>
+      )}
+      {place.journeyStatus && (
+        <div className="mt-4 flex items-center gap-3 rounded-lg border border-hairline p-3 text-sm text-muted">
+          <p role="status">
+            {place.journeyStatus === "loading" ? "Finding route…" : "No route right now."}
+          </p>
+          {place.journeyStatus === "failed" && (
+            <button type="button" onClick={onRetryRoute} className="font-semibold text-ink underline">
+              Try again
+            </button>
+          )}
         </div>
       )}
     </Modal>
diff --git a/frontend/app/page.tsx b/frontend/app/page.tsx
index bfd5c05..baaecce 100644
--- a/frontend/app/page.tsx
+++ b/frontend/app/page.tsx
@@ -15,6 +15,7 @@ import {
 import { ChatPanel } from "./chat-panel";
 import { DetailOverlay } from "./detail-overlay";
 import { ComparePanel } from "./compare-panel";
+import { useJourneys } from "./journeys";
 import { RatingSheet } from "./rating-sheet";
 import { SearchBar } from "./search-bar";
 import type { RefreshState } from "./saved-refresh";
@@ -65,6 +66,7 @@ export default function Page() {
   }, [loadRound]);
 
   const visits = useVisits();
+  const journeys = useJourneys();
 
   function retryLoadSaved() {
     setSavedStatus("loading");
@@ -156,6 +158,12 @@ export default function Page() {
     setOpenId(null);
     setComparing(false);
     setMoved(null);
+    journeys.load(found ?? []);
+  }
+
+  function open(id: string) {
+    setOpenId(id);
+    journeys.load(known.filter((p) => p.id === id));
   }
 
   function toggleSelect(id: string) {
@@ -166,7 +174,7 @@ export default function Page() {
 
   const known = [...(results ?? []), ...saved, ...visits.cards].filter(
     (place, index, all) => all.findIndex((p) => p.id === place.id) === index,
-  );
+  ).map(journeys.withJourney);
   const openPlace = known.find((p) => p.id === openId) ?? null;
   const comparedPlaces = known.filter((p) => selectedIds.includes(p.id));
 
@@ -216,11 +224,11 @@ export default function Page() {
       </header>
       <div className="flex min-h-0 flex-1">
         <Board
-          places={results}
-          savedPlaces={saved}
+          places={results && results.map(journeys.withJourney)}
+          savedPlaces={saved.map(journeys.withJourney)}
           savedStatus={savedStatus}
           visits={visits.byPlace}
-          beenPlaces={visits.beenPlaces}
+          beenPlaces={visits.beenPlaces.map(journeys.withJourney)}
           beenStatus={visits.beenStatus}
           onRetry={tab === "been" ? visits.retry : retryLoadSaved}
           tab={tab}
@@ -229,7 +237,7 @@ export default function Page() {
           onRate={rate}
           selectedIds={selectedIds}
           onToggleSelect={toggleSelect}
-          onOpen={setOpenId}
+          onOpen={open}
           onCompare={() => setComparing(true)}
         />
         <ChatPanel onPlaceFound={addPlace} />
@@ -252,6 +260,7 @@ export default function Page() {
             onRetry: visits.retry,
           }}
           notice={notice}
+          onRetryRoute={() => journeys.load([openPlace])}
         />
       )}
       {rating && (
diff --git a/frontend/app/place-view.ts b/frontend/app/place-view.ts
index 5a0b5bc..3123ebc 100644
--- a/frontend/app/place-view.ts
+++ b/frontend/app/place-view.ts
@@ -36,8 +36,12 @@ export function photoStyle(place: Pick<PlaceResult, "id" | "photo">): CSSPropert
 }
 
 /** One-line route for the card footer: first transit line, where it ends,
- * total minutes; null when the place has no journey yet. */
-export function routeSummary(journey: PlaceResult["journey"]): string | null {
+ * total minutes; null when the place has no journey and none is asked for. */
+export function routeSummary({
+  journey,
+  journeyStatus,
+}: Pick<PlaceResult, "journey" | "journeyStatus">): string | null {
+  if (journeyStatus) return journeyStatus === "loading" ? "Finding route…" : "No route right now";
   if (!journey) return null;
   if (journey.legs.length === 0) return "No route";
   const transit = journey.legs.find((leg) => leg.mode !== "walking");
diff --git a/frontend/app/route-layout.ts b/frontend/app/route-layout.ts
index 99b13d7..eb16b1c 100644
--- a/frontend/app/route-layout.ts
+++ b/frontend/app/route-layout.ts
@@ -23,6 +23,10 @@ export type StopLabel = RouteLabel & {
   row: 0 | 1;
 };
 
+export const MIN_WIDTH = 320;
+/** Below this width per leg, the stop names of a long journey overlap. */
+const LEG_WIDTH = 64;
+const HEIGHT = 120;
 const PAD_X = 28;
 const MIN_SEGMENT = 40;
 const MAX_SEGMENT = 120;
@@ -37,6 +41,10 @@ const MARGIN = 2;
 const WRAP_AT = 14;
 const STOP_ROW_OFFSET = [20, 46] as const;
 
+export function routeBox(legs: Legs): Size {
+  return { width: Math.max(MIN_WIDTH, legs.length * LEG_WIDTH), height: HEIGHT };
+}
+
 /**
  * Straight journey strip, origin on the left, destination on the right.
  * Segment lengths follow leg durations (clamped), then stretch to fill the
diff --git a/frontend/app/route-map.tsx b/frontend/app/route-map.tsx
index 0bb7281..df39609 100644
--- a/frontend/app/route-map.tsx
+++ b/frontend/app/route-map.tsx
@@ -1,10 +1,9 @@
-import { LINE_H, layoutRoute, routeLabels } from "./route-layout";
+import { LINE_H, MIN_WIDTH, layoutRoute, routeBox, routeLabels } from "./route-layout";
 import type { RouteLabel } from "./route-layout";
 import type { Journey } from "./types";
 
 const INK = "#1c1c1a";
 const MUTED = "#7a7970";
-const BOX = { width: 320, height: 120 };
 
 function Text({ label, fill }: { label: RouteLabel; fill: string }) {
   return (
@@ -21,8 +20,9 @@ function Text({ label, fill }: { label: RouteLabel; fill: string }) {
 /** Journey strip, origin on the left to destination on the right, drawn from the legs. */
 export function RouteMap({ journey, from, to }: { journey: Journey; from: string; to: string }) {
   const legs = journey.legs;
-  const { points } = layoutRoute(legs, BOX);
-  const labels = routeLabels(legs, points, from, to, BOX);
+  const box = routeBox(legs);
+  const { points } = layoutRoute(legs, box);
+  const labels = routeLabels(legs, points, from, to, box);
   const summary = legs
     .map((leg) => `${leg.mode === "walking" ? "walk" : leg.line} ${leg.durationMinutes}`)
     .join(", ");
@@ -33,22 +33,27 @@ export function RouteMap({ journey, from, to }: { journey: Journey; from: string
     <svg
       role="img"
       aria-label={description}
-      viewBox={`0 0 ${BOX.width} ${BOX.height}`}
-      className="h-auto w-full max-w-full"
+      viewBox={`0 0 ${box.width} ${box.height}`}
+      className="h-auto w-full"
+      style={box.width > MIN_WIDTH ? { minWidth: box.width } : undefined}
     >
       {legs.map((leg, i) => {
         const walking = leg.mode === "walking";
+        const line = `${points[i].x},${points[i].y} ${points[i + 1].x},${points[i + 1].y}`;
         return (
-          <polyline
-            key={`seg-${i}`}
-            points={`${points[i].x},${points[i].y} ${points[i + 1].x},${points[i + 1].y}`}
-            fill="none"
-            stroke={walking ? INK : leg.lineColor}
-            strokeWidth={walking ? 3 : 7}
-            strokeLinejoin="round"
-            strokeLinecap="round"
-            strokeDasharray={walking ? "4 4" : undefined}
-          />
+          <g key={`seg-${i}`}>
+            <polyline
+              points={line}
+              fill="none"
+              stroke={walking ? INK : leg.lineColor}
+              strokeWidth={walking ? 3 : 7}
+              strokeLinecap="round"
+              strokeDasharray={walking ? "4 4" : undefined}
+            />
+            {leg.mode === "overground" && (
+              <polyline points={line} fill="none" stroke="#ffffff" strokeWidth={2} />
+            )}
+          </g>
         );
       })}
 
diff --git a/frontend/app/types.ts b/frontend/app/types.ts
index d489a19..4ac340c 100644
--- a/frontend/app/types.ts
+++ b/frontend/app/types.ts
@@ -6,7 +6,8 @@ export type TravelMode =
   | "overground"
   | "elizabeth-line"
   | "bus"
-  | "walking";
+  | "walking"
+  | "other";
 
 export type PlaceResult = {
   id: string;
@@ -56,6 +57,8 @@ export type PlaceResult = {
   };
 
   journey?: Journey;
+  /** Set by the page while a journey is asked for, or when there is none. */
+  journeyStatus?: "loading" | "failed";
 };
 
 export type Journey = {
````

- [ ] **Step 2:** `cd frontend && npm test && npm run lint && npx tsc --noEmit && npm run build && npm run e2e`. Expected: all pass.
- [ ] **Step 3:** look at an opened place at 360 and 1280 px with the long route; add both screenshots to the PR.

### Task 3.3: docs and PR

- [ ] `docs/development.md`: what a card and an opened place show, and when the page asks. `README.md`: journeys in the feature list. `frontend/AGENTS.md`: only if a rule there became untrue.
- [ ] Commit, draft PR, `./scripts/ci-local.sh`, CI, ready. Offer the owner a local run.

---

## PR 4: change the start

Specified, not run. The builder writes each test first.

### Storage

`backend/sql/007_settings.sql`:

```sql
-- A user's settings, private to the user. Idempotent; applied by the owner
-- with ./scripts/apply-schema.sh (the apps never run DDL).
IF OBJECT_ID('rr.settings', 'U') IS NULL
CREATE TABLE rr.settings (
    user_id    NVARCHAR(64)  NOT NULL CONSTRAINT pk_rr_settings PRIMARY KEY,
    start_id   NVARCHAR(30)  NOT NULL,
    start_name NVARCHAR(400) NOT NULL,
    updated_at DATETIME2     NOT NULL
);
GO
```

No access statement: the schema-wide rights from `003` cover it. `--dev` builds it as `rr_dev.settings` without a change to the tool.

### Task 4.1: backend

| File | Change |
|---|---|
| `backend/app/store/settings.py` (new) | `Start(id, name)`; protocol `SettingsStore` with `start(user_id) -> Start \| None` and `set_start(user_id, start, now)`; `InMemorySettingsStore`, `SqlSettingsStore`. The SQL store uses `run_transaction`, and for the write `UPDATE`, then `INSERT` when no row was changed, with `undo_if_cancelled=True` |
| `backend/app/journeys/tfl.py` | `stations(query)` calls `find_station` (left out of PR 1, which does not use it); an object as answer raises `NoResult(TflError)`, so "no match" and "no answer" differ |
| `backend/app/journeys/service.py` | `DEFAULT_START = Start("940GZZLUCYF", "Canary Wharf")`; `stations(query)` returns at most 5 `{id, name}`, taken from `journey_id` and `station_name(name)`, one per id; `NoResult` gives an empty list |
| `backend/app/api/settings.py` (new) | `GET` and `POST /api/settings`, `POST /api/stations`; the id follows the same pattern as `startId`; the name is trimmed, 1 to 200 characters; the query 1 to 100 |
| `services.py`, `main.py`, `api/routes.py` | wiring; `store_timeout_s` limits both settings routes |

Tests, on both stores where a store is involved: nothing stored gives Canary Wharf; a stored start comes back and a second one replaces it; two people never see each other's; a failing or hanging store is `503`; no principal is `401`; a bad id or empty name is `422`; no match is an empty list while an unreachable tfl-mcp is `503`.

### Task 4.2: frontend

| File | Change |
|---|---|
| `frontend/app/start.ts` (new) | `useStart()`: loads the default when the page opens, with `untilAwake`; `use(start)` for this visit; `keep(start)` stores it with `writeUntilAwake` and then uses it; `searchStations(query)` |
| `frontend/app/start-picker.tsx` (new) | the window on the existing `Modal`: station field, up to 5 matches as radio buttons, `Use for now`, `Make it my default`; a failed save keeps the window open and says "Could not save your default." |
| `frontend/app/journeys.ts` | `load(places, startId)`, and `restart(places, startId)`: forgets all journeys, drops the queue and asks again. Each request remembers the start it was sent for; an answer for another start is ignored |
| `frontend/app/page.tsx` | the badge becomes a button; a new start calls `restart` with the results and the opened place; the start's name goes to the opened place |
| `frontend/app/detail-overlay.tsx` | `Route from <start>`, also in `RouteMap` |
| `frontend/e2e/fake-api.mjs`, `selectors.ts`, `start.spec.ts` (new) | the three routes; journeys whose minutes depend on the start |

Before the default has loaded, Canary Wharf is used; when a different default arrives, the same `restart` runs. A start chosen meanwhile wins over the default.

Tests: a new start changes minutes on the cards and in the opened place; a late answer for the old start is not shown; `Use for now` stores nothing; a failed save keeps the window open; the browser test picks a station, makes it the default and finds it again after a reload.

### Task 4.3: docs and PR

- [ ] `docs/development.md` (routes, table), `deployment/README.md` (nothing new to grant), `AGENTS.md` if a line became untrue.
- [ ] Draft PR, `./scripts/ci-local.sh`, CI, ready. If it passes 25 files, split it: storage and routes first, then the screens.

---

## PR 5: chat

Its own plan, once RR-66 (chat on the real agent) and RR-44 (`show_places`, `open_place`) have merged. What is fixed now:

| Tool | Where | What it does |
|---|---|---|
| `plan_journey(place_id, start_id?)` | agent app | same service, same legs as the card; "how do I get to Koya" |
| `find_start(query)` | agent app | stations with ids |
| `show_route(place_id)` | page | opens the place at its route |
| `set_start_location(id, name, make_default)` | page | same code as the start window |

- The page tells the agent the current start with each run; the model never guesses it.
- `system_prompt.md` and the frontend names change together. The prompt keeps "only state facts the tools returned" and adds minutes and lines.
- `build_services` already gives the agent app the journey service, and PR 2 already gives it the key.
- Cost: more model tokens per journey question. The plan for PR 5 estimates them.

---

## Owner steps

Only the owner can do these.

1. **Before PR 1 merges: one real call.** In a shell that has the Google key, set `TFL_MCP_URL` and `TFL_MCP_KEY` (password manager), start the api as in `docs/development.md`, then:

   ```bash
   curl -s localhost:8000/api/searches -H 'content-type: application/json' -d '{"query":"koya soho"}'
   time curl -s localhost:8000/api/journeys -H 'content-type: application/json' -d '{"placeId":"<id from the first answer>"}'
   ```

   Expected: a `journey` with sensible lines and minutes from Canary Wharf. Note on RR-26: the time of this first call, the time for another place right after it, and whether the lines are right. This is the ticket's "one real call". If the first call takes more than 20 seconds, `TFL_TIMEOUT_S` changes before the merge.
2. **After PR 2 merges:** set the two secrets, each from a hidden prompt:

   ```bash
   gh secret set TFL_MCP_URL --env production -R Fredheda/restaurant-researcher-app
   gh secret set TFL_MCP_KEY --env production -R Fredheda/restaurant-researcher-app
   ```

3. **After PRs 1 to 3 have merged:** start and approve **Deploy infra** with an empty SHA; when it has finished, start and approve **Deploy**. In the other order the cards say `No route right now` until infra has run.
4. **Live check:** search, wait for minutes on the cards, open one place, compare its route with TfL's own planner.
5. **PR 4:** `./scripts/apply-schema.sh --dev`, try it locally, merge, `./scripts/apply-schema.sh`, then **Deploy**. Without the table the start falls back to Canary Wharf and a default cannot be saved.
6. **Optional:** a ticket in the tfl-mcp project for a free TfL app key (spec, question 4).

**Rollback:** **Deploy** with the older SHA. The new variables and the table do no harm to older code.

## What each test catches

| Test | The bug it catches |
|---|---|
| `a_journey_is_asked_with_the_key_and_read` | wrong address, header, tool or argument name |
| `a_failure_names_neither_server_nor_key` | server name in a log; a failure text read as a journey |
| `the_shortest_option_becomes_the_journey_of_the_card` | first instead of quickest option; wrong line name or colour; an unknown mode that breaks the card |
| `an_answer_is_shared_for_ten_minutes_per_start_and_place` | repeated calls; a route shown for another start or place; an old route kept |
| `a_failure_is_not_kept` | `Try again` that cannot work |
| `an_answer_without_a_route_is_no_journey` | a `500`, or a card with an empty route |
| `calls_waiting_for_a_slot_give_up_in_time` | a queue that outlasts the web proxy |
| `a_found_place_gets_its_journey` | wrong start, or latitude and longitude swapped |
| `each_refusal_has_its_own_answer` | a route without sign-in; an address accepted as a start |
| `shows the minutes on a result, and a failure only on its own card until Try again` | one failure that empties the board; a retry that does nothing |
| `asks for a saved place only when it is opened, and once` | a call per saved place at every page load |
| `asks for four places at a time` | the browser's connections used up, so a save hangs |
| `has no overlapping labels for short and long journeys` | unreadable station names |
| `a long route fits the phone` | the page scrolling sideways at 360 px |

Left without a test on purpose: the colour table (checked by eye once), the credit texts, the white core of Overground lines, a journey older than 10 minutes asked again on opening.

## Spec check

| Spec | Where |
|---|---|
| Minutes on results, route in the opened place, states | PR 3 |
| Rule 1, quickest option, leave now | `to_journey`; no `when` is sent |
| Rules 2 and 3, start for now or as default, late answers | PR 4 |
| Rule 4, station id only | pattern of `startId` |
| Rule 5, demo places keep their journeys | `source === "google"` in `journeys.ts` |
| Limits and caching | constants in `service.py`, `main.py` and `journeys.ts` |
| Secrets | PR 2 |
| Credit | `board.tsx`, `detail-overlay.tsx` |
