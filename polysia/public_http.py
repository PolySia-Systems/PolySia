"""Transport for the two fixed public resources without an equivalent SDK read."""

import asyncio
from datetime import UTC
from decimal import Decimal
from email.utils import parsedate_to_datetime
from ipaddress import ip_address
import re
import json
import math
import time

import httpx
from polymarket.errors import RateLimitError, TransportError, UnexpectedResponseError

from polysia.public_transport import Metered
from polysia.errors import WorkspaceError, unique_pairs

DEADLINE = 10
RESTRICTION_SECONDS = 60


def retry_delay(header):
    """Missing leaves fallback to the acquisition boundary. Malformed waits 30s."""
    if header is None:
        return None
    value = header.strip(" \t")
    if value.isascii() and value.isdecimal():
        # A long valid delay still fences this process. Never shorten it to the fallback.
        return int(value) if len(value) < 20 else float(value)
    try:
        date = parsedate_to_datetime(value)
        if date.tzinfo is None:
            date = date.replace(tzinfo=UTC)
        return max(0, math.ceil(date.timestamp() - time.time()))
    except (ValueError, TypeError, OverflowError, OSError):
        return 30


def nonfinite(_):
    raise ValueError("Nonfinite number")


async def omit_cookies(request):
    request.headers.pop("cookie", None)


async def read_json(client, url, params, limit):
    try:
        async with (
            asyncio.timeout(DEADLINE),
            client.stream("GET", url, params=params) as response,
        ):
            if response.status_code == 429:
                raise RateLimitError("Public rate limit", retry_after=retry_delay(response.headers.get("retry-after")))
            if response.status_code >= 500:
                raise TransportError("Public service unavailable")
            if (
                response.status_code != 200
                or response.headers.get("content-encoding", "identity").lower() != "identity"
            ):
                raise UnexpectedResponseError("Public query rejected")
            payload = bytearray()
            async for chunk in response.aiter_bytes():
                if len(payload) + len(chunk) > limit:
                    raise UnexpectedResponseError("Oversized public response")
                payload.extend(chunk)
            return json.loads(
                payload.decode(),
                parse_float=Decimal,
                parse_constant=nonfinite,
                object_pairs_hook=unique_pairs,
            )
    except TimeoutError as error:
        raise TransportError("Public read failed") from error
    except httpx.HTTPError:
        raise TransportError("Public read failed") from None
    except ValueError, RecursionError, WorkspaceError:
        raise UnexpectedResponseError("Invalid public document") from None


async def restriction(_, *, transport=None):
    """Validate transient wire identity. Never retain the address supplied by the provider."""
    if transport is None:
        transport = Metered(httpx.AsyncHTTPTransport(), "restriction", retry_delay, 4096)
    async with httpx.AsyncClient(transport=transport, timeout=5, trust_env=False, follow_redirects=False,
                                 headers={"Accept-Encoding": "identity"}) as client:
        value = await read_json(client, "https://polymarket.com/api/geoblock", {}, 4096)
    if not isinstance(value, dict):
        raise UnexpectedResponseError("Invalid restriction response")
    address = value.pop("ip", None)
    try:
        if not isinstance(address, str):
            raise ValueError()
        ip_address(address)
    except ValueError:
        raise UnexpectedResponseError("Missing or invalid server identity") from None
    blocked, country, region = value.get("blocked"), value.get("country"), value.get("region")
    if (type(blocked) is not bool or not isinstance(country, str) or not re.fullmatch("[A-Z]{2}", country)
            or region is not None and (not isinstance(region, str) or not re.fullmatch("[A-Za-z0-9 -]{0,40}", region))
            or any(key in value for key in ("restricted", "close_only", "allowed"))):
        raise UnexpectedResponseError("Unverified restriction evidence")
    return dict(blocked=blocked, country=country, region=region or None)


async def executor_restriction(route, observed_ms, *, transport):
    """Use only the executor's transport and earliest observation time, never a UI location."""
    if transport is None or not route:
        raise UnexpectedResponseError("Unverified executor route")
    observation = await restriction(None,transport=transport)
    return dict(subject="executor_egress",route=route,observed_ms=observed_ms,blocked=observation["blocked"])
