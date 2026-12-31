"""Ordinary installed owner screens with a disconnected, event-driven synthetic venue."""
from base64 import urlsafe_b64encode
from contextlib import ExitStack
from datetime import datetime
from decimal import Decimal as D
import json
from pathlib import Path
from threading import Event
from types import SimpleNamespace
from unittest.mock import patch

import httpx
from polymarket._internal.wallet import derive_beacon_deposit_wallet_address
from tests.account_peer import sdk_wire

from polysia import account_access as access, execution, execution_host as host
from polysia import execution_orders as orders, execution_recovery, execution_session as session, public_sdk
from polysia.foundation import connect
from tests import installed_orders as venue, order_fixture
from tests.native_receiver import isolated
from tests.research_fixture import save_draft, save_selection
from tests.test_execution import ref


SYNTHETIC = "2"*64
KEYS = SimpleNamespace(key="00000000-0000-4000-8000-000000000008",passphrase="fixture",
                       secret=urlsafe_b64encode(b"8"*32).decode())
SIGNER = public_sdk.local_signer(SYNTHETIC).address
WALLET = derive_beacon_deposit_wallet_address(SIGNER,public_sdk.PRODUCTION_CONFIG.wallet_derivation).lower()


def install_files(stack, root):
    """The app has a read-only mount. Only the disconnected worker publishes observations."""
    venue.target()
    stack.enter_context(patch.object(venue,"ROOT",root))
    stack.enter_context(patch.object(host,"WRITER",root))
    stack.enter_context(patch.object(host,"read",lambda key,section:order_fixture.fixture(key,"."+section)))


def wire(request):
    """Serve only SDK reads. Let the installed provider verify the owner and derive available cash."""
    assert request.method=="GET"
    source = json.loads((host.WRITER/"custody.json").read_text())
    assert source["wallet"]==WALLET
    mode = Path("/tmp/owner-reading")
    status = mode.read_text() if mode.exists() else "current"
    path,query = request.url.path,request.url.params
    if status=="unavailable" and path=="/data/wallet-open-orders":
        raise httpx.ConnectError("Synthetic statement unavailable")
    cash = {"initial":"24","zero":"0","current":source["cash"],"unavailable":"24"}[status]
    shares = D(source["holdings"][0]["shares"]) if source["holdings"] else D(0)
    config = public_sdk.PRODUCTION_CONFIG
    spenders = (config.exchange_v3,config.standard_exchange,config.neg_risk_exchange,config.neg_risk_adapter)
    receipts = [json.loads((host.WRITER/(key+".receipt")).read_text()) for key in source["settlements"]]
    if path.startswith("/data/order/"):
        item, = [r for r in receipts if path=="/data/order/"+r["venue"]]
        side = item["attempt"]["side"]
        return httpx.Response(200,json=dict(id=item["venue"],market=item["fill"]["market"],
            maker_address=WALLET,owner=KEYS.key,asset_id="8090",side=side,price="0.50" if side=="BUY" else "0.40",
            original_size="10",size_matched="10",order_type="FAK",created_at=item["when"],expiration="0",
            status="MATCHED",outcome="Yes",associate_trades=[item["trade"]]))
    trades = [r["fill"] for r in reversed(receipts) if query.get("id",r["trade"])==r["trade"]
              and int(query.get("after","0"))<=r["when"]<=int(query.get("before","9999999999"))]
    activity = [dict(proxy_wallet=WALLET,timestamp=int(t["match_time"]),transaction_hash=t["transaction_hash"],
        type="TRADE",condition_id=t["market"],token_id=t["asset_id"],side=t["side"],size=t["size"],
        usdc_size=str(D(t["price"])*D(t["size"])),price=t["price"],outcome="Yes",outcome_index=0,
        title="Synthetic market",slug="synthetic") for t in trades
        if int(query.get("start","0"))<=int(t["match_time"])<=int(query.get("end","9999999999"))]
    positions = []
    value = str(shares*D(".5"))
    if shares and query.get("status","OPEN")=="OPEN":
        positions.append(dict(proxy_wallet=WALLET,token_id="8090",condition_id="0x"+"1"*64,
            title="Synthetic market",outcome="Yes",current_size=str(shares),avg_price="0.5",
            entry_cost_usdc=value,entry_fees_usdc=str(shares*D(".0025")),total_cost_usdc=str(shares*D(".5025")),
            current_price="0.5",current_value=value,total_size=str(shares),realized_pnl="0",unrealized_pnl="0",
            total_pnl="0",percent_pnl="0",percent_realized_pnl="0",status="OPEN",redeemable=False,
            mergeable=False,negative_risk=False,archived=False,verified=True))
    conditional = query.get("token_id")=="8090"
    units = str(int((shares if conditional else D(cash))*10**6))
    page = dict(has_more=False,next_cursor=None)
    return httpx.Response(200,json={
        "/public-profile":dict(proxyWallet=WALLET),
        "/auth/derive-api-key":dict(apiKey=KEYS.key,passphrase=KEYS.passphrase,secret=KEYS.secret),
        "/auth/api-keys":dict(apiKeys=[KEYS.key]),
        "/balance-allowance":dict(balance=units,allowances={key:str(2**256-1) for key in spenders}),
        "/data/wallet-open-orders":dict(data=[],next_cursor=""),
        "/v1/user/session-signers":dict(wallet=WALLET,signers=[]),
        "/v2/positions":dict(data=positions,pagination=page),
        "/v2/value":dict(data=dict(proxy_wallet=WALLET,value=value)),
        "/v2/activity":dict(data=activity,pagination=page),
        "/data/trades":dict(data=trades,next_cursor="LTE=",limit=100,count=len(trades)),
        "/auth/ban-status/closed-only":dict(closed_only=False),
    }[path])


class Owner(access.Provider):
    def enroll(self,body,active,*,authorize):
        if body.key!=SYNTHETIC:
            raise public_sdk.AccountRefused("Only the reserved test identity is accepted.")
        return super().enroll(body,active,authorize=authorize)


def install(app):
    venue.target()
    Path("/tmp/owner-reading").write_text("initial")
    app.state.lifecycle = ExitStack()
    install_files(app.state.lifecycle,host.WRITER)
    app.state.lifecycle.enter_context(sdk_wire(wire))
    app.state.order_host = host.Host()
    app.state.account_peer = Owner(fence=execution.restrict_connection,clearance=execution_recovery.maintenance_receipt)
    return app


def publish(name,data):
    stage = venue.ROOT/(name+".tmp")
    stage.write_text(json.dumps(data))
    stage.replace(venue.ROOT/name)


def snapshot(cash,shares):
    return dict(wallet=WALLET,cash=format(cash,"f"),holdings=[dict(asset="8090",shares=str(shares))] if shares else [])


def native_account(stack,subject):
    isolated()
    install_files(stack,venue.ROOT)
    return host.Host().receiver(subject)


class Market:
    """Drive observations from consent and physical fills only. Never accept a command per copy."""
    def __init__(self):
        isolated()
        self.stop = Event()
        self.offered = self.current = self.quote = None
        self.cash,self.shares = D("26.25"),D(0)
        self.attempts,self.members = [],[]
        self.reader = Owner()
        self.operation = None
        self.delivering = Event()
        for label in ("Cove","Ridge","Bay"):
            leader = "0x77888888"+ref().replace("-","")
            save_selection(dict(address=leader,name=label))
            draft = save_draft(dict(id=ref(),revision=0,name=label+" monitor",address=leader,
                budget_usd="80.00",entry_usd="5.05",policy="exit_on_later_sale",
                rules=dict(version=1,scope="all",clock="recorded",stop_loss="10",sell_floor="0.40")))
            self.members.append(draft["id"])
        publish("custody.json",dict(snapshot(self.cash,self.shares),settlements=[]))
        publish("members.json",self.members)

    def refresh(self):
        try:
            self.advance()
        except Exception as error:
            publish("failure.json",dict(error=type(error).__name__,step="refresh"))
            self.stop.set()
            raise

    def advance(self):
        writer = host.writer_session(host.WRITER)
        if not writer or self.delivering.is_set():
            return
        with connect() as db:
            row = db.execute("""SELECT evidence FROM account_access WHERE actor=%s AND wallet=%s AND NOT archived
                AND evidence->>'status'='readable'""",(host.Host.actor,WALLET)).fetchone()
            if not row:
                return
            owner = access.Access.model_validate(row[0])
            previous = db.execute("SELECT policy,paused,stopped FROM execution_accounts WHERE wallet=%s",
                                  (WALLET,)).fetchone()
            if previous and previous[2]:
                return
            if db.execute("""SELECT 1 FROM execution_intents WHERE wallet=%s
                          AND status NOT IN ('closed','withheld')""",(WALLET,)).fetchone():
                return
        if owner.paused:
            return
        if self.operation is None:
            grant,_ = public_sdk.protected_read(public_sdk.existing_owner(SYNTHETIC,lambda:True))
            assert grant.wallet==owner.wallet==WALLET and grant.address.lower()==owner.signer
            self.reader.remember(owner.session,datetime.fromisoformat(owner.expires),grant)
            self.operation = owner.operation
        assert self.operation==owner.operation and self.reader._grant(owner)
        if not previous or previous[1]:
            retirement = previous[0]["reference"] if previous else "first"
            if self.offered!=retirement:
                scope = host.Scope(wallet=WALLET,slug="synthetic",outcome=0,asset="8090",maximum="80.00",fees="2.00",
                    per_order="12.00",entries=12,minutes=15,manual=not previous,automatic=bool(previous),reductions=True)
                _,proof = session.prepared(scope,writer)
                publish(owner.session+".permission",proof.model_dump(exclude_unset=True))
                publish("generation.json",proof.limit.generation)
                self.offered = retirement
            return
        grant = execution.ImmediateMandate.model_validate(previous[0])
        if grant.reference!=self.current:
            self.current = grant.reference
            self.quote = None
            self.batch = None
            self.exiting = False
        if grant.monitor and session.now()<grant.activation_ms+5000:
            return
        if self.quote is None or session.now()>self.quote["expires_ms"]-10000:
            with connect() as db:
                terms,_ = execution.immediate_terms(db,grant)
                entries,fills = execution.usage(db,WALLET)
            observed = venue.observation(SimpleNamespace(grant=grant),terms)
            self.quote = observed["venue"]
            if self.batch is None:
                self.batch = observed["signals"]
            if self.shares and (grant.manual or self.exiting or self.shares==10*len(terms)):
                self.exiting = True
                self.quote.update(fee_rate="0.07",opposite_asset="8091",maker_rebate="0.15")
                self.quote["book"].update(bid="0.40",bid_size="5")
                if terms:
                    self.batch = session.protections(grant,execution.copy_lots(entries,fills),
                        execution.ImmediateQuote.model_validate(self.quote),set())
            funds,positions,confirmed = public_sdk.protected_read(access.execution_balance(
                self.reader._grant(owner),owner,lambda:True,[self.quote],reductions=True))
            assert funds["_covered"] and funds["sell_approved"]==["8090"]
            state = host.Observation(wallet=WALLET,mandate=grant.reference,route=grant.route,
                operation=owner.operation,revision=len(self.attempts)+1,observed=funds["observed"],
                complete=funds["_covered"],permitted=True,closed_only=funds["closed_only"],allowances=funds["allowances"],
                sell_approved=funds["sell_approved"],cash=funds["source"].cash,reserved=funds["source"].reserved,
                usable=str(D(funds["source"].cash)-D(funds["source"].reserved)),
                orders=funds["orders"],debited=session.posted(WALLET,confirmed),
                holdings=[access.Holding(asset=p.asset,shares=p.shares) for p in positions],quote=self.quote,signals=self.batch)
            publish(owner.session+".wallet",state.model_dump(exclude_unset=True))
        publish("observed.json",dict(version=grant.generation,receipts=len(self.attempts)))
        if grant.monitor:
            order_fixture.monitor()

    def launch(self,key):
        self.delivering.set()
        try:
            self.deliver(key)
        except Exception as error:
            publish("failure.json",dict(error=type(error).__name__,step="delivery"))
            self.stop.set()
            raise
        finally:
            self.delivering.clear()

    def deliver(self,key):
        with connect() as db:
            approved, = db.execute("SELECT approved FROM execution_intents WHERE wallet=%s AND id=%s",
                                   (WALLET,key)).fetchone()
        sale = approved["order"]["side"]=="SELL"
        assert key not in self.attempts and not approved.get("live")
        self.attempts.append(key)
        data = venue.native_receipt(key,"owner-sale" if sale else "owner-buy",False)
        attempt, = data["attempts"]
        assert (attempt["status"],attempt["wallet"],attempt["signature"],attempt["token"],attempt["tif"])==(
            "uncertain",WALLET,3,"8090","FAK")
        assert (attempt["side"],attempt["maker"],attempt["taker"])==(
            ("SELL","10000000","4000000") if sale else ("BUY","5000000","10000000"))
        assert data["loaded"]==["8090"] and data["outside_reads"]==0 and data["venue"]
        self.cash += D("3.930740") if sale else -D("5.025000")
        self.shares += -10 if sale else 10
        with connect() as db:
            dispatch, = db.execute("SELECT evidence FROM execution_events WHERE intent=%s AND reference=%s",
                                   (key,"dispatch:"+key)).fetchone()
        fill = data["fill"]
        assert (fill["owner"],fill["maker_address"],fill["id"],fill["taker_order_id"])==(
            KEYS.key,WALLET,data["trade"],data["venue"])
        when = dispatch["at"]//1000
        fill.update(match_time=str(when),last_update=str(when+1))
        receipt = dict(intent=key,trade=data["trade"],venue=data["venue"],when=when,
                       attempt=attempt,fill=fill,**snapshot(self.cash,self.shares))
        publish(key+".receipt",receipt)
        publish("custody.json",dict(snapshot(self.cash,self.shares),settlements=self.attempts))
        subject = access.Subject.model_validate(approved["subject"])
        peer = host.Host().receiver(subject)
        orders.reconcile(peer,subject,approved["mandate"],key,provider=self.reader,active=lambda:True)
        with connect() as db:
            status,reserve = db.execute("SELECT status,reserve FROM execution_intents WHERE id=%s",(key,)).fetchone()
            fill, = execution.postings(db,WALLET,key)[key].values()
            assert (status,reserve,fill["kind"],fill["trade"],fill["venue_order"])==(
                "closed",0,"settled",receipt["trade"],receipt["venue"])
            assert (D(fill["quantity"]),D(fill["cost"]),D(fill["fee"]))==(
                (10,D("3.930740"),D(".16926")) if sale else (10,D("5.025"),D(".025")))
        publish("attempts.json",self.attempts)
        self.quote = None


def verify():
    """Compare the immutable physical attempts with the owner, order and settlement journals."""
    venue.target()
    root = host.WRITER
    ids = json.loads((root/"attempts.json").read_text())
    assert len(set(ids))==len(ids)==8
    members = json.loads((root/"members.json").read_text())
    with connect() as db:
        ledger = execution_recovery.ledger(db,wallet=WALLET)
        account, = ledger["accounts"]
        assert account["stopped"] and account["paused"]
        assert len(ledger["intents"])==8 and {r["id"] for r in ledger["intents"]}==set(ids)
        for key in ids:
            row, = [r for r in ledger["intents"] if r["id"]==key]
            assert row["status"]=="closed" and D(row["reserve"])==0
            events = [r["evidence"] for r in ledger["events"] if r["intent"]==key]
            for kind in ("approved","dispatch","acknowledged","native","settled"):
                assert sum(e["kind"]==kind for e in events)==1
            receipt = json.loads((root/(key+".receipt")).read_text())
            match, = [e for e in events if e["kind"]=="settled"]
            assert (match["trade"],match["venue_order"])==(receipt["trade"],receipt["venue"])
            assert receipt["attempt"]["side"]==row["approved"]["order"]["side"]
        provisions = [r["evidence"] for r in ledger["events"] if r["evidence"]["kind"]=="provision"]
        assert [len(p["terms"]) for p in provisions]==[0,1,2]
        assert len({p["grant_revision"] for p in provisions})==1
        assert account["policy"]["weights"]=={members[1]:"60",members[2]:"40"}
        approved = [r["approved"] for r in ledger["intents"]]
        assert sorted(a["draft"] for a in approved if a["origin"]=="copy" and a["order"]["side"]=="BUY")==sorted(members)
        assert sum(a.get("exit_reason")=="stop loss" for a in approved)==3
        assert ledger["events"][-1]["evidence"]["kind"]=="flat"
        from polysia import read_recovery
        execution_recovery.verify(db,ledger,account["lifetime"],0,read_recovery.grants_at(db,account["lifetime"]))
        assert json.loads((root/"custody.json").read_text())==dict(snapshot(D("21.872960"),0),settlements=ids)
        print("Eight unique native orders, four closed lots, 0.777040 fees, 21.872960 pUSD, zero reserve")


if __name__=="__main__":
    isolated()
    with ExitStack() as stack:
        install_files(stack,venue.ROOT)
        stack.enter_context(sdk_wire(wire))
        market = Market()
        order_fixture.supervise(venue.ROOT,market.launch,market.stop,refresh=market.refresh)
