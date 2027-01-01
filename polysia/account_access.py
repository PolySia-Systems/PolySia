"""Nontrading account evidence. Only a separately verified peer can attest an identity."""
from contextlib import nullcontext
from datetime import UTC, datetime, timedelta
from decimal import Decimal, localcontext
from operator import is_none
import re
from threading import RLock, Timer
from time import monotonic
from uuid import uuid4
from typing import Annotated, Literal

from polymarket.errors import RateLimitError, RequestRejectedError, TransportError, UnexpectedResponseError
from psycopg.types.json import Jsonb
from pydantic import Field, ValidationError

from polysia.errors import Failure, WorkspaceError
from polysia import public_sdk, execution_statement as ledger
from polysia.execution_statement import exact
from polysia.foundation import connect, database_instance
from polysia.value_types import Address, Asset, Identifier, Name, Revision, Strict

Money = Annotated[str, Field(pattern=r"^[0-9]{1,14}(?:\.[0-9]{1,6})?$")]
Time = Annotated[str, Field(json_schema_extra={"format": "date-time"})]
Section = Literal["funds", "positions", "history"]
SendState = Literal["open","entries_paused","halted"]


class Identity(Strict):
    label: Name
    wallet: Address
    signer: Address
    network: Literal["Polygon"]
    permission: Literal["read"]
    expires: Time
    session: Identifier


class Access(Identity):
    # A connection may not yet have an execution account. Keep refusals with
    # the original grant so a delayed first confirmation cannot create one.
    withdrawn_allocations: list[Identifier] | None = Field(default=None, exclude_if=is_none, max_length=128)
    nickname: Name | None = Field(default=None, exclude_if=is_none)
    delegation: Literal["CLOB", "ALL"] | None = Field(default=None, exclude_if=is_none)
    upstream_expiry: Time | None = Field(default=None, exclude_if=is_none)
    operation: Identifier | None
    status: Literal["available", "pending", "rejected", "readable", "revoking", "revoked", "expired", "changed"]
    paused: bool
    revision: Revision


class Outstanding(Strict):
    sale_shares: Money = Field(default=None, exclude_if=is_none)
    wallet: Address
    intent: Identifier
    status: Literal["reserved", "uncertain", "partial", "disputed", "settling"]
    reserve: Money


class FillCallbacks(Strict):
    """First and last observed native fills, measured from the same local handoff."""
    first_us: Annotated[int, Field(ge=0)]
    last_us: Annotated[int, Field(ge=0)]


class CopySample(Strict):
    fill_callbacks: FillCallbacks = Field(default=None, exclude_if=is_none)
    intent: Identifier
    leader: Address
    checks_us: Annotated[int, Field(ge=0)]
    accepted_us: Annotated[int, Field(ge=0)]
    terminal_us: Annotated[int, Field(ge=0)]
    first: Time
    latest: Time
    count: Annotated[int, Field(ge=1,le=256)]
    median_us: str
    p95_us: int | None
    observation_ms: int | None
    admission_ms: Annotated[int, Field(ge=0)] | None
    prior_dispatches: Annotated[int, Field(ge=0,le=255)] | None
    side: Literal["BUY","SELL"]
    asset: Asset


class AccountWork(Strict):
    wallet: Address
    operation: Identifier
    revision: Revision
    mode: Literal["live","isolated"]
    status: Literal["stopped","paused","unverified","manual","current","interrupted","pending","gap"]
    strategies: int | None
    leaders: int | None
    through_ms: int | None
    last_signal_ms: int | None
    recent: CopySample | None


class AttentionSnapshot(Strict):
    lifetime: Identifier
    observed: Time
    restriction: SendState
    connections: int
    blocked: int
    supervised: int
    # Earliest usable read window only. This conveys no signing or execution authority.
    read_expires: Time = None
    work: Annotated[list[AccountWork], Field(max_length=16)] = None
    # The first priority claim is one wallet's original reserve, never portfolio cash.
    priority: Outstanding | None


class OrderAttention(Strict):
    pending: bool
    snapshot: AttentionSnapshot = None


OUTSTANDING = """SELECT i.wallet, i.id::text, i.status, i.reserve,
    CASE WHEN i.approved#>>'{order,side}'='SELL' THEN i.approved#>>'{order,signed,amount}' END
    FROM execution_intents i JOIN execution_accounts a USING(wallet)
    WHERE a.owner_ref=%s AND a.lifetime=%s AND i.approved->>'environment'='provider'
    AND i.status NOT IN ('closed', 'withheld')
    ORDER BY (i.status IN ('uncertain','disputed')) DESC,i.wallet,i.id"""


def outstanding(wallet, intent, status, reserve, sale):
    return Outstanding(wallet=wallet, intent=intent, status=status, reserve=exact(reserve),
                       **({"sale_shares":sale} if sale is not None else {}))


class SigningStatus(Strict):
    wallet: Address
    session: Identifier
    writer: Identifier
    expires_ms: int
    future: bool
    automatic: bool
    manual: bool
    reductions: bool
    maximum: Money
    per_order: Money
    fees: Money
    entries: int


class Directory(Strict):
    signing: Annotated[list[SigningStatus], Field(max_length=16)] = Field(default_factory=list)
    restriction: SendState = Field(default=None, exclude_if=is_none)
    receipt_only: Annotated[list[Address], Field(max_length=16)] = Field(default_factory=list)
    execution: Literal["disabled","isolated","live","unavailable"] | None = Field(default=None,exclude_if=is_none)
    verified_at: Time
    order_reviews: Annotated[list[Address], Field(max_length=16)] = None
    lifetime: Identifier
    mode: Literal["isolated", "provider"]
    accounts: Annotated[list[Access], Field(max_length=16)]
    outstanding: Annotated[list[Outstanding], Field(max_length=64)] = None
    more_outstanding: bool = None


class Subject(Strict):
    lifetime: Identifier
    wallet: Address
    revision: Revision
    session: Identifier


class Decision(Subject):
    operation: Identifier
    action: Literal["connect", "reconcile", "pause", "resume", "revoke", "disconnect", "remove", "rename"]
    label: Name | None = Field(default=None, exclude_if=is_none)


MAX_READ_HOURS = 24
SCOPE_LIMIT = 16
INSTRUCTION_LIMIT = 128


class ReadPlan(Strict):
    lifetime: Identifier
    operation: Identifier
    replace: Subject | None = None
    delegated: bool = False
    hours: Annotated[int,Field(ge=1,le=MAX_READ_HOURS)] = 1


class ExistingAccount(ReadPlan):
    """Internal provider input, never a request schema."""
    key: Annotated[str, Field(min_length=64, max_length=66, repr=False)]


class ConnectionReceipt(Strict):
    account: Access
    cash: Money
    currency: Literal["pUSD"]
    observed: Time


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


# A decision needs at most one position per open sale plus its explicit scope.
# This is independent of the display page size and the age of the account.
DecisionHoldings = list[Holding]


class SectionEvidence(Strict):
    """The peer attests contiguous coverage through a terminal page."""
    wallet: Address
    session: Identifier
    observed: Time
    complete: bool
    continuation: Annotated[str, Field(min_length=1, max_length=4096)] | None


class Positions(SectionEvidence):
    section: Literal["positions"]
    holdings: DecisionHoldings


class History(SectionEvidence):
    section: Literal["history"]
    count: Annotated[int, Field(ge=0)]


class OrderTerms(Strict):
    market: ledger.Text
    outcome: ledger.Text
    kind: ledger.Text
    created: Time
    expires: Time | None
    remaining: Money
    committed: ledger.Exact
    unit: Literal["pUSD", "shares"]


class OpenOrder(Strict):
    outside: Literal["resting_order"] = None
    order_id: Annotated[str, Field(min_length=1, max_length=256)] = None
    side: Literal["BUY","SELL"]
    asset: Asset
    price: Money
    original: Money
    matched: Money
    terms: OrderTerms = None


class Allowances(Strict):
    reported: Annotated[int, Field(ge=0, le=4)]
    covering_cash: Annotated[int, Field(ge=0, le=4)]

    @property
    def covers(self):
        return self.reported==self.covering_cash==4


class OrderLimits(Strict):
    """The receiver attests cash, postings and inventory at a single version."""
    execution: Literal["isolated","live"] = "isolated"
    mandate: Identifier
    revision: int
    restriction: SendState
    available: Money
    unposted: Money
    debit_limit: Money
    fee_limit: Money
    instructions_left: Annotated[int, Field(ge=0)]
    uncommitted_shares: DecisionHoldings


class PeriodSelection(Subject):
    interval: ledger.PeriodRequest


class PeriodEvidence(Subject):
    signer: Address
    signer_observed: Time
    signer_covered: bool
    trades: Annotated[list[ledger.TradeLeg], Field(max_length=512)]
    verified_at: Time
    report: ledger.ActivityPeriod


class AccountSection(Subject):
    coverage_hold: Literal["multiple_keys","obligations","approvals"] | None = Field(default=None, exclude_if=is_none)
    # Server-only decision evidence. A public partial projection may also mean a
    # local reservation, which the locked wallet calculation handles separately.
    _obligations: bool | None = None
    verified_at: Time
    section: Section
    observed: Time
    coverage: Literal["complete", "partial", "missing"]
    source: Funds | None
    balance: Money | None
    available: Money | None
    sell_commitments: dict[str, Money] | None
    orders: list[OpenOrder] | None
    holdings: DecisionHoldings
    history_count: Annotated[int, Field(ge=0)] | None
    portfolio_usdc: ledger.Exact | None = None
    positions: Annotated[list[ledger.PositionLine], Field(max_length=300)] = None
    redeemable_covered: bool = None
    closed_covered: bool = None
    movements: Annotated[list[ledger.Movement], Field(max_length=ledger.PAGE)] = None
    activity_window: ledger.Coverage = None
    trades: Annotated[list[ledger.TradeLeg], Field(max_length=512)] = None
    signer_covered: bool = None
    next_pages: Annotated[list[ledger.Continuation], Field(max_length=3)] = None
    resumed: ledger.Continuation = None
    reached_end: bool = None
    closed_only: bool | None = None
    allowances: Allowances = None
    order_limits: OrderLimits = None


class ExistingConnection(Exception):
    """Verified existing entry. A failed replacement is deliberately less specific."""

    def __init__(self, operation):
        super().__init__("Wallet already connected.")
        self.operation = operation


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
        WHERE lifetime=%s AND actor=%s AND NOT archived ORDER BY wallet,(evidence->>'revision')::int DESC
    """, (instance, peer.actor)).fetchall()
    prior = {}
    for wallet,operation,evidence in rows:
        if operation != evidence.get("operation"):
            conflict()
        prior[wallet] = evidence
    if isinstance(peer, Provider):
        return peer.directory(instance, prior)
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


def decide(peer, subject, *, active=None, authorize=nullcontext):
    if (subject.action=="rename") != (subject.label is not None) or (
            subject.action=="rename" and not isinstance(peer,Provider)):
        conflict()
    if isinstance(peer, Provider):
        return peer.change(subject, active, authorize=authorize)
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
    check()
    return page_commitments(client.list_wallet_open_orders(), wallet, check, identified=identified)


def page_commitments(pages, wallet, check, *, identified=None, details=False):
    seen = set()
    orders, sells = [], {}
    reserved = Decimal(0)
    check()
    deadline = monotonic()+30
    for page in pages:
        check()
        if monotonic()>=deadline or page is None or page.limit_reached:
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
            remaining = order.original_size - order.size_matched
            info = {}
            if details:
                info["terms"] = OrderTerms(
                    market=str(order.condition_id), outcome=order.outcome, kind=order.order_type,
                    created=ledger.stamp(order.created_at),
                    expires=ledger.stamp(order.expires_at) if order.expires_at else None,
                    remaining=exact(remaining),
                    committed=exact(remaining * order.price if order.side == "BUY" else remaining),
                    unit="pUSD" if order.side == "BUY" else "shares")
            orders.append(OpenOrder(order_id=order.id, asset=asset, side=str(order.side), price=format(order.price, "f"),
                                  original=format(order.original_size, "f"), matched=format(order.size_matched, "f"), **info))
            if identified is not None:
                identified[order.id] = orders[-1]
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


def read(peer, subject, section, *, identified=None, active=None):
    if isinstance(peer, Provider):
        return peer.read(subject, section, active)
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


def private_failure():
    return WorkspaceError(Failure.UNAVAILABLE, "Private evidence unavailable. Verify access at Polymarket.")


class Provider:
    """Installed account directory. Discard local secrets on expiry, disconnect or process loss."""

    actor = "workspace-owner"

    def __init__(self, *, fence=None, health=None, clearance=None):
        self.fence = fence
        self.clearance = clearance
        self.health = health
        self._grants = {}
        self._windows = {}
        self._timers = {}
        self._lock = RLock()
        self._report_access()

    def _report_access(self):
        # Ephemeral equality witness for the local notifier. A process restart
        # publishes the empty set. Never transfer keys or session IDs to the host.
        if self.health is None:
            return
        from hashlib import sha256
        try:
            self.health.unlink(missing_ok=True)
            data = ",".join(sorted(self._grants)).encode("ascii")
            self.health.write_text(sha256(data).hexdigest(),encoding="ascii")
        except OSError:
            # Notification diagnostics must never prevent revocation or execution.
            pass

    def discard(self, session):
        with self._lock:
            if self._grants.pop(session, None) is not None:
                self._report_access()
            self._windows.pop(session, None)
            timer = self._timers.pop(session, None)
            if timer:
                timer.cancel()

    def close(self):
        with self._lock:
            for session in tuple(self._grants):
                self.discard(session)

    def remember(self, session, expires, grant):
        # Erase idle credentials even when no browser returns. Use both elapsed and wall time.
        delay = min(MAX_READ_HOURS*3600, (expires - datetime.now(UTC)).total_seconds())
        if delay <= 0:
            conflict()
        with self._lock:
            timer = Timer(delay, self.discard, (session,))
            timer.daemon = True
            self._grants[session] = (expires, grant, monotonic()+delay)
            self._timers[session] = timer
            timer.start()
            self._report_access()

    def permitted(self):
        return True

    def _grant(self, row):
        with self._lock:
            pair = self._grants.get(row.session)
            if pair and (pair[0] <= datetime.now(UTC) or monotonic() >= pair[2]):
                self.discard(row.session)
                return None
            if pair and (pair[1].wallet, pair[1].address.lower()) == (row.wallet, row.signer):
                return pair[1]
        return None

    def directory(self, instance, prior):
        now = datetime.now(UTC)
        accounts = []
        for wallet, raw in prior.items():
            entry = Access.model_validate(raw)
            if entry.wallet != wallet:
                conflict()
            if entry.status == "readable" and not self._grant(entry):
                entry.status = "expired"
            accounts.append(entry)
        return Directory(verified_at=now.isoformat(), lifetime=instance, mode="provider", accounts=accounts)

    def attention(self,db,host=None):
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        instance = database_instance(db)
        claim = db.execute(OUTSTANDING+" LIMIT 1",
            (self.actor,instance)).fetchone()
        item = outstanding(*claim) if claim else None
        state, running = db.execute("""SELECT send_state,
            (SELECT count(*) FROM shadow_runs WHERE state->>'supervised'='true')
            + (SELECT count(*) FROM shadow_shared_accounts
               WHERE config->>'mode'='joint_shadow_forward' AND state->>'supervised'='true'
               AND state->>'restore_hold'='false') FROM schema_metadata""").fetchone()
        scope = directory(self,db)
        blocked = sum(row.status!="readable" or row.paused for row in scope.accounts)
        work = host.account_work(db,scope) if hasattr(host,'account_work') else []
        next_read = min((datetime.fromisoformat(row.expires) for row in scope.accounts
                         if row.status == 'readable' and not row.paused), default=None)
        return OrderAttention(pending=bool(item),snapshot=AttentionSnapshot(
            **({"read_expires": next_read.isoformat()} if next_read else {}),
            lifetime=scope.lifetime,observed=scope.verified_at,restriction=state,supervised=running,work=work,
            connections=len(scope.accounts),blocked=blocked,priority=item))

    def obligations(self, db, scope):
        # Execution records are independent of installed read connections and survive removal.
        rows = db.execute(OUTSTANDING+" LIMIT 65",
                (self.actor, scope.lifetime)).fetchall()
        scope.outstanding = [outstanding(*row) for row in rows[:64]]
        scope.more_outstanding = len(rows)>64

    def restrict(self, db, subject, action, active):
        if self.fence:
            self.fence(db, self, subject, action, active)
        elif db.execute("SELECT 1 FROM execution_accounts WHERE wallet=%s AND NOT stopped",
                        (subject.wallet,)).fetchone():
            conflict()

    def enroll(self, body, active, *, authorize=nullcontext):
        verifier = None
        def check():
            if not active():
                conflict()
            if verifier:
                with connect() as db:
                    current = selected(self, db, body.replace)
                if current.paused or self._grant(current) is not verifier:
                    conflict()

        check()
        with connect() as db:
            if directory(self, db).lifetime != body.lifetime:
                conflict()
            if body.delegated:
                if not body.replace:
                    conflict()
                owner = selected(self, db, body.replace)
                verifier = self._grant(owner)
                if (owner.status != "readable" or owner.paused or verifier is None
                        or verifier.owner is not None):
                    conflict()
        try:
            grant, balance = public_sdk.protected_read(
                public_sdk.existing_session(body.key, verifier, check) if verifier
                else public_sdk.existing_owner(body.key, check))
        except public_sdk.AccountRefused as error:
            raise WorkspaceError(Failure.INVALID, str(error)) from None
        except WorkspaceError:
            raise
        except Exception:
            raise private_failure() from None
        return self.accept(body,grant,balance,active,check,authorize=authorize,verifier=verifier)

    def accept(self,body,grant,balance,active,check,*,authorize,verifier=None,session=None):
        """Publish a verified read grant under the same directory and admission locks."""
        check()
        now = datetime.now(UTC)
        expires = now + timedelta(hours=body.hours)
        session = session or str(uuid4())
        previous = None
        try:
            with connect() as db:
                scope = directory(self, db, locked=True)
                check()
                if scope.lifetime != body.lifetime or db.execute(
                    "SELECT 1 FROM account_access WHERE operation=%s", (body.operation,)
                ).fetchone():
                    conflict()
                previous = next((row for row in scope.accounts if row.wallet == grant.wallet), None)
                if verifier:
                    if not previous or grant.owner is not verifier:
                        conflict()
                    expires = min(expires, grant.valid_until, datetime.fromisoformat(previous.expires))
                    if expires <= now:
                        conflict()
                if previous:
                    if not body.replace:
                        raise ExistingConnection(previous.operation)
                    if selected(self, db, body.replace) != previous:
                        conflict()
                    expired = ((previous.status=="expired" or getattr(body,"action",None)=="connect")
                               and not previous.paused and not previous.delegation
                               and grant.owner is None and grant.address.lower()==previous.signer)
                    self.restrict(db, body.replace, "expire" if expired else "stop", active)
                elif body.replace or len(scope.accounts) >= 16:
                    conflict()
                entry = Access(
                    label=previous.label if previous else "Deposit Wallet …" + grant.wallet[-6:],
                    nickname=previous.nickname if previous else None,
                    wallet=grant.wallet, signer=grant.address.lower(), network="Polygon", permission="read",
                    delegation=grant.scope,
                    upstream_expiry=grant.valid_until.isoformat() if grant.valid_until else None,
                    expires=expires.isoformat(), session=session, operation=body.operation, status="readable",
                    paused=previous.paused if previous else False, revision=previous.revision if previous else 0,
                )
                store(db, self, body, entry, "readable")
                if previous:
                    # Wallet activity is public and independent of the current signer.
                    # Never carry a signer-specific receipt or credential into this session.
                    db.execute("""UPDATE account_access SET activity=(SELECT CASE WHEN activity ? 'snapshot'
                        THEN activity-'signer_scan'-'order_scans' END FROM account_access
                        WHERE operation=%s AND actor=%s AND lifetime=%s AND wallet=%s)
                        WHERE operation=%s""",
                        (previous.operation, self.actor, body.lifetime, grant.wallet, entry.operation))
                    db.execute("UPDATE account_access SET activity=NULL WHERE operation=%s", (previous.operation,))
                    # Preserve the grant that an earlier approval cites, with no remaining authority.
                    store(db, self, body, previous, "revoked")
                    db.execute("UPDATE account_access SET archived=true WHERE operation=%s", (previous.operation,))
                receipt = ConnectionReceipt(account=entry, cash=exact(Decimal(balance.balance).scaleb(-6)),
                                            currency="pUSD", observed=now.isoformat())
                with authorize():
                    check()
                    self.remember(session, expires, grant)
                    db.commit()
        except BaseException:
            self.discard(session)
            raise
        if previous:
            self.discard(previous.session)
        return receipt

    def change(self, subject, active, *, authorize=nullcontext):
        with connect() as db:
            entry = selected(self, db, subject, locked=True)
            if not active or not active() or subject.operation != entry.operation:
                conflict()
            if subject.action=="rename":
                if entry.status!="readable" or not subject.label or not subject.label.strip():
                    conflict()
                entry.nickname = subject.label.strip()
                store(db, self, subject, entry, entry.status)
                with authorize():
                    db.commit()
                return entry
            if subject.action in ("pause", "resume"):
                if entry.status != "readable" or entry.paused == (subject.action == "pause"):
                    conflict()
                entry.paused = not entry.paused
                if entry.paused:
                    self.restrict(db, subject, "pause", active)
                store(db, self, subject, entry, entry.status)
                with authorize():
                    db.commit()
                return entry
            if subject.action not in ("remove", "disconnect"):
                conflict()
            self.restrict(db, subject, "stop", active)
            store(db, self, subject, entry, "revoked")
            if self.clearance:
                self.clearance(db,self.actor,subject)
            if subject.action == "remove":
                scope = (self.actor, subject.lifetime, entry.wallet)
                db.execute("""DELETE FROM account_history h USING account_access a WHERE h.origin=a.operation
                              AND a.actor=%s AND a.lifetime=%s AND a.wallet=%s""", scope)
                db.execute("""UPDATE account_access SET archived=true,activity=NULL
                              WHERE actor=%s AND lifetime=%s AND wallet=%s""", scope)
                # Keep only revoked, credential-free receipts required by the independent financial ledger.
                db.execute("""DELETE FROM account_access a WHERE actor=%s AND lifetime=%s AND wallet=%s
                    AND NOT EXISTS (SELECT FROM execution_events e WHERE e.wallet=a.wallet
                        AND e.evidence->>'kind'='provision' AND e.evidence->>'grant_revision'=a.operation::text)""", scope)
            with authorize():
                db.commit()
                self.discard(entry.session)
            return entry

    def _resume(self, row, more):
        with self._lock:
            saved = self._windows.get(row.session, {}).get(more.token)
            if not saved or saved[:2] != (row.revision, more) or not fresh(saved[2]):
                conflict()
            return saved[2:]

    def _publish(self, row, result, more):
        windows = result.pop("_windows", {})
        if not windows:
            return
        with self._lock:
            if not self._grant(row):
                conflict()
            store = self._windows.setdefault(row.session, {})
            for key in list(store):
                if not fresh(store[key][2]) or row.revision!=store[key][0]:
                    del store[key]
            result["next_pages"] = []
            for feed, window in windows.items():
                # Keep the preceding cursor briefly so a dropped reply can be retried.
                while len(store)>=12:
                    del store[next(iter(store))]
                link = ledger.Continuation(feed=feed, token=str(uuid4()), index=more.index+1 if more else 1)
                store[link.token] = row.revision, link, result["observed"], window
                result["next_pages"].append(link)

    def _current(self, subject, active):
        if not active():
            conflict()
        with connect() as db:
            current = selected(self, db, subject)
        if current.status != "readable" or current.paused or not self._grant(current):
            conflict()
        return current

    def inspect_order(self, subject, revision, venue_order, active, *, interval, movements=None):
        """Only the admitted account can fetch a writer's private order. No client-supplied route."""
        row = self._current(subject,active)
        grant = self._grant(row)
        observed = datetime.now(UTC).isoformat()
        if not grant or row.operation!=revision:
            conflict()

        def check():
            if self._current(subject,active)!=row or self._grant(row) is not grant or not fresh(observed):
                conflict()

        try:
            result = public_sdk.protected_read(order_evidence(grant,venue_order,check,interval,
                                                              row=row,movements=movements))
        except public_sdk.AccountRefused:
            self.discard(row.session)
            conflict()
        except RequestRejectedError as error:
            if error.status in (401,403):
                self.discard(row.session)
                conflict()
            raise private_failure() from None
        except WorkspaceError:
            raise
        except Exception:
            raise private_failure() from None
        check()
        return result

    def _period(self,subject,row,previous,page,result):
        """Read one immutable account snapshot before any optional price queries."""
        with connect() as db:
            db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            db.execute("SET LOCAL statement_timeout='2s'")
            if not db.execute("""SELECT 1 FROM account_access
                    WHERE actor=%s AND lifetime=%s AND wallet=%s AND operation=%s AND NOT archived
                    AND activity->>'snapshot'=%s AND activity->>'origin'=%s""",
                    (self.actor,subject.lifetime,row.wallet,row.operation,page.snapshot,previous.origin)).fetchone():
                conflict()
            report = ledger.period_report(db,previous,page,current_operation=row.operation)
            ledger.trace(db,row.wallet,subject.lifetime,result["trades"])
            basis = (ledger.prepare_valuation(db,previous,report,result["trades"])
                     if result["signer_covered"] else None)
        return report,basis

    def read(self, subject, section, active, *, page=None, more=None, reduction=False):
        def check():
            return self._current(subject,active)

        row = check()
        grant = self._grant(row)
        if not grant:
            conflict()
        now = datetime.now(UTC)
        result = dict(**subject.model_dump(), section=section, observed=now.isoformat(),
                      coverage="partial", source=None, balance=None, available=None, orders=None,
                      sell_commitments=None, holdings=[], history_count=None)
        previous = None
        if section == "history" and not more:
            with connect() as db:
                record = db.execute("""SELECT CASE WHEN activity ? 'snapshot' THEN activity-'signer_scan'-'order_scans' END
                    FROM account_access a
                    WHERE actor=%s AND lifetime=%s AND wallet=%s AND operation=%s
                    AND (activity IS NULL OR EXISTS (SELECT FROM account_access p
                        WHERE p.operation::text=a.activity->>'origin'
                        AND (p.actor,p.lifetime,p.wallet)=(a.actor,a.lifetime,a.wallet)))""",
                    (self.actor, subject.lifetime, subject.wallet, row.operation)).fetchone()
                if not record:
                    conflict()
                if record[0]:
                    previous = ledger.Checkpoint.model_validate(record[0])
        try:
            if more:
                observed, prior = self._resume(row,more)
                if prior.remainder:
                    result["observed"] = observed
                public_sdk.protected_read(continue_statement(grant,check,result,more,prior))
                batch = None
            elif page:
                if not previous or previous.snapshot != page.snapshot or not fresh(previous.observed):
                    conflict()
                public_sdk.protected_read(public_sdk.revalidate(grant, check))
                result.update(observed=previous.observed, trades=[], signer_covered=False)
                if isinstance(page,ledger.HistoryPage) and page.index==0:
                    # Recheck the first signer slice without moving the wallet checkpoint.
                    public_sdk.protected_read(signer_window(grant,check,result))
                    public_sdk.protected_read(public_sdk.revalidate(grant,check))
                if isinstance(page,ledger.PeriodRequest):
                    if page.operation!=row.operation or previous.wallet!=row.wallet:
                        conflict()
                    # Re-read the authenticated signer on both review and download.
                    # Never use the browser's earlier receipt as proof of settlement.
                    signer_observed = datetime.now(UTC).isoformat()
                    public_sdk.protected_read(signer_window(grant,check,result))
                    if check()!=row or not fresh(previous.observed):
                        conflict()
                    report,basis = self._period(subject,row,previous,page,result)
                    if basis:
                        report.valuation = public_sdk.protected_read(period_marks(check,row,page,basis))
                        public_sdk.protected_read(public_sdk.revalidate(grant,check))
                batch = None
            else:
                batch = public_sdk.protected_read(verified_statement(
                    grant, section, row, check, result, previous, reduction=reduction))
        except public_sdk.AccountRefused:
            self.discard(row.session)
            conflict()
        except RequestRejectedError as error:
            if error.status in (401, 403):
                self.discard(row.session)
                conflict()
            raise private_failure() from None
        except WorkspaceError:
            raise
        except Exception:
            raise private_failure() from None
        if check() != row or not fresh(result["observed"]):
            conflict()
        obligations = result.pop("_covered",False) if section=="funds" else None
        if obligations and result["allowances"].covers:
            # A settled historical mandate is never a new spending permission.
            # An unsettled local debit must not disappear between the two provider reads.
            with connect() as db:
                pending = db.execute("""SELECT 1 FROM execution_intents WHERE wallet=%s AND
                    (status NOT IN ('closed','withheld') OR reserve<>0 OR
                     (status='closed' AND EXISTS (SELECT FROM execution_events e
                        WHERE e.intent=execution_intents.id AND e.booked_at>=%s AND
                        e.evidence->>'kind' IN ('order','settled','void','resolution')))) LIMIT 1""",
                    (row.wallet,datetime.fromisoformat(result["observed"]))).fetchone()
            if not pending and check()==row and fresh(result["observed"]):
                result.update(coverage="complete",available=exact(
                    Decimal(result["balance"])-Decimal(result["source"].reserved)))
        if result.get("trades") and not isinstance(page,ledger.PeriodRequest):
            with connect() as db:
                ledger.trace(db, row.wallet, subject.lifetime, result["trades"])
            if check() != row or not fresh(result["observed"]):
                conflict()
        if isinstance(page,ledger.PeriodRequest):
            if (check()!=row or not self._grant(row) or not active() or not fresh(previous.observed)):
                conflict()
            with connect() as db:
                if not db.execute("""SELECT 1 FROM account_access WHERE operation=%s AND
                        activity->>'snapshot'=%s AND NOT archived""",(row.operation,page.snapshot)).fetchone():
                    conflict()
            return PeriodEvidence(**subject.model_dump(),signer=row.signer,signer_observed=signer_observed,
                                  trades=result["trades"],signer_covered=result["signer_covered"],
                                  verified_at=datetime.now(UTC).isoformat(),report=report)
        self._publish(row,result,more)
        if section == "history" and (batch or page):
            with connect() as db:
                current = selected(self, db, subject, locked=True)
                if current != row or not active() or not fresh(result["observed"]):
                    conflict()
                if not db.execute("""SELECT 1 FROM account_access WHERE operation=%s
                        AND (CASE WHEN activity ? 'snapshot' THEN activity-'signer_scan'-'order_scans' END)
                        IS NOT DISTINCT FROM %s FOR UPDATE""",
                        (row.operation,Jsonb(record[0]) if previous else None)).fetchone():
                    raise private_failure()
                if batch:
                    ledger.apply_batch(db,batch)
                    db.execute("""UPDATE account_access SET activity=%s ||
                        CASE WHEN activity ? 'signer_scan' THEN jsonb_build_object('signer_scan',activity->'signer_scan')
                        ELSE '{}'::jsonb END ||
                        CASE WHEN activity ? 'order_scans' THEN jsonb_build_object('order_scans',activity->'order_scans')
                        ELSE '{}'::jsonb END WHERE operation=%s""",
                               (Jsonb(batch.state.model_dump()),row.operation))
                ledger.history_page(db,previous if page else batch.state,result,page.index if page else 0)
                if not active() or not self._grant(row) or not fresh(result["observed"]):
                    conflict()
                return AccountSection(**result, verified_at=datetime.now(UTC).isoformat())
        report = AccountSection(**result, verified_at=datetime.now(UTC).isoformat())
        report._obligations = obligations
        return report


async def verified_statement(grant, section, row, check, result, previous, *, reduction=False):
    if grant.owner:
        await public_sdk.revalidate(grant, check, authenticated=True)
    checkpoint = await statement(grant, section, row, check, result, previous, reduction=reduction)
    # Funds and the initial signer page end with authenticated reads. A page
    # served from a saved statement or a buffered remainder has no such proof.
    await public_sdk.revalidate(grant, check, authenticated=section in ("funds", "history"))
    return checkpoint


def reported_allowances(balance):
    # Distinct pUSD spenders in Polymarket's wallet-auth matrix. Never combine
    # allowances, or infer per-outcome approvals or safe order size from them.
    config = public_sdk.PRODUCTION_CONFIG
    required = {address.lower() for address in (config.exchange_v3, config.standard_exchange,
                config.neg_risk_exchange, config.neg_risk_adapter)}
    by_address = {key.lower(): amount for key, amount in balance.allowances.items()}
    if len(required) != 4 or len(by_address) != len(balance.allowances):
        return Allowances(reported=0, covering_cash=0)
    observed = [by_address[address] for address in required.intersection(by_address)]
    return Allowances(reported=len(observed),
                      covering_cash=sum(amount >= balance.balance > 0 for amount in observed))


def collateral_verified(funds, *, reduction=False):
    """A sale needs verified obligations. Its separate token approval comes from the worker."""
    return bool(funds._obligations is True and funds.source and funds.closed_only is False
                and (reduction or funds.allowances and funds.allowances.covers) and fresh(funds.observed))


async def optional_fact(read, service, check):
    check()
    try:
        return await read(service)
    except RequestRejectedError as error:
        if error.status not in (408, 429, 500, 502, 503, 504):
            raise
    except (TimeoutError, ConnectionError, TransportError, RateLimitError, public_sdk.PublicQuotaExhausted):
        pass
    check()
    return None


def order_scan(row, key, *, update=None):
    """Keep only cursor evidence and matching trade IDs. Each IOC progresses independently."""
    with connect() as db:
        args = row.operation,row.wallet,Jsonb(row.model_dump())
        if update is None:
            found = db.execute("""SELECT activity->'order_scans'->%s::text FROM account_access
                WHERE operation=%s AND wallet=%s AND evidence=%s AND NOT archived""",(key,*args)).fetchone()
            if not found:
                conflict()
            return found[0]
        previous,state = update
        if not db.execute("""UPDATE account_access SET activity=COALESCE(activity,
                jsonb_build_object('wallet',wallet,'origin',operation)) ||
                jsonb_build_object('order_scans',(COALESCE(activity->'order_scans','{}'::jsonb)-%s::text) || %s)
                WHERE operation=%s AND wallet=%s AND evidence=%s AND NOT archived
                AND activity->'order_scans'->%s::text IS NOT DISTINCT FROM %s""",
                (key,Jsonb({key:state} if state else {}),*args,key,Jsonb(previous) if previous else None)).rowcount:
            raise private_failure()


async def verified_movements(grant,check,others,legs,interval):
    """Prove separate same-asset resting fills. Never infer a transfer from a balance delta."""
    groups = {}
    seen = {leg.trade for leg in legs}
    start,end = interval
    for leg in others:
        matched = ledger.epoch(leg.matched)*1000
        if matched+999<start:
            continue
        if (matched<=start or matched>=end or leg.trade in seen or leg.role!="MAKER"
                or not leg.fee_rate_bps or Decimal(leg.fee_rate_bps)!=0
                or not re.fullmatch(r"0x[0-9a-f]{64}",leg.order)):
            return []
        seen.add(leg.trade)
        groups.setdefault(leg.order,[]).append(leg)
    if len(groups)>8:
        return []
    verified = []
    for identity,rows in groups.items():
        async with public_sdk.account_reader(check,grant,venue_order=identity) as reader:
            receipt = await public_sdk.order_receipt(reader,identity)
        if (receipt.status!="MATCHED" or receipt.original_size!=receipt.size_matched
                or sum(Decimal(leg.shares) for leg in rows)!=receipt.size_matched
                or not all(ledger.resting_maker(leg,receipt,grant) for leg in rows)):
            return []
        verified.extend(rows)
    return verified


async def order_evidence(grant, venue_order, check, interval, *, row=None, movements=None):
    """Bracket custody and signer evidence with the exact order, outside the wallet lock."""
    await public_sdk.revalidate(grant,check,authenticated=True)
    async with public_sdk.account_reader(check,grant,venue_order=venue_order) as service:
        order = await public_sdk.order_receipt(service,venue_order)
        if order.maker_address.lower()!=grant.wallet or order.owner!=grant.credentials.key:
            conflict()
        asset = str(order.asset_id)
        others = []
        def matched(item):
            for leg in ledger.legs(item, grant, venue_order=venue_order):
                if leg.order==venue_order:
                    if (str(item.condition_id).lower()!=str(order.condition_id).lower()
                            or item.outcome != order.outcome):
                        conflict()
                    yield leg
                elif movements is not None and leg.asset==asset:
                    others.append(leg)

        balance = await optional_fact(public_sdk.collateral,service,check)
        # A late settlement cannot move the match outside its admitted IOC window.
        start, end = interval
        previous = order_scan(row,venue_order) if row else None
        scope = [asset,str(order.condition_id),start,end,str(order.status),str(order.size_matched)]
        prior = (ledger.Window(previous["cursor"],frozenset(previous["visited"]),frozenset(previous["matches"]))
                 if previous and previous["scope"]==scope else None)
        pages = public_sdk.trade_pages(service,prior.cursor if prior else None,asset=asset,
                                      after=str(start//1000-1),before=str(end//1000+1))
        legs, complete, more = await ledger.collect(pages,check,matched,lambda leg:leg.trade,
                                                     None,prior,fingerprint=True)
        resume = None
        if more and more.cursor and not more.gaps and len(more.seen)<=128:
            resume = dict(scope=scope,cursor=more.cursor,visited=sorted(more.cursors),matches=sorted(more.seen))
        if not complete:
            if row and (previous or resume):
                check()
                order_scan(row,venue_order,update=(previous,resume))
            raise private_failure()
        # A previous visit is a locator only. Re-read all of its matches under
        # the current authenticated order before using any quantity or fee.
        def inconsistent():
            if previous:
                check()
                order_scan(row,venue_order,update=(previous,None))
            raise private_failure()

        for trade in sorted(prior.seen if prior else ()):
            try:
                found,done,_ = await ledger.collect(public_sdk.trade_pages(service,trade=trade),
                    check,matched,lambda leg:leg.trade,1,propagate=True)
            except RequestRejectedError as error:
                if error.status in (404,410):
                    inconsistent()
                raise
            if not done or len(found)!=1 or found[0].trade!=trade:
                inconsistent()
            legs.extend(found)
        if len(legs)>128 or sum((Decimal(leg.shares) for leg in legs),Decimal(0))!=order.size_matched:
            inconsistent()
        if others and not prior and movements is not None:
            # A missing ancillary order must not suppress a contradiction on the IOC.
            try:
                extra = await verified_movements(grant,check,others,legs,interval)
            except (RequestRejectedError,UnexpectedResponseError,TransportError,public_sdk.PublicQuotaExhausted) as error:
                if isinstance(error,RequestRejectedError) and error.status in (401,403):
                    raise
                extra = []
            if all(leg.condition==str(order.condition_id) for leg in extra):
                movements.extend(extra)
        positions = None
        if balance is not None:
            try:
                async with public_sdk.public_client() as client:
                    positions = await optional_fact(
                        lambda api:inventory(api,grant.wallet,check,{asset:str(order.condition_id)}),client,check)
            except WorkspaceError as error:
                if error.kind!=Failure.UNAVAILABLE:
                    raise
            if balance!=await optional_fact(public_sdk.collateral,service,check):
                balance = None
        if order!=await public_sdk.order_receipt(service,venue_order):
            raise private_failure()
        await public_sdk.require_existing(service,grant)
    await public_sdk.revalidate(grant,check,authenticated=True)
    if previous:
        check()
        order_scan(row,venue_order,update=(previous,None))
    if balance is None or positions is None:
        return order,legs,None,None
    return order,legs,Decimal(balance.balance).scaleb(-6),[p for p in positions if p.asset==asset]


class SignerScan(Strict):
    """Only traversal metadata. Never reuse cash, open orders or nonfinal activity."""
    operation: Identifier
    session: Identifier
    after: Annotated[int, Field(ge=0)]
    before: Annotated[int, Field(ge=0)]
    cursor: Annotated[str, Field(min_length=1,max_length=4096)] | None
    visited: list[Annotated[str,Field(pattern=r"^[a-f0-9]{64}$")]]
    seen: list[Annotated[str,Field(pattern=r"^[a-f0-9]{64}$")]] | None = None
    attested: list[Annotated[str,Field(pattern=r"^[a-f0-9]{64}$")]] = Field(default_factory=list)


def signer_progress(row):
    with connect() as db:
        data = db.execute("""SELECT activity->'signer_scan' FROM account_access
            WHERE operation=%s AND wallet=%s AND NOT archived""",(row.operation,row.wallet)).fetchone()
    if not data:
        conflict()
    if data[0]:
        state = SignerScan.model_validate(data[0])
        if (state.operation,state.session)!=(row.operation,row.session):
            conflict()
        return state


def save_progress(row, previous, state):
    # A history read and a wallet read may advance independently on the same connection.
    with connect() as db:
        saved = db.execute("""UPDATE account_access SET activity=COALESCE(activity,
                jsonb_build_object('wallet',wallet,'origin',operation)) || %s
            WHERE operation=%s AND wallet=%s AND NOT archived AND evidence=%s
            AND activity->'signer_scan' IS NOT DISTINCT FROM %s""",
            (Jsonb({"signer_scan":state.model_dump()}),row.operation,row.wallet,Jsonb(row.model_dump()),
             Jsonb(previous.model_dump(exclude_unset=True)) if previous else None))
        if not saved.rowcount:
            current = db.execute("""SELECT activity->'signer_scan' FROM account_access
                WHERE operation=%s AND wallet=%s AND NOT archived AND evidence=%s""",
                (row.operation,row.wallet,Jsonb(row.model_dump()))).fetchone()
            return bool(current and current[0]==state.model_dump())
        return True


async def terminal_window(grant, service, check, row):
    """Visit up to eight physical pages. Only a terminal interval can become a lower bound."""
    prior = signer_progress(row)
    now = int(datetime.now(UTC).timestamp())
    if prior and (prior.after>now or prior.cursor and prior.before>now+1):
        return None
    after = prior.after if prior else 0
    # Older, unfinished scans lack cross-visit identities. Rebuild only that interval.
    cursor = prior.cursor if prior and prior.seen is not None else None
    before = prior.before if cursor else now+1
    window = ledger.Window(cursor,frozenset(prior.visited),frozenset(prior.seen)) if cursor else None
    pages = public_sdk.trade_pages(service,cursor,after=str(after) if after else None,before=str(before))
    legs,complete,more = await ledger.collect(pages,check,lambda item:ledger.legs(item,grant,terminal_scan=True),
        lambda leg:ledger.instance_stamp(row.operation,"signer-leg",leg.trade,leg.order),
        None,window,fingerprint=True)
    if any(leg.state not in ("CONFIRMED","FAILED") or leg.state=="CONFIRMED" and not leg.transaction
           for leg in legs):
        # A nonterminal match may progress. Never checkpoint past it.
        return None
    def progress(marker,end,resume=None):
        return SignerScan(operation=row.operation,session=row.session,after=marker,before=end,
                          cursor=resume.cursor if resume else None,visited=sorted(resume.cursors) if resume else [],
                          seen=sorted(resume.seen) if resume else [],attested=list(prior.attested) if prior else [])
    if not complete:
        if more and not more.gaps and more.cursor:
            return prior,progress(after,before,more),None
        # A repeated or broken continuation cannot certify the interval.
        return prior,progress(after,0),None
    # Match times are whole seconds. Re-read a trailing overlap even across a restart.
    # After an interrupted pass, first verify all newer activity in a separate fresh read.
    marker = max(after,before-31) if not prior or cursor or before-after>=46 else after
    return prior,progress(marker,0),None if cursor else legs


async def local_confirmations(grant,service,check,legs,progress):
    """Verify a bounded batch of old receipts, then rotate one per fresh sample."""
    required = ledger.settled_evidence(grant.wallet)
    expected = {digest:pair for pair,(digest,_) in required.items()}
    verified = dict.fromkeys(key for key in progress.attested if key in expected)
    known = {(leg.trade,leg.order):leg for leg in legs}
    def matches(leg,digest):
        posting = required[expected[digest]][1]
        return (leg.state=="CONFIRMED" and leg.transaction and leg.role=="TAKER"
                and ledger.compatible_components(posting, leg.asset, leg._components)
                and ledger.settlement_key(grant.wallet,leg.trade,leg.order,leg.asset,leg.transaction,
                                          leg.side,leg.shares,leg.price,posting.get("components"))==digest)
    for pair,leg in known.items():
        if pair in required:
            digest = required[pair][0]
            if not matches(leg,digest):
                progress.attested = []
                return None
            verified[digest] = None
    missing = [key for key in expected if key not in verified]
    batch = missing[:8] if missing else [key for key in verified if expected[key] not in known][:1]
    for digest in batch:
        trade,order = expected[digest]
        pages = public_sdk.trade_pages(service,trade=trade)
        rows,complete,_ = await ledger.collect(pages,check,lambda item:ledger.legs(item,grant),
            lambda leg:(leg.trade,leg.order),None)
        verified.pop(digest,None)
        if not complete or len(rows)!=1 or not matches(rows[0],digest):
            progress.attested = list(verified)
            return None
        verified[digest] = None
    progress.attested = list(verified)
    return progress.attested if len(verified)==len(expected) else None


async def current_obligations(grant, service, check, balance, pages, *, row, confirmed=None):
    """Bound a read-only observation to one owner and a stable, terminal order window."""
    if any(order.signer_address.lower()!=grant.address.lower() or order.owner!=grant.credentials.key
           or order.order_type not in ("GTC","GTD") for page in pages for order in page.items):
        return False
    if not await public_sdk.owner_only(grant,check):
        return False
    window = await terminal_window(grant,service,check,row)
    if not window:
        return False
    prior,progress,legs = window
    if legs is not None:
        legs = await local_confirmations(grant,service,check,legs,progress)
    if pages!=await public_sdk.wallet_orders(service) or balance!=await public_sdk.collateral(service):
        return False
    if not await public_sdk.owner_only(grant,check) or await public_sdk.closed_only(service):
        return False
    check()
    if prior!=progress and not save_progress(row,prior,progress):
        return False
    if legs is None:
        return False
    if confirmed is not None:
        confirmed.extend(legs)
    return True


async def statement(grant, section, row, check, result, previous, *, confirmed=None, reduction=False):
    wallet = grant.wallet
    if section == "funds":
        async with public_sdk.account_reader(check, grant) as service:
            balance = await public_sdk.collateral(service)
            result["balance"] = exact(Decimal(balance.balance).scaleb(-6))
            result["allowances"] = reported_allowances(balance)
            pages = await optional_fact(public_sdk.wallet_orders, service, check)
            closed = await optional_fact(public_sdk.closed_only, service, check)
            observe = reduction or confirmed is not None or not balance.balance or result["allowances"].covers
            if not grant.owner and closed is False and pages and observe and fresh(result["observed"]):
                try:
                    covered = await optional_fact(
                        lambda reader:current_obligations(grant,reader,check,balance,pages,row=row,confirmed=confirmed),service,check)
                except UnexpectedResponseError:
                    covered = False
                keys = await public_sdk.require_existing(service,grant)
                result["_covered"] = bool(covered and len(keys)==1)
                if len(keys)!=1:
                    result["coverage_hold"] = "multiple_keys"
                elif not covered:
                    result["coverage_hold"] = "obligations"
                elif not result["allowances"].covers:
                    result["coverage_hold"] = "approvals"
            elif pages is None or closed is None:
                # A failed ancillary read cannot confirm continuing private authority.
                await public_sdk.require_existing(service, grant)
            elif not grant.owner and closed is False and not result["allowances"].covers:
                result["coverage_hold"] = "approvals"
        result["closed_only"] = closed
        matched = page_commitments(pages or (), wallet, check, details=True)
        if matched is None or matched[0] > Decimal(result["balance"]):
            result.pop("_covered",None)
        if matched is not None:
            reserved, sells, orders = matched
            if reserved != reserved.quantize(Decimal("0.000001")):
                result.pop("_covered",None)
                return
            reserved = reserved.quantize(Decimal("0.000001"))
            if result.get("_covered"):
                for order in orders:
                    order.outside = "resting_order"
            result.update(source=Funds(wallet=wallet, session=row.session, observed=result["observed"],
                                       cash=result["balance"], reserved=exact(reserved), currency="pUSD"),
                          orders=orders, sell_commitments={key: exact(amount) for key, amount in sells.items()})
            # Open orders establish commitments. They cannot establish allowance or fee headroom.
            if closed is not None and (closed or not balance.balance):
                result["available"] = "0"
        return
    async with public_sdk.public_client() as client:
        if section == "positions":
            groups, coverage = {}, {}
            for state in ("OPEN","REDEEMABLE","CLOSED"):
                check()
                groups[state], coverage[state] = await position_window(client,wallet,state,check,result)
            current = groups["OPEN"]
            if coverage["OPEN"]:
                result.update(coverage="complete", holdings=[
                    Holding(asset=line.asset, shares=line.shares) for line in current])
            positions = [line for group in groups.values() for line in group]
            if len({r.asset for r in positions}) != len(positions):
                coverage["CLOSED"] = coverage["REDEEMABLE"] = False
                result.update(coverage="partial", holdings=[])
            result.update(positions=positions, closed_covered=coverage["CLOSED"],
                          redeemable_covered=coverage["REDEEMABLE"])
            try:
                value = await optional_fact(lambda api: api.get_portfolio_value(user=wallet), client, check)
            except UnexpectedResponseError:
                value = None
            if value is not None:
                if value.wallet.lower() != wallet:
                    conflict()
                result["portfolio_usdc"] = exact(value.value)
        else:
            checkpoint = await ledger.catch_up(client, wallet, previous, result["observed"], check, row.operation)
            check()
            await signer_window(grant,check,result)
            return checkpoint


async def execution_balance(grant, row, check, markets, *, reductions=False, awaiting_first=False):
    """The same complete wallet observation as Accounts, including signer coverage."""
    data = dict(observed=datetime.now(UTC).isoformat())
    confirmed = []
    await statement(grant,"funds",row,check,data,None,confirmed=confirmed)
    if not data.get("source") or not data.get("_covered") and data.get("coverage_hold")!="multiple_keys":
        raise private_failure()
    assets = {market["asset"]:market["condition"] for market in markets}
    if (not assets and not awaiting_first) or len(assets)!=len(markets):
        raise private_failure()
    for order in data["orders"]:
        if order.side=="SELL" and assets.setdefault(order.asset,order.terms.market)!=order.terms.market:
            raise private_failure()
    async with public_sdk.borrowed(public_sdk.public_client) as client:
        positions = await inventory(client,grant.wallet,check,assets)
    inventory_by_asset = {p.asset:Decimal(p.shares) for p in positions}
    data["sell_approved"] = []
    data["sale_unknown"] = []
    if reductions and data.get("_covered"):
        async with public_sdk.account_reader(check,grant) as service:
            for market in markets:
                token = market["asset"]
                # This request identifies exactly one token. Shared inventory and
                # authentication failures still invalidate the whole observation.
                try:
                    approved = await optional_fact(lambda reader:public_sdk.sale_approved(
                        reader,market,inventory_by_asset.get(token,Decimal(0))),service,check)
                except UnexpectedResponseError:
                    check()
                    approved = None
                if approved is True:
                    data["sell_approved"].append(token)
                elif approved is None:
                    data["sale_unknown"].append(token)
    if any(inventory_by_asset.get(asset,Decimal(0))<Decimal(shares)
           for asset,shares in data["sell_commitments"].items()):
        raise private_failure()
    if not fresh(data["observed"]):
        raise private_failure()
    await public_sdk.revalidate(grant,check)
    check()
    return data,positions,confirmed


async def inventory(client,wallet,check,assets):
    """Only these instruments can affect the decision. Include every outstanding sale.

    Seek directly by condition instead of walking unrelated positions on every quote.
    Resume complete physical pages within this single fresh read. Never carry quantities
    across different wallet observations or splice pages after a transport failure.
    """
    started = monotonic()
    def valid():
        check()
        if monotonic()-started>=30:
            raise private_failure()
    selected = {}
    conditions = sorted(set(assets.values()))
    for offset in range(0,len(conditions),32):
        subset = conditions[offset:offset+32]
        prior = None
        while True:
            valid()
            result = {}
            rows,complete = await position_window(client,wallet,"OPEN",valid,result,prior,
                                                  inventory=True,conditions=subset)
            for line in rows:
                if line.condition not in subset:
                    raise private_failure()
                if line.asset in assets:
                    if line.archived or line.asset in selected or line.condition!=assets[line.asset]:
                        raise private_failure()
                    selected[line.asset] = line
            if complete:
                break
            prior = result.get("_windows",{}).get("OPEN")
            if not prior or prior.gaps or not prior.cursor:
                raise private_failure()
    valid()
    return list(selected.values())


async def period_marks(check, row, interval, basis):
    """At most one inventory page and two point reads per held asset, outside SQL."""
    def current():
        if check()!=row:
            conflict()

    async def page(pages):
        result = await optional_fact(lambda p:p.first_page(),pages,current)
        current()
        if result is None or result.limit_reached or result.has_more or result.next_cursor:
            return None
        return result.items

    async with public_sdk.public_client() as client:
        rows = await page(client.list_positions(user=row.wallet,status="OPEN",
                                               full_history=True,include_archived=True,page_size=100))
        if not rows or len(rows)!=len(basis.buys):
            return None
        by_asset = {str(item.asset_id):item for item in rows}
        if by_asset.keys()!=basis.buys.keys():
            return None
        holdings = []
        for asset in sorted(by_asset):
            item = by_asset[asset]
            if (item.wallet.lower()!=row.wallet or item.status!="OPEN" or item.archived
                    or item.redeemable or item.current_size!=item.total_size):
                return None
            prices = []
            for boundary in (interval.start,interval.end):
                # Query the last included UTC second. A bucket or stale tick
                # cannot stand in for the price at an exclusive boundary.
                points = await page(client.list_price_history(asset_id=asset,as_of=boundary-1))
                if (not points or len(points)!=1 or points[0].resolution_seconds!=0
                        or points[0].timestamp!=datetime.fromtimestamp(boundary-1,UTC)):
                    return None
                prices.append(points[0].price)
            try:
                holdings.append(ledger.MarkedHolding(asset=asset,condition=str(item.condition_id),
                    shares=exact(item.current_size),entry_cost_usdc=exact(item.entry_cost_usdc),
                    entry_fees_usdc=exact(item.entry_fees_usdc),opening_price=exact(prices[0]),
                    closing_price=exact(prices[1])))
            except (ValidationError,WorkspaceError):
                return None
    with localcontext() as precision:
        precision.prec = 84
        try:
            return ledger.marked_period(basis,holdings)
        except (ValidationError,WorkspaceError):
            return None


async def position_window(client,wallet,state,check,result,prior=None,*,inventory=False,conditions=None):
    # Data API v2 rejects include_archived on CLOSED. Inactive markets can
    # still be absent, even at the end of each supported position feed.
    options = {} if state=="CLOSED" else dict(include_archived=True)
    if conditions:
        options["condition_id"] = conditions
    pages = client.list_positions(user=wallet,status=state,full_history=True,page_size=100,**options)
    if prior and prior.cursor:
        pages = pages.from_cursor(prior.cursor)
    rows, complete, follow = await ledger.wallet_pages(pages,check,wallet,state=state,prior=prior,inventory=inventory)
    if follow:
        result.setdefault("_windows",{})[state] = follow
    return rows,complete


async def signer_window(grant,check,result,prior=None):
    async with public_sdk.account_reader(check,grant) as service:
        pages = public_sdk.trade_pages(service,prior.cursor) if prior and prior.cursor else public_sdk.trade_pages(service)
        rows,complete,follow = await ledger.collect(pages,check,lambda item:ledger.statement_legs(item,grant),
                                                  lambda leg:(leg.trade,leg.order),512,prior)
    if follow:
        result.setdefault("_windows",{})["trades"] = follow
    # Proof is optional and bounded per displayed page. Never convert an absent or
    # unavailable receipt to a claim about a different application.
    resting = {}
    for leg in rows:
        if (leg.role!="MAKER" or leg.state!="CONFIRMED" or not leg.transaction
                or not re.fullmatch(r"0x[0-9a-f]{64}",leg.order)):
            continue
        if leg.order not in resting:
            if len(resting)>=8:
                continue
            async with public_sdk.account_reader(check,grant,venue_order=leg.order) as service:
                try:
                    resting[leg.order] = await public_sdk.order_receipt(service,leg.order)
                except RequestRejectedError as error:
                    if error.status in (401,403):
                        raise
                    resting[leg.order] = None
                except (TimeoutError,ConnectionError,public_sdk.PolymarketError):
                    break
        order = resting[leg.order]
        if order and ledger.resting_maker(leg,order,grant):
            leg.outside = "resting_maker"
    result.update(trades=rows,signer_covered=complete and not prior)
    return complete


async def continue_statement(grant,check,result,more,prior):
    if grant.owner:
        await public_sdk.revalidate(grant, check, authenticated=True)
    check()
    if more.feed=="trades":
        complete = await signer_window(grant,check,result,prior)
        result.update(movements=[])
    else:
        async with public_sdk.public_client() as client:
            rows,complete = await position_window(client,grant.wallet,more.feed,check,result,prior)
        result.update(positions=rows,closed_covered=False,redeemable_covered=False)
    # A terminal continuation is history for display, never a complete holding or trade summary.
    result.update(resumed=more,reached_end=complete)
    await public_sdk.revalidate(grant,check)
