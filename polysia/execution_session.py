"""One expiring signer, one wallet, one native session under the existing supervisor."""
from datetime import datetime
import socket
import time
from threading import Event, Thread
from types import SimpleNamespace
from uuid import UUID, uuid4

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
        require(owner.status=="readable" and not owner.paused and not owner.delegation
                and (not prior or not prior[2] and prior[3]["session"]==owner.session
                     and (prior[1] or prior[3]["expires_ms"]<=now())), "Separate current owner review required")
    expiry = min(now()+60_000*scope.minutes,int(datetime.fromisoformat(owner.expires).timestamp()*1000))
    require(expiry>now(),"Expired connection")
    limit = orders.SessionLimit(mandate=str(uuid4()),run=str(uuid4()),route=str(uuid4()),
        generation=prior[0]+1 if prior else 1,asset=scope.asset,manual=scope.manual,
        market=orders.MarketSelection(slug=scope.slug,outcome=scope.outcome),
        **({"automatic":True} if scope.automatic else {}),**({"reductions":True} if scope.reductions else {}),
        writer=writer,host_intervention=True,entries=scope.entries,expires_ms=expiry,per_order=scope.per_order)
    return owner,host.Permission(installation=lifetime,release=installed_release()["source_revision"],
        operation=owner.operation,signer=owner.signer,wallet=owner.wallet,session=owner.session,
        maximum=scope.maximum,fees=scope.fees,limit=limit)


def posted(wallet,legs):
    # A local settlement counts as already reflected only with a fresh identical transaction.
    confirmed = {(leg.order,leg.trade):leg for leg in legs}
    with connect() as db:
        history = execution.postings(db,wallet)
        transactions = {key:mapping for key,mapping in db.execute("""SELECT intent::text,evidence->'transactions'
            FROM execution_events WHERE wallet=%s AND evidence ? 'transactions' ORDER BY seq""",(wallet,))}
    debits = []
    for identity,rows in history.items():
        for trade,fill in rows.items():
            if fill["kind"]!="settled":
                continue
            leg = confirmed.get((fill["venue_order"],trade))
            require(leg and leg.role=="TAKER" and leg.side==fill["side"]
                    and D(leg.shares)==D(fill["quantity"]) and D(leg.price)==D(fill["price"])
                    and leg.transaction and leg.transaction==transactions.get(identity,{}).get(trade),
                    "Wallet settlement is no longer corroborated")
            if fill["side"]=="BUY":
                debits.append(execution.PostedDebit(venue_order=leg.order,trade=trade,amount=fill["cost"]))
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


async def signals(grant,terms,lots,prior,cutoff):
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
                return (event["asset"] in grant.assets
                        and trade_reference(grant,config["leader"],event) not in prior)
            rows,clipped = await shadow_public.activity_rows(client,config,cutoff,inventory,needs_book=needs_book)
            require(not clipped,"Incomplete leader window")
            grouped = {}
            for row in rows:
                if (row["asset"] not in grant.assets or row["source_ms"]<=cutoff
                        or row["received_ms"]-row["source_ms"]>execution.pricing.MAX_DELAY_MS
                        or row["side"] not in ("BUY","SELL")
                        or row["side"]=="SELL" and (draft["policy"]!=strategy_policy.EXIT_ON_LATER_SALE
                                                     or "reduce" not in grant.actions)):
                    continue
                require(public_trade_key(row) and row["source_ms"]<=row["received_ms"]
                        and not row.get("unsupported"),"Unknown leader trade")
                # Size/price corrections and new timestamps cannot identify another occurrence.
                ref = trade_reference(grant,draft["address"],row)
                require(ref not in grouped,"Ambiguous leader transaction")
                grouped[ref] = row
            for ref,row in sorted(grouped.items(),key=lambda pair:pair[1]["source_ms"]):
                if ref in prior or (row["side"]=="SELL" and not inventory):
                    continue
                require(row.get("book") and not row.get("book_issue"),"Missing signal liquidity")
                data = dict(row,id=ref,complete=True,clock="recorded",book=dict(row["book"]))
                results[key] = execution.SourceTrade.model_validate(data)
                break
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

    async def sample(self, *, new_signal=False, pending=False):
        self.check()
        data,positions,trades = await access.execution_balance(self.grant,self.owner,self.check)
        async with sdk.borrowed(sdk.public_client) as client:
            market = await public_books.immediate_market(client,self.scope.slug,self.scope.outcome,self.scope.asset)
        start = now()
        restriction = await public_http.restriction(None)
        require(not restriction["blocked"],"Restricted execution route")
        self.check()
        limit = self.limit
        book = market["book"]
        earlier = self.snapshot
        margin = 0 if pending else 12_000
        if not new_signal and earlier and earlier.quote and start+margin<earlier.quote.expires_ms:
            old = earlier.quote.book.model_dump(exclude_unset=True)
            # Retain the older (stricter) review deadline only if a fresh, independently
            # sampled book proves exactly the same hash, price, depth, tick and minimum.
            if (old.get("hash") and old["source_ms"]<=book["source_ms"]<=book["received_ms"]<=start
                    and old==dict(book,received_ms=old["received_ms"],source_ms=old["source_ms"])):
                market["book"] = book = old
        at = now()
        expires = min(limit.expires_ms,book["source_ms"]+execution.pricing.MAX_DELAY_MS)
        require(start<=at<expires,"Expired quote")
        quote = execution.ImmediateQuote(**market,environment="provider",route=limit.route,
            generation=limit.generation,restriction=dict(subject="executor_egress",route=limit.route,
                observed_ms=start,blocked=False),status="open",cash_min="1",quantity_bound=False,
            expires_ms=expires,route_expires_ms=expires,earliest_ms=at,latest_ms=at)
        funds = data["source"]
        state = host.Observation(mandate=limit.mandate,route=limit.route,wallet=self.owner.wallet,
            operation=self.owner.operation,revision=1,observed=data["observed"],complete=True,
            permitted=True,closed_only=False,allowances=data["allowances"],cash=funds.cash,reserved=funds.reserved,
            usable=stamp(D(funds.cash)-D(funds.reserved)),orders=data["orders"],signals={},quote=quote,
            holdings=[access.Holding(asset=p.asset,shares=p.shares) for p in positions],
            debited=posted(self.owner.wallet,trades))
        if earlier:
            omit = {"observed","revision","signals","quote"}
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
                    if (not self.connected.is_set() or time.monotonic()-self.last>3 or not self.alive()
                            or not state or not access.fresh(state.observed)):
                        continue
                    response = self.proof if request==b"permission\n" else state if request==b"wallet\n" else None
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
        with connect() as db:
            original = execution.original(db,self.subject,identity)[1]
            link = execution.captured_link(db,self.subject,identity)
            require(link,"Native receipt unavailable")
            dispatch, = db.execute("""SELECT evidence FROM execution_events WHERE wallet=%s
                AND intent=%s AND reference=%s""",(self.owner.wallet,identity,"dispatch:"+identity)).fetchone()
        native = orders.NativeLink.model_validate(link)
        reply,tx = orders.provider_result(self.provider,self.subject,original,dispatch,native,self.alive)
        digest = execution.instance_stamp(self.subject.lifetime,"readback",identity,[reply.model_dump(),tx])
        command = orders.ReconcileOrder(subject=self.subject,mandate=peer.grant.reference,intent=identity,
            action="reconcile",operation=str(UUID(digest[:32],version=4)))
        orders.recover(peer,command,evidence=(native,reply,tx),provider=self.provider,active=self.alive)

    def refresh(self):
        self.check()
        with connect() as db:
            if not host.Host().bound(db,self.owner):
                return False
            entries,fills = execution.usage(db,self.owner.wallet)
            paused,stopped = db.execute("SELECT paused,stopped FROM execution_accounts WHERE wallet=%s",
                                        (self.owner.wallet,)).fetchone()
        peer = host.Host().receiver(self.subject)
        if peer.grant.reference!=self.limit.mandate:
            return False
        for key,_,status,_,_ in entries:
            if status not in ("reserved","closed"):
                self.snapshot = None
                self.reconcile(peer,key)
                # Bound authenticated readbacks while waiting for a late balance.
                self.stop.wait(2)
                return True
        if stopped:
            self.stop.set()
            return True
        pending = [(key,a) for key,_,status,_,a in entries if status=="reserved"
                   and a["writer"]==self.limit.writer and a["mandate"]==self.limit.mandate]
        if pending:
            key,approval = pending[0]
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
            if now()-self.last_poll>=5000:
                self.observe(peer,paused,entries,fills)
            return True
        return False

    def observe(self,peer,paused,entries,fills):
        grant = peer.grant
        with connect() as db:
            terms,_ = execution.immediate_terms(db,grant)
            prior = {r[0] for r in db.execute("""SELECT evidence#>>'{skip,action}' FROM execution_events
                WHERE wallet=%s AND evidence->>'kind'='copy_skip' AND evidence->>'mandate'=%s""",
                (self.owner.wallet,grant.reference))}
        prior.update(a["source_action"] for *_,a in entries)
        start = self.last_poll = now()
        if not self.cutoff:
            self.cutoff = grant.activation_ms
        require(shadow_public.continuity(self.continuity,self.cutoff,start,None)!="gap",
                "Leader coverage interrupted. New review required")
        # Use a bounded overlap. Only previously receipted identities can be skipped.
        floor = max(grant.activation_ms,self.cutoff-execution.pricing.MAX_DELAY_MS)
        lots = execution.copy_lots(entries,fills)
        batch = sdk.protected_read(signals(grant,terms,lots,prior,floor))
        require(now()-self.cutoff<=execution.pricing.MAX_DELAY_MS,"Leader coverage expired")
        self.cutoff = start
        protected = any(lot.remaining and lot.approval["mandate"]==grant.reference and
                        {"stop_loss","take_profit"}.intersection(lot.approval["terms"].get("rules",{}))
                        for lot in lots.values())
        if (batch or protected or not self.snapshot or not access.fresh(self.snapshot.observed)
                or not self.snapshot.quote or now()+5000>=self.snapshot.quote.expires_ms):
            # The book must be observed after the leader action. Carrying a previous
            # manual preview's timestamp here could invalidate a new opportunity.
            state = sdk.protected_read(self.sample(new_signal=True))
        else:
            state = self.snapshot.model_copy(update={"signals":{}})
        state.signals.update(batch)
        if protected:
            state.signals.update(protections(grant,lots,state.quote,prior))
        self.snapshot = state
        if state.signals and grant.monitor:
            decide(peer,state,paused)

    def watch(self,handle):
        try:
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
                except (ValueError,WorkspaceError,psycopg.Error,sdk.PolymarketError,TimeoutError):
                    self.snapshot = None
                    self.stop.wait(2)
                self.stop.wait(.5)
        finally:
            self.stop.set()
            handle.stop()

    def run(self,server,console,node,instrument):
        from polysia.shadow_match import SessionOrders
        node.add_strategy(SessionOrders(SimpleNamespace(id=instrument),[],self))
        handle = node.handle()
        def initialize():
            try:
                require(self.connected.wait(10),"Connection unavailable")
                Thread(target=self.serve,args=(server,),daemon=True).start()
                console.sendall(b"prepared")
                console.close()
                self.watch(handle)
            finally:
                self.stop.set()
                handle.stop()
        Thread(target=initialize,daemon=True).start()
        try:
            node.run()
        finally:
            self.stop.set()


def serve(console,writer,factory):
    import fcntl
    console.settimeout(45)
    with console.makefile("rb") as stream:
        scope = host.Scope.model_validate_json(stream.readline(2048))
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
            node,instrument = factory(grant,secret,session.snapshot.quote)
            del secret
            session.run(server,console,node,instrument)
        finally:
            provider.close()
            path.unlink(missing_ok=True)
