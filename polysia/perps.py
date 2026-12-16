"""Credential-free public wallet reads on the application's HTTPX event loop."""

import asyncio
from contextvars import ContextVar

import httpx
from polymarket.errors import TransportError

from polysia.public_http import omit_cookies, read_json, retry_delay
from polysia.public_transport import Metered

ORIGIN = "https://api.perpetuals.polymarket.com"
LIMIT = 1 << 20
current: ContextVar["PublicPerps"] = ContextVar("public_perps")


class PublicPerps:
    def __init__(self, transport=None):
        self.loop = asyncio.get_running_loop()
        self.client = httpx.AsyncClient(
            base_url=ORIGIN,
            trust_env=False,
            follow_redirects=False,
            timeout=5,
            transport=transport or Metered(httpx.AsyncHTTPTransport(), "perps", retry_delay, LIMIT),
            event_hooks={"request": [omit_cookies]},
            headers={"Accept-Encoding": "identity"},
        )

    async def read(self, path, params):
        if path not in {"leaderboard", "portfolio", "fills"}:
            raise ValueError("Unsupported public resource")
        return await read_json(self.client, "/v1/info/" + path, params, LIMIT)


async def public_info(params, *, path):
    provider = current.get(None)
    if provider is None:
        raise TransportError("Public Perps reader unavailable")
    if provider.loop is asyncio.get_running_loop():
        return await provider.read(path, params)
    pending = asyncio.run_coroutine_threadsafe(provider.read(path, params), provider.loop)
    return await asyncio.wrap_future(pending)
