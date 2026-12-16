"""Exact decoding at the pinned SDK's public HTTPX boundary."""

from decimal import Decimal
from functools import partial

from polymarket import AsyncPublicClient
from polymarket._internal.environment import PRODUCTION_CONFIG
from polymarket._internal.wallet import try_classify_wallet_type

from polysia.errors import reject_number, unique_pairs, WorkspaceError


def members(pairs):
    try:
        return unique_pairs(pairs)
    except WorkspaceError:
        raise ValueError("Duplicate provider field") from None


async def exact_numbers(response):
    # The pinned SDK calls Response.json() with no decoder options. Bind the options
    # to this one response before any SDK model can observe a binary float.
    if response.is_success:
        response.json = partial(
            response.json, parse_float=Decimal, parse_constant=reject_number, object_pairs_hook=members
        )


def public_client():
    client = AsyncPublicClient()
    for service in (client._ctx.data, client._ctx.gamma, client._ctx.clob):
        service._client.event_hooks["response"].append(exact_numbers)
    return client


def wallet_kind(address, wallet):
    return try_classify_wallet_type(signer=address, wallet=wallet, config=PRODUCTION_CONFIG.wallet_derivation)
