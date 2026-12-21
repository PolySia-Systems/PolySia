"""Point-in-time Predictions research. No lookup, capture or ranking per participant."""
from datetime import UTC, datetime, timedelta
from hashlib import sha256
import json
import re

from polymarket.errors import UnexpectedResponseError

from polysia import discovery_data as data
from polysia.errors import Failure, WorkspaceError
from polysia.public_identity import condition_key

BOARD_LIMIT = 100
TRADE_LIMIT = 500
EVENTS = ("participants", TRADE_LIMIT, False)
PERIODS = ("all", "week")
METHOD = "overall-buyers.v1"


def priority(cutoff, last_buy, *, complete=False):
    """Missing coverage precludes a conclusion of inactivity."""
    if last_buy is not None:
        age = cutoff - last_buy
        if age < timedelta():
            raise ValueError("An observation cannot precede the purchase.")
        if age <= timedelta(days=7):
            return "recent"
        if age <= timedelta(days=21):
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
        rows.append(dict(address=address, name=name, side=trade.side, condition=condition,
                         event=trade.event_slug, transaction=trade.transaction_hash.lower(),
                         asset=str(trade.asset_id), at=trade.timestamp.astimezone(UTC).isoformat()))
    return dict(rows=rows, rejected=len(page.items)-len(rows), more=page.has_more)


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
    seen = set()
    for row in events["rows"]:
        at = datetime.fromisoformat(row["at"])
        if not cutoff-timedelta(days=21) <= at <= cutoff:
            continue
        address = row["address"]
        seen.add(address)
        if row["side"] == "BUY" and row["event"]:
            grouped = buyers.setdefault(address, {})
            old = grouped.get(row["event"])
            if old is None or (row["at"],row["transaction"],row["asset"]) > (old["at"],old["transaction"],old["asset"]):
                grouped[row["event"]] = row
    outside = sorted(buyers.keys()-union, key=lambda a: sha256(("576455e:"+a).encode()).digest())
    basis = dict(method=METHOD, participants=len(seen), buyers=len(buyers), additional=len(outside),
                 overlap=len(scopes[0] & scopes[1]), rejected=events["rejected"],
                 observed_at=events["observed_at"], more=events["more"],
                 boards=[dict(period=b["period"], observed_at=b["observed_at"], size=len(b["rows"]),
                              more=bool(b["next_cursor"])) for b in boards])
    revision = digest([basis, boards, events])
    findings = {}
    for address in outside:
        group = buyers[address]
        latest = max(group.values(), key=lambda r: (r["at"],r["transaction"],r["asset"]))
        findings[address] = dict(**latest, events=len(group),
                                 priority=priority(cutoff,datetime.fromisoformat(latest["at"])))
    return dict(revision=revision, basis=basis, findings=findings)


def read_page(index):
    if index == len(PERIODS):
        return data.public_read(EVENTS, participants)
    return data.leaderboard(PERIODS[index], batch=BOARD_LIMIT)


def scan():
    boards = [read_page(i) for i in range(len(PERIODS))]
    events = read_page(len(PERIODS))
    return boards[0], cohort(boards,events)


def evidence(revision, address):
    """Rebuild only from the same shared receipts. A mismatch cannot trigger a new scan."""
    boards = [data.fresh_cached_read(("board","overall",p,"pnl",BOARD_LIMIT,None)) for p in PERIODS]
    events = data.fresh_cached_read(EVENTS)
    if all(boards) and events:
        frame = cohort(boards,events)
        if frame["revision"] == revision and address in frame["findings"]:
            return dict(revision=revision,basis=frame["basis"],buyer=frame["findings"][address])
    raise WorkspaceError(Failure.CONFLICT, "This sample changed or expired. Review the search before checking this wallet.")
