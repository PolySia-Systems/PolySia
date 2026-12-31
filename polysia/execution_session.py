"""One expiring signer, one wallet, one native session under the existing supervisor."""
import asyncio
from concurrent.futures import Future
from contextlib import contextmanager
from datetime import datetime
import json
import os
import socket
import struct
from tempfile import NamedTemporaryFile
import time
from threading import Event, Thread
from types import SimpleNamespace
from uuid import uuid4

import psycopg

from polysia import account_access as access, execution, execution_host as host
from polysia import execution_orders as orders, public_sdk as sdk, public_books, public_http, shadow_public
from polysia import strategy_policy
from polysia.public_identity import public_trade_key
from polysia.errors import WorkspaceError
from polysia.execution import require, stamp, D
from polysia.foundation import connect, database_instance, installed_release


def now():
    return time.time_ns()//1_000_000


def prepared(scope,writer):
    scope.check()
    require(writer==host.writer_session(host.WRITER),"Supervisor changed")
    with connect() as db:
        lifetime = database_instance(db)
        row = db.execute("""SELECT evidence FROM account_access WHERE lifetime=%s AND actor=%s
            AND wallet=%s AND NOT archived ORDER BY (evidence->>'revision')::int DESC LIMIT 1""",
            (lifetime,access.Provider.actor,scope.wallet)).fetchone()
        require(row,"Owner connection required")
        owner = access.Access.model_validate(row[0])
        prior = db.execute("""SELECT generation,paused,stopped,policy FROM execution_accounts WHERE wallet=%s""",
                           (owner.wallet,)).fetchone()
        recovering = db.execute("""SELECT 1 FROM execution_intents WHERE wallet=%s
            AND approved->>'grant_revision'=%s AND status IN ('uncertain','settling','partial')
            AND approved->>'environment'='provider' LIMIT 1""",(owner.wallet,owner.operation)).fetchone()
        require(owner.status=="readable" and not owner.paused and not owner.delegation
                and (not prior or (prior[3]["session"]==owner.session or prior[1] and
                     execution.expired_connection(db,prior[3],access.Provider.actor,lifetime,owner))
                     and bool(prior[3].get("live"))==host.live_profile()
                     and (recovering or not prior[2] and (prior[1] or prior[3]["expires_ms"]<=now()))),
                "Separate current owner review required")
    expiry = min(now()+60_000*scope.minutes,int(datetime.fromisoformat(owner.expires).timestamp()*1000))
    require(expiry>now(),"Expired connection")
    selection = (dict(future=True) if isinstance(scope,host.FutureScope) else
                 dict(asset=scope.asset,market=orders.MarketSelection(slug=scope.slug,outcome=scope.outcome),
                      **({"additional":scope.additional} if scope.additional else {})))
    limit = orders.SessionLimit(mandate=str(uuid4()),run=str(uuid4()),route=str(uuid4()),
        **({"live":True} if host.live_profile() else {}),
        generation=prior[0]+1 if prior else 1,manual=scope.manual,**selection,
        **({"automatic":True} if scope.automatic else {}),**({"reductions":True} if scope.reductions else {}),
        writer=writer,host_intervention=True,entries=scope.entries,expires_ms=expiry,per_order=scope.per_order)
    return owner,host.Permission(installation=lifetime,release=installed_release()["source_revision"],
        operation=owner.operation,signer=owner.signer,wallet=owner.wallet,session=owner.session,
        maximum=scope.maximum,fees=scope.fees,limit=limit)


def posted(wallet,confirmed):
    proofs = set(confirmed)
    debits = []
    for (trade,order),(digest,fill) in access.ledger.settled_evidence(wallet).items():
        require(digest in proofs,"Wallet settlement is no longer corroborated")
        if fill["side"]=="BUY":
            debits.append(execution.PostedDebit(venue_order=order,trade=trade,amount=fill["cost"]))
    return debits


def occurrences(batch):
    for member,group in batch.items():
        for signal in group if isinstance(group,list) else [group]:
            yield member,signal


def waiting(member,signal,reason):
    return orders.WaitingCopy(member=member,asset=signal.asset,action=signal.id,
                              side=signal.side,source_ms=signal.source_ms,reason=reason)


def decide(peer,observed,paused):
    """Keep distinct occurrences, but admit only one against this observed wallet."""
    subject, grant = peer.subject,peer.grant
    require(grant.monitor and peer.writer_session()==grant.monitor,"Inactive monitoring permission")
    candidates = {execution.copy_identity(subject,grant,k,s):(k,s)
        for k,s in occurrences(observed.signals) if k in grant.strategies and (s.side=="TICK" or s.complete)
        and (not paused or s.side!="BUY") and grant.activation_ms<s.source_ms<=s.received_ms}
    if not candidates:
        return []
    with connect() as db:
        keys = [prefix+i for i in candidates for prefix in ("approved:","skip:","refused:")]
        for reference, in db.execute("""SELECT reference FROM execution_events
                WHERE wallet=%s AND reference=ANY(%s)""",(subject.wallet,keys)):
            candidates.pop(reference.partition(":")[2],None)
    def priority(item):
        key,signal = item
        return signal.side=="BUY",signal.source_ms,key,signal.asset,signal.id
    holds = []
    admitted = False
    for draft,signal in sorted(candidates.values(),key=priority):
        if admitted:
            holds.append(waiting(draft,signal,"reprice"))
            continue
        try:
            # Price the next member against the resulting wallet, never reserve
            # two automatic actions from one pre-fill observation.
            admitted = bool(orders.follow(peer,draft,signal))
        except (ValueError,WorkspaceError,psycopg.Error):
            holds.append(waiting(draft,signal,"wallet"))
    return holds


def trade_reference(grant,leader,row):
    # A successor or renamed strategy must not convert a correction into a fresh trade.
    return execution.instance_stamp(grant.wallet,"leader-transaction",leader,
                                    [row["transaction"],row["asset"]])


def protections(grant,lots,quote,prior):
    """Evaluate the same policy at the new executable bid even without a leader trade."""
    if not grant.monitor or "reduce" not in grant.actions or not quote.book.bid:
        return {}
    observations = {}
    for opening,lot in lots.items():
        approval = lot.approval
        if (lot.pending or not lot.remaining or lot.asset!=quote.asset or not execution.eligible_lot(grant,opening,lot)
                or quote.book.source_ms<=lot.last_source or not strategy_policy.trigger(
                    approval["terms"].get("rules",{}),lot.cost,lot.purchased,D(quote.book.bid))):
            continue
        ref = execution.instance_stamp(grant.run,"protective-bid",opening,
                                       [quote.book.source_ms,quote.book.bid])
        if ref not in prior:
            observations.setdefault(approval["draft"],[]).append(execution.SourceClock(
                id=ref,side="TICK",leader=approval["venue"]["signal"]["leader"],asset=quote.asset,
                condition=quote.condition,outcome_index=quote.outcome_index,clock="execution",
                source_ms=quote.book.source_ms,received_ms=quote.book.received_ms))
    return observations


def in_scope(grant, draft, event):
    if getattr(grant, "future", False):
        return (event.get("leader")==draft["address"] and draft["id"] in grant.strategies
                and execution.token_id(event["asset"]) and execution.condition_key(event.get("condition"))
                and event.get("outcome_index") in (0,1) and event.get("slug"))
    return event["asset"] in grant.assets


def trades(grant,draft,inventory,prior,cutoff,rows,paused,*,held=None):
    """Compare every occurrence with the complete window before selecting increases."""
    follow_sales = draft["policy"]==strategy_policy.EXIT_ON_LATER_SALE
    grouped = {}
    for row in rows:
        if (not in_scope(grant,draft,row) or row["source_ms"]<=cutoff
                or row["received_ms"]-row["source_ms"]>execution.pricing.MAX_DELAY_MS
                or row["side"] not in ("BUY","SELL")):
            continue
        if row["side"]=="SELL" and (not follow_sales or "reduce" not in grant.actions):
            continue
        require(public_trade_key(row) and row["source_ms"]<=row["received_ms"]
                and not row.get("unsupported"),"Unknown leader trade")
        # Size/price corrections and new timestamps cannot identify another occurrence.
        ref = trade_reference(grant,draft["address"],row)
        require(ref not in grouped,"Ambiguous leader transaction")
        grouped[ref] = row
    for ref,row in sorted(grouped.items(),key=lambda pair:pair[1]["source_ms"]):
        if ref in prior or (row["side"]=="SELL" and row["asset"] not in inventory):
            continue
        if row["side"]=="BUY" and (paused or follow_sales and shadow_public.increase_superseded(row,rows)):
            continue
        if not row.get("book") or row.get("book_issue"):
            if held is not None:
                held.append(orders.WaitingCopy(member=draft["id"],asset=row["asset"],action=ref,
                        side=row["side"],source_ms=row["source_ms"],reason="price"))
            continue
        data = dict(row,id=ref,complete=True,clock="recorded",book=dict(row["book"]))
        yield execution.SourceTrade.model_validate(data)


async def signals(grant,terms,lots,prior,floors,*,paused,failed,held):
    """Use public acquisition without importing any Shadow run, decision or authority."""
    results = {}
    async with sdk.borrowed(sdk.public_client) as client:
        async def read_member(key,draft):
            inventory = {lot.asset:dict(condition=lot.approval["condition"],
                outcome_index=lot.approval["venue"]["outcome_index"],size=stamp(lot.remaining),resolved=False)
                for opening,lot in lots.items() if lot.remaining and lot.approval["draft"]==key
                and execution.eligible_lot(grant,opening,lot)}
            config = dict(leader=draft["address"],policy=draft["policy"])
            def needs_book(event):
                return (in_scope(grant,draft,event) and (not paused or event["side"]!="BUY")
                        and trade_reference(grant,config["leader"],event) not in prior)
            try:
                rows,clipped = await shadow_public.activity_rows(client,config,floors[key],inventory,needs_book=needs_book)
                require(not clipped,"Incomplete leader window")
                actions = list(trades(grant,draft,inventory,prior,floors[key],rows,paused,held=held))
                if actions:
                    results[key] = actions
            except (ValueError,sdk.PolymarketError,TimeoutError,ConnectionError):
                failed.add(key)
        keys = sorted(floors)
        for offset in range(0,len(keys),2):
            wave = [read_member(key,terms[key]) for key in keys[offset:offset+2]]
            for result in await asyncio.gather(*wave,return_exceptions=True):
                if isinstance(result,BaseException):
                    raise result
    return results


class Session:
    readback = None
    retry_after = 0
    loading = None

    def __init__(self,scope,owner,proof,provider):
        self.scope,self.owner,self.proof,self.provider = scope,owner,proof,provider
        self.limit = proof.limit
        self.connected,self.stop = Event(),Event()
        self.until = time.monotonic()+(self.limit.expires_ms-now())/1000
        self.last = time.monotonic()
        self.snapshot = self.work = None
        self.cutoff = self.last_poll = 0
        self.coverage = None
        self.last_recheck = None
        self.universe = {}
        self.selections = {}
        self.grant = self.provider._grant(owner)
        self.subject = access.Subject(lifetime=proof.installation,session=owner.session,
                                      wallet=owner.wallet,revision=owner.revision)

    def alive(self):
        return (not self.stop.is_set() and time.monotonic()<self.until and now()<self.limit.expires_ms
                and host.writer_session(host.WRITER)==self.limit.writer)

    def check(self):
        require(self.alive() and self.grant and self.provider._grant(self.owner) is self.grant,
                "Permission expired")
        with connect() as db:
            directory = access.directory(self.provider,db)
            row = next((r for r in directory.accounts if r.wallet==self.owner.wallet),None)
            if (not row or row.status!="readable" or row.paused or row.operation!=self.proof.operation
                    or row.session!=self.owner.session or self.subject.lifetime!=directory.lifetime):
                self.stop.set()
                raise execution.Withheld("Connection changed")
            self.subject = self.subject.model_copy(update={"revision":row.revision})

    def quote(self,market,start,new_signal,pending):
        limit = self.limit
        book = market["book"]
        earlier = next((q for q in self.snapshot.quotes() if q.asset==market["asset"]),None) if self.snapshot else None
        margin = 0 if pending else 12_000
        if not new_signal and earlier and start+margin<earlier.expires_ms:
            old = earlier.book.model_dump(exclude_unset=True)
            # Retain the older (stricter) review deadline only if a fresh, independently
            # sampled book proves exactly the same hash, price, depth, tick and minimum.
            if (old.get("hash") and old["source_ms"]<=book["source_ms"]<=book["received_ms"]<=start
                    and old==dict(book,received_ms=old["received_ms"],source_ms=old["source_ms"])):
                market["book"] = book = old
        at = now()
        expires = min(limit.expires_ms,book["source_ms"]+execution.pricing.MAX_DELAY_MS)
        require(start<=at<expires,"Expired quote")
        return execution.ImmediateQuote(**market,environment="provider",route=limit.route,
            generation=limit.generation,restriction=dict(subject="executor_egress",route=limit.route,
                observed_ms=start,blocked=False),status="open",cash_min="1",quantity_bound=False,
            expires_ms=expires,route_expires_ms=expires,earliest_ms=at,latest_ms=at)

    def select(self, grant, draft, signal):
        observed = now()
        require(grant.future and self.limit.future and grant.reference==self.limit.mandate
                and grant.monitor==self.limit.writer and grant.wallet==self.owner.wallet
                and signal.side=="BUY" and signal.complete and signal.leader==draft["address"]
                and grant.strategies.get(draft["id"])==execution.terms_id(draft)
                and grant.activation_ms<signal.source_ms<=signal.received_ms<=observed<grant.expires_ms
                and observed-signal.source_ms<=execution.pricing.MAX_DELAY_MS
                and execution.token_id(signal.asset) and execution.condition_key(signal.condition)
                and len(self.selections)<access.SCOPE_LIMIT, "Outside the reviewed leader policy")
        issue = strategy_policy.entry_issue(draft.get("rules") or {"age_seconds":30},
                                            signal.model_dump(exclude_unset=True),observed,observed)
        require(not issue, issue)
        selection = orders.Instrument(slug=signal.slug, outcome=signal.outcome_index, asset=signal.asset)
        require(signal.asset not in self.selections, "Already selected")
        self.selections[signal.asset] = selection, signal.condition

    async def sample(self, *, new_signal=False, pending=False):
        self.check()
        limit = self.limit
        future = getattr(limit, "future", False)
        selections = tuple(item for item,_ in self.selections.values()) if future else (self.scope,*self.scope.additional)
        try:
            async with sdk.borrowed(sdk.public_client) as client:
                markets = await public_books.immediate_scope(client,selections,partial=bool(future or self.universe))
            self.record_markets(markets,future)
        finally:
            # Only verified identities consume a slot beyond this sample. Retain
            # every proven market even if its book or a shared read disappears.
            if future:
                self.selections = {k:v for k,v in self.selections.items() if k in self.universe}
        return await self.wallet(markets,future,new_signal,pending)

    def record_markets(self,markets,future):
        limit = self.limit
        # Retain identities, never executable prices. Even a leg without a quote
        # must remain in the shared inventory, settlement and approval check.
        identities = {m["asset"]:{k:m[k] for k in ("asset","condition","outcome_index","neg_risk")}
                      for m in markets}
        if future:
            for asset, identity in identities.items():
                selection, condition = self.selections[asset]
                require(condition==identity["condition"] and selection.outcome==identity["outcome_index"],
                        "Different leader outcome")
                self.universe.setdefault(asset,identity)
        if not self.universe and not future:
            require(list(identities)==limit.assets(),"Instrument scope changed")
            self.universe = identities
        require(len(identities)==len(markets) and all(self.universe.get(k)==v for k,v in identities.items()),
                "Instrument identity changed")

    async def wallet(self,markets,future,new_signal,pending):
        limit = self.limit
        data,positions,trades = await access.execution_balance(self.grant,self.owner,self.check,list(self.universe.values()),
            reductions=bool(limit.reductions),**({"awaiting_first":True} if future and not self.universe else {}))
        start = now()
        restriction = await public_http.restriction(None)
        require(not restriction["blocked"],"Restricted execution route")
        self.check()
        earlier = self.snapshot
        quotes = [self.quote(market,start,new_signal,pending) for market in markets
                  if "book" in market and start<market["book"]["source_ms"]+execution.pricing.MAX_DELAY_MS]
        funds = data["source"]
        state = host.Observation(mandate=limit.mandate,route=limit.route,wallet=self.owner.wallet,
            operation=self.owner.operation,revision=1,observed=data["observed"],complete=bool(data.get("_covered")),
            sell_approved=data["sell_approved"],sale_unknown=data.get("sale_unknown",[]),
            permitted=True,closed_only=False,allowances=data["allowances"],cash=funds.cash,reserved=funds.reserved,
            usable=stamp(D(funds.cash)-D(funds.reserved)),orders=data["orders"],signals={},
            quote=quotes[0] if quotes else None,additional=quotes[1:],
            holdings=[access.Holding(asset=p.asset,shares=p.shares) for p in positions],
            debited=posted(self.owner.wallet,trades))
        if earlier:
            omit = {"observed","revision","signals","quote","additional","admissions"}
            state.revision = earlier.revision + (earlier.model_dump(exclude=omit)!=state.model_dump(exclude=omit))
        return state

    def serve(self,server):
        """One short, read-only snapshot per request. No RPC writes, secrets or provider I/O."""
        server.settimeout(.25)
        while not self.stop.is_set():
            try:
                channel,_ = server.accept()
                with channel:
                    channel.settimeout(.2)
                    with channel.makefile("rb") as stream:
                        request = stream.readline(16)
                    state = self.snapshot
                    if not self.connected.is_set() or time.monotonic()-self.last>3 or not self.alive():
                        continue
                    if request==b"monitor\n" and self.coverage:
                        response = host.Scan(wallet=self.owner.wallet,operation=self.owner.operation,
                            writer=self.limit.writer,mandate=self.limit.mandate,route=self.limit.route,
                            coverage=self.coverage)
                    elif state and access.fresh(state.observed):
                        response = self.proof if request==b"permission\n" else state if request==b"wallet\n" else None
                    else:
                        continue
                    if response:
                        channel.sendall(response.model_dump_json(exclude_unset=True).encode()+b"\n")
            except OSError:
                continue

    def pulse(self):
        self.last = time.monotonic()

    def process(self,send,resolve):
        if loading := self.loading:
            quote, request = loading
            if not request.done() and self.alive():
                try:
                    ready = resolve(quote,request)
                except (ValueError,RuntimeError,ArithmeticError):
                    if request.set_running_or_notify_cancel():
                        request.set_exception(execution.Withheld("Unable to verify native instrument"))
                else:
                    if ready and request.set_running_or_notify_cancel():
                        request.set_result(True)
            return
        work,self.work = self.work,None
        if work and self.alive() and self.snapshot is work[2]:
            peer,identity,_ = work
            try:
                orders.deliver(peer,identity,send)
            except (ValueError,WorkspaceError,psycopg.Error):
                pass

    def admit(self, grant, draft, signal, state):
        """Resolve on the existing native actor before an observation can reserve cash."""
        require(grant.future and self.limit.future and grant.monitor==self.limit.writer
                and grant.reference==self.limit.mandate and grant.route==self.limit.route
                and grant.wallet==self.owner.wallet and grant.session==self.owner.session
                and self.connected.is_set() and self.alive(), "Writer or scope changed")
        quote = next((q for q in state.quotes() if q.asset==signal.asset),None)
        require(quote and quote.route==grant.route and quote.generation==grant.generation
                and state.complete and state.permitted and not state.closed_only and not quote.restriction.blocked
                and quote.earliest_ms>=signal.received_ms and now()<quote.expires_ms,"Market unavailable")
        proof = grant.admission(draft,signal.model_dump(),quote.model_dump())
        request = Future()
        self.loading = quote,request
        try:
            request.result(timeout=4)
        finally:
            request.cancel()
            self.loading = None
        require(self.alive() and now()<min(grant.expires_ms,quote.expires_ms),"Stale instrument")
        # Snapshot transport excludes unset defaults. Publish only verified observations.
        state.admissions = [*state.admissions,proof]

    def reconcile(self,peer,identity):
        orders.reconcile(peer,self.subject,peer.grant.reference,identity,provider=self.provider,active=self.alive)

    def read_pending(self,peer,identity):
        """One readback at a time. No signer or order writer is passed to the reader."""
        outcome = self.readback = Future()
        def read():
            try:
                self.reconcile(peer,identity)
            except Exception as error:
                outcome.set_exception(error)
            else:
                outcome.set_result(None)
        Thread(target=read,daemon=True).start()

    def refresh(self):
        self.check()
        if self.readback and self.readback.done():
            completed,self.readback = self.readback,None
            self.retry_after = time.monotonic()+2
            completed.result()
        with connect() as db:
            if not host.Host().bound(db,self.owner):
                return False
            paused,stopped = db.execute("SELECT paused,stopped FROM execution_accounts WHERE wallet=%s",
                                        (self.owner.wallet,)).fetchone()
            # Recover across grants, rotating past unavailable orders. Reservations
            # belong only to this writer and keep their original UUID ordering.
            pending = db.execute("""
                SELECT id::text,status,CASE WHEN status='reserved' THEN approved END
                FROM execution_intents
                WHERE wallet=%s AND status IN ('reserved','uncertain','partial','settling','disputed')
                  AND (status<>'reserved' OR (approved->>'writer'=%s AND approved->>'mandate'=%s))
                ORDER BY status='reserved', CASE WHEN status<>'reserved' THEN id<=%s::uuid END, id
                LIMIT 1""",(self.owner.wallet,self.limit.writer,self.limit.mandate,self.last_recheck)).fetchone()
        peer = host.Host().receiver(self.subject)
        if self.readback or pending and pending[1]!="reserved":
            self.snapshot = self.work = None
            scanning = (not stopped and peer.grant.reference==self.limit.mandate
                        and getattr(peer.grant,"monitor",None) and (not paused or "reduce" in peer.grant.actions))
            if not self.readback and time.monotonic()>=self.retry_after:
                self.last_recheck = pending[0]
                if scanning:
                    self.read_pending(peer,self.last_recheck)
                else:
                    self.reconcile(peer,self.last_recheck)
                    self.stop.wait(2)
            if scanning and now()-self.last_poll>=5000:
                self.observe(peer,paused,settling=True)
            return True
        # A newly prepared session can finish readback for the same owner.
        # Never dispatch or monitor an old grant with the replacement writer.
        if peer.grant.reference!=self.limit.mandate:
            return False
        if stopped:
            self.stop.set()
            return True
        if pending:
            key,_,approval = pending
            if orders.expire_unsent(peer,self.subject,key,approval):
                return True
            state = sdk.protected_read(self.sample(pending=True))
            if approval["origin"]=="copy":
                signal = approval["venue"]["signal"]
                action = (execution.SourceClock if signal["side"]=="TICK" else execution.SourceTrade).model_validate(signal)
                if peer.grant.future:
                    self.admit(peer.grant,approval["draft"],action,state)
                state.signals[approval["draft"]] = action
            self.snapshot = state
            self.work = peer,key,state
            return True
        if peer.grant.strategies and (not paused or "reduce" in peer.grant.actions):
            if now()-self.last_poll>=5000:
                self.observe(peer,paused)
            return True
        return False

    def scan(self,grant,terms,lots,prior,paused):
        """Advance only complete member windows. A proven gap stays closed for this grant."""
        start = self.last_poll = now()
        if not self.coverage:
            self.cutoff = grant.activation_ms
            self.windows = dict.fromkeys(terms,self.cutoff)
            self.coverage = orders.Monitoring(status="pending",since_ms=self.cutoff,
                through_ms=None,last_signal_ms=None,attempted_ms=None)
        require(terms.keys()==self.windows.keys(),"Monitoring membership changed")
        delay = execution.pricing.MAX_DELAY_MS
        issues = {key:"gap" for key,cutoff in self.windows.items()
                  if self.coverage.held_members.get(key)=="gap" or not 0<=start-cutoff<=delay}
        floors = {k:max(grant.activation_ms,v-delay) for k,v in self.windows.items() if k not in issues}
        if not floors:
            self.coverage = self.coverage.model_copy(update={"status":"gap","attempted_ms":max(start,self.cutoff),
                                                              "held_members":issues,"waiting":[]})
            raise execution.Withheld("Leader coverage interrupted. New review required")
        failed,held = set(),[]
        try:
            batch = sdk.protected_read(signals(grant,terms,lots,prior,floors,paused=paused,failed=failed,held=held))
            require(batch.keys()<=floors.keys(),"Unexpected leader")
        except Exception:
            issues.update({k:"gap" if now()-self.windows[k]>delay else "interrupted" for k in floors})
            self.coverage = self.coverage.model_copy(update={"status":"gap" if "gap" in issues.values() else "interrupted",
                                                              "attempted_ms":start,"held_members":issues,"waiting":[]})
            raise
        finish = now()
        for key in floors:
            if finish<start or finish-self.windows[key]>delay:
                issues[key] = "gap"
            elif key in failed:
                issues[key] = "interrupted"
            else:
                self.windows[key] = start
        for key in issues:
            batch.pop(key,None)
        latest = max([self.coverage.last_signal_ms or 0]+[s.source_ms for _,s in occurrences(batch)])
        self.cutoff = min(self.windows.values())
        status = "gap" if "gap" in issues.values() else "interrupted" if issues else "current"
        self.coverage = orders.Monitoring(status=status,since_ms=grant.activation_ms,
            through_ms=self.cutoff if self.cutoff>grant.activation_ms or not issues else None,
            attempted_ms=start,last_signal_ms=latest or None,held_members=issues,waiting=held)
        return batch

    def observe(self,peer,paused,*,settling=False):
        grant = peer.grant
        with connect() as db:
            entries,fills = execution.usage(db,self.owner.wallet)
            terms,_ = execution.immediate_terms(db,grant)
            prior = {r[0] for r in db.execute("""SELECT evidence#>>'{skip,action}' FROM execution_events
                WHERE wallet=%s AND evidence->>'kind'='copy_skip' AND evidence->>'mandate'=%s""",
                (self.owner.wallet,grant.reference))}
        prior.update(a["source_action"] for *_,a in entries)
        lots = execution.copy_lots(entries,fills)
        if getattr(grant,"future",False) and grant.lots:
            for opening,lot in lots.items():
                if not lot.remaining or opening not in grant.lots or lot.asset in self.selections:
                    continue
                require(execution.eligible_lot(grant,opening,lot) and len(self.selections)<access.SCOPE_LIMIT,
                        "Check transferred market authority")
                venue = lot.approval["venue"]
                identity = {k:venue[k] for k in ("asset","condition","outcome_index","neg_risk")}
                self.selections[lot.asset] = (orders.Instrument(asset=lot.asset,slug=venue["signal"]["slug"],
                    outcome=identity["outcome_index"]),identity["condition"])
                self.universe[lot.asset] = identity
        paused = paused or "increase" not in grant.actions
        batch = self.scan(grant,terms,lots,prior,paused)
        def hold(reason):
            return self.coverage.waiting+[waiting(k,s,reason) for k,s in occurrences(batch)]
        if settling:
            self.coverage.waiting = hold("settlement")
            return
        self.coverage.waiting = hold("wallet")
        future = getattr(grant, "future", False)
        if future:
            # Give a fresh occurrence a chance before retrying unavailable candidates.
            for member,signal in sorted(occurrences(batch),key=lambda item:-item[1].source_ms):
                if signal.side=="BUY" and signal.asset not in self.selections:
                    try:
                        self.select(grant,terms[member],signal)
                    except ValueError:
                        self.coverage.waiting.append(waiting(member,signal,"market"))
        protected = any(lot.remaining and execution.eligible_lot(grant,opening,lot) and
                        {"stop_loss","take_profit"}.intersection(lot.approval["terms"].get("rules",{}))
                        for opening,lot in lots.items())
        if (batch or protected or not self.snapshot or not access.fresh(self.snapshot.observed)
                or not self.snapshot.quote or any(now()+5000>=q.expires_ms for q in self.snapshot.quotes())):
            # The book must be observed after the leader action. Carrying a previous
            # manual preview's timestamp here could invalidate a new opportunity.
            state = sdk.protected_read(self.sample(new_signal=True))
        else:
            state = self.snapshot.model_copy(update={"signals":{},"admissions":[]})
        holds = [w for w in self.coverage.waiting if w.reason in ("price","market")]
        quoted = {q.asset for q in state.quotes()}
        self.coverage.sale_unknown = state.sale_unknown
        self.coverage.missing_assets = sorted(set(self.selections if future else grant.assets)-quoted)
        def include(member,signal):
            if signal.asset in state.sale_unknown:
                holds.append(waiting(member,signal,"sale"))
                return
            if signal.asset not in quoted:
                holds.append(waiting(member,signal,"market" if future and signal.asset not in self.universe else "price"))
                return
            if future:
                try:
                    self.admit(grant,member,signal,state)
                except (ValueError,TimeoutError):
                    holds.append(waiting(member,signal,"market"))
                    return
            state.signals.setdefault(member,[]).append(signal)
        for member,signal in occurrences(batch):
            if not any(w.action==signal.id and w.member==member for w in holds):
                include(member,signal)
        if protected:
            for quote in state.quotes():
                for member,tick in occurrences(protections(grant,lots,quote,prior)):
                    if member not in self.coverage.held_members:
                        include(member,tick)
        self.snapshot = state
        if state.signals and grant.monitor:
            holds.extend(decide(peer,state,paused))
        self.coverage.waiting = holds

    @sdk.worker_connections()
    def watch(self):
        while self.alive():
            try:
                if not self.refresh() and (not self.snapshot or
                        now()-int(datetime.fromisoformat(self.snapshot.observed).timestamp()*1000)>10_000):
                    self.snapshot = sdk.protected_read(self.sample())
            except (sdk.AccountRefused,sdk.RequestRejectedError) as error:
                self.snapshot = None
                if isinstance(error,sdk.AccountRefused) or error.status in (401,403):
                    break
                self.stop.wait(2)
            except (ValueError,WorkspaceError,psycopg.Error,sdk.PolymarketError,TimeoutError,ConnectionError):
                self.snapshot = None
                self.stop.wait(2)
            self.stop.wait(.5)

    def run(self,server,console,node,instruments):
        from polysia.shadow_match import SessionOrders
        node.add_strategy(SessionOrders(SimpleNamespace(id=next(iter(instruments.values()),None),allowed=instruments),[],self))
        handle = node.handle()
        def fence():
            # A blocked read must not delay the native drain after revocation.
            while self.alive():
                self.stop.wait(.1)
            self.stop.set()
            handle.stop()

        def initialize():
            try:
                require(self.connected.wait(10),"Connection unavailable")
                Thread(target=self.serve,args=(server,),daemon=True).start()
                console.sendall(b"prepared")
                console.close()
                self.watch()
            finally:
                self.stop.set()
        Thread(target=fence,daemon=True).start()
        Thread(target=initialize,daemon=True).start()
        try:
            node.run()
        finally:
            self.stop.set()


@contextmanager
def signing_slot():
    """Serialize publication and consumption, including replacement after expiry."""
    import fcntl
    directory = os.open(host.WRITER,os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(directory,fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield host.WRITER/"connect.pending"
    finally:
        os.close(directory)


def stage_signing(request):
    """The protected worker operation stages one expiring challenge, never a secret."""
    request.scope.check()
    require(now()<request.expires_ms<=now()+90_000 and request.writer==host.writer_session(host.WRITER),
            "Invalid signing request")
    with signing_slot() as path:
        if path.exists():
            earlier = host.SigningRequest.model_validate_json(path.read_bytes())
            require(earlier.expires_ms<=now() or earlier.writer!=request.writer,"Finish the pending connection")
        with NamedTemporaryFile(dir=host.WRITER,delete=False) as pending:
            try:
                pending.write(request.model_dump_json().encode())
                pending.flush()
                os.replace(pending.name,path)
            finally:
                if os.path.exists(pending.name):
                    os.unlink(pending.name)


def take_signing(console, writer, message):
    """Consume before requesting a key. An obsolete challenge cannot consume a replacement."""
    require(console.family==socket.AF_UNIX, "Untrusted signing peer")
    peer = console.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,struct.calcsize("3i"))
    pid, uid, _ = struct.unpack("3i",peer)
    require(pid>0 and uid==os.geteuid(),"Untrusted signing peer")
    request = host.SigningRequest.model_validate_json(message)
    with signing_slot() as path, path.open("rb") as pending:
        require(request==host.SigningRequest.model_validate_json(pending.read(8193))
                and request.writer==writer and now()<request.expires_ms<=now()+90_000,
                "Signing request changed or expired")
        with connect() as db:
            require(database_instance(db)==request.lifetime and request.release==installed_release()["source_revision"]
                    and writer==host.writer_session(host.WRITER) and request.expires_ms>now()
                    and (not request.replace or request.replace.lifetime==request.lifetime
                         and request.replace.wallet==request.scope.wallet and request.signer)
                    and os.path.samestat(path.stat(),os.fstat(pending.fileno())),
                    "Owner or installation changed")
        request.scope.check()
        path.unlink()
    return request


def grant_connection(server,console,request,grant,balance,current):
    """The first exchange on this session socket is private to the initiating panel."""
    server.settimeout(max(.001,(request.expires_ms-now())/1000))
    console.sendall(b"review\n")
    channel,_ = server.accept()
    try:
        # The app is in another PID namespace and has a read-only mount of this socket.
        _, uid, _ = struct.unpack("3i",channel.getsockopt(socket.SOL_SOCKET,socket.SO_PEERCRED,12))
        require(uid==os.geteuid(),"Different workspace peer")
        channel.settimeout(8)
        with channel.makefile("rb") as stream:
            require(stream.readline(128)==f"read {request.request} {request.panel}\n".encode(),
                    "Different panel")
            current()
            keys = grant.credentials
            channel.sendall(json.dumps(dict(address=grant.address,wallet=grant.wallet,balance=balance.balance,
                credentials=dict(apiKey=keys.key,secret=keys.secret,passphrase=keys.passphrase))).encode()+b"\n")
            require(stream.readline(16)==b"connected\n","Read access not confirmed")
        current()
        return channel
    except BaseException:
        channel.close()
        raise


def serve(console,writer,factory):
    import fcntl
    console.settimeout(45)
    with console.makefile("rb") as stream:
        message = stream.readline(8193)
        require(len(message)<=8192 and message.startswith(b"connect ") and message.endswith(b"\n"),
                "Invalid signing request")
        request = take_signing(console,writer,message[8:])
        console.settimeout(max(.001,min(45,(request.expires_ms-now())/1000)))
        console.sendall(b"ready\n")
        raw = stream.readline(69)
        require(len(raw)<=68 and raw.endswith(b"\n"),"Invalid signing input")
        secret = raw.rstrip(b"\r\n").decode("ascii")
        del raw

    def current():
        require(host.writer_session(host.WRITER)==writer and now()<request.expires_ms,
                "Expired request or detached writer")
    current()
    grant,balance = sdk.protected_read(sdk.existing_owner(secret,current))
    require((not request.signer or grant.address.lower()==request.signer)
            and (not request.scope.wallet or grant.wallet==request.scope.wallet), "Wrong signer or wallet")
    scope = request.scope.model_copy(update={"wallet":grant.wallet})
    path = host.WRITER/request.session
    require(execution.canonical_id(request.session),"Unknown session")
    with (host.WRITER/("scope-"+grant.wallet)).open("a") as fence, socket.socket(socket.AF_UNIX) as server:
        server.bind(str(path))
        server.listen(4)
        provider = access.Provider()
        try:
            with grant_connection(server,console,request,grant,balance,current) as panel:
                # The read grant commit fenced the previous session under the admission lock.
                # Wait for the retiring native node to drain before creating another writer.
                until = time.monotonic()+8
                while True:
                    current()
                    try:
                        fcntl.flock(fence,fcntl.LOCK_EX | fcntl.LOCK_NB)
                        break
                    except BlockingIOError:
                        require(request.replace and time.monotonic()<until,"Previous writer still active")
                        time.sleep(.1)
                owner,proof = prepared(scope,writer)
                require((owner.signer,owner.wallet,owner.session,owner.operation,proof.installation,proof.release)==
                        (grant.address.lower(),grant.wallet,request.session,request.operation,request.lifetime,request.release),
                        "Different owner connection")
                provider.remember(owner.session,datetime.fromisoformat(owner.expires),grant)
                session = Session(scope,owner,proof,provider)
                session.snapshot = sdk.protected_read(session.sample())
                quoted = {q.asset:q for q in session.snapshot.quotes()}
                pending = {item.asset for item in getattr(scope,"additional",[]) if item.when_open}
                require(set(quoted)|pending==set(session.limit.assets())==set(session.universe),
                        "Initial quote coverage incomplete")
                instruments = [quoted.get(asset) or SimpleNamespace(**session.universe[asset],protocol="v2")
                               for asset in session.limit.assets()]
                current()
                node,instrument = factory(grant,secret,instruments,future=isinstance(scope,host.FutureScope))
                del secret
                session.run(server,panel,node,instrument)
        finally:
            provider.close()
            path.unlink(missing_ok=True)
