"""TfL answers through the deployed tfl-mcp server.

The tool is called by name with fixed arguments, so its schema is not fetched.
Every failure becomes a `TflError` whose message is safe to log:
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


class NoTflClient:
    """Used when the app has no tfl-mcp address."""

    async def journeys(self, origin: str, destination: str) -> list[dict]:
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
