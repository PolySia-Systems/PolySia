"""Bounded, credential-free reads from the official Predictions Data API v2."""

import asyncio
from collections import OrderedDict
from contextvars import ContextVar
from concurrent.futures import Future
from datetime import UTC, datetime
from threading import Lock
from time import monotonic

from polysia.public_sdk import PublicQuotaExhausted, borrowed, public_client, run_read
from polymarket.errors import PolymarketError, RateLimitError, RequestRejectedError, UnexpectedResponseError, UserInputError
from pydantic import ValidationError

from polysia import diagnostics, read_limits
from polysia.errors import Failure, WorkspaceError


sdk_factory = ContextVar("sdk_factory", default=None)
PAGE_SIZE = 12
FRESH_SECONDS = 60
MAX_STALE_SECONDS = 3600
_cache = OrderedDict()
_lock = Lock()
_latest_read = {}
_flights = {}
SOURCE = "Polymarket Predictions Data API v2"
PREDICTION_CATEGORIES = ("overall", "sports", "esports")
STANDING_SOURCE = dict(source_id="data_standing", source_version=2)
PNL_RANK_SCOPE = {"family":"predictions", "category":"overall", "metric":"pnl_rank"}


def scope(key):
    # Issued cursors, stale fallbacks and in-flight writes belong to the same provider.
    factory = sdk_factory.get()
    return (factory, *key) if factory and key is not None else key


def fresh_cached_read(key):
    """Reuse a completed public observation without initiating another provider read."""
    with _lock:
        item = _cache.get(scope(key))
        if item and monotonic() - item[0] < FRESH_SECONDS:
            return dict(item[1])
    return None


def issued_continuation(prefix, cursor):
    """Only resume a cursor previously observed for this exact public query."""
    prefix = scope(prefix)
    with _lock:
        now = monotonic()
        return any(key[:-1] == prefix and now - stamp <= MAX_STALE_SECONDS
                   and result.get("next_cursor") == cursor
                   for key, (stamp, result) in _cache.items())


def retry_pnl_projection(key, receipt, family):
    """Keep the other series available at its original observation time."""
    with _lock:
        item = _cache.get(scope(key))
        if item and item[1]["observed_at"] == receipt["observed_at"] and item[1]["points"] is receipt["points"]:
            item[1]["retry_projections"] = item[1].get("retry_projections", frozenset()) | {family}


def remember_first_page(prefix, shared_key, page):
    """Issue a shared first page's cursor only to a caller that received that page."""
    with _lock:
        item = _cache.get(scope(shared_key))
        if item and item[1]["observed_at"] == page["observed_at"]:
            # Both issuer and observation expire from the original capture time.
            _cache[scope((*prefix, None))] = (item[0], {"next_cursor": page["next_cursor"]})
            _cache.move_to_end(scope((*prefix, None)))
            if len(_cache) > 160:
                _cache.popitem(last=False)


def discard_rejected_continuation(prefix, cursor, *, shared_first=None):
    prefix, shared_first = scope(prefix), scope(shared_first)
    with _lock:
        issuers = [key for key, (_, result) in _cache.items()
                   if (key[:-1] == prefix or key == shared_first) and result.get("next_cursor") == cursor]
        for key in issuers:
            del _cache[key]


def public_read(key, operation, *, source=SOURCE, provider="data", projection=None, reusable=None, freshness=None):
    key = scope(key)
    with diagnostics.operation("provider", "public_read") as observation:
        try:
            return _shared_read(key, operation, source, provider, observation, projection, reusable, freshness)
        except _AcquisitionUnavailable as error:
            # One failed provider request can affect callers with different usable evidence.
            with _lock:
                cached = _cache.get(key)
                if (cached and projection not in cached[1].get("retry_projections", ())
                        and monotonic() - cached[0] <= MAX_STALE_SECONDS):
                    observation.stale_after(error.reason)
                    return dict(cached[1], stale=True)
            raise


def _shared_read(key, operation, source, provider, observation, projection, reusable, freshness):
    # Call sites own their normalization, so only matching operations may share a receipt.
    flight_key = (sdk_factory.get(), provider, source, key, operation.__code__)
    with _lock:
        cached = _cache.get(key)
        if (cached and monotonic() - cached[0] < (FRESH_SECONDS if freshness is None else freshness)
                and projection not in cached[1].get("retry_projections", ())
                and (reusable is None or reusable(cached[1]))):
            _cache.move_to_end(key)
            observation.result("cache_hit")
            return cached[1]
        deferred = _flights.get(flight_key)
        if deferred is None:
            # Bound retained producers. Only physical attempts consume read slots.
            if len(_flights) >= read_limits.MAX_WAITERS:
                observation.result("capacity")
                raise _AcquisitionUnavailable("capacity")
            current = _flights[flight_key] = Future()
    if deferred is not None:
        observation.result("coalesced")
        try:
            return deferred.result(timeout=14)
        except TimeoutError:
            observation.result("timeout")
            raise WorkspaceError(Failure.UNAVAILABLE, "This public read is still in progress. Retry shortly.")
    delivery = read_limits.Acquisition(provider)
    try:
        with (diagnostics.operation("provider", "public_acquisition") as acquisition,
              read_limits.acquisition.set(delivery)):
            try:
                result = _read(key, operation, source, provider, acquisition)
                delivery.verified = (not result.get("reason") and not result.get("limit_reached")
                                     and result.get("available") is not False
                                     and (provider != "market-sample" or (result.get("book") and reusable(result))))
            except WorkspaceError:
                observation.result(acquisition.reason)
                raise
        current.set_result(result)
        return result
    except BaseException as error:
        current.set_exception(error)
        raise
    finally:
        with _lock:
            del _flights[flight_key]
        delivery.record(delivery.outcome())


class _AcquisitionUnavailable(WorkspaceError):
    def __init__(self, reason):
        super().__init__(Failure.UNAVAILABLE, "Public data is temporarily unavailable. Please try again shortly.", reason)


def _read(key, operation, source, provider, observation):
    def unavailable(reason="provider_unavailable"):
        producer = read_limits.acquisition.get()
        if producer and producer.failure:
            reason = producer.failure
        observation.result(reason)
        return _AcquisitionUnavailable(reason)

    token = object()
    query = key[1:] if sdk_factory.get() else key
    with _lock:
        _latest_read[key] = token

    def invalidate():
        with _lock:
            if _latest_read.get(key) is token:
                _cache.pop(key, None)

    try:
        async def fetch():
            async with asyncio.timeout(read_limits.ACQUISITION_MS / 1000):
                if provider in ("perps", "restriction"):
                    return await operation(None)
                async with borrowed(sdk_factory.get() or public_client) as client:
                    return await operation(client)

        payload = run_read(fetch())
        result = dict(payload, source=source, observed_at=datetime.now(UTC).isoformat(), stale=False)
        with _lock:
            if _latest_read.get(key) is not token:
                raise unavailable()
            _cache[key] = (monotonic(), result)
            _cache.move_to_end(key)
            if len(_cache) > 160:
                _cache.popitem(last=False)
        return result
    except (PublicQuotaExhausted, RateLimitError):
        # Metered already coordinated the cooldown across app and worker.
        raise unavailable("rate_limited")
    except UserInputError:
        observation.result("rejected")
        if query[0] in ("board","profile-search","detail") and key[-1]:
            discard_rejected_continuation(query[:-1], query[-1])
        invalidate()
        raise WorkspaceError(Failure.INVALID, "The continuation cursor is invalid for this query. Reload the first page.")
    except RequestRejectedError as error:
        if error.status == 400 and query[0] in ("board","profile-search","detail") and key[-1]:
            discard_rejected_continuation(query[:-1], query[-1])
            invalidate()
            observation.result("rejected")
            raise WorkspaceError(Failure.CONFLICT, "This cursor expired or changed. Reload the first page.")
        with _lock:
            raise unavailable()
    except WorkspaceError as error:
        if error.kind is not Failure.UNAVAILABLE:
            invalidate()
        raise
    except (UnexpectedResponseError, ValidationError) as error:
        observation.result("incompatible_response")
        invalidate()
        raise WorkspaceError(Failure.INCOMPATIBLE, "The provider response is incompatible with the expected public data contract.") from error
    except (TimeoutError, PolymarketError) as error:
        timed_out = isinstance(error,TimeoutError) or isinstance(error.__cause__,TimeoutError)
        producer = read_limits.acquisition.get()
        with _lock:
            if timed_out and producer and producer.wait_cancelled:
                raise unavailable("read_wait_expired")
            raise unavailable("timeout" if timed_out else "provider_unavailable")
    finally:
        with _lock:
            if _latest_read.get(key) is token:
                del _latest_read[key]


def continuation(prefix, cursor):
    if cursor is not None and not issued_continuation(prefix,cursor):
        raise WorkspaceError(Failure.CONFLICT, "This continuation expired or belongs to another query. Reload the first page.")


def valid_cursor(cursor):
    return isinstance(cursor, str) and 1 <= len(cursor) <= 4096 and cursor.isascii() and cursor.isprintable()


def page_cursor(page, cursor):
    following = page.next_cursor
    if following is not None and (not valid_cursor(following) or not page.items or page.limit_reached or following == cursor):
        raise UnexpectedResponseError("Provider continuation made no progress.")
    return following


def leaderboard(period, cursor=None, *, category="overall", sort="pnl", batch=None):
    prefix = ("board",category,period,sort)
    if batch is not None:
        prefix = (*prefix, batch)
    limit = batch or PAGE_SIZE
    continuation(prefix,cursor)
    # https://docs.polymarket.com/api-reference/boards/get-the-trader-leaderboard
    async def fetch(client):
        query = client.list_trader_leaderboard(
            category=category, window=period, sort_by=sort.upper(), page_size=limit
        )
        if cursor:
            query = query.from_cursor(cursor)
        page = await query.first_page()
        if len(page.items)>limit or len({row.wallet.lower() for row in page.items}) != len(page.items):
            raise UnexpectedResponseError("Leaderboard contains duplicate or excess wallets.")
        return {
            "period": period, "next_cursor": page_cursor(page,cursor),
            "rows": [{"address": row.wallet.lower(), "name": row.user_name or row.wallet,
                      "rank": row.rank, "pnl": format(row.pnl,"f"), "volume": format(row.volume,"f")}
                     for row in page.items],
        }

    return public_read((*prefix,cursor), fetch)


def pnl_standing(address, period, category="overall"):
    async def standing(client):
        row = await client.get_trader_leaderboard_standing(user=address, category=category, window=period)
        if row and row.wallet.lower() != address:
            raise UnexpectedResponseError("Returned standing belongs to another wallet.")
        return {**STANDING_SOURCE, "available": row is not None, "rank": row.pnl_rank if row else None,
                "volume_rank": row.volume_rank if row else None, "pnl": format(row.pnl,"f") if row else None,
                "volume": format(row.volume,"f") if row else None, "name": row.user_name if row else None}

    return public_read(("standing", address, period, category), standing)


def profile_stats(address):
    async def profile(client):
        row = await client.get_user_stats(user=address)
        if row and row.wallet.lower() != address:
            raise UnexpectedResponseError("Returned statistics belong to another wallet.")
        return {"available": row is not None, "markets_traded": row.traded_market_count if row else None,
                "biggest_win": format(row.biggest_win,"f") if row else None,
                "profile_wallet": row.wallet.lower() if row else None,
                "trade_count_as_of": row.all_time_pnl.timestamp.isoformat() if row and row.all_time_pnl else None,
                "trade_count": row.all_time_pnl.trade_count if row and row.all_time_pnl else None}

    return public_read(("profile", address), profile)


def trader(address, period):
    failures = 0
    try:
        board = pnl_standing(address, period)
    except WorkspaceError as error:
        if error.kind is not Failure.UNAVAILABLE:
            raise
        board = {}
        failures += 1
    try:
        stats = profile_stats(address)
    except WorkspaceError as error:
        if error.kind is not Failure.UNAVAILABLE:
            raise
        stats = {}
        failures += 1

    if not board.get("available") and not stats.get("available"):
        if failures:
            raise WorkspaceError(Failure.UNAVAILABLE, "Wallet evidence is temporarily unavailable. Try again shortly.")
        raise WorkspaceError(Failure.ABSENT, "Polymarket returned no standing or profile statistics for this address.")
    times = [value["observed_at"] for value in (board, stats) if value.get("available")]
    return {"address": address, "period": period, "name": board.get("name") or address,
            "rank": board.get("rank"), "volume_rank": board.get("volume_rank"),
            "pnl": board.get("pnl"), "volume": board.get("volume"),
            "stats": {field: stats.get(field) for field in
                      ("markets_traded", "trade_count", "trade_count_as_of", "profile_wallet")},
            "source": SOURCE, "observed_at": min(times), "standing_observed_at": board.get("observed_at"),
            "standing_scope": dict(PNL_RANK_SCOPE),
            "standing_stale": board.get("stale"), "standing_available": board.get("available"),
            "stats_observed_at": stats.get("observed_at"), "stale": bool(board.get("stale") or stats.get("stale")),
            "partial": not (board.get("available") and stats.get("available") and stats.get("trade_count") is not None)}
