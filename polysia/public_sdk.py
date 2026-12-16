"""Exact decoding at the pinned SDK's public HTTPX boundary."""

import asyncio
from contextlib import asynccontextmanager, contextmanager
from contextvars import ContextVar
from decimal import Decimal
from threading import local

from polysia.public_http import retry_delay
from polysia.public_transport import Metered, urgent
from functools import partial

from polymarket import AsyncPublicClient
from polymarket.errors import PolymarketError
from polymarket._internal.environment import PRODUCTION_CONFIG
from polymarket._internal.wallet import try_classify_wallet_type

from polysia.errors import reject_number, unique_pairs, WorkspaceError


def members(pairs):
    try:
        return unique_pairs(pairs)
    except WorkspaceError:
        raise ValueError("Duplicate provider field") from None


class PublicQuotaExhausted(PolymarketError):
    """Stop the SDK's additional rate-limit loop after transport admission is spent."""


async def exact_numbers(response):
    if response.status_code == 429:
        raise PublicQuotaExhausted("Public provider cooldown")
    # The pinned SDK calls Response.json() with no decoder options. Bind the options
    # to this one response before any SDK model can observe a binary float.
    if response.is_success:
        response.json = partial(
            response.json, parse_float=Decimal, parse_constant=reject_number, object_pairs_hook=members
        )


def public_client():
    client = AsyncPublicClient()
    for service, group in ((client._ctx.data, "data"), (client._ctx.gamma, "gamma"), (client._ctx.clob, "book")):
        http = service._client
        if http._mounts:
            raise RuntimeError("Unmetered SDK transport mounts")
        http._transport = Metered(http._transport, group, retry_delay)
        service._client.event_hooks["response"].append(exact_numbers)
    return client


# Installed HTTP requests run on worker threads. Keep the SDK and its connection
# pool on the application loop, just like the existing Perps transport.
current = ContextVar("public_connection", default=None)
_worker = local()


@asynccontextmanager
async def borrowed(factory):
    connection = current.get()
    if connection:
        yield connection[1]
    else:
        async with factory() as client:
            yield client


def run_read(coro):
    connection = current.get()
    if not connection:
        return asyncio.run(coro)
    future = asyncio.run_coroutine_threadsafe(coro, connection[0])
    try:
        return future.result(timeout=14)
    finally:
        future.cancel()


@contextmanager
def worker_connections():
    clients = []
    _worker.clients = clients
    try:
        yield
    finally:
        # Worker threads have terminated before the supervisor closes their loops.
        for loop, client in clients:
            try:
                loop.run_until_complete(client.close())
                loop.run_until_complete(loop.shutdown_default_executor())
            finally:
                loop.close()


def protected_read(coro):
    token = urgent.set(True)
    try:
        clients = getattr(_worker, "clients", None)
        if clients is None:
            return asyncio.run(coro)
        pair = getattr(_worker, "pair", None)
        if not pair or pair[0].is_closed():
            pair = _worker.pair = (asyncio.new_event_loop(), public_client())
            clients.append(pair)
        selected = current.set(pair)
        try:
            return pair[0].run_until_complete(coro)
        finally:
            current.reset(selected)
    finally:
        urgent.reset(token)


def wallet_kind(address, wallet):
    return try_classify_wallet_type(signer=address, wallet=wallet, config=PRODUCTION_CONFIG.wallet_derivation)
