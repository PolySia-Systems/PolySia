"""Read-only public boards, profile search and a bounded beginner evidence check."""

from datetime import UTC, datetime
from decimal import Decimal
from http.client import HTTPSConnection, HTTPException
import json
import re
from urllib.parse import urlencode

from polymarket.errors import RateLimitError, RequestRejectedError, TransportError, UnexpectedResponseError
from polymarket.models.data.activity import TradeActivity

from polysia import discovery_data as data, discovery_schema as store
from polysia.shadow_cycle import fee
from polysia.workspace_http import WorkspaceError

ROUTES = dict.fromkeys(("explore-board", "explore-wallet", "explore-search", "explore-sample"), "GET")
FAMILIES = {"predictions": "overall", "combos": "combos", "perps": None}
PERPS = "Polymarket Perps leaderboard v1"
GAMMA = "Polymarket Gamma public profile search"
SAMPLE = "Polymarket Predictions Data API v2 and CLOB order book"


def perps_get(params):
    # The pinned SDK has no Perps leaderboard method. Only this public GET is supported.
    connection = HTTPSConnection("api.perpetuals.polymarket.com", timeout=5)
    try:
        connection.request("GET", "/v1/info/leaderboard?" + urlencode(params))
        response = connection.getresponse()
        if response.status == 429:
            raise RateLimitError("Perps rate limit")
        if response.status >= 500:
            raise TransportError("Perps service unavailable")
        if response.status != 200:
            raise UnexpectedResponseError("Public Perps query rejected")
        body = response.read(65537)
        if len(body) > 65536:
            raise UnexpectedResponseError("Oversized Perps response")
        return json.loads(body)
    except (OSError, HTTPException) as error:
        raise TransportError("Perps read failed") from error
    except (ValueError, RecursionError) as error:
        raise UnexpectedResponseError("Invalid Perps document") from error
    finally:
        connection.close()


def perps_row(raw, *, standing=False):
    wallet = raw["account"].lower()
    rank = raw.get("rank") if standing else raw["rank"]
    if not re.fullmatch(r"0x[0-9a-f]{40}", wallet) or (rank is not None and (type(rank) != int or rank < 1)):
        raise ValueError("Invalid Perps identity or rank")
    for field in ("pnl", "notional"):
        if not isinstance(raw[field], str) or not re.fullmatch(r"-?\d{1,32}(?:\.\d{1,64})?", raw[field]):
            raise ValueError("Invalid Perps metric")
    if Decimal(raw["notional"]) < 0:
        raise ValueError("Invalid Perps notional")
    return dict(address=wallet, name=wallet, rank=rank, pnl=raw["pnl"], volume=raw["notional"])


def perps(period, cursor=None, address=None):
    if cursor is not None and not re.fullmatch(r"[1-9][0-9]{0,2}", cursor):
        raise WorkspaceError(400, "Invalid Perps page offset.")
    offset = int(cursor or 0)
    limit = min(data.PAGE_SIZE, 1000 - offset)

    async def fetch(client):
        params = dict(window=period, sort_by="pnl", offset=offset, limit=1 if address else limit)
        if address:
            params["address"] = address
        raw = perps_get(params)
        try:
            if raw["window"] != period or raw["sort_by"] != "pnl" or type(raw["total"]) != int or raw["total"] < 0:
                raise ValueError("Perps scope mismatch")
            if type(raw["timestamp"]) != int or not isinstance(raw["entries"], list) or len(raw["entries"]) > limit:
                raise ValueError("Invalid Perps snapshot")
            updated = datetime.fromtimestamp(raw["timestamp"] / 1000, UTC).isoformat()
            if address:
                standing = raw.get("account")
                rows = [perps_row(standing, standing=True)] if standing is not None else []
                if rows and rows[0]["address"] != address:
                    raise ValueError("Perps standing mismatch")
            else:
                rows = [perps_row(entry) for entry in raw["entries"]]
        except (AttributeError, KeyError, TypeError, ValueError, OverflowError, OSError) as error:
            raise UnexpectedResponseError("Incompatible Perps leaderboard") from error
        following = offset + len(rows)
        return dict(rows=rows, provider_at=updated, total=raw["total"],
                    next_cursor=str(following) if not address and rows and following < min(1000, raw["total"]) else None)

    return data.public_read(("perps", period, cursor, address), fetch, source=PERPS, provider="perps")


def standing(family, period, address):
    if family == "perps":
        return perps(period, address=address)

    async def fetch(client):
        row = await client.get_trader_leaderboard_standing(user=address, category=FAMILIES[family], window=period)
        if row and row.wallet.lower() != address:
            raise UnexpectedResponseError("Standing belongs to another wallet")
        rows = [dict(address=address, rank=row.pnl_rank, name=row.user_name or address,
                     pnl=str(row.pnl), volume=str(row.volume))] if row else []
        return dict(rows=rows)

    return data.public_read(("explore-standing", family, period, address), fetch)


def profile_search(term, cursor):
    async def fetch(client):
        query = client.search(q=term, search_profiles=True, search_tags=False, page_size=data.PAGE_SIZE)
        page = await (query.from_cursor(cursor) if cursor else query).first_page()
        profiles = [dict(address=p.wallet.lower(), name=p.name or p.pseudonym or p.wallet)
                    for group in page.items for p in group.profiles if p.wallet]
        return dict(profiles=profiles, next_cursor=page.next_cursor, depth_limited=page.limit_reached)

    return data.public_read(("profile-search", term, cursor), fetch, source=GAMMA, provider="gamma")


def market_sample(address):
    async def fetch(client):
        page = await client.list_activity(user=address, sort_direction="DESC", page_size=10).first_page()
        if any(row.wallet.lower() != address for row in page.items):
            raise UnexpectedResponseError("Activity includes another participant")
        result = dict(sample_size=len(page.items), more=bool(page.next_cursor), book=None)
        buy = next((row for row in page.items if isinstance(row, TradeActivity) and row.side == "BUY"), None)
        if buy is None:
            return dict(result, reason="No Predictions buy appeared in the sampled wallet activity.")
        result.update(market=buy.title, trade_at=buy.timestamp.isoformat())
        market = await client.get_market(slug=buy.slug)
        if (str(market.version) != "v2" or market.condition_id != buy.condition_id or market.state.closed is not False
                or market.state.accepting_orders is not True or buy.outcome_index not in (0, 1)
                or (market.outcomes.yes, market.outcomes.no)[buy.outcome_index].position_id != buy.asset_id):
            return dict(result, reason="The sampled buy has no matching open binary Predictions market.")
        try:
            book = await client.get_order_book(asset_id=buy.asset_id)
        except RequestRejectedError as error:
            if error.status != 404:
                raise
            return dict(result, reason="The provider has no current order book for the sampled buy.")
        if book.asset_id != buy.asset_id or book.condition_id != buy.condition_id:
            raise UnexpectedResponseError("Book identity mismatch")
        if not book.timestamp or not book.asks or not book.bids or not book.min_order_size:
            return dict(result, reason="The book lacks a two-sided quote, timestamp or minimum size.")
        ask = min(book.asks, key=lambda level: level.price)
        minimum = book.min_order_size
        if not (0 < max(level.price for level in book.bids) < ask.price < 1 and minimum > 0 and ask.size > 0):
            return dict(result, reason="The sampled book has no usable spread or minimum depth.")
        gross = ask.price * minimum
        return dict(result, book=dict(ask=str(ask.price), depth=str(ask.size), minimum=str(minimum),
                                      at=book.timestamp.isoformat(), minimum_cost=str(gross + fee(gross))))

    return data.public_read(("market-sample", address), fetch, source=SAMPLE, provider="market-sample")


def dispatch(name, query):
    fields = {
        "explore-board": {"family", "period", "cursor"}, "explore-wallet": {"family", "period", "address"},
        "explore-search": {"term", "cursor"}, "explore-sample": {"address", "budget", "policy"},
    }
    if set(query) - fields[name]:
        raise WorkspaceError(400, "This discovery query contains unsupported fields.")
    cursor = query.get("cursor")
    if cursor is not None and not (1 <= len(cursor) <= 4096 and cursor.isascii() and cursor.isprintable()):
        raise WorkspaceError(400, "Invalid continuation. Reload the first page.")
    if name == "explore-search":
        term = query.get("term", "").strip()
        if not 2 <= len(term) <= 80 or not term.isprintable():
            raise WorkspaceError(400, "Enter between 2 and 80 printable characters for a profile search.")
        return profile_search(term, cursor)
    if name == "explore-sample":
        address = store.address_value(query.get("address"))
        budget = store.money(query.get("budget"), "budget")
        policy = query.get("policy")
        if policy not in ("hold", "exit"):
            raise WorkspaceError(400, "Choose a holding preference.")
        if policy == "exit":
            return dict(outcome="No policy match", budget=budget, reason="Public Shadow drafts support holding through resolution. An early-exit requirement excludes that policy.", policy=policy)
        sample = market_sample(address)
        entry = min(Decimal(budget), Decimal("5.00"))
        book = sample["book"]
        reason = sample.get("reason", "")
        outcome = "Insufficient evidence"
        if sample["stale"]:
            reason = "The provider is unavailable. The cached sample cannot establish current liquidity."
        elif book:
            age = (datetime.now(UTC) - datetime.fromisoformat(book["at"])).total_seconds()
            if not 0 <= age <= 30:
                reason = "The book is outside the 30-second Shadow freshness limit."
            elif Decimal(book["minimum_cost"]) > entry:
                reason = "The minimum order including the assumed Shadow fee exceeds the research draft’s per-entry cap at the observed ask."
                outcome = "No match for this sampled buy"
            elif Decimal(book["depth"]) < Decimal(book["minimum"]):
                reason = "The observed ask depth is below the market minimum."
                outcome = "No match for this sampled buy"
            else:
                reason = "This quoted minimum fits the budget. A single observed book cannot establish future depth, copy delay or performance."
        return dict(sample, outcome=outcome, reason=reason, budget=budget, entry_usd=f"{entry:.2f}", policy=policy)
    family = query.get("family")
    period = store.period_value(query.get("period", "week"))
    if family not in FAMILIES:
        raise WorkspaceError(400, "Choose Predictions, Perps or Combos.")
    if name == "explore-wallet":
        return standing(family, period, store.address_value(query.get("address")))
    if family == "perps":
        return perps(period, cursor)
    return data.leaderboard(period, cursor, category=FAMILIES[family])
