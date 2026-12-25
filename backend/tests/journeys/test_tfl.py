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
    ],
)
async def test_a_failure_names_neither_server_nor_key(
    handler: Callable, message: str
) -> None:
    with pytest.raises(TflError) as caught:
        await client(handler).journeys("A", "B")
    assert str(caught.value) == message
