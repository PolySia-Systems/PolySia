"""Meter physical public GETs, including retries, at the HTTPX transport boundary."""
import asyncio
from contextlib import ExitStack
from contextvars import ContextVar
from math import ceil, isfinite
from random import uniform
from time import monotonic
from uuid import uuid4

import httpx
import psycopg

from polysia import diagnostics, read_limits
from polysia.errors import WorkspaceError, decode
from polysia.foundation import workspace_operation

urgent = ContextVar("protected_observation", default=False)
STORAGE = (psycopg.Error, WorkspaceError, OSError, OverflowError)


def refused(reason):
    # The SDK wraps transport exceptions. Preserve the local cause for its producer.
    producer = read_limits.acquisition.get()
    if producer:
        producer.failure = reason
    diagnostics.failure(503, reason)
    return httpx.TransportError(diagnostics.ACTIONS[reason])


def settle(operation, token, owner, *result):
    # A lost commit reply and a rollback have the same idempotent local repair.
    try:
        operation(token, *result, owner=owner)
    except STORAGE:
        operation(token, *result, owner=owner)


async def reconcile(operation, token, owner, *result, pending=None):
    async def commit():
        # A cancelled coroutine cannot stop a database thread. Its transaction
        # must finish before cleanup can decide whether an admission committed.
        if pending is not None:
            await asyncio.gather(pending, return_exceptions=True)
        await asyncio.to_thread(settle, operation, token, owner, *result)

    job = asyncio.create_task(commit())
    cancelled = None
    while not job.done():
        try:
            await asyncio.shield(job)
        except asyncio.CancelledError as error:
            cancelled = error
        except STORAGE:
            break
    try:
        job.result()
    except STORAGE:
        if operation is read_limits.finish and not asyncio.current_task().cancelling():
            raise
        diagnostics.report_degraded()
    if cancelled:
        raise cancelled


class Metered(httpx.AsyncBaseTransport):
    def __init__(self, transport, group, retry_after, limit=8 << 20, *, check=None):
        self.transport, self.group = transport, group
        self.retry_after, self.limit = retry_after, limit
        self.check = check

    async def aclose(self):
        await self.transport.aclose()

    async def _admit(self, token, owner, retry, active):
        started = monotonic()
        pending = None
        try:
            while True:
                active.enter_context(workspace_operation())
                reader = active.enter_context(read_limits.reader_fence())
                pending = asyncio.create_task(asyncio.to_thread(
                    read_limits.admit, token, self.group, urgent.get(), retry=retry, owner=owner, reader=reader,
                    wait_ms=int((monotonic()-started)*1000)))
                delay = await asyncio.shield(pending)
                if isinstance(delay, read_limits.Refusal):
                    raise refused(delay.value)
                if delay == 0:
                    # The grant can expire while queued or between physical attempts.
                    if self.check:
                        self.check()
                    return
                active.close()
                await asyncio.sleep(delay / 1000 + uniform(.002, .015))
        except (asyncio.CancelledError, Exception):
            if pending is not None:
                await reconcile(read_limits.unsent, token, owner, pending=pending)
            raise

    async def handle_async_request(self, request):
        if request.method != "GET":
            raise httpx.TransportError("Only public GET requests are supported")
        request.headers.pop("cookie", None)
        request.headers["accept-encoding"] = "identity"
        waiting = True
        try:
            async with asyncio.timeout(read_limits.SEND_MS / 1000):
                for attempt in range(read_limits.ATTEMPTS):
                    token, owner = str(uuid4()), uuid4().hex
                    waiting = True
                    # Share only the update interlock across I/O. Queue and retry
                    # sleeps hold neither that lock nor a database transaction.
                    with ExitStack() as active:
                        await self._admit(token, owner, bool(attempt), active)
                        waiting = False
                        try:
                            response = await self._send(request, token, owner)
                        except httpx.TransportError:
                            if attempt+1 == read_limits.ATTEMPTS:
                                raise
                        else:
                            if attempt+1 == read_limits.ATTEMPTS or response.status_code not in (429, 502, 503, 504):
                                return response
                    await asyncio.sleep(uniform(.1, .3))
        except TimeoutError:
            raise refused("read_wait_expired" if waiting else "timeout") from None
        except asyncio.CancelledError:
            # Only the caller knows whether this cancellation was its own deadline.
            producer = read_limits.acquisition.get()
            if producer and waiting:
                producer.wait_cancelled = True
            raise
        except STORAGE:
            raise refused("database_unavailable") from None

    async def _send(self, request, token, owner):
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
                    seconds = retry_seconds(buffered)
                    if seconds is not None:
                        cooldown = max(100, ceil(min(seconds, 2**42)*1000))
                producer = read_limits.acquisition.get()
                if producer is not None and buffered.is_success:
                    producer.received = True
                return buffered
            finally:
                await response.aclose()
        except (httpx.DecodingError, httpx.TransportError, asyncio.CancelledError):
            status = 0
            raise
        finally:
            await reconcile(read_limits.finish, token, owner, status, cooldown, len(data))


def retry_seconds(response):
    if "application/json" not in response.headers.get("content-type", "").lower():
        return None
    try:
        value = decode(response.content).get("retry_after_seconds")
        if type(value) in (float, int) and isfinite(value) and value >= 0:
            return value
    except (AttributeError, WorkspaceError, OverflowError):
        pass
    return None
