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
                scope = host.FixedScope(wallet=WALLET,slug="synthetic",outcome=0,asset="8090",maximum="80.00",fees="2.00",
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


def connect_fixture(root):
    """Run the actual worker stdin protocol with synthetic installation and route evidence."""
    from polysia import execution_operator
    isolated()
    host.WRITER = Path(root)
    def restriction(request):
        assert request.url.path=="/api/geoblock"
        return httpx.Response(200,json=dict(country="FI",blocked=False,ip="203.0.113.1"))
    with sdk_wire(restriction), patch.object(execution_operator,"order_capability",return_value=True):
        execution_operator.connect_owner()


def future_market():
    """Run the protected handoff and a single actor against the independent loopback venue."""
    import fcntl
    import os
    import socket
    import subprocess
    import sys
    import time
    from concurrent.futures import Future, ThreadPoolExecutor
    from datetime import UTC
    from http.server import ThreadingHTTPServer
    from tempfile import TemporaryDirectory
    from polysia import foundation, public_books, shadow_public, web
    from polysia.api import accounts, owner as panel
    from starlette.testclient import TestClient
    from tests.native_receiver import CONDITION, Venue, start_venue

    isolated()
    sys.path.insert(0,str(Path.cwd()/"tools"))
    import ops
    import workspace
    release = foundation.installed_release()
    assert release["packages"]=={"nautilus-trader":"2.0.0rc12","polymarket-client":"0.25.0.dev2"}
    with ExitStack() as stack:
        root = Path(stack.enter_context(TemporaryDirectory()))
        stack.enter_context(patch.object(host,"WRITER",root))
        writer = ref()
        clock = stack.enter_context((root/"heartbeat").open("w"))
        fcntl.flock(clock,fcntl.LOCK_EX)
        clock.write(writer+"\n"+release["source_revision"])
        clock.flush()
        exchange = stack.enter_context(ThreadingHTTPServer(("127.0.0.1",0),Venue))
        start_venue(exchange,None,"stream")
        stack.callback(exchange.shutdown)
        stack.callback(exchange.closed.set)
        wallet = access.Provider(fence=execution.restrict_connection)
        stack.callback(wallet.close)
        with connect() as db:
            lifetime = foundation.database_instance(db)
            assert not db.execute("SELECT FROM account_access WHERE wallet=%s",(WALLET,)).fetchone()
        target = lifetime.replace("-","")
        login = panel.Owner(target,root/"panel")
        app = web.application()
        app.state.installed,app.state.owner = True,login
        app.state.account_peer,app.state.order_host = wallet,host.Host()
        operations = [ref(),ref()]
        def cleanup():
            with connect() as db:
                for table in ("execution_events","execution_intents","execution_accounts"):
                    db.execute("DELETE FROM "+table+" WHERE wallet=%s",(WALLET,))
                db.execute("DELETE FROM account_access WHERE wallet=%s AND operation IN (%s,%s)",(WALLET,*operations))
        stack.callback(cleanup)
        leader = "0x77888888"+ref().replace("-","")
        save_selection(dict(address=leader,name="Protected leader"))
        draft = save_draft(dict(id=ref(),revision=0,name="Future market",address=leader,
            budget_usd="12.00",entry_usd="5.05",policy="hold_to_resolution",
            rules=dict(version=1,scope="all",clock="recorded",price_max="0.55")))
        member = dict(draft=draft["id"],revision=draft["revision"],terms=draft["terms_id"],weight="100",leader=leader)
        scope = host.FutureScope(wallet=WALLET,future=True,manual=False,automatic=True,reductions=False,
            maximum="12.00",fees="0.50",per_order="5.05",entries=2,minutes=5)
        revision = release["source_revision"]
        project = os.environ["POLYSIA_TEST_PROJECT"]
        supervisor = stack.enter_context(socket.socket(socket.AF_UNIX))
        supervisor.bind(host.control_address(writer))
        supervisor.listen(1)
        supervisor.settimeout(12)
        pool = stack.enter_context(ThreadPoolExecutor(max_workers=3))
        stopping = Event()
        def heartbeat():
            while not stopping.wait(.1):
                os.utime(clock.fileno())
        pool.submit(heartbeat)
        stack.callback(stopping.set)
        def preflight(name,action,port,*,observed):
            assert (name,action,port)==(project,"prepare","18765")
            for service in ("app","shadow-worker"):
                observed[service] = dict(Id=service,HostConfig=dict(NetworkMode=project+"_default"),
                    Config=dict(Env=["POLYSIA_EXECUTION_MODE=live","POLYSIA_LIVE_ENABLED=true"]))
        def pickup(command,**options):
            if command[6]=="accept-input":
                assert command[:-1]==["docker","exec","app","python","-m","polysia.api.owner",
                                      "accept-input",target,revision]
                panel.pickup(target,revision,login.directory,confirm=command[-1])
                return b"accepted\n"
            assert command==["docker","exec","app","python","-m","polysia.api.owner","pickup",target,revision]
            row = panel.pickup(target,revision,login.directory)
            try:
                panel.pickup(target,revision,login.directory)
            except ValueError:
                return json.dumps(row).encode()+b"\n"
            raise AssertionError("Replayed launcher pickup")
        def worker(command,**options):
            assert command==["docker","exec","-i","shadow-worker","python","-m","polysia.execution_operator","connect"]
            return subprocess.Popen([sys.executable,"-c",
                "import sys; from tests.owner_lifecycle import connect_fixture; connect_fixture(sys.argv[1])",
                str(root)],**options)
        docker = SimpleNamespace(check_output=pickup,Popen=worker,PIPE=subprocess.PIPE,
            DEVNULL=subprocess.DEVNULL,SubprocessError=subprocess.SubprocessError)
        def channel(endpoint):
            # Only SSH transport, Docker inventory and exec placement are substituted.
            with (endpoint, endpoint.makefile("rb") as source,
                 patch.object(ops,"sys",SimpleNamespace(stdin=SimpleNamespace(buffer=source))),
                 patch.object(ops,"print",lambda line,flush:endpoint.sendall((line+"\n").encode()),create=True),
                 patch.object(ops,"subprocess",docker), patch.object(workspace,"preflight",preflight),
                 patch.object(ops,"status",return_value=dict(ready=True,live_enabled=True,
                    installation=target,release=dict(source_revision=revision)))):
                return ops.connection_channel(project,"18765")
        (root/"custody.json").write_text(json.dumps(dict(snapshot(D(12),0),wallet=WALLET,settlements=[])))
        def read(request):
            if request.url.path=="/api/geoblock":
                return httpx.Response(200,json=dict(country="FI",blocked=False,ip="203.0.113.1"))
            return wire(request)
        stack.enter_context(sdk_wire(read))
        async def public(_,method,**query):
            if method=="get_market":
                assert query=={"slug":"synthetic"}
                result = SimpleNamespace(version="v2",slug="synthetic",condition_id=CONDITION,
                    outcomes=SimpleNamespace(yes=SimpleNamespace(position_id="8090"),no=SimpleNamespace(position_id="8091")),
                    state=SimpleNamespace(active=True,closed=False,archived=False,neg_risk=False,
                                          accepting_orders=True,enable_order_book=True),
                    trading=SimpleNamespace(fees_enabled=True,taker_delay_ms=0,minimum_order_size=D(1),
                        minimum_tick_size=D(".01"),fee_schedule=SimpleNamespace(taker_only=True,rate=D(".01"),
                                                                             rebate_rate=D(".15"),exponent=1)))
            else:
                assert method=="get_order_book" and query=={"asset_id":"8090"}
                result = SimpleNamespace(asset_id="8090",condition_id=CONDITION,neg_risk=False,min_order_size=D(1),
                    tick_size=D(".01"),timestamp=datetime.now(UTC),hash="book",
                    asks=[SimpleNamespace(price=D(".50"),size=D(20))],bids=[SimpleNamespace(price=D(".49"),size=D(20))])
            return result,session.now()
        stack.enter_context(patch.object(public_books,"public_read",public))
        def monitor(runner):
            try:
                subject = connected.result(timeout=10)
                assert subject==runner.subject and not runner.universe and tunnel.fileno()==-1
                assert runner.grant.wallet==WALLET and runner.grant.address.lower()==SIGNER.lower()
                assert runner.owner.operation==operation
                try:
                    session.take_signing(remote,writer,message)
                except FileNotFoundError:
                    pass
                else:
                    raise AssertionError("Replayed signing request")
                if previous:
                    assert runner.limit.generation==2 and len(exchange.attempts)==1
                    result.set_result(subject)
                    return
                assert not exchange.lookups and not exchange.attempts
                peer = app.state.order_host.receiver(runner.subject)
                assert peer.grant.monitor==writer and not peer.grant.assets and not exchange.attempts
                time.sleep(.002)
                market = venue.observation(peer,{draft["id"]:draft})
                row = dict(market["signals"][draft["id"]],slug="synthetic",transaction="0x"+"7"*64,
                           book=market["venue"]["book"])
                async def missing(_,config,floor,inventory,*,needs_book):
                    return [dict(row,asset=str(9000+i),slug="missing-"+str(i),
                                 transaction="0x"+format(100+i,"064x")) for i in range(access.SCOPE_LIMIT)],False
                with (patch.object(shadow_public,"activity_rows",missing),
                      patch.object(public_books,"public_read",side_effect=TimeoutError) as failed):
                    runner.observe(peer,False)
                assert failed.await_count==access.SCOPE_LIMIT and not runner.universe and not runner.selections
                assert len(runner.coverage.waiting)==access.SCOPE_LIMIT and not exchange.attempts
                assert all(w.reason=="market" for w in runner.coverage.waiting)
                async def activity(_,config,floor,inventory,*,needs_book):
                    assert config["leader"]==leader and needs_book(row)
                    outside = dict(row,leader="0x"+"f"*40,asset="8091",outcome_index=1)
                    assert not needs_book(outside)
                    expensive = dict(row,asset="8091",outcome_index=1,price="0.65",transaction="0x"+"6"*64)
                    return [outside,expensive,row],False
                with patch.object(shadow_public,"activity_rows",activity):
                    runner.observe(peer,False)
                assert list(runner.universe)==list(runner.selections)==["8090"]
                assert [(w.asset,w.reason) for w in runner.coverage.waiting]==[("8091","market")]
                assert len(runner.snapshot.admissions)==1 and not exchange.attempts
                assert session.decide(peer,runner.snapshot,False)==[]
                pending = orders.pending(writer=writer)
                if not pending:
                    with connect() as db:
                        skipped = db.execute("""SELECT evidence#>>'{skip,reason}' FROM execution_events
                            WHERE wallet=%s AND evidence->>'kind'='copy_skip'""",(WALLET,)).fetchall()
                    raise AssertionError(("Missing reservation",skipped))
                identity, = pending
                exchange.identity = identity
                with connect() as db:
                    status,approved = execution.original(db,runner.subject,identity)
                    assert status=="reserved" and D(approved["reserve"])==D("5.05")
                    assert approved["admission"]==runner.snapshot.admissions[0] and approved["writer"]==writer
                    assert approved["venue"]["signal"]["leader"]==leader
                assert runner.refresh()
                deadline = time.monotonic()+7
                while time.monotonic()<deadline:
                    with connect() as db:
                        receipt = execution.latest_link(db,runner.subject,identity)
                    if receipt:
                        break
                    time.sleep(.05)
                assert receipt and receipt["venue_order"]==exchange.accepted
                assert receipt["review"]==execution.approval_stamp(lifetime,approved)
                assert execution.native_fills(approved,receipt)=={exchange.trade:(D(10),D(".50"),D(".025"))}
                assert exchange.lookups and all(CONDITION in query for query in exchange.lookups)
                attempt, = exchange.attempts
                assert attempt["status"]=="uncertain" and D(attempt["reserve"])==D("5.05")
                assert (attempt["wallet"],attempt["token"],attempt["maker"],attempt["taker"],attempt["signature"])==(
                    WALLET,"8090","5000000","10000000",3)
                result.set_result(subject)
            except BaseException as error:
                result.set_exception(error)
        stack.enter_context(patch.object(session.Session,"watch",monitor))
        def factory(grant,secret,instruments,*,future):
            assert not instruments and future and secret==SYNTHETIC and grant.wallet==WALLET
            return order_fixture.routed_node(exchange.server_port,grant,secret,instruments,future=True)
        def finish():
            with tunnel, tunnel.makefile("rb") as replies:
                assert replies.readline(16)==b"ready\n"
                tunnel.sendall(SYNTHETIC.encode()+b"\n")
                assert replies.readline(16)==b"review\n"
                receipt = access.ConnectionReceipt.model_validate(post("finish-live-connection",ticket))
                row = receipt.account
                assert row.wallet==WALLET and wallet._grant(row).address.lower()==SIGNER.lower()
                assert browser.post("/api/finish-live-connection",json=ticket).status_code==409
                subject = access.Subject(lifetime=lifetime,wallet=WALLET,session=row.session,revision=row.revision)
                plan = dict(subject=subject.model_dump(),maximum="12.00",fees="0.50",
                            automatic=True,future=True,members=[member])
                review = post("allocation-review",plan)
                if previous:
                    assert row.session!=previous.session and not review.get("permission")
                    book = post("orders",plan["subject"])
                    assert book["paused"] and not book["ready"] and len(book["records"])==1
                    held, = book["records"]
                    assert held["status"]=="uncertain" and D(held["reserve"])==D("5.05")
                else:
                    assert review["permission"]["future"] and not exchange.attempts
                    approval = dict(plan=plan,reference=review["reference"],request=ref(),
                                    mandate=review["permission"]["mandate"])
                    assert post("allocation-confirm",approval)["mandate"]==approval["mandate"]
                assert browser.post("/api/sign-out").status_code==200
                assert browser.post("/api/orders",json=plan["subject"]).status_code==403
                browser.close()
                tunnel.shutdown(socket.SHUT_WR)
                assert replies.read(1)==b"" and relay.result(timeout=2)==0
            assert all(SYNTHETIC.encode() not in path.read_bytes() for path in root.rglob("*") if path.is_file())
            return subject
        previous = None
        for operation in operations:
            browser = TestClient(app,base_url="http://localhost",headers={"origin":"http://localhost"})
            def post(route,body):
                response = browser.post("/api/"+route,json=body)
                assert response.status_code==200,(route,response.status_code)
                return response.json()
            _,code = panel.issue(login.directory)
            signed = post("sign-in",dict(installation=target,code=code))
            browser.headers.update({"Authorization":"Bearer "+signed["bearer"],"X-PolySia-Installation":target})
            if previous:
                held, = post("orders",previous.model_dump())["records"]
                assert held["status"]=="uncertain" and D(held["reserve"])==D("5.05")
            plan = host.ConnectionPlan(lifetime=lifetime,operation=operation,scope=scope,replace=previous)
            with patch.object(accounts,"order_capability",return_value=True):
                ticket = post("live-connection",plan.model_dump(exclude_none=True))
            tunnel,endpoint = socket.socketpair()
            tunnel.settimeout(12)
            endpoint.settimeout(15)
            relay = pool.submit(channel,endpoint)
            tunnel.sendall(f"connect {target} {revision}\n".encode())
            result = Future()
            with supervisor.accept()[0] as remote:
                message = (root/"connect.pending").read_bytes()
                request = host.SigningRequest.model_validate_json(message)
                assert request.operation==operation and request.writer==writer
                assert request.signer==(SIGNER.lower() if previous else None)
                for change in (dict(writer=ref()),dict(session=ref()),dict(panel="d"*64)):
                    try:
                        session.take_signing(remote,writer,request.model_copy(update=change).model_dump_json().encode())
                    except execution.Withheld:
                        pass
                    else:
                        raise AssertionError("Mismatched connection accepted")
                connected = pool.submit(finish)
                session.serve(remote,writer,factory)
                previous = result.result(timeout=1)
        assert len(exchange.attempts)==1


if __name__=="__main__":
    isolated()
    with ExitStack() as stack:
        install_files(stack,venue.ROOT)
        stack.enter_context(sdk_wire(wire))
        market = Market()
        order_fixture.supervise(venue.ROOT,market.launch,market.stop,refresh=market.refresh)
