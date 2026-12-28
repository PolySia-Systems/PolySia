"""Bounded local snapshots from the active native session. No signer is available to the web process."""
from datetime import datetime, UTC
from decimal import Decimal as D
import json
import os
from pathlib import Path
import socket
import time
from types import SimpleNamespace
from typing import Annotated

from pydantic import Field

from polysia import account_access as access, execution, execution_orders as orders
from polysia.errors import WorkspaceError, unique_pairs
from polysia.execution import require
from polysia.foundation import connect, installed_release
from polysia.value_types import Address, Identifier, Strict


ROOT = Path("/run/polysia-orders")
WRITER = ROOT / "writer"


def control_address(writer):
    require(execution.canonical_id(writer),"Writer unavailable")
    # Linux abstract sockets remain in the worker's own network namespace.
    return "\0polysia-"+writer


def writer_session(root):
    """Only an exclusive lock held by the supervisor makes its timestamp usable."""
    import fcntl
    try:
        with (root/"heartbeat").open("r") as clock:
            token, _, release = clock.read(78).partition("\n")
            if (not execution.canonical_id(token) or release!=installed_release()["source_revision"]
                    or not 0 <= time.time()-os.fstat(clock.fileno()).st_mtime < 5):
                return None
            try:
                fcntl.flock(clock,fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                return token
    except (OSError,UnicodeError):
        pass
    return None


def installed():
    if WRITER.is_dir():
        return Host()
    return None


def read(key, section):
    """Query the process holding this session. There is no disk replay or writable command."""
    require(execution.canonical_id(key) and section in ("permission","wallet"), "Invalid host reference")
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


class Scope(orders.MarketSelection):
    """Local operator ceilings. The workspace owner still has to approve the exact mandate."""
    wallet: Address
    asset: execution.Asset
    maximum: access.Money
    fees: access.Money
    per_order: access.Money
    entries: Annotated[int,Field(ge=1,le=64)]
    minutes: Annotated[int,Field(ge=1,le=60)]
    manual: bool
    automatic: bool
    reductions: bool

    def check(self):
        require((self.manual or self.automatic)
                and execution.token_id(self.asset) and D(self.maximum)>=D(self.per_order)>0
                and D(self.fees)<=D(self.maximum),"Check instrument, actions and ceilings")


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
    cash: access.Money
    usable: access.Money
    reserved: access.Money
    orders: Annotated[list[access.OpenOrder], Field(max_length=512)]
    holdings: Annotated[list[access.Holding], Field(max_length=100)]
    debited: Annotated[list[execution.PostedDebit], Field(max_length=8192)]
    quote: execution.ImmediateQuote | None
    signals: dict[Identifier,execution.SourceTrade | execution.SourceClock]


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

    def bound(self,db,row):
        return db.execute("""SELECT 1 FROM execution_accounts WHERE wallet=%s AND owner_ref=%s
               AND policy->>'session'=%s AND policy->>'environment'='provider'""",
               (row.wallet,self.actor,row.session)).fetchone() is not None

    def offer(self,row,plan):
        try:
            proof = permission(row,plan.subject.lifetime)
            if (D(plan.maximum)<=D(proof.maximum) and D(plan.fees)<=D(proof.fees)
                    and (proof.limit.automatic if plan.automatic else proof.limit.manual)
                    and (not plan.reductions or proof.limit.reductions)
                    and (not plan.automatic or plan.members)):
                return proof.limit.model_copy(update={"automatic":plan.automatic,"reductions":plan.reductions,
                    "manual":proof.limit.manual and not plan.members,
                    "per_order":min(proof.limit.per_order,plan.maximum,key=D)})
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
                    and (limit.automatic and grant.monitor==limit.writer if grant.monitor else limit.manual)
                    and ("reduce" not in grant.actions or limit.reductions)
                    and (not grant.manual or limit.manual and not grant.strategies)
                    and (limit.mandate,limit.run,limit.generation,limit.route,limit.entries,
                         limit.expires_ms,[limit.asset])==
                        (grant.reference,grant.run,grant.generation,grant.route,grant.entries,
                         grant.expires_ms,grant.assets)
                    and D(grant.maximum)<=D(proof.maximum) and D(grant.fees)<=D(proof.fees)
                    and D(grant.per_order)<=D(limit.per_order))
        except ValueError:
            return False

    def observe(self):
        r = Observation.model_validate(read(self.row.session,"wallet"))
        require((r.wallet,r.operation,r.mandate,r.route)==
                (self.row.wallet,self.row.operation,self.grant.reference,self.grant.route)
                and r.permitted and not r.closed_only and r.allowances.covers and r.complete and access.fresh(r.observed)
                and D(r.usable)==D(r.cash)-D(r.reserved), "Unverified usable collateral")
        if self.snapshot is not None:
            require(self.snapshot==r, "Host account version changed")
        self.snapshot = r
        return r

    def account_snapshot(self,subject):
        r = self.observe()
        return execution.CashSnapshot(subject=self.subject,revision=r.revision,complete=r.complete,debited=r.debited)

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

    def admission_snapshot(self,identity):
        quote = self.observe().quote
        now = time.time_ns()//1_000_000
        require(quote and quote.earliest_ms<=quote.latest_ms<=now, "No current execution quote")
        return dict(quote.model_dump(exclude_unset=True),earliest_ms=now,latest_ms=now+1)

    def accepts(self,subject,identity,generation,receive):
        if not self.controls(subject) or generation!=self.generation:
            return False
        receive()
        return True
