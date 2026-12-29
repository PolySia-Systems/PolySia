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


def matched_buy(wallet, venue, trade, size, price):
    """Authenticated REST projection of one complete same-asset execution."""
    from tests.native_receiver import trade_event
    wire = trade_event("fixture", wallet, "BUY", venue, trade, size, price)
    wire["maker_orders"] = [dict(order_id="0x"+"9"*64, maker_address="0x"+"9"*40, owner=ref(),
        asset_id="8090", outcome="Yes", side="SELL", price=price, matched_amount=size, fee_rate_bps="0")]
    return wire


def native_sale(peer, case, lost):
    """Use the same owned lot and physical receiver for browser and journal checks."""
    import subprocess
    from tempfile import TemporaryDirectory
    isolated()
    _, subject, opening, reconcile = peer.dispatched_buy(sales=True)
    reconcile("10")
    peer.owned = "10"
    peer.venue.book.bid, peer.venue.book.bid_size = "0.40", "5"
    peer.venue.fee_rate = "0.07"
    peer.venue.maker_rebate, peer.venue.opposite_asset = "0.15", "8091"
    key = ref()
    sell = execution.ManualSell(id=ref(), wallet=subject.wallet, asset="8090", opening=opening,
                          limit="0.40", nominal="10", maximum_fee="0.18")
    approved, proof = execution.review_immediate(peer, subject, sell, key)
    execution.review_immediate(peer, subject, sell, key, review=proof)
    with TemporaryDirectory() as folder:
        output = Path(folder)/"receipt"
        child = subprocess.run([sys.executable, "-m", "tests.native_receiver", key,
            case + ("-lost" if lost else ""), str(output)], timeout=25, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL)
        assert child.returncode == (79 if lost else 0)
        data = json.loads(output.read_text())
    return subject, key, approved, data


def interrupted_sale(case):
    peer = SpendReceiver()
    subject, key, approved, data = native_sale(peer, case, True)
    attempt, = data["attempts"]
    assert (attempt["side"], attempt["maker"], attempt["taker"]) == ("SELL", "10000000", "4000000")
    assert key not in orders.pending() and data["unresolved"]
    fees = orders.describe(approved)["quote_fees"]
    assert (fees.simulated, fees.estimated) == ("0.020000", "0.084000")
    with connect() as db:
        assert execution.acknowledgment(db, subject, key)["venue_order"] == data["venue"]
        assert execution.latest_link(db, subject, key) is None
    print(json.dumps(dict(intent=key, case=case, trade=data["trade"], venue=data["venue"], posts=1)))


def wallet_pages(wallet, observed, interrupted):
    from datetime import timedelta
    from types import SimpleNamespace
    def page(items, cursor=None):
        return SimpleNamespace(items=items, limit_reached=False, has_more=cursor is not None, next_cursor=cursor)

    async def pages(client, address, start, end, cursor):
        assert address == wallet
        if start > int(observed.timestamp()):
            yield page([])
            return
        for i in range(int(cursor or 0), 5):
            event = SimpleNamespace(wallet=wallet, type="DEPOSIT", timestamp=observed-timedelta(seconds=i),
                                    transaction_hash="0x"+str(i+1)*64, amount=D("2.50"))
            yield page([event], str(i+1) if i < 4 else "4" if interrupted() else None)
    return pages


class SaleReader(access.Provider):
    """Serve frozen SDK payloads to the installed reader. No signing material or transport."""
    def __init__(self, receipt):
        from datetime import timedelta
        from types import SimpleNamespace
        from polysia import public_sdk
        from threading import Lock
        super().__init__()
        self.receipt = receipt
        self.read_lock = Lock()
        self.observed = datetime.now(UTC)-timedelta(minutes=2)
        with connect() as db:
            actor, policy, account, approved = db.execute("""SELECT a.owner_ref, a.policy, g.evidence, i.approved
                FROM execution_intents i JOIN execution_accounts a USING(wallet)
                JOIN account_access g ON g.actor=a.owner_ref AND g.wallet=a.wallet
                WHERE i.id=%s AND g.operation::text=i.approved->>'grant_revision'""",(receipt["intent"],)).fetchone()
        self.actor = actor
        self.peer = SpendReceiver()
        self.peer.actor = actor
        self.peer.accounts = [access.Identity(**{k:account[k] for k in access.Identity.model_fields})]
        self.peer.results = {account["operation"]:account}
        self.peer.grant = execution.ImmediateMandate.model_validate(policy)
        self.peer.venue = execution.ImmediateQuote.model_validate(approved["venue"])
        self.peer.held, self.peer.open_buy = "3.00", dict(original_size="8",size_matched="2",price="0.50")
        self.wallet = account["wallet"]
        self.peer.bound = lambda db,row: row.wallet == self.wallet
        self.peer.receiver = lambda subject: self.peer
        grant = public_sdk.ReadGrant(account["signer"], self.wallet, SimpleNamespace(key="fixture"))
        self.remember(account["session"], datetime.fromisoformat(account["expires"]), grant)

    def case(self):
        return "S4" if self.receipt["case"] == "S3" and Path("/tmp/correct-sale").exists() else self.receipt["case"]

    def custody(self):
        return {"S3":("15.930740","0"), "S4":("15.930670","0"), "S5":("15.124850","2")}[self.case()]

    async def get_json(self, path, *, params=None):
        from tests.native_receiver import component_trade, trade_event, CONDITION
        order, trade = self.receipt["venue"], self.receipt["trade"]
        when = (START+240000)//1000
        if path == "/auth/api-keys":
            return dict(apiKeys=["fixture"])
        if path == "/balance-allowance":
            return dict(balance=str(int(D(self.custody()[0])*10**6)), allowances={})
        if path == "/data/order/"+order:
            return dict(id=order,market=CONDITION,maker_address=self.wallet,owner="fixture",asset_id="8090",
                side="SELL",price="0.40",original_size="10",size_matched="8" if self.case()=="S5" else "10",
                order_type="FAK",created_at=when,expiration="0",status="MATCHED",outcome="Yes",associate_trades=[trade])
        assert path == "/data/trades", path
        wire = component_trade(self.case(), self.wallet, order, trade)
        wire.update(match_time=str(when), last_update=str(when+1))
        rows = [wire]
        if not params.get("asset_id"):
            outside = trade_event("fixture", self.wallet, "BUY", "0x"+"f"*64, "external", "1", "0.30")
            rows.append(dict(outside, asset_id="8091", outcome="No", transaction_hash="0x"+"e"*64))
        return dict(data=rows, next_cursor="LTE=", limit=100, count=len(rows))

    def market(self):
        from contextlib import ExitStack, asynccontextmanager
        from types import SimpleNamespace
        from unittest.mock import patch
        from polysia import public_sdk
        from tests.native_receiver import CONDITION

        @asynccontextmanager
        async def service(*args, **kwargs):
            yield self

        async def inventory(client, wallet, check, assets):
            check()
            assert wallet == self.wallet and assets == {"8090":CONDITION}
            return [SimpleNamespace(asset="8090", condition=CONDITION, shares=self.custody()[1], archived=False)]

        pages = wallet_pages(self.wallet, self.observed, lambda: not Path("/tmp/complete-history").exists())
        stack = ExitStack()
        stack.enter_context(self.read_lock)
        stack.enter_context(patch.object(public_sdk, "public_client", service))
        stack.enter_context(patch.object(public_sdk, "account_reader", service))
        stack.enter_context(patch.object(access.ledger, "activity_pages", pages))
        stack.enter_context(patch.object(access, "inventory", inventory))
        return stack

    def inspect_order(self, *args, **kwargs):
        with self.market():
            return super().inspect_order(*args, **kwargs)

    def read(self, subject, section, active, **options):
        if section == "history":
            with self.market():
                return super().read(subject, section, active, **options)
        self._current(subject, active)
        self.peer.cash, self.peer.owned = self.custody()
        result = access.read(self.peer, subject, section, active=active)
        self._current(subject, active)
        return result


def present_sales(app):
    """Only a host-supplied receipt from the isolated worker can select the next fixture."""
    target()
    for case in ("S3", "S5"):
        marker = Path("/tmp/"+case+".json")
        while not marker.is_file():
            time.sleep(.1)
        receipt = json.loads(marker.read_text())
        assert receipt["case"] == case and receipt["posts"] == 1
        reader = SaleReader(receipt)
        previous = app.state.account_peer
        app.state.order_host = reader.peer
        app.state.account_peer = reader
        if isinstance(previous, SaleReader):
            previous.close()
        marker.with_suffix(".ready").touch()


def restored_sale(peer, subject, key):
    """Replay the stopped synthetic wallet under its original installation and permissions."""
    from polysia import execution_recovery as recovery
    with connect() as db:
        row = access.selected(peer, db, subject)
        execution.restrict_connection(db, peer, subject, "stop", lambda: True)
    ended = access.decide(peer, access.Decision(**subject.model_dump(), action="revoke", operation=row.operation))
    assert ended.status == "revoked"
    with connect() as db:
        wallet = subject.wallet
        grants = {ended.operation:(peer.actor, ended.model_dump())}
        final = {name:[r for r in rows if r["wallet"]==wallet] for name,rows in recovery.ledger(db).items()}
        before = execution.postings(db, wallet)
        for table in ("execution_accounts", "execution_intents", "execution_events"):
            db.execute(f"CREATE TEMP TABLE {table} (LIKE public.{table} INCLUDING ALL) ON COMMIT DROP")
        db.execute("INSERT INTO execution_accounts SELECT * FROM public.execution_accounts WHERE wallet=%s",(wallet,))
        for _ in range(2):
            recovery.restore(db, subject.lifetime, 0, grants, final)
            assert execution.postings(db, wallet) == before and recovery.ledger(db)==final
            assert db.execute("SELECT status,reserve FROM execution_intents WHERE id=%s",(key,)).fetchone()==("closed",D(0))
        return list(before[key].values())


def verify_sales():
    """Seal the synthetic grants and compare restored receipts with the browser's own intents."""
    target()
    for case, expected in (("S3", ("10", ".16933", "3.930670")), ("S5", ("8", ".13515", "3.124850"))):
        receipt = json.loads(Path("/tmp/"+case+".json").read_text())
        provider = SaleReader(receipt)
        try:
            key = receipt["intent"]
            with connect() as db:
                grant = access.directory(provider, db).accounts[0]
                origin, = db.execute("SELECT lifetime::text FROM execution_accounts WHERE wallet=%s",
                                     (grant.wallet,)).fetchone()
            subject = access.Subject(lifetime=origin, session=grant.session, wallet=grant.wallet, revision=grant.revision)
            fill, = restored_sale(provider.peer, subject, key)
            assert fill["trade"] == receipt["trade"] and fill["venue_order"] == receipt["venue"]
            assert tuple(D(fill[k]) for k in ("quantity","fee","cost")) == tuple(map(D, expected))
            print(case, "one restored posting", *expected, flush=True)
        finally:
            provider.close()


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


def accept(identity, dimensions, response, *, market_fees=False):
    """Independent economic ledger written on receipt of the actual POST, even if its reply is lost."""
    isolated()
    with connect() as db:
        approved, status = db.execute("SELECT approved,status FROM execution_intents WHERE id=%s",(identity,)).fetchone()
        review, = db.execute("SELECT evidence->>'review' FROM execution_events WHERE intent=%s AND reference=%s",
                            (identity,"approved:"+identity)).fetchone()
    order = approved["order"]
    sale = order["side"]=="SELL"
    expected = D(order["size"]) if not sale else D(order["size"])*D(order["limit"])
    if (status!="uncertain" or dimensions["wallet"]!=approved["wallet"] or dimensions["signature"]!=3
            or dimensions["side"]!=order["side"] or dimensions["token"]!=order["asset"] or dimensions["tif"]!="FAK"
            or D(dimensions["maker"])/10**6!=D(order["signed"]["amount"])
            or D(dimensions["taker"])/10**6!=expected):
        raise ValueError("Unexpected physical order")
    venue, trade = "0x"+secrets.token_hex(32), ref()
    price = D(order["limit"]) if sale else D("0.40") if response=="cut" else D("0.50")
    maker = D(dimensions["maker"])/10**6
    principal = maker*price if sale else maker
    charge = principal*D("0.01")*(1-price) if market_fees or sale else principal/100
    size,fee = format(principal/price,"f"),format(charge.quantize(D(".00001")) if market_fees else charge,"f")
    match = dict(trade_id=trade,price=str(price),size=size,fee=fee)
    native = dict(intent=identity,review=review,wallet=approved["wallet"],grant_revision=approved["grant_revision"],
        venue_order=venue,cancelled=False,result=dict(status="FILLED",events=["OrderSubmitted","OrderAccepted","OrderFilled"],
        fills=[match]))
    report = dict(wallet=approved["wallet"],session=approved["subject"]["session"],identity=identity,
        venue_order=venue,asset=order["asset"],condition=order["condition"],currency="pUSD",terminal=True,
        complete=True,authoritative=True,cumulative=size,fills=[dict(trade=trade,price=str(price),
        size=size,fee=fee,state="confirmed",balance_verified=True)])
    path = ROOT/(identity+".venue")
    with path.open("x") as stream:
        json.dump(dict(response=response,dimensions=dimensions,native=native,report=report),stream)
    return dict(orderID=venue,status="matched",success=True,errorMsg="",makingAmount=str(maker),
                takingAmount=str(principal) if sale else size,transactionsHashes=[],tradeIDs=[trade])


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
        from polysia.execution_host import writer_session
        return writer_session(ROOT)

    def ready_for_dispatch(self,subject,grant,release):
        return super().ready_for_dispatch(subject,grant,release) and self.writer_session() is not None

    def readable(self,record):
        return record["response"]=="accept" or (ROOT/"restore").exists()

    def opportunity(self,subject,draft):
        if draft not in self.signals:
            raise ValueError("No current leader action")
        return self.signals[draft]

    def admission_snapshot(self,identity,asset=None):
        if not self.venue:
            raise ValueError("No current book")
        quote = super().admission_snapshot(identity,asset)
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
            quote = execution.ImmediateQuote(environment="provider",route=grant.route,generation=grant.generation,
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
    import subprocess
    from threading import Event
    from tests import order_fixture as execution_worker

    isolated()

    def launch(identity):
        with connect() as db:
            wallet,origin = db.execute("SELECT wallet,approved->>'origin' FROM execution_intents WHERE id=%s",
                                       (identity,)).fetchone()
        response = "cut" if origin=="manual" and (wallet==CUT or (ROOT/"cut").exists()) else "accept"
        subprocess.run([sys.executable,"-m","tests.native_receiver",identity,response,str(ROOT/(identity+".done"))],
                       timeout=30,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,check=True)

    execution_worker.supervise(ROOT,launch,Event())


if __name__=="__main__":
    if sys.argv[1:] in (["S3"], ["S5"]):
        interrupted_sale(sys.argv[1])
    elif sys.argv[1:] == ["seed"]:
        seed()
    elif sys.argv[1:] == ["worker"]:
        supervise()
    elif sys.argv[1:] in (["offer"],["market"]):
        publish(sys.argv[1])
