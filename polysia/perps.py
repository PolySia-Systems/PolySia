"""Credential-free public wallet reads on the application's HTTPX event loop."""

import asyncio
from contextvars import ContextVar
from decimal import Decimal
import json

import httpx
from polymarket.errors import RateLimitError, TransportError, UnexpectedResponseError

from polysia.errors import WorkspaceError, unique_pairs

ORIGIN = "https://api.perpetuals.polymarket.com"
LIMIT = 1 << 20
DEADLINE = 10
current: ContextVar["PublicPerps"] = ContextVar("public_perps")


def nonfinite(_):
    raise ValueError("Nonfinite number")


async def omit_cookies(request):
    request.headers.pop("cookie", None)


class PublicPerps:
    def __init__(self, transport=None):
        self.loop = asyncio.get_running_loop()
        self.client = httpx.AsyncClient(
            base_url=ORIGIN,
            trust_env=False,
            follow_redirects=False,
            timeout=5,
            transport=transport,
            event_hooks={"request": [omit_cookies]},
            headers={"Accept-Encoding": "identity"},
        )

    async def read(self, path, params):
        if path not in {"leaderboard", "portfolio", "fills"}:
            raise ValueError("Unsupported public resource")
        try:
            async with (
                asyncio.timeout(DEADLINE),
                self.client.stream("GET", "/v1/info/" + path, params=params) as response,
            ):
                if response.status_code == 429:
                    raise RateLimitError("Public rate limit")
                if response.status_code >= 500:
                    raise TransportError("Public service unavailable")
                if (
                    response.status_code != 200
                    or response.headers.get("content-encoding", "identity").lower() != "identity"
                ):
                    raise UnexpectedResponseError("Public query rejected")
                payload = bytearray()
                async for chunk in response.aiter_bytes():
                    if len(payload) + len(chunk) > LIMIT:
                        raise UnexpectedResponseError("Oversized public response")
                    payload.extend(chunk)
                return json.loads(
                    payload.decode(),
                    parse_float=Decimal,
                    parse_constant=nonfinite,
                    object_pairs_hook=unique_pairs,
                )
        except TimeoutError, httpx.HTTPError:
            raise TransportError("Public read failed") from None
        except ValueError, RecursionError, WorkspaceError:
            raise UnexpectedResponseError("Invalid public document") from None


async def public_info(params, *, path):
    provider = current.get(None)
    if provider is None:
        raise TransportError("Public Perps reader unavailable")
    if provider.loop is asyncio.get_running_loop():
        return await provider.read(path, params)
    pending = asyncio.run_coroutine_threadsafe(provider.read(path, params), provider.loop)
    return await asyncio.wrap_future(pending)
