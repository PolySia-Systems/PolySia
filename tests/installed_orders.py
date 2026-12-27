"""One disposable installed venue. Only synthetic principals and local, network-disabled workers."""
from datetime import datetime, UTC
from decimal import Decimal as D
import json
import os
from pathlib import Path
import secrets
import sys
import time

from polysia import account_access as access, execution, execution_orders as orders
from polysia.foundation import connect
from tests.account_peer import Peer
from tests.native_receiver import isolated
from tests.qa_database import database_enabled
from tests.research_fixture import save_draft, save_selection
from tests.test_execution import SpendReceiver, action, ref, route_check, START


ROOT = Path(os.environ.get("POLYSIA_TEST_VENUE","/venue"))
ACTOR = "controlled-qa"
CUT = "0x"+"1"*40


def target():
    if not database_enabled("POLYSIA_TEST_DATABASE"):
        raise RuntimeError("Only a dedicated QA database can host the controlled venue.")


def seed():
    isolated()
    with connect() as db:
        if db.execute("SELECT 1 FROM execution_accounts LIMIT 1").fetchone():
            raise RuntimeError("An empty rehearsal is required")
    leaders = {}
    for index,name in enumerate(("Reef","Cove","Beacon"),5):
        address = "0x"+str(index)*40
        save_selection(dict(address=address,name=name))
        leaders[name] = save_draft(dict(id=ref(),revision=0,name=name,address=address,
            budget_usd="10.01",entry_usd="1.52",policy="hold_to_resolution"))
    for i,identity in enumerate(Peer().accounts):
        identity.label = ("Harbor A","Harbor B")[i]
        peer = SpendReceiver()
        peer.actor,peer.accounts = ACTOR,[identity]
        drafts = [leaders["Beacon"]] if i else [leaders["Reef"],leaders["Cove"]]
        weights = dict(zip([r["id"] for r in drafts],["100"] if i else ["60","40"],strict=True))
        subject = peer.offer(drafts,maximum="10.01",weights=weights,host=i==0)
        (ROOT/subject.wallet).write_text(json.dumps(dict(venue=peer.venue.model_dump(exclude_unset=True),
            signals={d["id"]:action(START+240000,id="paired-action",leader=d["address"],asset="8090",
                          price="0.50",complete=True,outcome_index=0) for d in drafts})))


def accept(identity, dimensions, response):
    """Independent economic ledger written on receipt of the actual POST, even if its reply is lost."""
    isolated()
    with connect() as db:
        approved, status = db.execute("SELECT approved,status FROM execution_intents WHERE id=%s",(identity,)).fetchone()
        review, = db.execute("SELECT evidence->>'review' FROM execution_events WHERE intent=%s AND reference=%s",
                            (identity,"approved:"+identity)).fetchone()
    order = approved["order"]
    if (status!="uncertain" or dimensions["wallet"]!=approved["wallet"] or dimensions["signature"]!=3
            or dimensions["side"]!="BUY" or dimensions["token"]!=order["asset"] or dimensions["tif"]!="FAK"
            or D(dimensions["maker"])/10**6!=D(order["signed"]["amount"])
            or D(dimensions["taker"])/10**6!=D(order["size"])):
        raise ValueError("Unexpected physical order")
    venue, trade = "0x"+secrets.token_hex(32), ref()
    price = D("0.40") if response=="cut" else D("0.50")
    principal = D(dimensions["maker"])/10**6
    size,fee = principal/price,principal/100
    match = dict(trade_id=trade,price=str(price),size=str(size),fee=str(fee))
    native = dict(intent=identity,review=review,wallet=approved["wallet"],grant_revision=approved["grant_revision"],
        venue_order=venue,cancelled=False,result=dict(status="FILLED",events=["OrderSubmitted","OrderAccepted","OrderFilled"],
        fills=[match]))
    report = dict(wallet=approved["wallet"],session=approved["subject"]["session"],identity=identity,
        venue_order=venue,asset=order["asset"],condition=order["condition"],currency="pUSD",terminal=True,
        complete=True,authoritative=True,cumulative=str(size),fills=[dict(trade=trade,price=str(price),
        size=str(size),fee=str(fee),state="confirmed",balance_verified=True)])
    path = ROOT/(identity+".venue")
    with path.open("x") as stream:
        json.dump(dict(response=response,dimensions=dimensions,native=native,report=report),stream)
    return dict(orderID=venue,status="matched",success=True,errorMsg="",makingAmount=str(principal),
                takingAmount=str(size),transactionsHashes=[],tradeIDs=[trade])


class ControlledPeer(SpendReceiver):
    def __init__(self, account, terms, evidence, actor=ACTOR):
        super().__init__()
        self.accounts,self.actor = [access.Identity(**{k:account[k] for k in access.Identity.model_fields})],actor
        self.results = {account["operation"]:account}
        self.grant = execution.ImmediateMandate.model_validate(terms)
        self.venue = execution.ImmediateQuote.model_validate(evidence["venue"]) if evidence else None
        self.signals = evidence["signals"] if evidence else {}
        self.held = "3.00"
        self.open_buy = dict(original_size="8",size_matched="2",price="0.50")
        cash,owned = D(12),D(0)
        for path in ROOT.glob("*.venue"):
            record = json.loads(path.read_text())
            report = record["report"]
            if report["wallet"]!=account["wallet"] or not self.readable(record):
                continue
            self.orders_seen[report["identity"]] = record
            for fill in report["fills"]:
                paid = D(fill["price"])*D(fill["size"])+D(fill["fee"])
                self.debits.append(dict(venue_order=report["venue_order"],trade=fill["trade"],amount=str(paid)))
                cash -= paid
                owned += D(fill["size"])
        self.cash, self.serial = str(cash),len(self.debits)+1
        if owned:
            self.owned = str(owned)

    @staticmethod
    def writer_session():
        # A fresh timestamp alone survives SIGKILL. Only the qualified supervisor
        # holds an exclusive lock. Concurrent probes use shared locks, so one
        # probe can never make a dead writer appear alive to another.
        import fcntl
        try:
            with (ROOT/"heartbeat").open("r") as clock:
                token = clock.read(37)
                if not execution.canonical_id(token) or not 0 <= time.time()-os.fstat(clock.fileno()).st_mtime < 5:
                    return None
                try:
                    fcntl.flock(clock,fcntl.LOCK_SH | fcntl.LOCK_NB)
                except BlockingIOError:
                    return token
        except (OSError,UnicodeError):
            pass
        return None

    def ready_for_dispatch(self,subject,grant,release):
        return super().ready_for_dispatch(subject,grant,release) and self.writer_session() is not None

    def readable(self,record):
        return record["response"]=="accept" or (ROOT/"restore").exists()

    def opportunity(self,subject,draft):
        if draft not in self.signals:
            raise ValueError("No current leader action")
        return self.signals[draft]

    def admission_snapshot(self,identity):
        if not self.venue:
            raise ValueError("No current book")
        quote = super().admission_snapshot(identity)
        if self.actor==access.Provider.actor:
            now = time.time_ns()//1_000_000
            quote.update(earliest_ms=now, latest_ms=now+1)
            quote["restriction"]["observed_ms"] = now
        return quote

    def native_receipt(self,subject,identity):
        if identity not in self.orders_seen:
            raise TimeoutError
        return self.orders_seen[identity]["native"]

    def readback(self,subject,identity):
        return self.orders_seen[identity]["report"]


class Controlled(Peer):
    def __init__(self):
        target()
        super().__init__()
        self.actor = ACTOR
        self.accounts,self.results = [],{}
        with connect() as db:
            for proof, in db.execute("SELECT evidence FROM account_access WHERE actor=%s ORDER BY wallet",(ACTOR,)):
                self.accounts.append(access.Identity(**{k:proof[k] for k in access.Identity.model_fields}))
                self.results[proof["operation"]] = proof
        if len(self.accounts)!=2:
            raise RuntimeError("Missing controlled accounts")

    def receiver(self,subject):
        with connect() as db:
            proof,terms = db.execute("""SELECT evidence,policy FROM execution_accounts a
                JOIN account_access g ON g.wallet=a.wallet AND g.actor=a.owner_ref
                WHERE g.wallet=%s AND g.actor=%s""",(subject.wallet,ACTOR)).fetchone()
        return ControlledPeer(proof,terms,json.loads((ROOT/subject.wallet).read_text()))


class Connected:
    """Only the disposable host can issue a synthetic offer or publish a market observation."""
    actor = access.Provider.actor

    def __init__(self):
        target()

    def bound(self,db,row):
        return bool(db.execute("""SELECT 1 FROM execution_accounts WHERE wallet=%s AND owner_ref=%s
            AND policy->>'session'=%s""",(row.wallet,self.actor,row.session)).fetchone())

    def offer(self,row,plan):
        writer = ControlledPeer.writer_session()
        path = ROOT/(row.session+".offer")
        if not writer or not path.is_file() or D(plan.maximum)>D("10.01") or D(plan.fees)>D("0.50"):
            return None
        data = json.loads(path.read_text())
        if data["wallet"]==row.wallet and data["operation"]==row.operation:
            return dict(data["limit"],writer=writer,per_order=min(plan.maximum,"6.00",key=D))

    def receiver(self,subject,*,grant=None):
        with connect() as db:
            proof, = db.execute("""SELECT evidence FROM account_access WHERE actor=%s AND wallet=%s
                AND evidence->>'session'=%s AND NOT archived""",(self.actor,subject.wallet,subject.session)).fetchone()
            if grant is None:
                grant, = db.execute("SELECT policy FROM execution_accounts WHERE wallet=%s AND owner_ref=%s",
                                    (subject.wallet,self.actor)).fetchone()
        path = ROOT/(subject.session+".market")
        return ControlledPeer(proof,grant,json.loads(path.read_text()) if path.is_file() else None,self.actor)


def publish(kind):
    isolated()
    with connect() as db:
        rows = db.execute("""SELECT evidence FROM account_access WHERE actor=%s AND NOT archived
            AND evidence->>'status'='readable' ORDER BY wallet""",(Connected.actor,)).fetchall()
        for item, in rows:
            row = access.Access.model_validate(item)
            now = time.time_ns()//1_000_000
            if kind=="offer":
                limit = dict(mandate=ref(),run=ref(),route=ref(),generation=1,asset="8090",manual=True,
                    host_intervention=True,expires_ms=now+900000,entries=4)
                with (ROOT/(row.session+".offer")).open("x") as stream:
                    json.dump(dict(wallet=row.wallet,operation=row.operation,limit=limit),stream)
                continue
            current = db.execute("SELECT policy FROM execution_accounts WHERE wallet=%s AND owner_ref=%s",
                                 (row.wallet,Connected.actor)).fetchone()
            if not current:
                continue
            peer = SpendReceiver()
            peer.grant = grant = execution.ImmediateMandate.model_validate(current[0])
            assert grant.session==row.session and grant.activation_ms<now
            quote = execution.ImmediateQuote(environment="provider",route=grant.route,generation=1,
                restriction=route_check(peer,now),status="open",fee_rate="0.01",cash_min="1.00",
                earliest_ms=now,latest_ms=now,expires_ms=now+25000,route_expires_ms=now+60000,
                quantity_bound=False,asset="8090",outcome_index=0,condition="0x"+"1"*64,neg_risk=False,protocol="v2",
                book=dict(ask="0.50",ask_size="20",bid="0.49",bid_size="20",minimum="1",tick="0.01",
                          source_ms=now,received_ms=now))
            terms, _ = execution.immediate_terms(db,grant)
            market = dict(action()["market"],start_ms=now-240000,end_ms=now+60000,known_ms=now-240001)
            signals = {k:action(now,id=ref(),leader=d["address"],asset="8090",price="0.50",market=market,
                               complete=True,outcome_index=0) for k,d in terms.items()}
            path = ROOT/(row.session+".market")
            stage = path.with_suffix(".tmp")
            stage.write_text(json.dumps(dict(venue=quote.model_dump(),signals=signals)))
            stage.replace(path)


def supervise():
    import fcntl
    isolated()
    with (ROOT/"supervisor").open("a") as leader:
        fcntl.flock(leader,fcntl.LOCK_EX | fcntl.LOCK_NB)
        from nautilus_trader.adapters import polymarket
        if not polymarket.PolymarketExecutionClientFactory:
            raise RuntimeError("Qualification failed")
        # Qualify before publishing a new identity. No child inherits either lock.
        with (ROOT/"heartbeat").open("w") as clock:
            fcntl.flock(clock,fcntl.LOCK_EX | fcntl.LOCK_NB)
            writer = ref()
            clock.write(writer)
            clock.flush()
            run_queue(clock,writer)


def run_queue(clock,writer):
    import subprocess
    from threading import Event, Thread
    done = Event()
    def beat():
        while not done.is_set():
            os.utime(clock.fileno())
            done.wait(1)
    pulse = Thread(target=beat,daemon=True)
    pulse.start()
    after = 0
    try:
        while True:
            page = orders.pending_window(writer=writer,after=after)
            for after,identity in page:
                with connect() as db:
                    wallet,origin = db.execute("SELECT wallet,approved->>'origin' FROM execution_intents WHERE id=%s",
                                               (identity,)).fetchone()
                response = "cut" if origin=="manual" and (wallet==CUT or (ROOT/"cut").exists()) else "accept"
                # An unknown command remains held. A fresh worker never picks it up.
                try:
                    subprocess.run([sys.executable,"-m","tests.native_receiver",identity,response,str(ROOT/(identity+".done"))],
                        timeout=30,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True)
                except (subprocess.CalledProcessError,subprocess.TimeoutExpired):
                    # The next sweep rereads durable status. Never retry an uncertain send.
                    continue
            if len(page) < 16:
                after = 0
            time.sleep(.5)
    finally:
        done.set()
        pulse.join()


if __name__=="__main__":
    if sys.argv[1:] == ["seed"]:
        seed()
    elif sys.argv[1:] == ["worker"]:
        supervise()
    elif sys.argv[1:] in (["offer"],["market"]):
        publish(sys.argv[1])
