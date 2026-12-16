"""Meter physical public GETs, including retries, at the HTTPX transport boundary."""
import asyncio
from contextvars import ContextVar
from math import ceil
from random import uniform
from time import monotonic
from uuid import uuid4

import httpx
import psycopg
from polymarket.clients._transport import _extract_retry_after

from polysia import read_limits
from polysia.errors import WorkspaceError

urgent = ContextVar("protected_observation", default=False)


class Metered(httpx.AsyncBaseTransport):
    def __init__(self, transport, group, retry_after, limit=8 << 20):
        self.transport, self.group = transport, group
        self.retry_after, self.limit = retry_after, limit

    async def aclose(self):
        await self.transport.aclose()

    async def _admit(self, token, retry):
        started = monotonic()
        while True:
            pending = asyncio.create_task(asyncio.to_thread(
                read_limits.admit, token, self.group, urgent.get(), retry=retry,
                wait_ms=int((monotonic()-started)*1000)))
            try:
                delay = await asyncio.shield(pending)
                if delay is None:
                    await asyncio.to_thread(read_limits.withdraw, token)
                    raise httpx.TransportError("Public reads held for recovery")
                if not delay:
                    return
                await asyncio.sleep(min(delay/1000, .5) + uniform(.002, .015))
            except asyncio.CancelledError:
                # The DB thread can commit after cancellation. Resolve the result
                # first, preserving the charge if it won this race.
                async def settle():
                    if await pending == 0:
                        await asyncio.to_thread(read_limits.finish, token, 0)
                    else:
                        await asyncio.to_thread(read_limits.withdraw, token)
                await asyncio.shield(settle())
                raise

    async def handle_async_request(self, request):
        if request.method != "GET":
            raise httpx.TransportError("Only public GET requests are supported")
        request.headers.pop("cookie", None)
        request.headers["accept-encoding"] = "identity"
        try:
            async with asyncio.timeout(read_limits.SEND_MS / 1000):
                for attempt in range(read_limits.ATTEMPTS):
                    token = str(uuid4())
                    await self._admit(token, bool(attempt))
                    status, cooldown = 0, 0
                    data = bytearray()
                    try:
                        response = await self.transport.handle_async_request(request)
                        try:
                            status = response.status_code
                            if status in (429, 503):
                                wait = self.retry_after(response.headers.get("retry-after"))
                                if wait is None:
                                    wait = uniform(.4, 1.2)
                                cooldown = max(100, ceil(min(wait, 2**42)*1000))
                            if response.headers.get("content-encoding", "identity") != "identity":
                                raise httpx.DecodingError("Unexpected content encoding")
                            async for chunk in response.aiter_bytes():
                                if len(data)+len(chunk) > self.limit:
                                    raise httpx.DecodingError("Public response exceeds size limit")
                                data.extend(chunk)
                            buffered = httpx.Response(status, content=bytes(data), headers=response.headers,
                                                      extensions=response.extensions)
                            if status in (429, 503) and "retry-after" not in response.headers:
                                seconds = _extract_retry_after(buffered)
                                if seconds is not None:
                                    cooldown = max(100, ceil(min(seconds, 2**42)*1000))
                            producer = read_limits.acquisition.get()
                            if producer is not None and buffered.is_success:
                                producer.received = True
                            if attempt+1 == read_limits.ATTEMPTS or status not in (429, 502, 503, 504):
                                return buffered
                        finally:
                            await response.aclose()
                    except (httpx.DecodingError, asyncio.CancelledError):
                        status = 0
                        raise
                    except httpx.TransportError:
                        status = 0
                        if attempt+1 == read_limits.ATTEMPTS:
                            raise
                    finally:
                        await asyncio.shield(asyncio.to_thread(read_limits.finish, token, status, cooldown, len(data)))
                    await asyncio.sleep(uniform(.1, .3))
        except (TimeoutError, psycopg.Error, WorkspaceError, OverflowError):
            raise httpx.TransportError("Public admission or response unavailable") from None
