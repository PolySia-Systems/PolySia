"""On-demand, independent public wallet panels. No account session or private portfolio access."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal, DecimalException
import re

from polymarket.errors import UnexpectedResponseError

from polysia import discovery_data as data, perps
from polysia.wallet_positions import position_page
from polysia.errors import Failure, WorkspaceError


def amount(value):
    if value is None:
        return None
    if type(value) not in (int, str, Decimal):
        raise UnexpectedResponseError("Expected an exact amount")
    if isinstance(value, str) and not re.fullmatch(r"-?\d{1,32}(?:\.\d{1,64})?", value):
        raise UnexpectedResponseError("Invalid public financial amount")
    n = Decimal(value)
    if not n.is_finite() or len(n.as_tuple().digits) > 128 or abs(n.as_tuple().exponent) > 128:
        raise UnexpectedResponseError("Unsupported public financial precision")
    return format(n, "f")


def detail_row(label, value=None, unit=None, at=None, market=None, action=None):
    return dict(label=str(label), value=amount(value), unit=unit,
                at=at.isoformat() if at else None, market=market, action=action)


def activity_row(item, address):
    wallet = getattr(item, "wallet", None)
    if not isinstance(wallet, str) or not wallet.strip():
        return None
    if wallet.lower() != address:
        raise UnexpectedResponseError("Activity belongs to a different wallet")
    kind = getattr(item, "type", None)
    if not isinstance(kind, str) or not kind.strip():
        return None
    stamp = getattr(item, "timestamp", None)
    if stamp is not None and (not isinstance(stamp, datetime) or stamp.utcoffset() is None):
        return None
    cash = getattr(item, "amount", None)
    market = getattr(item, "outcome", None) or getattr(item, "condition_id", None)
    row = detail_row(getattr(item, "title", None) or kind, cash, "USDC" if cash is not None else None,
                     stamp, str(market) if market else None, getattr(item, "side", None) or kind)
    return dict(row, event_kind=kind)


def fill_row(item):
    if not isinstance(item, dict):
        return None
    stamp, side, instrument = item.get("timestamp"), item.get("side"), item.get("instrument_id")
    if (type(stamp) is not int or stamp < 0 or not isinstance(side, str) or side.lower() not in ("buy", "sell")
            or not ((type(instrument) is int and instrument >= 0) or (isinstance(instrument, str) and instrument.strip()))):
        return None
    price = item.get("price")
    if type(price) not in (int, str, Decimal):
        return None
    try:
        value = amount(price)
        if Decimal(value) <= 0:
            return None
        at = datetime(1970, 1, 1, tzinfo=UTC) + timedelta(milliseconds=stamp)
    except (DecimalException, OverflowError, UnexpectedResponseError):
        return None
    return dict(label="Perps fill", value=value, unit="USD", at=at.isoformat(), market=str(instrument),
                action=side, event_kind="fill")


def activity_coverage(total, rows, ceiling=False):
    notes = []
    if total > len(rows):
        notes.append(f"Activity records with incomplete source evidence omitted from this page ({total-len(rows)}).")
    if ceiling:
        notes.append("Provider page ceiling reached.")
    return " ".join(notes) or None


def public_detail(family, address, panel, cursor, *, position_identity=False):
    if panel not in ("activity","positions","closed","history","statistics"):
        raise WorkspaceError(Failure.INVALID, "Choose an activity, positions, closed positions or history panel.")
    scope = dict(family=family, address=address, panel=panel)
    prefix = ("detail",family,address,panel)
    if panel == "statistics":
        if cursor:
            raise WorkspaceError(Failure.INVALID,"Wallet statistics are a single observation.")
        if family != "predictions":
            raise WorkspaceError(Failure.INVALID,"Lifetime profile statistics do not separate these instrument families.")
        stats = data.profile_stats(address)
        at = stats.get("trade_count_as_of")
        rows = [] if not stats["available"] else [
            detail_row("Markets traded",stats["markets_traded"],"markets"),
            detail_row("Lifetime trades",stats["trade_count"],"trades",datetime.fromisoformat(at) if at else None),
            detail_row("Largest reported win",stats["biggest_win"],"USDC")]
        return dict(scope,rows=rows,next_cursor=None,coverage="Lifetime public wallet statistics including Combos.",
                    reason=None if rows else "No public wallet statistics returned.",
                    **{k:stats[k] for k in ("source","observed_at","stale")})
    if family == "predictions" and panel == "positions":
        page = position_page({"id": "public-profile", "address":address}, cursor)
        rows = [detail_row(item["title"], item["shares"], "shares", market=item["outcome"], action=item["status"])
                for item in page["items"]]
        if position_identity:
            for row, item in zip(rows, page["items"], strict=True):
                row.update(asset_id=item["asset_id"], market_identity=item.get("market_identity"))
        return dict(scope, rows=rows, next_cursor=page["next_cursor"], coverage="Open outcome rows on this page.",
                    reason="Provider page ceiling reached." if page["limit_reached"] else None,
                    **{k: page[k] for k in ("source","observed_at","stale")})
    data.continuation(prefix,cursor)
    if family == "perps":
        return perps_detail(scope, cursor, prefix)

    if panel == "history":
        async def fetch_history(client):
            series = await client.get_user_pnl(user=address, interval="1m", fidelity="1d")
            if series.wallet.lower() != address or series.interval != "1m" or series.fidelity != "1d":
                raise UnexpectedResponseError("PnL time series identity or interval mismatch")
            if len(series.points) > 35 or len({p.timestamp for p in series.points}) != len(series.points):
                raise UnexpectedResponseError("Cumulative series contains duplicate or excess time points")
            return dict(points=sorted(series.points, key=lambda p: p.timestamp), fidelity=series.source_fidelity)

        key = ("wallet-pnl", address, "1m", "1d", None)
        series = data.public_read(key, fetch_history, projection=family)
        field = "realized_combo_pnl" if family == "combos" else "realized_pnl"
        try:
            rows = [detail_row("Cumulative realized PnL", getattr(p, field), "USDC", p.timestamp)
                    for p in series["points"]]
        except UnexpectedResponseError as error:
            data.retry_pnl_projection(key, series, family)
            raise WorkspaceError(Failure.INCOMPATIBLE, "The provider returned an unsupported public PnL amount.") from error
        coverage = (f"One-month view, source fidelity {series['fidelity']}. Wallet cumulative realized "
                    + ("Combos only." if family == "combos" else "PnL including Combos."))
        return dict(scope, rows=rows, next_cursor=None, coverage=coverage, reason=None,
                    **{k: series[k] for k in ("source", "observed_at", "stale")})

    async def fetch(client):
        if panel == "activity":
            if family == "combos":
                query = client.list_combo_activity(user=address, page_size=data.PAGE_SIZE)
                coverage = "Combo lifecycle events on this page. RFQ trades are a separate provider activity."
            else:
                query = client.list_activity(user=address, sort_direction="DESC", page_size=data.PAGE_SIZE)
                coverage = "Wallet activity on this page, including non-trade events and Combos."
        elif family == "combos":
            statuses = ["OPEN","PARTIAL"] if panel == "positions" else ["RESOLVED_PARTIAL","RESOLVED_WIN","RESOLVED_LOSS"]
            query = client.list_combo_positions(user=address, status=statuses, page_size=data.PAGE_SIZE)
            coverage = "Combo outcomes in " + ", ".join(statuses) + ". Values are shares remaining."
        else:
            query = client.list_positions(user=address,status="CLOSED",page_size=data.PAGE_SIZE)
            coverage = "Closed outcome rows on this page. Values are realized position PnL."
        page = await (query.from_cursor(cursor) if cursor else query).first_page()
        if len(page.items) > data.PAGE_SIZE:
            raise UnexpectedResponseError("Invalid wallet evidence page")
        if panel == "activity":
            rows = [row for item in page.items if (row := activity_row(item, address)) is not None]
            return dict(rows=rows, next_cursor=data.page_cursor(page,cursor), coverage=coverage,
                        reason=activity_coverage(len(page.items), rows, page.limit_reached))
        if any(p.wallet.lower() != address for p in page.items):
            raise UnexpectedResponseError("Invalid wallet evidence page")
        rows = []
        for p in page.items:
            if family == "combos":
                if p.status not in statuses:
                    raise UnexpectedResponseError("Combo lifecycle state differs from requested filter")
                rows.append(detail_row(p.outcome_label,p.current_size,"shares",p.updated_at,p.condition_id,str(p.status)))
            else:
                if p.status != "CLOSED":
                    raise UnexpectedResponseError("Returned position is outside requested closed scope")
                rows.append(detail_row(p.title or p.condition_id,p.realized_pnl,"USDC",p.last_event_at,p.outcome,str(p.status)))
        return dict(rows=rows,next_cursor=data.page_cursor(page,cursor),coverage=coverage,
                    reason="Provider page ceiling reached." if page.limit_reached else None)

    return dict(scope, **data.public_read((*prefix,cursor),fetch))


def perps_detail(scope, cursor, prefix):
    panel = scope["panel"]
    source = "Polymarket Perps public info v1"
    if panel in ("closed","history"):
        message = ("Public fills identify trades but do not establish closed position lots." if panel == "closed"
                   else "Wallet equity and PnL time series require authenticated account access.")
        return dict(scope,rows=[],next_cursor=None,source=source,observed_at=datetime.now(UTC).isoformat(),
                    stale=False,coverage="Unavailable in the public account contract.",reason=message)

    async def fetch(_):
        params = dict(address=scope["address"])
        if cursor:
            params["cursor"] = cursor
        raw = await perps.public_info(params, path="portfolio" if panel=="positions" else "fills")
        try:
            if panel == "positions":
                if type(raw["timestamp"]) is not int or any(not isinstance(p["unrealized_pnl"], str) for p in raw["positions"]):
                    raise ValueError("Invalid public position")
                stamp = datetime(1970, 1, 1, tzinfo=UTC) + timedelta(milliseconds=raw["timestamp"])
                rows = [detail_row(p["symbol"],p["unrealized_pnl"],"USD",stamp,str(p["instrument_id"]),"Open position")
                        for p in raw["positions"]]
                return dict(rows=rows,next_cursor=None,coverage="Public open positions at the provider snapshot. Values are unrealized PnL.",reason=None)
            items = raw["data"]
            if not isinstance(items, list):
                raise ValueError("Invalid fill page")
            rows = [row for item in items if (row := fill_row(item)) is not None]
            following = raw.get("cursor")
            if (type(raw["more"]) is not bool or (following is not None) != raw["more"] or
                    (following is not None and (not data.valid_cursor(following) or following==cursor or not items))):
                raise ValueError("Invalid continuation")
            return dict(rows=rows,next_cursor=following,coverage="Public fill history for this address. Values are fill prices per instrument unit.",
                        reason=activity_coverage(len(items), rows))
        except (ValueError,TypeError,KeyError,OverflowError,OSError) as exc:
            raise UnexpectedResponseError("Incompatible Perps wallet details") from exc

    return dict(scope, **data.public_read((*prefix,cursor),fetch,source=source,provider="perps"))
