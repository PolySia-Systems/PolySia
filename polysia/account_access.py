"""Nontrading account evidence. Only a separately verified peer can attest an identity."""
from datetime import UTC, datetime
from decimal import Decimal
from typing import Annotated, Literal

from polymarket.errors import RateLimitError, RequestRejectedError, TransportError, UnexpectedResponseError
from psycopg.types.json import Jsonb
from pydantic import Field, ValidationError

from polysia.errors import Failure, WorkspaceError
from polysia.foundation import connect, database_instance
from polysia.value_types import Address, Asset, Identifier, Name, Revision, Strict

Money = Annotated[str, Field(pattern=r"^[0-9]{1,14}(?:\.[0-9]{1,6})?$")]
Time = Annotated[str, Field(json_schema_extra={"format": "date-time"})]
Section = Literal["funds", "positions", "history"]


class Identity(Strict):
    label: Name
    wallet: Address
    signer: Address
    network: Literal["Polygon"]
    permission: Literal["read"]
    expires: Time
    session: Identifier


class Access(Identity):
    operation: Identifier | None
    status: Literal["available", "pending", "rejected", "readable", "revoking", "revoked", "expired", "changed"]
    paused: bool
    revision: Revision


class Directory(Strict):
    verified_at: Time
    exercises: Annotated[list[Address], Field(max_length=16)] = None
    lifetime: Identifier
    mode: Literal["isolated"]
    accounts: Annotated[list[Access], Field(max_length=16)]


class Subject(Strict):
    lifetime: Identifier
    wallet: Address
    revision: Revision
    session: Identifier


class Decision(Subject):
    operation: Identifier
    action: Literal["connect", "reconcile", "pause", "resume", "revoke"]


class Funds(Strict):
    wallet: Address
    session: Identifier
    observed: Time
    cash: Money
    reserved: Money
    currency: Literal["pUSD"]


class Holding(Strict):
    asset: Asset
    shares: Money


class SectionEvidence(Strict):
    """The peer attests contiguous coverage through a terminal page."""
    wallet: Address
    session: Identifier
    observed: Time
    complete: bool
    continuation: Annotated[str, Field(min_length=1, max_length=4096)] | None


class Positions(SectionEvidence):
    section: Literal["positions"]
    holdings: Annotated[list[Holding], Field(max_length=100)]


class History(SectionEvidence):
    section: Literal["history"]
    count: Annotated[int, Field(ge=0)]


class OpenOrder(Strict):
    side: Literal["BUY","SELL"]
    asset: Asset
    price: Money
    original: Money
    matched: Money


class AccountSection(Subject):
    verified_at: Time
    section: Section
    observed: Time
    coverage: Literal["complete", "partial", "missing"]
    source: Funds | None
    balance: Money | None
    available: Money | None
    sell_commitments: dict[str, Money] | None
    orders: Annotated[list[OpenOrder], Field(max_length=512)] | None
    holdings: Annotated[list[Holding], Field(max_length=100)]
    history_count: Annotated[int, Field(ge=0)] | None


def conflict():
    raise WorkspaceError(Failure.CONFLICT, "Account access changed. Check the current connection.")


def directory(peer, db, *, locked=False):
    instance = database_instance(db)
    if locked:
        db.execute("SELECT pg_advisory_xact_lock(81074039)")
    if db.execute("SELECT held OR traffic ? 'private_held' FROM read_policy").fetchone() != (False,):
        conflict()
    rows = db.execute("""
        SELECT DISTINCT ON (wallet) wallet,operation::text,evidence FROM account_access
        WHERE lifetime=%s AND actor=%s ORDER BY wallet,(evidence->>'revision')::int DESC
    """, (instance, peer.actor)).fetchall()
    prior = {}
    for wallet,operation,evidence in rows:
        if operation != evidence.get("operation"):
            conflict()
        prior[wallet] = evidence
    accounts = {}
    for offer in peer.identities():
        identity = Identity.model_validate(offer)
        wallet = identity.wallet
        if wallet in accounts:
            if identity != Identity.model_validate(accounts[wallet].model_dump(include=set(Identity.model_fields))):
                conflict()
            continue
        entry = Access.model_validate(prior[wallet]) if wallet in prior else Access(
            **identity.model_dump(), status="available", operation=None, paused=False, revision=0)
        if entry.wallet != wallet:
            conflict()
        # A replacement offer cannot resolve a prior attempt or silently acquire
        # its rights. Reconcile against the original session, even after expiry.
        if entry.status not in ("pending", "revoking"):
            if entry.model_dump(include=set(Identity.model_fields)) != identity.model_dump():
                if entry.status == "readable" and peer.active(entry):
                    entry.status = "changed"
                else:
                    entry = Access(**identity.model_dump(), status="changed", operation=None,
                                   paused=entry.paused, revision=entry.revision)
            if entry.status == "readable" and not peer.active(entry):
                entry.status = "revoked"
        accounts[wallet] = entry
    verified_at = datetime.now(UTC)
    for entry in accounts.values():
        if entry.status not in ("pending", "revoking") and datetime.fromisoformat(entry.expires) <= verified_at:
            entry.status = "expired"
    return Directory(verified_at=verified_at.isoformat(), lifetime=instance, mode="isolated",
                     accounts=list(accounts.values()))


def selected(peer, db, subject, *, locked=False):
    scope = directory(peer, db, locked=locked)
    if scope.lifetime == subject.lifetime and peer.permitted():
        for row in scope.accounts:
            if (row.wallet, row.session, row.revision) == (subject.wallet, subject.session, subject.revision):
                return row
    conflict()


def store(db, peer, subject, entry, status):
    entry.revision += 1
    entry.status = status
    values = (Jsonb(entry.model_dump()), entry.operation, subject.lifetime, peer.actor, entry.wallet)
    if not db.execute("""UPDATE account_access SET evidence=%s WHERE operation=%s AND lifetime=%s
                        AND actor=%s AND wallet=%s""", values).rowcount:
        db.execute("INSERT INTO account_access(evidence,operation,lifetime,actor,wallet) VALUES (%s,%s,%s,%s,%s)",
                   values)


def decide(peer, subject):
    action = subject.action
    with connect() as db:
        entry = selected(peer, db, subject, locked=True)
        if action == "connect":
            if (entry.status not in ("available", "changed", "rejected", "revoked")
                    or (entry.status == "changed" and entry.operation is not None)
                    or db.execute("SELECT 1 FROM account_access WHERE operation=%s", (subject.operation,)).fetchone()):
                conflict()
            entry.operation = subject.operation
            store(db, peer, subject, entry, "pending")
        elif subject.operation != entry.operation:
            conflict()
        elif action in ("pause", "resume"):
            if entry.status != "readable" or entry.paused == (action == "pause"):
                conflict()
            entry.paused = action == "pause"
            store(db, peer, subject, entry, entry.status)
            return entry
        elif action == "revoke" and entry.status in ("readable","changed") and entry.operation:
            store(db, peer, subject, entry, "revoking")
        elif action != "reconcile" or entry.status not in ("pending", "revoking"):
            conflict()
    # Persist uncertainty before the external boundary. A check never repeats the attempt.
    expected = subject.model_copy(update={"revision": entry.revision})
    result = peer.outcome(entry.model_copy(), action)
    with connect() as db:
        current = selected(peer, db, expected, locked=True)
        allowed = ("readable", "rejected") if entry.status == "pending" else ("revoked",)
        if current != entry or result.get("status") not in allowed or result != dict(
                entry.model_dump(), status=result["status"]):
            conflict()
        if (result["status"] == "readable") != peer.active(current):
            conflict()
        store(db, peer, subject, current, result["status"])
        return current


def commitments(client, wallet, check, *, identified=None):
    """Use the SDK wallet paginator unfiltered. A session page is never sufficient."""
    seen = set()
    orders, sells = [], {}
    reserved = Decimal(0)
    check()
    pages = iter(client.list_wallet_open_orders())
    for _ in range(16):
        check()
        page = next(pages, None)
        if page is None or page.limit_reached or len(page.items) + len(seen) > 512:
            return None
        for order in page.items:
            if order.maker_address.lower() != wallet:
                conflict()
            if (not order.id or order.id in seen
                    or order.status != "LIVE" or order.side not in ("BUY", "SELL")
                    or not 0 < order.price < 1 or not 0 <= order.size_matched < order.original_size
                    or any(v.as_tuple().exponent < -6 or v >= 10**14 for v in
                           (order.original_size, order.size_matched, order.price))):
                return None
            seen.add(order.id)
            asset = str(order.asset_id)
            orders.append(OpenOrder(asset=asset, side=str(order.side), price=format(order.price, "f"),
                                  original=format(order.original_size, "f"), matched=format(order.size_matched, "f")))
            if identified is not None:
                identified[order.id] = orders[-1]
            remaining = order.original_size - order.size_matched
            if order.side == "BUY":
                reserved += remaining * order.price
            else:
                sells[asset] = sells.get(asset, Decimal(0)) + remaining
                if sells[asset] >= 10**14:
                    return None
        if not page.has_more:
            return reserved, sells, orders
    return None


def fresh(observed, at=None):
    when = datetime.fromisoformat(observed)
    return when.tzinfo is not None and 0 <= ((at or datetime.now(UTC))-when).total_seconds() < 30


def read(peer, subject, section, *, identified=None):
    def authorized():
        with connect() as db:
            row = selected(peer, db, subject)
            if row.status != "readable" or row.paused or not peer.active(row):
                conflict()
            return row

    row = authorized()
    actor = peer.actor

    def check():
        if peer.actor != actor or authorized() != row:
            conflict()

    base = dict(**subject.model_dump(), section=section, observed=datetime.now(UTC).isoformat(),
                coverage="missing", balance=None, available=None, source=None, orders=None, sell_commitments=None, holdings=[], history_count=None)
    try:
        if section == "funds":
            raw = peer.balance(row.model_copy(), check)
            if not isinstance(raw, dict) or (raw.get("wallet"), raw.get("session")) != (row.wallet, row.session):
                conflict()
            source = Funds.model_validate(raw)
            base.update(balance=source.cash, source=source, observed=source.observed, coverage="partial")
            check()
            references = {} if identified is not None else None
            result = commitments(peer.orders(row.model_copy(), check), row.wallet, check, identified=references)
            amount, sells, orders = result if result is not None else (None, None, None)
            if (amount is not None and amount == Decimal(source.reserved) <= Decimal(source.cash)
                    and fresh(source.observed)):
                base.update(available=format(Decimal(source.cash)-Decimal(source.reserved), "f"), orders=orders, coverage="complete",
                            sell_commitments={asset:format(value, "f") for asset,value in sells.items()})
        else:
            raw = peer.section(row.model_copy(), section, check)
            try:
                result = (Positions if section == "positions" else History).model_validate(raw)
                stamp = datetime.fromisoformat(result.observed)
                if stamp.tzinfo is None:
                    conflict()
            except (ValidationError, ValueError):
                conflict()
            if ((result.wallet, result.session) != (row.wallet, row.session)
                    or result.complete and result.continuation is not None):
                conflict()
            base.update(observed=result.observed, coverage="complete" if result.complete else "partial")
            if result.complete:
                if isinstance(result, Positions):
                    base["holdings"] = [item.model_dump() for item in result.holdings]
                else:
                    base["history_count"] = result.count
    except RequestRejectedError as error:
        if error.status in (401, 403, 409):
            conflict()
        raise
    except (TimeoutError, ConnectionError, TransportError, RateLimitError, UnexpectedResponseError):
        # A failed order traversal cannot invalidate a separately identified
        # balance. Keep that receipt partial and withhold the commitments.
        pass
    check()
    verified_at = datetime.now(UTC)
    if datetime.fromisoformat(row.expires) <= verified_at:
        conflict()
    if base["coverage"] == "complete" and not fresh(base["observed"],verified_at):
        base.update(coverage="partial", available=None, orders=None, sell_commitments=None, holdings=[], history_count=None)
    if len({item["asset"] for item in base["holdings"]}) != len(base["holdings"]):
        conflict()
    result = AccountSection(**base,verified_at=verified_at.isoformat())
    if section=="funds" and identified is not None and result.coverage=="complete":
        identified.update(references)
    return result
