"""One expiring signer, one wallet, one native session under the existing supervisor."""
from datetime import datetime
import socket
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
    limit = orders.SessionLimit(mandate=str(uuid4()),run=str(uuid4()),route=str(uuid4()),
        **({"live":True} if host.live_profile() else {}),
        generation=prior[0]+1 if prior else 1,asset=scope.asset,manual=scope.manual,
        market=orders.MarketSelection(slug=scope.slug,outcome=scope.outcome),
        **({"additional":scope.additional} if scope.additional else {}),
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


def decide(peer,observed,paused):
    """Redeliver only to the original immutable decision. One active lead per member and poll."""
    subject, grant = peer.subject,peer.grant
    require(grant.monitor and peer.writer_session()==grant.monitor,"Inactive monitoring permission")
    candidates = {execution.copy_identity(subject,grant,k,s):(k,s)
        for k,s in observed.signals.items() if k in grant.strategies and (s.side=="TICK" or s.complete)
        and (not paused or s.side!="BUY") and grant.activation_ms<s.source_ms<=s.received_ms}
    if not candidates:
        return
    with connect() as db:
        keys = [prefix+i for i in candidates for prefix in ("approved:","skip:","refused:")]
        for reference, in db.execute("""SELECT reference FROM execution_events
                WHERE wallet=%s AND reference=ANY(%s)""",(subject.wallet,keys)):
            candidates.pop(reference.partition(":")[2],None)
    for draft,signal in sorted(candidates.values(),key=lambda item:(item[1].source_ms,item[0])):
        try:
            # Price the next member against the resulting wallet, never reserve
            # two automatic actions from one pre-fill observation.
            if orders.follow(peer,draft,signal):
                return
        except (ValueError,WorkspaceError,psycopg.Error):
            continue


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
        if (lot.pending or not lot.remaining or lot.asset!=quote.asset or approval["mandate"]!=grant.reference
                or quote.book.source_ms<=lot.last_source or not strategy_policy.trigger(
                    approval["terms"].get("rules",{}),lot.cost,lot.purchased,D(quote.book.bid))):
            continue
        ref = execution.instance_stamp(grant.run,"protective-bid",opening,
                                       [quote.book.source_ms,quote.book.bid])
        if ref not in prior:
            observations[approval["draft"]] = execution.SourceClock(
                id=ref,side="TICK",leader=approval["venue"]["signal"]["leader"],asset=quote.asset,
                condition=quote.condition,outcome_index=quote.outcome_index,clock="execution",
                source_ms=quote.book.source_ms,received_ms=quote.book.received_ms)
    return observations


def next_trade(grant,draft,inventory,prior,cutoff,rows,paused):
    """Choose from the complete window, including sales already handled in a prior poll."""
    follow_sales = draft["policy"]==strategy_policy.EXIT_ON_LATER_SALE
    grouped = {}
    for row in rows:
        if (row["asset"] not in grant.assets or row["source_ms"]<=cutoff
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
        require(row.get("book") and not row.get("book_issue"),"Missing signal liquidity")
        data = dict(row,id=ref,complete=True,clock="recorded",book=dict(row["book"]))
        return execution.SourceTrade.model_validate(data)


async def signals(grant,terms,lots,prior,cutoff,*,paused):
    """Use public acquisition without importing any Shadow run, decision or authority."""
    results = {}
    async with sdk.borrowed(sdk.public_client) as client:
        for key,draft in terms.items():
            inventory = {lot.asset:dict(condition=lot.approval["condition"],
                outcome_index=lot.approval["venue"]["outcome_index"],size=stamp(lot.remaining),resolved=False)
                for lot in lots.values() if lot.remaining and lot.approval["draft"]==key
                and lot.approval["mandate"]==grant.reference}
            config = dict(leader=draft["address"],policy=draft["policy"])
            def needs_book(event):
                return (event["asset"] in grant.assets and (not paused or event["side"]!="BUY")
                        and trade_reference(grant,config["leader"],event) not in prior)
            rows,clipped = await shadow_public.activity_rows(client,config,cutoff,inventory,needs_book=needs_book)
            require(not clipped,"Incomplete leader window")
            if trade := next_trade(grant,draft,inventory,prior,cutoff,rows,paused):
                results[key] = trade
    return results


class Session:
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
        self.continuity = {}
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

    async def sample(self, *, new_signal=False, pending=False):
        self.check()
        limit = self.limit
        async with sdk.borrowed(sdk.public_client) as client:
            markets = await public_books.immediate_scope(client,(self.scope,*self.scope.additional))
        require([m["asset"] for m in markets]==limit.assets(),"Instrument scope changed")
        data,positions,trades = await access.execution_balance(self.grant,self.owner,self.check,markets,
                                                              reductions=bool(limit.reductions))
        start = now()
        restriction = await public_http.restriction(None)
        require(not restriction["blocked"],"Restricted execution route")
        self.check()
        earlier = self.snapshot
        quotes = [self.quote(market,start,new_signal,pending) for market in markets]
        funds = data["source"]
        state = host.Observation(mandate=limit.mandate,route=limit.route,wallet=self.owner.wallet,
            operation=self.owner.operation,revision=1,observed=data["observed"],complete=bool(data.get("_covered")),
            sell_approved=data["sell_approved"],
            permitted=True,closed_only=False,allowances=data["allowances"],cash=funds.cash,reserved=funds.reserved,
            usable=stamp(D(funds.cash)-D(funds.reserved)),orders=data["orders"],signals={},
            quote=quotes[0],additional=quotes[1:],
            holdings=[access.Holding(asset=p.asset,shares=p.shares) for p in positions],
            debited=posted(self.owner.wallet,trades))
        if earlier:
            omit = {"observed","revision","signals","quote","additional"}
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

    def process(self,send):
        work,self.work = self.work,None
        if work and self.alive() and self.snapshot is work[2]:
            peer,identity,_ = work
            try:
                orders.deliver(peer,identity,send)
            except (ValueError,WorkspaceError,psycopg.Error):
                pass

    def reconcile(self,peer,identity):
        orders.reconcile(peer,self.subject,peer.grant.reference,identity,provider=self.provider,active=self.alive)

    def refresh(self):
        self.check()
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
        if pending and pending[1]!="reserved":
            self.last_recheck = pending[0]
            self.snapshot = None
            self.reconcile(peer,self.last_recheck)
            self.stop.wait(2)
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
                state.signals[approval["draft"]] = (execution.SourceClock if signal["side"]=="TICK"
                                                     else execution.SourceTrade).model_validate(signal)
            self.snapshot = state
            self.work = peer,key,state
            return True
        if peer.grant.strategies and (not paused or "reduce" in peer.grant.actions):
            if self.coverage and self.coverage.status=="gap":
                return False
            if now()-self.last_poll>=5000:
                self.observe(peer,paused)
            return True
        return False

    def scan(self,grant,terms,lots,prior,paused):
        """Publish only complete, continuous all-leader observations for this writer."""
        start = self.last_poll = now()
        if not self.coverage:
            self.cutoff = grant.activation_ms
            self.coverage = orders.Monitoring(status="pending",since_ms=self.cutoff,
                through_ms=None,last_signal_ms=None,attempted_ms=None)
        if (self.coverage.status=="gap" or
                shadow_public.continuity(self.continuity,self.cutoff,start,None)=="gap"):
            self.coverage = self.coverage.model_copy(update={"status":"gap","attempted_ms":max(start,self.cutoff)})
            raise execution.Withheld("Leader coverage interrupted. New review required")
        floor = max(grant.activation_ms,self.cutoff-execution.pricing.MAX_DELAY_MS)
        try:
            batch = sdk.protected_read(signals(grant,terms,lots,prior,floor,paused=paused))
            require(start<=now()<=self.cutoff+execution.pricing.MAX_DELAY_MS,"Leader coverage expired")
        except Exception:
            status = "gap" if now()-self.cutoff>execution.pricing.MAX_DELAY_MS else "interrupted"
            self.coverage = self.coverage.model_copy(update={"status":status,"attempted_ms":start})
            raise
        latest = max([self.coverage.last_signal_ms or 0]+[s.source_ms for s in batch.values()])
        self.cutoff = start
        self.coverage = orders.Monitoring(status="current",since_ms=grant.activation_ms,
            through_ms=start,attempted_ms=start,last_signal_ms=latest or None)
        return batch

    def observe(self,peer,paused):
        grant = peer.grant
        with connect() as db:
            entries,fills = execution.usage(db,self.owner.wallet)
            terms,_ = execution.immediate_terms(db,grant)
            prior = {r[0] for r in db.execute("""SELECT evidence#>>'{skip,action}' FROM execution_events
                WHERE wallet=%s AND evidence->>'kind'='copy_skip' AND evidence->>'mandate'=%s""",
                (self.owner.wallet,grant.reference))}
        prior.update(a["source_action"] for *_,a in entries)
        lots = execution.copy_lots(entries,fills)
        batch = self.scan(grant,terms,lots,prior,paused)
        protected = any(lot.remaining and lot.approval["mandate"]==grant.reference and
                        {"stop_loss","take_profit"}.intersection(lot.approval["terms"].get("rules",{}))
                        for lot in lots.values())
        if (batch or protected or not self.snapshot or not access.fresh(self.snapshot.observed)
                or not self.snapshot.quote or any(now()+5000>=q.expires_ms for q in self.snapshot.quotes())):
            # The book must be observed after the leader action. Carrying a previous
            # manual preview's timestamp here could invalidate a new opportunity.
            state = sdk.protected_read(self.sample(new_signal=True))
        else:
            state = self.snapshot.model_copy(update={"signals":{}})
        state.signals.update(batch)
        if protected:
            for quote in state.quotes():
                state.signals.update(protections(grant,lots,quote,prior))
        self.snapshot = state
        if state.signals and grant.monitor:
            decide(peer,state,paused)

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
        node.add_strategy(SessionOrders(SimpleNamespace(id=next(iter(instruments.values())),allowed=instruments),[],self))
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


def serve(console,writer,factory):
    import fcntl
    console.settimeout(45)
    with console.makefile("rb") as stream:
        scope = host.Scope.model_validate_json(stream.readline(4096))
        secret = stream.readline(69).strip().decode("ascii")
    owner,proof = prepared(scope,writer)
    path = host.WRITER/owner.session
    require(execution.canonical_id(owner.session),"Unknown session")
    with (host.WRITER/("scope-"+owner.session)).open("a") as fence, socket.socket(socket.AF_UNIX) as server:
        fcntl.flock(fence,fcntl.LOCK_EX | fcntl.LOCK_NB)
        path.unlink(missing_ok=True)
        server.bind(str(path))
        server.listen(4)
        provider = access.Provider()
        try:
            grant,_ = sdk.protected_read(sdk.existing_owner(secret,lambda:require(
                host.writer_session(host.WRITER)==writer,"Detached writer")))
            require(grant.address.lower()==owner.signer and grant.wallet==owner.wallet, "Wrong signer or wallet")
            provider.remember(owner.session,datetime.fromisoformat(owner.expires),grant)
            session = Session(scope,owner,proof,provider)
            session.snapshot = sdk.protected_read(session.sample())
            node,instrument = factory(grant,secret,session.snapshot.quotes())
            del secret
            session.run(server,console,node,instrument)
        finally:
            provider.close()
            path.unlink(missing_ok=True)
