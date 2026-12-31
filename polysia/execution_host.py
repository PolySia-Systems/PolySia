"""Bounded local snapshots from the active native session. No signer is available to the web process."""
from datetime import datetime, UTC
from decimal import Decimal as D
import json
import socket
import time
from types import SimpleNamespace
from typing import Annotated, Literal

from pydantic import Field

from polysia import account_access as access, execution, execution_orders as orders
from polysia.errors import WorkspaceError, unique_pairs
from polysia.execution import require
from polysia.foundation import ORDER_RUNTIME, connect, installed_release, live_profile, writer_session
from polysia.value_types import Address, Asset, Identifier, ObservationId, Strict


WRITER = ORDER_RUNTIME


def control_address(writer):
    require(execution.canonical_id(writer),"Writer unavailable")
    # Linux abstract sockets remain in the worker's own network namespace.
    return "\0polysia-"+writer


def installed():
    if WRITER.is_dir():
        return Host()
    return None


def read(key, section):
    """Query the process holding this session. There is no disk replay or writable command."""
    require(execution.canonical_id(key) and section in ("permission","wallet","monitor"), "Invalid host reference")
    try:
        with socket.socket(socket.AF_UNIX) as channel:
            channel.settimeout(.25)
            channel.connect(str(WRITER/key))
            channel.sendall(section.encode("ascii")+b"\n")
            with channel.makefile("rb") as stream:
                data = stream.readline(2_000_001)
        require(len(data)<=2_000_000, "Host evidence exceeds the read limit")
        return json.loads(data,object_pairs_hook=unique_pairs)
    except (OSError,ValueError,RecursionError,WorkspaceError) as error:
        raise ValueError("Current host evidence unavailable") from error


class Ceilings(Strict):
    """Local ceilings. The workspace owner still has to approve the exact mandate."""
    wallet: Address
    maximum: access.Money
    fees: access.Money
    per_order: access.Money
    entries: Annotated[int,Field(ge=1,le=access.INSTRUCTION_LIMIT)]
    minutes: Annotated[int,Field(ge=1,le=access.MAX_READ_HOURS*60)]
    manual: bool
    automatic: bool
    reductions: bool

    def check(self):
        require((self.manual or self.automatic) and D(self.maximum)>=D(self.per_order)>0
                and D(self.fees)<=D(self.maximum),"Check actions and ceilings")


class FutureScope(Ceilings):
    wallet: Address | None = None
    future: Literal[True]
    manual: Literal[False]
    automatic: Literal[True]


class FixedScope(orders.Instrument, Ceilings):
    additional: Annotated[list[orders.Instrument],Field(max_length=access.SCOPE_LIMIT-1)] = Field(default_factory=list)

    def check(self):
        super().check()
        instruments = [self,*self.additional]
        require(not self.when_open
                and len({item.asset for item in instruments})==len(instruments)
                and len({(item.slug,item.outcome) for item in instruments})==len(instruments)
                and all(execution.token_id(item.asset) for item in instruments),"Check instrument selection")


class ConnectionPlan(Strict):
    lifetime: Identifier
    operation: Identifier
    scope: FutureScope | FixedScope
    replace: access.Subject | None = None
    hours: Annotated[int,Field(ge=1,le=access.MAX_READ_HOURS)] = 1


class SigningRequest(ConnectionPlan):
    """Public request facts only. No account credentials or panel bearer."""
    action: Literal["connect"]
    request: Identifier
    panel: ObservationId
    release: Annotated[str, Field(pattern="^[0-9a-f]{40}$")]
    writer: Identifier
    session: Identifier
    signer: Address | None
    expires_ms: int


def cancel_connection(request):
    """Interrupt the initial session rendezvous if the worker has reached it."""
    require(execution.canonical_id(request.session),"Unknown session")
    try:
        with socket.socket(socket.AF_UNIX) as channel:
            channel.settimeout(.25)
            channel.connect(str(WRITER/request.session))
            channel.sendall(b"cancel\n")
    except OSError:
        pass


def publish_connection(request, provider, active, authorize):
    """Receive one read grant over the private session socket. Never receive a signing key."""
    from polysia import public_sdk
    def check():
        require(active() and writer_session(WRITER)==request.writer
                and time.time_ns()//1_000_000 < request.expires_ms
                and request.release==installed_release()["source_revision"], "Expired connection")

    check()
    require(execution.canonical_id(request.session),"Unknown session")
    with socket.socket(socket.AF_UNIX) as channel:
        channel.settimeout(4)
        channel.connect(str(WRITER/request.session))
        channel.sendall(f"read {request.request} {request.panel}\n".encode())
        with channel.makefile("rb") as stream:
            data = json.loads(stream.readline(4097),object_pairs_hook=unique_pairs)
        grant = public_sdk.owner_read_grant(data["address"],data["wallet"],data["credentials"])
        require((not request.scope.wallet or grant.wallet==request.scope.wallet)
                and (not request.signer or grant.address.lower()==request.signer)
                and type(data["balance"]) is int and 0<=data["balance"]<10**20,"Different account")
        receipt = provider.accept(request,grant,SimpleNamespace(balance=data["balance"]),active,check,
                                  authorize=authorize,session=request.session)
        channel.settimeout(24)
        channel.sendall(b"connected\n")
        with channel.makefile("rb") as stream:
            require(stream.read(8)==b"prepared","Signing unavailable")
        proof = permission(receipt.account, request.lifetime)
        require(proof.limit.writer==request.writer,"Worker changed")
        return receipt


class Permission(Strict):
    installation: Identifier
    release: str
    operation: Identifier
    signer: Address
    wallet: Address
    session: Identifier
    maximum: access.Money
    fees: access.Money
    limit: orders.SessionLimit


class Scan(Strict):
    wallet: Address
    operation: Identifier
    writer: Identifier
    mandate: Identifier
    route: Identifier
    coverage: orders.Monitoring


class Observation(Strict):
    """One external wallet version. Usable cash includes all outside constraints and charges."""
    mandate: Identifier
    route: Identifier
    wallet: Address
    operation: Identifier
    revision: Annotated[int, Field(gt=0)]
    observed: access.Time
    complete: bool
    permitted: bool
    closed_only: bool
    allowances: access.Allowances
    sell_approved: list[Asset] = Field(default_factory=list)
    sale_unknown: list[Asset] = Field(default_factory=list)
    cash: access.Money
    usable: access.Money
    reserved: access.Money
    orders: list[access.OpenOrder]
    holdings: access.DecisionHoldings
    debited: Annotated[list[execution.PostedDebit], Field(max_length=8192)]
    quote: execution.ImmediateQuote | None
    admissions: list[ObservationId] = Field(default_factory=list, max_length=access.INSTRUCTION_LIMIT)
    additional: Annotated[list[execution.ImmediateQuote],Field(max_length=access.SCOPE_LIMIT-1)] = Field(default_factory=list)
    signals: dict[Identifier,execution.SourceTrade | execution.SourceClock |
                  list[execution.SourceTrade | execution.SourceClock]]

    def quotes(self):
        return ([self.quote] if self.quote else []) + self.additional


def permission(row, lifetime):
    proof = Permission.model_validate(read(row.session,"permission"))
    require((proof.installation,proof.release,proof.operation,proof.signer,proof.wallet,proof.session)==
            (lifetime,installed_release()["source_revision"],row.operation,row.signer,row.wallet,row.session)
            and proof.limit.writer==writer_session(WRITER)
            and time.time_ns()//1_000_000 < proof.limit.expires_ms <= int(datetime.fromisoformat(row.expires).timestamp()*1000)
            and proof.limit.host_intervention, "Host authority, release or writer changed")
    return proof


class Host:
    actor = access.Provider.actor

    def account_work(self,db,scope):
        return orders.account_work(db,self.actor,scope,Receiver)

    def bound(self,db,row):
        return db.execute("""SELECT 1 FROM execution_accounts WHERE wallet=%s AND owner_ref=%s
               AND policy->>'session'=%s AND policy->>'environment'='provider'""",
               (row.wallet,self.actor,row.session)).fetchone() is not None

    def receipts(self,db,row):
        if row.delegation:
            return False
        if self.bound(db,row):
            return True
        return bool(db.execute("""SELECT 1 FROM execution_accounts x
            JOIN execution_events p ON p.wallet=x.wallet AND p.reference=x.policy->>'reference'
            JOIN account_access a ON a.operation::text=p.evidence->>'grant_revision'
                AND a.actor=x.owner_ref AND a.wallet=x.wallet AND a.lifetime=x.lifetime
            WHERE x.wallet=%s AND x.owner_ref=%s AND x.paused AND x.policy->>'environment'='provider'
                AND x.policy->>'signer'=%s AND a.archived AND a.evidence->>'status'='revoked'
                AND a.evidence->>'session'=x.policy->>'session' AND p.evidence->>'kind'='provision'""",
            (row.wallet,self.actor,row.signer)).fetchone())

    def offer(self,row,plan):
        try:
            proof = permission(row,plan.subject.lifetime)
            if (plan.live is proof.limit.live and plan.future is proof.limit.future and bool(plan.live)==live_profile()
                    and max(D(plan.maximum),D(plan.exit_turnover or 0))<=D(proof.maximum) and D(plan.fees)<=D(proof.fees)
                    and (proof.limit.automatic if plan.automatic else proof.limit.manual)
                    and (not plan.reductions or proof.limit.reductions)
                    and (not plan.automatic or plan.members)):
                return proof.limit.model_copy(update={"automatic":plan.automatic,"reductions":plan.reductions,
                    "manual":proof.limit.manual and not plan.members,
                    "per_order":min(proof.limit.per_order,plan.exit_turnover or plan.maximum,key=D)})
        except ValueError:
            pass
        return None

    def receiver(self,subject,*,grant=None,original_grant=None):
        with connect() as db:
            record = db.execute("""SELECT evidence FROM account_access WHERE actor=%s AND lifetime=%s
                AND wallet=%s AND evidence->>'session'=%s AND NOT archived""",
                (self.actor,subject.lifetime,subject.wallet,subject.session)).fetchone()
            require(record, "Original connection unavailable")
            row = access.Access.model_validate(record[0])
            if original_grant is not None:
                # Only recovery of existing work may follow a local revision change.
                require(grant is None and original_grant==row.operation and 0<subject.revision<=row.revision
                        and (subject.wallet,subject.session)==(row.wallet,row.session), "Connection changed")
                subject = subject.model_copy(update={"revision":row.revision})
            require(row.status=="readable" and row.revision==subject.revision and not row.paused,
                    "Connection changed")
            if grant is None:
                grant = execution.ImmediateMandate.model_validate(execution.position(db,self,subject)[1])
        return Receiver(row,subject,grant)


class Receiver:
    actor = access.Provider.actor

    def __init__(self,row,subject,grant):
        self.row,self.subject,self.grant = row,subject,grant
        self.generation = grant.generation
        self.snapshot = None

    def permitted(self):
        return datetime.now(UTC)<datetime.fromisoformat(self.row.expires)

    def identities(self):
        return [access.Identity.model_validate(self.row.model_dump(include=set(access.Identity.model_fields)))]

    def active(self,row):
        return row==self.row and self.permitted()

    def mandate(self,subject):
        require(subject==self.subject, "Wrong permission subject")
        return self.grant

    def owns(self,grant):
        return self.grant==grant

    def controls(self,subject):
        return self.subject==subject and self.permitted() and self.grant.host_intervention

    @staticmethod
    def writer_session():
        return writer_session(WRITER)

    def ready_for_dispatch(self,subject,grant,release):
        try:
            proof = permission(self.row,subject.lifetime)
            limit = proof.limit
            return (self.controls(subject) and self.owns(grant) and grant.revision==release["source_revision"]
                    and grant.live is limit.live and bool(grant.live)==live_profile()
                    and grant.future is limit.future
                    and (limit.automatic and grant.monitor==limit.writer if grant.monitor else limit.manual)
                    and ("reduce" not in grant.actions or limit.reductions)
                    and (not grant.manual or limit.manual and not grant.strategies)
                    and (limit.mandate,limit.run,limit.generation,limit.route,limit.entries,
                         limit.expires_ms,limit.assets())==
                        (grant.reference,grant.run,grant.generation,grant.route,grant.entries,
                         grant.expires_ms,grant.assets)
                    and max(D(grant.maximum),D(grant.turnover))<=D(proof.maximum) and D(grant.fees)<=D(proof.fees)
                    and D(grant.per_order)<=D(limit.per_order))
        except ValueError:
            return False

    def monitoring(self):
        scan = Scan.model_validate(read(self.row.session,"monitor"))
        grant = self.grant
        proof = scan.coverage
        now = time.time_ns()//1_000_000
        start = proof.through_ms or proof.since_ms
        require((scan.wallet,scan.operation,scan.writer,scan.mandate,scan.route)==
                (self.row.wallet,self.row.operation,grant.monitor,grant.reference,grant.route)
                and grant.monitor==self.writer_session() and self.permitted()
                and grant.activation_ms==proof.since_ms<=start<=now<grant.expires_ms
                and (proof.attempted_ms is None or start<=proof.attempted_ms<=now)
                and (proof.last_signal_ms is None or proof.since_ms<proof.last_signal_ms<=now)
                and set(proof.held_members)<=grant.strategies.keys()
                and len(set(proof.missing_assets+proof.sale_unknown))<=access.SCOPE_LIMIT
                and (grant.future or set(proof.missing_assets+proof.sale_unknown)<=set(grant.assets))
                and all(o.member in grant.strategies and (grant.future or o.asset in grant.assets)
                        and proof.since_ms<o.source_ms<=now for o in proof.waiting)
                and (proof.status!="current" or proof.through_ms is not None),
                "Leader coverage unavailable")
        if now-start>execution.pricing.MAX_DELAY_MS:
            return proof.model_copy(update={"status":"gap"})
        return proof

    def observe(self):
        r = Observation.model_validate(read(self.row.session,"wallet"))
        require((r.wallet,r.operation,r.mandate,r.route)==
                (self.row.wallet,self.row.operation,self.grant.reference,self.grant.route)
                and r.permitted and not r.closed_only and r.complete and access.fresh(r.observed)
                and D(r.usable)==D(r.cash)-D(r.reserved), "Unverified usable collateral")
        if self.snapshot is not None:
            require(self.snapshot==r, "Host account version changed")
        self.snapshot = r
        return r

    def account_snapshot(self,subject):
        r = self.observe()
        return execution.CashSnapshot(subject=self.subject,revision=r.revision,complete=r.complete,debited=r.debited,
                                      buy_approved=r.allowances.covers,sell_approved=r.sell_approved,
                                      sale_unknown=r.sale_unknown)

    def balance(self,row,check):
        check()
        r = self.snapshot
        return dict(wallet=row.wallet,session=row.session,cash=r.cash,reserved=r.reserved,
                    currency="pUSD",observed=r.observed)

    def orders(self,row,check):
        check()
        # The existing wallet-wide commitment validator also checks this terminal list.
        items = [SimpleNamespace(id=o.order_id,status="LIVE",maker_address=row.wallet,
            asset_id=o.asset,side=o.side,price=D(o.price),original_size=D(o.original),size_matched=D(o.matched))
            for o in self.snapshot.orders]
        page = SimpleNamespace(items=items,has_more=False,limit_reached=False)
        return SimpleNamespace(list_wallet_open_orders=lambda:[page])

    def section(self,row,section,check):
        check()
        require(section=="positions","Unknown evidence section")
        return dict(section=section,wallet=row.wallet,session=row.session,observed=self.snapshot.observed,
                    complete=True,continuation=None,holdings=self.snapshot.holdings)

    def opportunity(self,subject,draft):
        signal = self.observe().signals.get(draft)
        require(subject==self.subject and signal, "No qualifying leader action")
        return signal

    def admitted(self, admission):
        return admission in self.observe().admissions

    def admission_snapshot(self,identity,asset):
        quotes = [item for item in self.observe().quotes() if item.asset==asset]
        require(len(quotes)==1, "Missing or ambiguous selected market")
        quote = quotes[0]
        now = time.time_ns()//1_000_000
        require(quote and quote.earliest_ms<=quote.latest_ms<=now, "No current execution quote")
        return dict(quote.model_dump(exclude_unset=True),earliest_ms=now,latest_ms=now+1)

    def accepts(self,subject,identity,generation,receive):
        if not self.controls(subject) or generation!=self.generation:
            return False
        receive()
        return True
