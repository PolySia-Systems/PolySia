"""Point-in-time Predictions research. No lookup, capture or ranking per participant."""
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from decimal import Decimal, localcontext
import json
import re

from polymarket.errors import UnexpectedResponseError
from polymarket.models.data.activity import TradeActivity

from polysia import discovery_data as data, discovery_measures
from polysia.search_contract import METHOD, SEED
from polysia.pricing import milliseconds
from polysia.errors import Failure, WorkspaceError
from polysia.public_identity import binary_payouts, condition_key, decimal_text, public_trade_key, token_id

BOARD_LIMIT = 100
TRADE_LIMIT = 500
EVENTS = ("participants", TRADE_LIMIT, False)
PERIODS = ("all", "week")
RECENT_DAYS, LIGHT_DAYS = (7, 21)


def priority(cutoff, last_buy, *, complete=False):
    """Missing coverage precludes a conclusion of inactivity."""
    if last_buy is not None:
        age = cutoff - last_buy
        if age < timedelta():
            raise ValueError("An observation cannot precede the purchase.")
        if age <= timedelta(days=RECENT_DAYS):
            return "recent"
        if age <= timedelta(days=LIGHT_DAYS):
            return "light"
    return "audit" if complete else "unknown"


def digest(facts):
    return sha256(json.dumps(facts, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def member(value):
    return isinstance(value, str) and re.fullmatch("0x[0-9a-f]{40}", value)


async def participants(client):
    page = await client.list_trades(taker_only=False, page_size=TRADE_LIMIT).first_page()
    if len(page.items) > TRADE_LIMIT:
        raise UnexpectedResponseError("Too many participant records.")
    rows = []
    for trade in page.items:
        address = trade.wallet.lower()
        condition = condition_key(trade.condition_id)
        if not (member(address) and condition and trade.timestamp.tzinfo and trade.size > 0
                and 0 <= trade.price <= 1 and trade.side in ("BUY", "SELL")):
            continue
        label = getattr(trade, "name", None)
        name = label if label and label.isprintable() and len(label) <= 80 else address
        row = dict(address=address, name=name, side=str(trade.side), condition=condition,
                   event=trade.event_slug, transaction=trade.transaction_hash.lower(),
                   shares=decimal_text(trade.size),price=decimal_text(trade.price),
                   asset=str(trade.asset_id), at=trade.timestamp.astimezone(UTC).isoformat())
        index = getattr(trade, "outcome_index", None)
        if type(index) is int and index in (0, 1):
            row["outcome_index"] = index
        if (token_id(row["asset"]) and public_trade_key(row)
                and all(re.fullmatch(r"[0-9]{1,20}(?:[.][0-9]{1,18})?", row[k]) for k in ("shares","price"))):
            rows.append(row)
    return dict(rows=rows, rejected=len(page.items)-len(rows), more=page.has_more)


def refresh_due(stamp, observed):
    if not stamp:
        return True
    age = observed - milliseconds(datetime.fromisoformat(stamp))
    return not 0 <= age < 3_600_000


def disputed(settlements, condition, index, at, payout):
    """A later explicit contradiction matters. Silence is not a correction."""
    if condition in settlements.get("withheld", ()):
        return True
    result = settlements.get("outcomes", {}).get(condition) or settlements.get("reused", {}).get(condition)
    if not result:
        return False
    pair = list(map(Decimal, result["payouts"]))
    return (not binary_payouts(pair) or pair[index] != Decimal(payout)
            or milliseconds(datetime.fromisoformat(result["resolved"])) != at)


def settle(page, previous, allowance):
    """One optional SDK batch. Rotate pending contracts even after a wallet leaves the page."""
    prior = (previous or {}).get("settlements", {})
    pending = prior.get("queue", [])
    groups = sorted({row["condition"] for row in page["rows"]
                     if row["side"] == "BUY" and row.get("event") and "outcome_index" in row})
    retained = prior.get("reused", {}) | prior.get("outcomes", {})
    now = milliseconds(datetime.fromisoformat(page["observed_at"])) if retained and page.get("observed_at") else None
    reused = {k: retained[k] for k in groups if k in retained and now is not None
              and not refresh_due(retained[k].get("verified"), now)}
    # Keep one page of work. Never evict outstanding checks just because a new page is busy.
    pool = [k for k in dict.fromkeys([*pending, *groups]) if k not in reused]
    queue = pool[:TRADE_LIMIT]
    asked = tuple(queue[:20]) if allowance else ()
    result = dict(queue=queue, omitted=len(pool)-len(queue), asked=len(asked), outcomes={}, reused=reused,
                  status="deferred" if queue else "reused" if reused else "empty")
    if not asked:
        return result

    async def lookup(client):
        claims = {}
        for item in await client.get_resolutions(condition_ids=list(asked)):
            condition = condition_key(item.condition_id)
            if condition not in asked:
                continue
            fact = None
            if (str(item.status) == "resolved" and item.was_disputed is False and binary_payouts(item.payouts)
                    and not getattr(item, "question_rules_updated", False)
                    and item.resolved_at and item.resolved_at.tzinfo and item.last_updated_at.tzinfo
                    and item.resolved_at <= item.last_updated_at):
                fact = dict(payouts=list(map(decimal_text, item.payouts)),
                            resolved=item.resolved_at.astimezone(UTC).isoformat(),
                            updated=item.last_updated_at.astimezone(UTC).isoformat())
            if claims.setdefault(condition, fact) != fact:
                claims[condition] = None
        return dict(claims=claims)

    try:
        receipt = data.public_read(("settlements", *sorted(asked)), lookup)
    except (WorkspaceError, ValueError, ArithmeticError, TypeError):
        return dict(result, status="unavailable")
    if receipt["stale"]:
        return dict(result, status="stale")
    known = receipt["observed_at"]
    outcomes = {key: dict(value,verified=known) for key, value in receipt["claims"].items()
                if value and datetime.fromisoformat(value["updated"]) <= datetime.fromisoformat(known)}
    return dict(result, observed_at=known, status="checked",
                queue=queue[len(asked):] + [k for k in asked if k not in outcomes],
                withheld=sorted(set(receipt["claims"]) - outcomes.keys()), outcomes=outcomes)


def recorded_trade(activity):
    """Validate a recorded SDK row and its numerical bounds without a provider read."""
    row = TradeActivity.model_validate(activity)
    if not (
        row.outcome_index in (0, 1)
        and 0 < row.price <= 1
        and 0 < row.shares <= 10**9
        and 0 <= row.amount <= 10**12
        and all(-18 <= v.as_tuple().exponent <= 12 for v in (row.price, row.shares, row.amount))
    ):
        raise ValueError("Invalid recorded trade")
    return row


def activity(records):
    """Counts describe this page only. Identical legs without an ordinal cannot establish cash."""
    seen = set()
    days, markets, bought = set(), set(), set()
    purchases = ambiguous = 0
    latest = max(row["at"] for row in records)
    with localcontext() as context:
        context.prec = 84
        purchases_usdc = turnover = Decimal(0)
        for row in records:
            days.add(row["at"][:10])
            markets.add(row["condition"])
            key = public_trade_key(row)
            if not key or key in seen:
                ambiguous += 1
                continue
            seen.add(key)
            cash = Decimal(row["shares"]) * Decimal(row["price"])
            turnover += cash
            if row["side"] == "BUY":
                purchases += 1
                bought.add(row["condition"])
                purchases_usdc += cash
    return dict(days=len(days), markets=len(markets), purchases=purchases,
                purchased_markets=len(bought), bought_usdc=None if ambiguous else decimal_text(purchases_usdc),
                turnover_usdc=None if ambiguous else decimal_text(turnover), ambiguous=ambiguous, latest=latest)


def trade_order(row):
    return row["at"], row["transaction"], row["asset"], row["condition"], row["event"]


def cohort(boards, events):
    """Resolve membership before slicing. Only source rows can supply a board rank."""
    if not events or events["stale"] or any(
        not board or board["stale"] or board["period"] != period for board, period in zip(boards, PERIODS, strict=True)
    ):
        raise WorkspaceError(Failure.UNAVAILABLE, "The two boards and participant sample need fresh evidence.")
    scopes = []
    for board in boards:
        ids = {row["address"] for row in board["rows"]}
        if (not ids or len(ids) != len(board["rows"]) or not all(map(member, ids))
                or len(ids) > BOARD_LIMIT):
            raise WorkspaceError(Failure.INCOMPATIBLE, "Board membership could not be verified.")
        scopes.append(ids)
    union = scopes[0] | scopes[1]
    cutoff = datetime.fromisoformat(events["observed_at"])
    buyers = {}
    seen = {}
    unattributed = {}
    for row in events["rows"]:
        at = datetime.fromisoformat(row["at"])
        if not cutoff-timedelta(days=LIGHT_DAYS) <= at <= cutoff:
            continue
        address = row["address"]
        seen.setdefault(address, []).append(row)
        if row["side"] != "BUY":
            continue
        event = (row["event"] or "").strip()
        if not event:
            unattributed[address] = max(unattributed.get(address, row["at"]), row["at"])
            continue
        grouped = buyers.setdefault(address, {})
        old = grouped.get(event)
        if old is None or trade_order(row) > trade_order(old):
            grouped[event] = dict(row, event=event)
    outside = sorted(buyers.keys()-union, key=lambda a: sha256((SEED+":"+a).encode()).digest())
    basis = dict(method=METHOD, participants=len(seen), buyers=len(buyers), additional=len(outside),
                 overlap=len(scopes[0] & scopes[1]), rejected=events["rejected"],
                 observed_at=events["observed_at"], more=events["more"],
                 boards=[dict(period=b["period"], observed_at=b["observed_at"], size=len(b["rows"]),
                              more=bool(b["next_cursor"])) for b in boards])
    if events.get("panels"):
        basis["panels"] = events["panels"]
    revision = digest([basis, boards, events])
    findings = {}
    for address in outside:
        group = buyers[address]
        latest = max(group.values(), key=trade_order)
        facts = {key:value for key,value in latest.items() if key not in ("price","shares","outcome_index")}
        # Keep the actual trade behind the example. All buys determine recency.
        if address in unattributed:
            facts["unattributed_buy_at"] = unattributed[address]
        last_buy = max(latest["at"], unattributed.get(address, ""))
        findings[address] = dict(**facts, events=len(group), activity=activity(seen[address]),
                                 priority=priority(cutoff, datetime.fromisoformat(last_buy)))
        automatic = events.get("automatic", {}).get(address)
        if automatic:
            findings[address]["automatic"] = dict(automatic, address=address, revision=revision)
        study = events.get("studies", {}).get(address)
        if study:
            findings[address]["study"] = dict(study, revision=revision)
    return dict(revision=revision, basis=basis, findings=findings)


def ordered_buyers(frame, order):
    """Sort one frozen population before paging. Never promote on later outcomes."""
    from fractions import Fraction

    rows = list(frame["findings"].values())
    if order == "seed":
        return rows
    if order == "sparse":
        return [r for r in rows if r["events"] == 1 and "unattributed_buy_at" not in r]
    if order == "light":
        return [r for r in rows if r["priority"] == "light"]
    if order == "small":
        def average(r):
            facts = r.get("automatic",{}).get("window") or r["activity"]
            n = facts["purchased_markets"]
            cash = facts["bought_usdc"]
            return (not cash or not n, Fraction(cash)/n if cash and n else 0, r["address"])
        return sorted(rows, key=average)
    return sorted(rows, key=lambda r: (-(r.get("automatic",{}).get("window") or r["activity"])[order], r["address"]))


def read_page(index):
    if index == len(PERIODS):
        return discovery_measures.with_study(data.public_read(EVENTS, participants))
    return data.leaderboard(PERIODS[index], batch=BOARD_LIMIT)


def evidence(frame, revision, address):
    if frame and frame["revision"] == revision and address in frame["findings"]:
        return dict(revision=revision, basis=frame["basis"], buyer=frame["findings"][address])
    raise WorkspaceError(Failure.CONFLICT, "This sample changed or expired. Review the search before checking this wallet.")
