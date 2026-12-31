"""Isolated native IOC and independently held order evidence. No external transport."""
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal as D
from unittest import TestCase, skipUnless
from uuid import uuid4
from threading import Barrier, Event

from tests import historical_orders as historical
from polysia import account_access as access, execution as run
from polysia.foundation import connect, database_instance
from tests.account_peer import Peer, sdk_wire
from tests.qa_database import database_enabled
from tests.research_fixture import save_draft, save_selection
from tests.test_strategy_policy import RULE, START, action, window


def ref():
    return str(uuid4())


class Receiver(Peer):
    lost = False
    coverage = True
    generation = 1

    def __init__(self):
        super().__init__()
        self.actor = ref()
        self.accounts[0].wallet = "0x11111111"+uuid4().hex
        self.orders_seen = {}
        self.admissions = []
        self.after = lambda:None
        self.cash,self.held = "5.00","0.40"
        self.serial = 1
        self.scope = None
        self.debits = []

    def account_snapshot(self,subject):
        return dict(subject=dict(subject.model_dump(),session=self.scope or subject.session),
                    revision=self.serial,complete=self.coverage,debited=self.debits)

    def balance(self,row,check):
        return dict(super().balance(row,check),cash=self.cash,reserved=self.held)

    def section(self,row,section,check):
        result = dict(super().section(row,section,check),complete=self.coverage)
        if hasattr(self,"owned"):
            result["holdings"].append(dict(asset=self.grant.assets[0],shares=self.owned))
        return result

    def mandate(self,subject):
        return self.grant

    def owns(self,grant):
        return self.allowed and self.grant.reference==grant.reference

    def controls(self,subject):
        return self.allowed and subject.wallet==self.accounts[0].wallet

    def opportunity(self,subject,draft):
        assert self.controls(subject) and draft in self.grant.strategies
        return self.venue

    def admission_snapshot(self,_,asset=None):
        return self.venue.model_dump(exclude_unset=True)

    def accepts(self,subject,identity,generation,receive):
        self.after()
        if not self.controls(subject) or self.generation!=generation or identity in self.admissions:
            return False
        receive()
        self.admissions.append(identity)
        return True

    def observe_native(self,subject,identity,result):
        assert self.admissions.count(identity)==1 and identity not in self.orders_seen
        assert result["events"].count("OrderSubmitted")==1
        self.orders_seen[identity] = dict(identity=identity,wallet=subject.wallet,session=subject.session,
            venue_order=ref(),asset=self.venue.signal.asset,condition=self.venue.signal.condition,
            currency="pUSD",terminal=False,complete=True,authoritative=True,
            cumulative=str(sum(D(f["size"]) for f in result["fills"])),
            fills=[dict(trade=f["trade_id"],price=f["price"],size=f["size"],fee=f["fee"],
                        state="matched",balance_verified=False) for f in result["fills"]])
        if self.lost:
            raise TimeoutError

    def readback(self,subject,identity):
        return self.orders_seen[identity]


def prepare(peer, drafts, *, asset="77", host=False, rights=None, turnover="4.60", ceiling="4.60", per_order=None, exposure=None):
    account = peer.accounts[0]
    with connect() as db:
        lifetime = database_instance(db)
    subject = access.Subject(wallet=account.wallet,lifetime=lifetime,session=account.session,revision=0)
    selection = access.decide(peer,access.Decision(**subject.model_dump(),action="connect",operation=ref()))
    subject.revision = selection.revision
    peer.grant = run.Mandate(environment="isolated",wallet=account.wallet,network="Polygon",
        session=account.session,signer=account.signer,reference=ref(),expires_ms=START+360000,
        generation=1,route=ref(),host_intervention=host,entries=4,per_order=per_order or ceiling,maximum=ceiling,fees="0.50",
        account_usd=exposure,loss=ceiling,turnover=turnover,assets=[asset]+([peer.other_asset] if hasattr(peer,"other_asset") else []),actions=rights or ["increase","reconcile"],
        strategies={row["id"]:row["terms_id"] for row in drafts})
    run.provision(peer,subject)
    return subject


def route_check(peer,at,blocked=False):
    import asyncio
    import httpx
    from polysia.public_http import executor_restriction

    def resource(request):
        assert str(request.url)=="https://polymarket.com/api/geoblock"
        return httpx.Response(200,json=dict(country="FI",blocked=blocked,ip="203.0.113.1"))

    return run.RouteCheck.model_validate(asyncio.run(executor_restriction(
        peer.grant.route,at,transport=httpx.MockTransport(resource))))


def observation(peer,leader,**changes):
    now = START+240000
    signal = dict(action(now),id=ref(),leader=leader,price="0.50",shares="11",outcome_index=0)
    fields = dict(environment="isolated",route=peer.grant.route,generation=1,
                  restriction=route_check(peer,changes.get("earliest_ms",now+100)-1),
                  status="open",fee_rate="0.02",cash_min="1",signal=signal,
                  earliest_ms=now+100,latest_ms=now+105,expires_ms=now+5000,route_expires_ms=now+60000,
                  quantity_bound=True, book=dict(ask="0.50",ask_size="2",bid="0.49",bid_size="20",
                        minimum="5",tick="0.01",source_ms=now+20,received_ms=now+30))
    return run.Venue.model_validate(fields | changes)


class SpendReceiver(Receiver):
    """Independent synthetic wallet and market for the provider-size branch."""
    qualified = True

    def account_snapshot(self,subject):
        return dict(super().account_snapshot(subject),buy_approved=True,sell_approved=self.grant.assets)

    def writer_session(self):
        return self.grant.route if self.qualified else None

    def ready_for_dispatch(self, subject, grant, release):
        return (self.qualified and self.controls(subject) and self.owns(grant)
                and release["source_revision"] == grant.revision)

    def offer(self, drafts, *, maximum="12.00", weights=None, asset="8090", host=False, sales=False, additional=()):
        with connect() as db:
            lifetime = database_instance(db)
        row = self.accounts[0]
        subject = access.Subject(wallet=row.wallet,lifetime=lifetime,session=row.session,revision=0)
        linked = access.decide(self, access.Decision(**subject.model_dump(),action="connect",operation=ref()))
        subject.revision = linked.revision
        now = START+240000
        self.grant = run.ImmediateMandate(environment="provider",wallet=row.wallet,network="Polygon",
            session=row.session,signer=row.signer,reference=ref(),expires_ms=now+60000,generation=1,route=ref(),
            entries=4,per_order="6.00",maximum=maximum,fees="0.50",turnover=maximum,
            loss=maximum,assets=[asset],actions=["increase","reconcile"],weights=weights or {},
            strategies={d["id"]:d["terms_id"] for d in drafts},activation_ms=now-30000,
            manual=True,run=ref(),revision=run.installed_release()["source_revision"],host_intervention=host)
        self.venue = run.ImmediateQuote(environment="provider",route=self.grant.route,generation=1,
            restriction=route_check(self,now),status="open",fee_rate="0.01",cash_min="1.00",
            earliest_ms=now+100,latest_ms=now+105,expires_ms=now+5000,route_expires_ms=now+60000,
            quantity_bound=False,asset=asset,outcome_index=0,condition="0x"+"1"*64,neg_risk=False,protocol="v2",
            book=dict(ask="0.50",ask_size="20",bid="0.49",bid_size="20",minimum="1",tick="0.01",
                      source_ms=now+20,received_ms=now+30))
        self.cash, self.held = "12.00", "3.00"
        self.open_buy = dict(original_size="8",size_matched="2",price="0.50")
        self.grant.assets.extend(additional)
        if sales:
            self.grant.actions.append("reduce")
            self.grant.per_order = "10.00"
        run.provision(self,subject)
        return subject

    def dispatched_buy(self, *, sales=False, foreign_wallet=None):
        from polysia import execution_orders as desk
        peer = self
        subject = peer.offer([], sales=sales, maximum="20.00" if sales else "12.00")
        instruction, key, trade = peer.manual("8" if sales else "4"), ref(), ref()
        venue = "0x"+uuid4().hex+uuid4().hex
        approved, proof = run.review_immediate(peer,subject,instruction,key)
        run.review_immediate(peer,subject,instruction,key,review=proof)
        desk.deliver(peer,key,lambda o,g:g.authorize(o,o["id"],o["size"],o["limit"]))

        def reconcile(size="5", *, fee="0.01", state="confirmed", resolves=None, foreign=False, terminal=True):
            empty = size=="0"
            cancelled = D(size)*D("0.4") < D(approved["order"]["signed"]["amount"])
            events = ["OrderSubmitted","OrderAccepted"]
            if not empty:
                events.append("OrderFilled")
            if cancelled:
                events.append("OrderCanceled")
            facts = dict(size=size,price="0.4",fee=fee)
            peer.native_receipt = lambda *_: dict(intent=key,review=proof,wallet=subject.wallet,
                grant_revision=approved["grant_revision"],venue_order=venue,cancelled=cancelled,
                result=dict(status="CANCELED" if cancelled else "FILLED",events=events,
                    fills=[] if empty else [dict(trade_id=trade,**facts)]))
            peer.readback = lambda *_: dict(wallet=foreign_wallet if foreign else subject.wallet,
                session=subject.session,identity=key,venue_order=venue,asset="8090",
                condition=approved["condition"],currency="pUSD",terminal=terminal,complete=True,
                authoritative=True,cumulative=size,resolves=resolves,fills=[] if empty else [
                    dict(trade=trade,state=state,balance_verified=state=="confirmed",**facts)])
            desk.recover(peer,desk.ReconcileOrder(subject=subject,intent=key,operation=ref(),
                action="reconcile",mandate=peer.grant.reference))

        return peer,subject,key,reconcile

    def manual(self, nominal="10.00"):
        return run.ManualBuy(id=ref(),wallet=self.grant.wallet,asset=self.grant.assets[0],
                             limit="0.50",nominal=nominal,maximum="6.00")


def stopped_provider(mixed, settled=False, inspect_receipt=None):
    peer = SpendReceiver()
    leader = "0x77777777"+uuid4().hex
    drafts = []
    if mixed:
        save_selection(dict(address=leader,name="Recovery member"))
        drafts.append(save_draft(dict(id=ref(),revision=0,name="Recovery",
            address=leader,budget_usd="12.00",entry_usd="3.00",policy="hold_to_resolution")))
    subject = peer.offer(drafts,weights={d["id"]:"100" for d in drafts})
    if mixed:
        copied = run.CopyBuy(draft=drafts[0]["id"],signal=action(START+240000,id=ref(),
            leader=leader,asset="8090",price="0.50",complete=True,outcome_index=0))
        for instruction in (peer.manual("4"),copied):
            key = ref()
            _, proof = run.review_immediate(peer,subject,instruction,key)
            run.review_immediate(peer,subject,instruction,key,review=proof)
        if settled:
            from polysia import execution_orders as desk
            def deliver(order,gate):
                gate.authorize(order,order["id"],order["size"],order["limit"])
            desk.deliver(peer,key,deliver)
            with connect() as db:
                _, approved = run.original(db,subject,key)
            trade, venue = ref(), "0x"+uuid4().hex+uuid4().hex
            order = approved["order"]
            size = str(D(order["signed"]["amount"])/D("0.4"))
            fee = approved["max_fee"]
            peer.native_receipt = lambda *_: dict(intent=key,review=proof,wallet=subject.wallet,
                grant_revision=approved["grant_revision"],venue_order=venue,cancelled=False,
                result=dict(status="FILLED",events=["OrderSubmitted","OrderAccepted","OrderFilled"],
                            fills=[dict(trade_id=trade,price="0.4",size=size,fee=fee)]))
            peer.readback = lambda *_: dict(wallet=subject.wallet,session=subject.session,identity=key,
                venue_order=venue,asset=order["asset"],condition=order["condition"],currency="pUSD",
                terminal=True,complete=True,authoritative=True,cumulative=size,
                fills=[dict(trade=trade,price="0.4",size=size,fee=fee,state="confirmed",balance_verified=True)])
            desk.recover(peer,desk.ReconcileOrder(subject=subject,intent=key,operation=ref(),
                                                action="reconcile",mandate=peer.grant.reference))
            if inspect_receipt:
                inspect_receipt(peer,subject,key)
        run.hold_copy(peer,subject,ref(),peer.grant.run,member=copied.draft)
    with connect() as db:
        owner = access.selected(peer,db,subject)
        run.restrict_connection(db,peer,subject,"stop",lambda:True)
    access.decide(peer,access.Decision(**subject.model_dump(),operation=owner.operation,action="revoke"))
    return peer,subject


class SignedOrder(TestCase):
    def test_owner_readiness_requires_installer_state_database_and_exclusive_writer(self):
        import fcntl
        import json
        import os
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from unittest.mock import patch
        from polysia import foundation, lifetime

        revision, instance, writer = "a"*40, ref(), ref()
        root = Path(self.enterContext(TemporaryDirectory()))
        path = root / lifetime.OWNER_FILE
        record = dict(role="owner", instance=instance, revision=revision, installation=uuid4().hex,
                      image="sha256:"+"b"*64, receipt="sha256:"+"c"*64)
        path.write_text(json.dumps(record))
        # Model the host UID in an unprivileged, network-disabled test container.
        lstat = Path.lstat
        def metadata(p):
            info = lstat(p)
            return os.stat_result((*info[:4], 0, *info[5:])) if p in (root, path) else info
        self.enterContext(patch.object(Path, "lstat", metadata))
        self.enterContext(patch.object(foundation, "WORKSPACE_STATE", root))
        self.enterContext(patch.object(foundation, "ORDER_RUNTIME", root))
        self.enterContext(patch.object(foundation, "installed_release", return_value=dict(
            source_revision=revision, packages={"polymarket-client":"sdk", "nautilus-trader":"engine"})))
        db = self.enterContext(patch.object(foundation, "database")).return_value.__enter__.return_value
        self.enterContext(patch.object(foundation, "storage_status", return_value=dict(ready=True)))
        db.execute.return_value.fetchone.return_value = (False,)
        identity = self.enterContext(patch.object(foundation, "database_instance", return_value=instance))
        self.enterContext(patch.dict(os.environ, {}, clear=True))
        self.assertFalse(foundation.live_profile())
        os.environ.update(POLYSIA_EXECUTION_MODE="live", POLYSIA_LIVE_ENABLED="true",
                          POLYSIA_LIVE_BINDING=lifetime.owner_binding(record,revision,{}))
        with (root/"heartbeat").open("w") as clock:
            clock.write(writer+"\n"+revision)
            clock.flush()
            self.assertFalse(foundation.status()["live_enabled"])
            fcntl.flock(clock, fcntl.LOCK_EX)
            for name in ("polysia-dev", "private", "polysia-r-"+"1"*30):
                os.environ["POLYSIA_ENVIRONMENT_NAME"] = name
                self.assertTrue(foundation.status()["live_enabled"])
                with self.assertRaises(ValueError):
                    foundation.require_nontrading()
                identity.return_value = ref()
                self.assertFalse(foundation.status()["live_enabled"])
                identity.return_value = instance
                for flags in ({"CI":"1"}, {"POLYSIA_TEST_DATABASE":"1"}):
                    with patch.dict(os.environ, flags), self.assertRaises(ValueError):
                        foundation.live_profile()
                for changes in (dict(role="restore"),dict(role="fixture"),dict(role="maintenance"),
                                dict(installation=uuid4().hex),dict(revision="d"*40),dict(role="ci")):
                    path.write_text(json.dumps(dict(record,**changes)))
                    with self.assertRaises(ValueError):
                        foundation.live_profile()
                path.write_text(json.dumps(record))
            (root/"workspace-hold.json").touch()
            self.assertFalse(foundation.status()["live_enabled"])
            path.unlink()
            with self.assertRaises(ValueError):
                foundation.live_profile()

    def test_protected_connection_requires_complete_scope_before_key(self):
        from datetime import UTC, datetime
        from types import SimpleNamespace as Record
        from unittest.mock import AsyncMock, MagicMock, patch
        from polysia import execution_host as host, execution_operator as operator, execution_session as session
        from polysia import public_http, public_sdk, public_books, foundation

        wallet, target, writer, revision = "0x"+"1"*40, ref(), ref(), "a"*40
        settings = dict(wallet=wallet, slug="first", asset="8090", outcome=0, maximum="10", per_order="5",
                        fees="1", entries=2, minutes=5, manual=True, automatic=False, reductions=False,
                        additional=[dict(slug="second", outcome=1, asset="8093")])
        sources = {}
        books = {}
        for index, slug in enumerate(("first", "second")):
            asset = str(8090+2*index)
            condition = "0x"+str(index+1)*64
            sources[slug] = Record(version="v2", slug=slug, condition_id=condition,
                outcomes=Record(yes=Record(position_id=asset), no=Record(position_id=str(int(asset)+1))),
                state=Record(active=True, closed=False, archived=False, neg_risk=False,
                             accepting_orders=True, enable_order_book=True),
                trading=Record(fees_enabled=True, taker_delay_ms=0, minimum_order_size=D(1),
                    minimum_tick_size=D(".01"), fee_schedule=Record(taker_only=True, rate=D(".07"),
                                                                  rebate_rate=0, exponent=1)))
            books[str(int(asset)+index)] = Record(asset_id=str(int(asset)+index), condition_id=condition,
                neg_risk=False, min_order_size=D(1), tick_size=D(".01"), timestamp=datetime.now(UTC),
                asks=[Record(price=D(".41"), size=D(10))], bids=[Record(price=D(".40"), size=D(10))], hash="book")
        client = MagicMock()
        client.__aenter__.return_value = client
        client.get_market = AsyncMock(side_effect=lambda slug: sources[slug])
        client.get_order_book = AsyncMock(side_effect=lambda asset_id: books[asset_id])
        def replace(obj, name, **options):
            return self.enterContext(patch.object(obj, name, **options))
        replace(public_sdk, "public_client", return_value=client)
        observe = public_books.immediate_market
        rates = []
        async def record_terms(*args):
            market = await observe(*args)
            if "fee_rate" in market:
                rates.append(market["fee_rate"])
            return market
        replace(public_books, "immediate_market", side_effect=record_terms)
        route = replace(public_http, "restriction", return_value={"blocked": False})
        replace(operator, "connect")
        replace(operator, "database_instance", return_value=target)
        capable = replace(operator, "order_capability", return_value=True)
        replace(foundation, "installed_release", return_value=dict(source_revision=revision))
        replace(host, "writer_session", return_value=writer)
        prompt = replace(session,"stage_signing",side_effect=EOFError)
        self.enterContext(patch("builtins.print"))
        def run_path():
            from io import BytesIO
            selected = host.FixedScope.model_validate(settings)
            self.assertEqual(selected.additional[0].asset,"8093")
            ticket = host.SigningRequest(action="connect",lifetime=target,session=ref(),operation=ref(),
                scope=selected,request=ref(),signer=None,release=revision,writer=writer,panel="e"*64,expires_ms=START)
            with patch.object(operator.sys,"stdin") as source:
                source.buffer = BytesIO(ticket.model_dump_json().encode()+b"\n")
                with self.assertRaises((EOFError,SystemExit)) as caught:
                    operator.connect_owner()
                self.assertEqual(source.buffer.read(),b"")
                raise caught.exception
        capable.return_value = False
        with self.assertRaisesRegex(ValueError,"installation"):
            run_path()
        prompt.assert_not_called()
        capable.return_value = True
        for rebate in (0, "0.15", D(".20")):
            for market in sources.values():
                market.trading.fee_schedule.rebate_rate = rebate
            prompt.reset_mock()
            client.get_market.reset_mock()
            rates.clear()
            with self.assertRaises(EOFError):
                run_path()
            prompt.assert_called_once()
            self.assertEqual(client.get_market.await_count, 2)
            self.assertEqual([run.taker_quote_fee(D(r), D(5), D(".4")) for r in rates],
                             [D(".084000"), D(".084000")])
        prompt.reset_mock()
        sources["second"].trading.fee_schedule.rate = None
        with self.assertRaisesRegex(SystemExit, "second outcome 2.*Missing taker rate"):
            run_path()
        prompt.assert_not_called()
        self.assertEqual(sources["first"].trading.fee_schedule.rate, D(".07"))
        sources["second"].trading.fee_schedule.rate = D(".07")
        with self.assertRaises(EOFError):
            run_path()
        prompt.assert_called_once()
        self.assertEqual(run.pricing.fill_totals([dict(size="5", price="0.40")])[2], D(".020000"))
        # Opposite outcomes share terms only inside one selection. Each leg
        # needs its own book and each subsequent sample must re-read the terms.
        books["8091"] = Record(**dict(vars(books["8090"]),asset_id="8091"))
        pair = [Record(slug="first",outcome=i,asset=str(8090+i)) for i in range(2)]
        client.get_market.reset_mock()
        client.get_order_book.reset_mock()
        operator.preflight(pair)
        sampled = public_sdk.protected_read(public_books.immediate_scope(client,pair))
        self.assertEqual([m["asset"] for m in sampled],["8090","8091"])
        self.assertEqual((client.get_market.await_count,client.get_order_book.await_count),(2,4))
        for selected in (pair,pair[::-1]):
            prior = books["8091"].bids
            books["8091"].bids = []
            healthy = public_sdk.protected_read(public_books.immediate_scope(client,selected,partial=True))
            self.assertEqual([m["asset"] for m in healthy],["8090"])
            books["8091"].bids = prior
        upcoming = Record(slug="second",outcome=1,asset="8093",when_open=True)
        sources["second"].state.accepting_orders = False
        with self.assertRaisesRegex(SystemExit,"Market closed"):
            operator.preflight([Record(slug="second",outcome=1,asset="8093")])
        choices = [pair[0],upcoming]
        initial = public_sdk.protected_read(public_books.immediate_scope(client,choices))
        self.assertIn("book",initial[0])
        self.assertNotIn("book",initial[1])
        sources["second"].state.accepting_orders = True
        opened = public_sdk.protected_read(public_books.immediate_scope(client,choices,partial=True))
        self.assertEqual(opened[1]["condition"],initial[1]["condition"])
        self.assertEqual(opened[1]["book"]["bid"],"0.4")
        upcoming.asset = "8094"
        changed = public_sdk.protected_read(public_books.immediate_scope(client,choices,partial=True))
        self.assertEqual([m["asset"] for m in changed],["8090"])
        route.return_value = {"blocked": True}
        prompt.reset_mock()
        with self.assertRaisesRegex(SystemExit, "Restricted execution route"):
            run_path()
        prompt.assert_not_called()
        market, book = sources["first"], books["8090"]
        for owner, field, invalid in ((market, "version", "v1"), (market.state, "closed", True),
                (market.state, "neg_risk", True), (market.trading, "taker_delay_ms", 50),
                (market.trading, "fees_enabled", False), (market.trading, "fee_schedule", None),
                (market.trading.fee_schedule, "exponent", 2), (market.trading.fee_schedule, "taker_only", False),
                (book, "tick_size", D(".1")), (book, "min_order_size", D(5)), (book, "bids", []),
                (book, "timestamp", datetime.fromtimestamp(1, UTC)), (book, "asset_id", "8091"),
                (book, "condition_id", "0x"+"3"*64)):
            with self.subTest(field=field), patch.object(owner, field, invalid), self.assertRaises(ValueError):
                public_sdk.protected_read(public_books.immediate_market(client, "first", 0, "8090"))

    def test_taker_component_controls(self):
        from types import SimpleNamespace
        from polymarket.models.clob.account import ClobTrade
        from tests.native_receiver import component_trade

        grant = SimpleNamespace(wallet="0x"+"1"*40, credentials=SimpleNamespace(key="fixture"))
        for case, gross, fee in (
                ("S1", "4", ".16800"), ("S2", "4.05", ".16866"), ("S3", "4.10", ".16926"),
                ("S4", "4.10", ".16933"), ("B1", "39.69", ".02153"), ("S5", "3.26", ".13515"),
                ("S6", "6.10", None), ("N1", None, None), ("N2", None, None)):
            with self.subTest(case=case):
                trade = component_trade(case, grant.wallet, "0x"+"8"*64, ref())
                order = dict(asset="8090", opposite_asset="8091", side=trade["side"], fee_rate="0.07",
                             limit="0.994" if case == "B1" else "0.40",
                             book={"tick": "0.001" if case == "B1" else "0.01"})
                def project():
                    leg, = access.ledger.legs(ClobTrade.model_validate(trade), grant)
                    size, price = D(leg.shares), D(leg.price)
                    charge = run.recovered_fee(order, size, price, leg._components)
                    return leg, size*price, charge, run.trade_cost(order, size, price, charge,
                                                                  components=leg._components)
                if fee is None:
                    with self.assertRaisesRegex(run.Withheld, "Unrepresentable" if case == "S6" else "component"):
                        project()
                    continue
                leg, principal, charge, cost = project()
                self.assertEqual((principal, charge), (D(gross), D(fee)))
                self.assertEqual(cost, principal + charge if case == "B1" else principal - charge)
                self.assertNotIn("components", leg.model_dump())
                trade["maker_orders"].reverse()
                self.assertEqual(project()[1:], (principal, charge, cost))
                trade["maker_orders"].pop()
                with self.assertRaisesRegex(run.Withheld, "Incomplete maker coverage"):
                    project()

    def test_native_trade_identity_is_scoped_and_unambiguous(self):
        trade = "0x" + "9"*64
        other = trade[:-1] + "a"
        values = (D(10), D(".5"), D(".025"))
        for suffix in ("12345678", "87654321"):
            venue = "0x" + "a"*56 + suffix
            alias = trade[:27] + "-" + suffix
            native = {alias: values}
            self.assertEqual(run.venue_fills(native, venue, {trade}), {trade: values})
            run.verify_coverage(native, {trade: values}, True, venue=venue)
            for keys in (set(), {alias}, {alias, trade}, {trade, other}):
                with self.assertRaises(run.Withheld):
                    run.venue_fills(native, venue, keys)
            with self.assertRaises(run.Withheld):
                run.verify_coverage(native, {trade: values}, True, venue="0x"+"0"*64)

    def test_incomplete_breakdown_keeps_other_statement_rows_and_original_terms(self):
        import asyncio
        from types import SimpleNamespace
        from polymarket.models.clob.account import ClobTrade
        from tests.native_receiver import component_trade

        grant = SimpleNamespace(wallet="0x"+"1"*40, credentials=SimpleNamespace(key="fixture"))
        def trade(case):
            return component_trade(case, grant.wallet, "0x"+"8"*64, ref())
        original, missing, rounded = trade("S1"), trade("S3"), trade("S3")
        missing["maker_orders"].pop()
        rounded["maker_orders"][0]["price"] = "0.4000000000000000000000000000000001"
        async def pages(second):
            yield SimpleNamespace(limit_reached=False, has_more=False, next_cursor=None,
                items=[ClobTrade.model_validate(row) for row in (original, second)])
        for second in (missing, rounded, trade("S6"), trade("S3")):
            rows, complete, more = asyncio.run(access.ledger.collect(pages(second), lambda: None,
                lambda item: access.ledger.statement_legs(item, grant), lambda leg:(leg.trade,leg.order), 512))
            self.assertEqual(rows[0].trade, original["id"])
            self.assertIsNone(more)
            self.assertTrue(access.ledger.compatible_components({"price":"0.40"}, "8090", rows[0]._components))
            if second in (missing, rounded) or second["size"]=="15":
                self.assertEqual((len(rows),complete), (1,False))
            else:
                self.assertEqual((len(rows),complete), (2,True))
                self.assertFalse(access.ledger.compatible_components({"price":"0.41"}, "8090", rows[1]._components))

    def test_immediate_buy_reports_signed_base_after_truncation(self):
        from polysia import execution_orders as desk
        approval = dict(environment="provider", venue=dict(environment="provider", quantity_bound=False,
            cash_min="1"), max_fee="1", reserve="76.74", order=dict(size="75.82", side="BUY", limit="0.999",
            time_in_force="IOC", book=dict(tick="0.001"), signed=dict(unit="pUSD", amount="75.74")))
        self.assertEqual(desk.original_shares(approval), D("75.81581"))
        # A better price buys more than either share figure without spending the ceiling.
        fill = dict(trade_id=ref(), size="76", price="0.996", fee="0.02119")
        receipt = dict(cancelled=False, result=dict(status="FILLED", fills=[fill],
            events=["OrderSubmitted", "OrderAccepted", "OrderFilled"]))
        trades = run.native_fills(approval, receipt)
        self.assertEqual(run.remaining_signed(approval, trades), D(".044"))
        fill["size"] = "76.05"
        with self.assertRaisesRegex(run.Withheld, "signed amount"):
            run.native_fills(approval, receipt)

    def test_interrupted_scan_boundary_uses_last_complete_cutoff(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        from polysia import execution_session as session
        grant = SimpleNamespace(activation_ms=START)
        for extra in (0, 1):
            runner = session.Session.__new__(session.Session)
            runner.coverage = None
            terms = {ref():{}}
            now = START+5000
            with (patch.object(session, "now", side_effect=lambda: now),
                  patch.object(session, "signals", side_effect=[{}, TimeoutError(), {}]) as feed,
                  patch.object(session.orders, "follow", side_effect=AssertionError("No send"))):
                runner.scan(grant, terms, [], set(), False)
                cutoff = runner.cutoff
                now += 5000
                with self.assertRaises(TimeoutError):
                    runner.scan(grant, terms, [], set(), False)
                self.assertEqual((runner.cutoff, runner.coverage.through_ms), (cutoff, cutoff))
                now = cutoff+run.pricing.MAX_DELAY_MS+extra
                if extra:
                    with self.assertRaises(run.Withheld):
                        runner.scan(grant, terms, [], set(), False)
                    self.assertEqual((runner.coverage.status, runner.cutoff, feed.await_count), ("gap", cutoff, 2))
                else:
                    self.assertEqual(runner.scan(grant, terms, [], set(), False), {})
                    self.assertEqual((runner.coverage.status, runner.cutoff), ("current", now))

    def test_leader_coverage_advances_without_orders_and_fences_a_gap(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        from polysia import execution_session as session
        grant = SimpleNamespace(activation_ms=START)
        now = START+5_000
        runner = session.Session.__new__(session.Session)
        runner.coverage = None
        member = ref()
        def scan():
            return runner.scan(grant,{member:{}},[],set(),False)
        with patch.object(session,"now",side_effect=lambda:now),patch.object(session,"signals") as signals, \
                patch.object(session,"connect",side_effect=AssertionError("idle scan must not write")):
            signals.return_value = {}
            self.assertIsNone(runner.coverage)
            for _ in range(2):
                scan()
                self.assertEqual((runner.coverage.status,runner.coverage.through_ms),("current",now))
                self.assertIsNone(runner.coverage.last_signal_ms)
                now += 5_000
            for issue in (TimeoutError(),run.Withheld("Incomplete leader window")):
                signals.side_effect = issue
                with self.assertRaises(type(issue)):
                    scan()
                self.assertEqual((runner.coverage.status,runner.coverage.through_ms),("interrupted",START+10_000))
                now += 5_000
            signals.side_effect = None
            signals.return_value = {member:SimpleNamespace(source_ms=START+12_000)}
            scan()
            self.assertEqual(runner.coverage.last_signal_ms,START+12_000)
            now += run.pricing.MAX_DELAY_MS
            signals.return_value = {}
            scan()
            self.assertEqual((runner.coverage.through_ms,runner.coverage.last_signal_ms),(now,START+12_000))
            now += run.pricing.MAX_DELAY_MS+1
            for _ in range(2):
                with self.assertRaises(run.Withheld):
                    scan()
                self.assertEqual(runner.coverage.status,"gap")
            self.assertEqual(signals.await_count,6)

    def test_member_gaps_are_sticky_without_fencing_an_independent_feed(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        from polysia import execution_session as session
        a,b = ref(),ref()
        grant = SimpleNamespace(activation_ms=START)
        runner = session.Session.__new__(session.Session)
        runner.coverage = None
        seen = []
        async def sample(grant,terms,lots,prior,floors,*,paused,failed,held):
            seen.append(set(floors))
            if a in floors:
                failed.add(a)
            return {b:[SimpleNamespace(source_ms=clock-1)]}
        with patch.object(session,"signals",sample),patch.object(session,"now",side_effect=lambda:clock):
            for elapsed in (5000,20000,31000,40000):
                clock = START+elapsed
                self.assertEqual(list(runner.scan(grant,{a:{},b:{}},{},set(),False)),[b])
                self.assertEqual(runner.windows[b],clock)
                self.assertEqual(runner.coverage.held_members,{a:"gap" if elapsed>30000 else "interrupted"})
            self.assertEqual(seen,[{a,b},{a,b},{b},{b}])

    def test_same_member_protections_and_leader_action_are_priced_once_in_either_order(self):
        from types import SimpleNamespace as Record
        from unittest.mock import AsyncMock, patch
        from polysia import execution_session as session
        key,leader = ref(),"0x"+"7"*40
        grant = Record(run=ref(),reference=ref(),actions=["increase","reduce"],monitor=ref(),strategies={key:ref()},
                       activation_ms=START,assets=["8090","8091","8092"])
        subject = Record(lifetime=ref(),wallet="0x"+"4"*40)
        peer = Record(subject=subject,grant=grant,writer_session=lambda:grant.monitor)
        lots,quotes = {},[]
        for asset in grant.assets[:2]:
            lots[ref()] = Record(pending=False,asset=asset,purchased=D(4),remaining=D(3),cost=D(2),
                last_source=START,approval=dict(mandate=grant.reference,draft=key,venue=dict(signal=dict(leader=leader)),
                    terms=dict(rules=dict(stop_loss="10",sell_floor="0.40"))))
            quotes.append(Record(asset=asset,condition="0x"+"2"*64,outcome_index=0,
                                 book=Record(bid="0.45",source_ms=START+40,received_ms=START+50)))
        buy = Record(id=ref(),side="BUY",asset="8092",leader=leader,complete=True,source_ms=START+10,
                     received_ms=START+50)
        runner = session.Session.__new__(session.Session)
        runner.owner,runner.coverage = subject,None
        with (patch.object(run,"usage",return_value=([],{})),patch.object(run,"copy_lots",return_value=lots),
              patch.object(run,"immediate_terms",return_value=({key:{}},{})),
              patch.object(session,"now",return_value=START+55),
              patch.object(session,"signals",return_value={key:[buy]}),
              patch.object(session.orders,"follow") as follow):
            for ordered in (quotes,quotes[::-1]):
                for refused in (False,True):
                    other = Record(asset="8092",book=Record(bid="0.49"))
                    runner.sample = AsyncMock(return_value=Record(quotes=lambda:[*ordered,other],signals={},sale_unknown=[]))
                    follow.reset_mock()
                    follow.side_effect = [None,"accepted"] if refused else ["accepted"]
                    runner.observe(peer,False)
                    self.assertEqual([call.args[2].asset for call in follow.call_args_list],
                                     ["8090","8091"] if refused else ["8090"])
                    self.assertEqual({s.asset for s in runner.snapshot.signals[key]},set(grant.assets))
                    self.assertEqual([h.asset for h in runner.coverage.waiting],
                                     ["8092"] if refused else ["8091","8092"])
                    self.assertTrue(all(h.reason=="reprice" for h in runner.coverage.waiting))
            # The first protection lacks its token proof. The other may act once.
            for missing,expected in ((["8090"],"8091"),([],"8090")):
                runner.sample = AsyncMock(return_value=Record(quotes=lambda:[*quotes,other],signals={},sale_unknown=missing))
                follow.reset_mock()
                follow.side_effect = ["accepted"]
                runner.observe(peer,False)
                self.assertEqual([call.args[2].asset for call in follow.call_args_list],[expected])
                self.assertEqual([h.asset for h in runner.coverage.waiting if h.reason=="sale"],missing)

    def test_batch_selects_authorized_sale_before_a_paused_or_superseded_buy(self):
        from types import SimpleNamespace
        from polysia.execution_session import trades
        from polysia.strategy_policy import EXIT_ON_LATER_SALE
        grant = SimpleNamespace(wallet="0x"+"1"*40,assets=["77"],actions=["increase","reduce"])
        terms = dict(address="0x"+"7"*40,policy=EXIT_ON_LATER_SALE)
        book = dict(ask="0.50",ask_size="20",bid="0.49",bid_size="20",
                    minimum="5",tick="0.01",source_ms=START+1020,received_ms=START+1030)
        buy = action(START+10,transaction="0x"+"2"*64,leader=terms["address"],outcome_index=0,book=book)
        sale = dict(buy,side="SELL",transaction="0x"+"3"*64,source_ms=START+1010,received_ms=START+1010)
        def choose(rows,paused=False,prior=(),inventory=("77",)):
            selected = list(trades(grant,terms,inventory,prior,START,rows,paused))
            self.assertLessEqual(len(selected),1)
            return selected[0] if selected else None
        self.assertEqual(choose([buy]).side,"BUY")
        self.assertIsNone(choose([buy],paused=True))
        for paused in (False,True):
            for rows in ([buy,sale],[sale,buy],[buy,dict(sale,source_ms=buy["source_ms"])]):
                selected = choose(rows,paused)
                self.assertEqual(selected.side,"SELL")
                self.assertIsNone(choose(rows,paused,prior=[selected.id]))
                self.assertIsNone(choose(rows,paused,inventory=()))
        self.assertEqual(choose([dict(buy,book=None),sale],paused=True).side,"SELL")
        terms["policy"] = "hold_to_resolution"
        self.assertEqual(choose([buy,sale]).side,"BUY")

    def test_scoped_leader_identity_and_protection_use_the_current_settled_lot(self):
        from types import SimpleNamespace
        from polysia.execution_session import trade_reference, protections
        leader,key,asset = "0x"+"7"*40,ref(),"8090"
        grant = SimpleNamespace(wallet="0x"+"1"*40,run=ref(),reference=ref(),monitor=ref(),actions=["reduce"])
        row = dict(asset=asset,transaction="0x"+"8"*64)
        first = trade_reference(grant,leader,row)
        grant.run,grant.reference = ref(),ref()
        self.assertEqual(first,trade_reference(grant,leader,dict(row,price="0.55",source_ms=START)))
        self.assertNotEqual(first,trade_reference(grant,leader,dict(row,transaction="0x"+"1"*64)))
        lot = SimpleNamespace(pending=False,asset=asset,purchased=D(4),remaining=D(3),cost=D(2),
            last_source=START,approval=dict(mandate=grant.reference,draft=key,venue=dict(signal=dict(leader=leader)),
                terms=dict(rules=dict(stop_loss="10",sell_floor="0.40"))))
        book = SimpleNamespace(bid="0.46",source_ms=START+40,received_ms=START+50)
        quote = SimpleNamespace(asset=asset,condition="0x"+"2"*64,outcome_index=0,book=book)
        lots = {ref():lot}
        self.assertFalse(protections(grant,lots,quote,set()))
        book.bid = "0.45"
        tick, = protections(grant,lots,quote,set())[key]
        self.assertEqual((tick.side,tick.leader,tick.received_ms),("TICK",leader,START+50))
        self.assertFalse(protections(grant,lots,quote,{tick.id}))
        lot.pending = True
        self.assertFalse(protections(grant,lots,quote,set()))
        lot.pending,grant.reference = False,ref()
        self.assertFalse(protections(grant,lots,quote,set()))

    def test_manual_sale_requires_its_original_settled_lot_and_fee_limit(self):
        from types import SimpleNamespace
        grant = SimpleNamespace(wallet="0x"+"7"*40,run=ref(),reference=ref())
        quote = SimpleNamespace(condition="0x"+"1"*64,outcome_index=0,fee_rate="0.01")
        key, retired = ref(),ref()
        instruction = run.ManualSell(id=ref(),wallet=grant.wallet,asset="8090",nominal="3",
                                     limit="0.49",maximum_fee="0.0075",opening=key)
        purchase = dict(wallet=grant.wallet,origin="manual",instruction={},mandate=grant.reference,
                        run=grant.run,order=dict(asset="8090",side="BUY"),condition=quote.condition,
                        venue=dict(outcome_index=0))
        sale = dict(purchase,instruction={"opening":key},order=dict(asset="8090",side="SELL"))
        fills = {key:{"t":dict(kind="settled",quantity="4")},retired:{"s":dict(kind="settled",quantity="1")}}
        def exit(first=purchase,status="closed",**changes):
            entries = [(key,None,"closed",0,first),(retired,None,status,0,sale)]
            return run.manual_exit(entries,fills,grant,instruction.model_copy(update=changes),quote)
        self.assertEqual(exit()[:3],(3,D(".49"),D(".0075")))
        for invalid in [dict(first=dict(purchase,run=ref())),dict(first=dict(purchase,origin="copy")),
                        dict(status="settling"),dict(nominal="3.01"),dict(maximum_fee=".00749"),dict(opening=ref())]:
            with self.subTest(case=invalid), self.assertRaises(run.Withheld):
                exit(**invalid)

    def test_receipt_uses_the_reviewed_unit_and_preserves_the_isolated_cap(self):
        order = dict(side="BUY", size="10", limit="0.50", book={"tick":"0.01"})
        review = dict(environment="isolated", order=order, reserve="5.05", max_fee="0.05")
        def filled(size, price, fee="0.05"):
            return dict(cancelled=False, result=dict(events=["OrderSubmitted","OrderFilled"],
                status="FILLED", fills=[dict(trade_id="a", size=size, price=price, fee=fee)]))

        improved = filled("12.50","0.40")
        self.assertIn("a",run.native_fills(review, filled("10","0.50")))
        with self.assertRaises(run.Withheld):
            run.native_fills(review, improved)
        signed = dict(order, signed=dict(unit="pUSD",amount="5.00"),time_in_force="IOC")
        venue = dict(environment="provider", quantity_bound=False, cash_min="1")
        checked = dict(review, environment="provider", order=signed, venue=venue)
        result = run.native_fills(checked, improved)
        self.assertEqual(run.trade_cost(order, *result["a"]), D("5.05"))
        self.assertEqual(run.remaining_signed(checked, result),0)
        for invalid in [filled("12.60","0.40"), filled("10","0.51"), filled("10","0.50","0.06")]:
            with self.assertRaises(run.Withheld):
                run.native_fills(checked, invalid)
        for changed in [dict(venue=dict(venue,quantity_bound=True)),dict(venue=dict(venue,cash_min="5.01")),
                        dict(order=dict(signed, signed=dict(unit="shares",amount="10"))),
                        dict(order=dict(signed,time_in_force="GTC")),dict(reserve="5.04")]:
            with self.assertRaises(run.Withheld):
                run.native_fills(checked | changed, improved)
        self.assertEqual(run.pricing.immediate_spend(D("10.01"),D("0.509")),D("5.09"))


@skipUnless(database_enabled("POLYSIA_TEST_DATABASE"),"isolated account and order records")
class InstalledWriter(TestCase):
    def test_owner_signer_and_later_market_share_one_native_session(self):
        import subprocess
        import sys
        from tests.native_receiver import isolated
        isolated()
        subprocess.run([sys.executable,"-m","tests.native_receiver","future"],check=True,
                       stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=40)

    def test_supervisor_revokes_before_one_shared_shutdown_deadline(self):
        from contextlib import ExitStack
        from pathlib import Path
        import socket
        import subprocess
        from tempfile import TemporaryDirectory
        import time
        from unittest.mock import patch
        from polysia import execution_host as host, execution_worker as worker

        real_child = subprocess.Popen
        for count in (1, 3):
            children = []
            def launch(*args, **kwargs):
                child = real_child(*args, **kwargs)
                children.append(child)
                return child
            with (self.subTest(count=count), TemporaryDirectory() as folder, ExitStack() as stack,
                  patch.object(host, "WRITER", Path(folder)), patch.object(subprocess, "Popen", launch)):
                stopping = Event()
                with worker.supervision(stopping):
                    deadline = time.monotonic()+8
                    while not (writer := host.writer_session(host.WRITER)):
                        self.assertLess(time.monotonic(), deadline)
                        time.sleep(.02)
                    # Hold the signing console open without ever supplying a key.
                    for _ in range(count):
                        channel = stack.enter_context(socket.socket(socket.AF_UNIX))
                        channel.connect(host.control_address(writer))
                    while len(children) != count:
                        self.assertLess(time.monotonic(), deadline)
                        time.sleep(.02)
                    start = time.monotonic()
                    stopping.set()
                    while host.writer_session(host.WRITER):
                        self.assertLess(time.monotonic()-start, 1)
                        time.sleep(.02)
                    self.assertTrue(all(child.poll() is None for child in children))
                    if count == 1:
                        channel.shutdown(socket.SHUT_WR)
                self.assertLess(time.monotonic()-start, 8)
                self.assertTrue(all(child.poll() is not None for child in children))
                if count > 1:
                    self.assertEqual([child.returncode for child in children], [-9]*count)

    def test_slow_native_call_leaves_one_sender_and_continues_observations(self):
        from threading import Event
        from tempfile import TemporaryFile
        from unittest.mock import patch
        from polysia import execution_orders as desk
        from tests import order_fixture as worker
        launched, observed, stopping = Event(), Event(), Event()
        identity = ref()
        def refresh():
            if launched.is_set():
                observed.set()
        def send(key):
            self.assertEqual(key,identity)
            self.assertFalse(launched.is_set())
            launched.set()
            self.assertTrue(observed.wait(5))
            stopping.set()
        with TemporaryFile() as clock, patch.object(desk,"pending_window",return_value=[(1,identity)]) as queue:
            worker.run_queue(clock,ref(),send,stopping,refresh)
            queue.assert_called_once()
            self.assertTrue(observed.is_set())

    def test_idle_exit_fences_approval_and_replacement_only_sends_its_own_work(self):
        import json
        import os
        from pathlib import Path
        import signal
        import subprocess
        import sys
        from tempfile import TemporaryDirectory
        import time
        from unittest.mock import patch
        from tests import installed_orders as venue
        from polysia import execution_orders as desk

        root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.object(venue,"ROOT",root))
        venue.seed()
        owner = venue.Controlled()
        with connect() as db:
            directory = access.directory(owner,db)
        a,b = [access.Subject(lifetime=directory.lifetime,session=r.session,wallet=r.wallet,revision=r.revision)
               for r in sorted(directory.accounts,key=lambda row:row.wallet)]
        for s in (a,b):
            self.addCleanup(Execution.cleanup,owner.receiver(s))

        def finish(process):
            if process.poll() is None:
                os.killpg(process.pid,signal.SIGKILL)
            process.wait(timeout=8)

        def wait_until(process,condition):
            end = time.monotonic()+35
            while not condition():
                self.assertIsNone(process.poll())
                self.assertLess(time.monotonic(),end)
                time.sleep(.05)

        def start():
            process = subprocess.Popen([sys.executable,"-m","tests.installed_orders","worker"],
                start_new_session=True, env=dict(os.environ,POLYSIA_TEST_VENUE=str(root)))
            self.addCleanup(finish,process)
            wait_until(process,lambda:owner.receiver(a).writer_session())
            return process

        idle = start()
        peer = owner.receiver(a)
        self.assertTrue(desk.report(peer,a).ready)
        first = peer.writer_session()
        key,cmd = ref(),peer.manual("4")
        _,proof = run.review_immediate(peer,a,cmd,key)
        idle.kill()
        self.assertEqual(idle.wait(timeout=8),-signal.SIGKILL)
        self.assertLess(time.time()-(root/"heartbeat").stat().st_mtime,5)
        self.assertFalse(desk.report(peer,a).ready)
        with self.assertRaises(run.Withheld):
            run.review_immediate(peer,a,peer.manual("4"),ref())
        with self.assertRaises(run.Withheld):
            run.review_immediate(peer,a,cmd,key,review=proof)
        self.assertEqual(desk.report(peer,a).records,[])
        self.assertNotIn(key,desk.pending())

        replacement = start()
        self.assertNotEqual(peer.writer_session(),first)
        with self.assertRaisesRegex(run.Withheld,"Review expired"):
            run.review_immediate(peer,a,cmd,key,review=proof)
        self.assertEqual(list(root.glob("*.venue")),[])
        fresh = owner.receiver(b)
        new,cmd = ref(),fresh.manual("4")
        _,proof = run.review_immediate(fresh,b,cmd,new)
        run.review_immediate(fresh,b,cmd,new,review=proof)
        output = root/(new+".done")
        wait_until(replacement,output.exists)
        self.assertEqual(len(json.loads(output.read_text())["attempts"]),1)
        self.assertEqual(list(root.glob("*.venue")),[root/(new+".venue")])
        self.assertEqual(desk.report(peer,a).records,[])
        self.assertEqual(desk.report(fresh,b).records[0].status,"uncertain")
        self.assertNotIn(new,desk.pending())


@skipUnless(database_enabled("POLYSIA_TEST_DATABASE"),"isolated account and order records")
class Execution(TestCase):
    def setUp(self):
        self.leader = "0x77777777"+uuid4().hex
        save_selection(dict(address=self.leader,name="Synthetic leader"))
        self.drafts = [save_draft(dict(id=ref(),revision=0,name="Timed follower",address=self.leader,
            budget_usd="5.00",entry_usd="4.50",policy="hold_to_resolution",
            sizing=dict(mode="percentage",percent="50"),
            rules=dict(RULE,windows=[window(80,100)]))) for _ in range(2)]
        self.key = self.drafts[0]["id"]
        self.peer = Receiver()
        self.subject = prepare(self.peer,self.drafts)
        self.addCleanup(self.cleanup,self.peer)

    @staticmethod
    def cleanup(peer):
        with connect() as db:
            for table in ("execution_events","execution_intents","execution_accounts"):
                db.execute("DELETE FROM "+table+" WHERE wallet=%s",(peer.accounts[0].wallet,))
            db.execute("DELETE FROM account_access WHERE actor=%s",(peer.actor,))

    def reserve(self):
        self.peer.venue = observation(self.peer,self.leader)
        return historical.reserve(self.peer,self.subject,self.key,self.peer.venue)

    def test_installation_hold_rejects_stale_resume_and_queued_increases(self):
        from contextlib import nullcontext
        from polysia.errors import WorkspaceError
        with connect() as db:
            db.execute("CREATE TEMP TABLE schema_metadata (LIKE public.schema_metadata INCLUDING ALL)")
            db.execute("INSERT INTO schema_metadata SELECT * FROM public.schema_metadata")
            db.execute("CREATE TEMP TABLE execution_intents AS SELECT * FROM public.execution_intents LIMIT 0")
            def change(revision, state):
                return run.ChangeSendControl(command=ref(), revision=revision, state=state)
            calls = []
            def authorize(*, fresh):
                calls.append(fresh)
                return nullcontext()
            initial = run.send_control(db)
            pause = change(initial.revision, "entries_paused")
            receipt = run.change_send_control(db, pause, authorize)
            self.assertEqual(run.change_send_control(db, pause, authorize), receipt)
            with self.assertRaises(run.Withheld):
                run.enforce_send_control(db, False, None, None)
            self.assertEqual(run.enforce_send_control(db, True, None, None),receipt.revision)
            halt = run.change_send_control(db, change(receipt.revision, "halted"), authorize)
            with self.assertRaises(run.Withheld):
                run.enforce_send_control(db, True, None, None)
            with self.assertRaises(WorkspaceError):
                run.change_send_control(db, change(receipt.revision, "open"), authorize)
            reopened = run.change_send_control(db, change(halt.revision, "open"), authorize)
            with self.assertRaises(run.Withheld):
                run.enforce_send_control(db, False, None, {"send_revision":initial.revision})
            self.assertEqual(run.enforce_send_control(db, False, None, None), reopened.revision)
            self.assertEqual(calls, [False,False,True])

    def test_halt_during_final_admission_keeps_native_attempt_count_zero(self):
        from contextlib import nullcontext
        from unittest.mock import patch
        from polysia import execution_orders as desk
        peer = SpendReceiver()
        self.addCleanup(self.cleanup, peer)
        subject = peer.offer([])
        key, cmd = ref(),peer.manual("4")
        _, proof = run.review_immediate(peer,subject,cmd,key)
        run.review_immediate(peer,subject,cmd,key,review=proof)
        attempts = []
        def send(order,gate):
            gate.authorize(order,key,order["size"],order["limit"])
            attempts.append(key)
        with connect() as db:
            # Isolate only the installation singleton. Keep real reservations, wallet and receipts.
            db.execute("CREATE TEMP TABLE schema_metadata (LIKE public.schema_metadata INCLUDING ALL)")
            db.execute("INSERT INTO schema_metadata SELECT * FROM public.schema_metadata")
            current = run.send_control(db)
            request = run.ChangeSendControl(command=ref(), revision=current.revision, state="halted")
            peer.after = lambda:run.change_send_control(db,request,lambda **kw:nullcontext())
            with patch.object(run,"connect",return_value=nullcontext(db)),self.assertRaises(run.Withheld):
                desk.deliver(peer,key,send)
            self.assertEqual(run.send_control(db).state,"halted")
            self.assertEqual((attempts,peer.admissions),([],[]))
            self.assertEqual(db.execute("SELECT status FROM execution_intents WHERE id=%s",(key,)).fetchone(),
                             ("reserved",))
            self.assertIsNone(db.execute("SELECT 1 FROM execution_events WHERE reference=%s",
                                         ("dispatch:"+key,)).fetchone())

    def test_owner_revocation_between_verification_and_provision_rolls_back(self):
        from unittest.mock import patch
        peer = SpendReceiver()
        self.addCleanup(self.cleanup,peer)
        provision = run.provision
        def ended():
            raise PermissionError
        with patch.object(run,"provision",side_effect=lambda p,s:provision(p,s,authorize=ended)):
            with self.assertRaises(PermissionError):
                peer.offer([])
        with connect() as db:
            for table in ("execution_accounts","execution_events"):
                self.assertIsNone(db.execute("SELECT 1 FROM "+table+" WHERE wallet=%s",
                                             (peer.accounts[0].wallet,)).fetchone())

    def test_native_handoff_is_fenced_after_durable_dispatch(self):
        from contextlib import nullcontext
        from unittest.mock import patch
        from polysia import execution_orders as desk
        for halt_first in (True, False):
            with self.subTest(halt_first=halt_first), connect() as db:
                peer = SpendReceiver()
                self.addCleanup(self.cleanup, peer)
                subject = peer.offer([])
                key, cmd = ref(),peer.manual("4")
                _, proof = run.review_immediate(peer,subject,cmd,key)
                run.review_immediate(peer,subject,cmd,key,review=proof)
                db.execute("CREATE TEMP TABLE schema_metadata (LIKE public.schema_metadata INCLUDING ALL)")
                db.execute("INSERT INTO schema_metadata SELECT * FROM public.schema_metadata")
                request = run.ChangeSendControl(command=ref(),revision=run.send_control(db).revision,state="halted")
                attempts = []
                def halt():
                    run.change_send_control(db,request,lambda **kw:nullcontext())
                def send(order,gate):
                    gate.authorize(order,key,order["size"],order["limit"],native_client=True)
                    def submit():
                        attempts.append(run.send_control(db).state)
                    with patch.object(run,"connect",return_value=nullcontext(db)):
                        if halt_first:
                            halt()
                            with self.assertRaises(run.Withheld):
                                gate.handoff(submit)
                        else:
                            gate.handoff(submit)
                            halt()
                        with self.assertRaises(run.Withheld):
                            gate.handoff(submit)
                desk.deliver(peer,key,send)
                self.assertEqual(attempts,[] if halt_first else ["open"])
                with self.assertRaises(run.Withheld):
                    desk.deliver(peer,key,send)
                self.assertEqual(db.execute("SELECT status,reserve>0 FROM execution_intents WHERE id=%s",
                                            (key,)).fetchone(),("uncertain",True))

    def dispatched_buy(self, *, sales=False):
        peer = SpendReceiver()
        self.addCleanup(self.cleanup,peer)
        return peer.dispatched_buy(sales=sales, foreign_wallet=self.subject.wallet)

    def test_partial_provider_receipt_after_rename_stays_with_original_grant(self):
        import json
        from datetime import datetime
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from types import SimpleNamespace
        from unittest.mock import patch
        from polysia import execution_host as host, execution_orders as desk
        from tests import order_fixture as worker
        from polysia.public_sdk import ReadGrant

        peer,s,key,reconcile = self.dispatched_buy()
        reconcile("2.5",state="matched",terminal=False)
        with connect() as db:
            row = access.selected(peer,db,s)
            status, approval = run.original(db,s,key)
        self.assertEqual(status,"partial")
        # Use the installed owner transitions and worker, scoped to this test's actor.
        provider = access.Provider(fence=run.restrict_connection)
        provider.actor = peer.actor
        self.addCleanup(provider.close)
        grant = ReadGrant(row.signer,s.wallet,SimpleNamespace(key="fixture"))
        provider.remember(s.session,datetime.fromisoformat(row.expires),grant)
        self.enterContext(patch.object(host.Host,"actor",peer.actor))
        self.enterContext(patch.object(host.Receiver,"actor",peer.actor))
        root = Path(self.enterContext(TemporaryDirectory()))
        worker.plug(self,root)
        current = provider.change(access.Decision(**s.model_dump(),operation=row.operation,
                                  action="rename",label="North"),lambda:True)
        now = s.model_copy(update={"revision":current.revision})
        self.assertEqual(now.revision,s.revision+1)
        with self.assertRaises(run.Withheld):
            host.Host().receiver(s)
        report = peer.readback(s,key)
        report.update(terminal=True)
        report["fills"][0].update(state="confirmed",balance_verified=True)
        (root/(key+".report")).write_text(json.dumps(report))
        (root/(key+".native")).write_text(json.dumps(peer.native_receipt(s,key)))
        def control(subject):
            return desk.ReconcileOrder(subject=subject,mandate=peer.grant.reference,
                                       intent=key,operation=ref(),action="reconcile")
        def verify():
            with connect() as db:
                self.assertEqual(run.original(db,s,key),("closed",approval))
                self.assertEqual(db.execute("""SELECT count(*) FROM execution_events
                    WHERE intent=%s AND evidence->>'kind'='settled'""",(key,)).fetchone(),(1,))
                self.assertEqual(db.execute("SELECT reserve FROM execution_intents WHERE id=%s",
                                            (key,)).fetchone(),(0,))
        worker.readback()
        with patch.object(desk,"recover",side_effect=AssertionError("Unchanged report needs no wallet lock")):
            worker.readback()
        # A change in either source independently reaches full reconciliation.
        with patch.object(desk,"recover") as inspect:
            path = root/(key+".native")
            original = json.loads(path.read_text())
            path.write_text(json.dumps(original|dict(cancelled=not original["cancelled"])))
            worker.readback()
            path.write_text(json.dumps(original))
            (root/(key+".report")).write_text(json.dumps(report|dict(terminal=False)))
            worker.readback()
            self.assertEqual(inspect.call_count,2)
            (root/(key+".report")).write_text(json.dumps(report))
        verify()
        desk.recover(host.Host().receiver(now),control(now))
        verify()

        async def replacement(_,check):
            check()
            return grant,SimpleNamespace(balance=1000001)
        request = access.ExistingAccount(operation=ref(),lifetime=s.lifetime,key="1"*64,replace=now)
        with patch("polysia.public_sdk.existing_owner",replacement):
            changed = provider.enroll(request,lambda:True).account
        other = now.model_copy(update={"session":changed.session,"revision":changed.revision})
        with patch.object(host.Receiver,"readback",side_effect=AssertionError("Different grant")):
            worker.readback()
            with self.assertRaises(run.Withheld):
                desk.recover(host.Host().receiver(other),control(other))
        verify()

    def test_same_order_receipt_change_holds_until_verified_resolution(self):
        from polysia import execution_orders as desk, execution_recovery as recovery
        for invalid_fee in (False,True):
            peer,s,key,reconcile = self.dispatched_buy()
            if invalid_fee:
                with self.assertRaises(run.Withheld):
                    reconcile(fee="0.03")
            else:
                reconcile("0")
                with self.assertRaises(run.Withheld):
                    reconcile(foreign=True)
                self.assertEqual(desk.report(peer,s).records[0].status,"closed")
                with self.assertRaises(run.Withheld):
                    reconcile()
            disputed = desk.report(peer,s).records[0]
            self.assertEqual((disputed.status,disputed.fills),("disputed",[]))
            with connect() as db:
                hold = run.conflict(db,key)
                self.assertTrue(hold["requires_resolution"])
                self.assertEqual(hold["native"]["wallet"],s.wallet)
            for attempt in (lambda:reconcile(),lambda:reconcile(resolves=ref()),
                            lambda:run.review_immediate(peer,s,peer.manual("2"),ref())):
                with self.assertRaises(run.Withheld):
                    attempt()
            self.assertNotIn(key,desk.pending())
            reconcile(resolves=disputed.disputed_report.reference)
            reconcile()
            book = desk.report(peer,s)
            self.assertEqual((book.records[0].status,D(book.committed)),("closed",D("2.01")))
            with connect() as db:
                item, = [i for i in recovery.ledger(db)["intents"] if i["id"]==key]
                events = [e for e, in db.execute("""SELECT evidence FROM execution_events
                    WHERE intent=%s AND evidence->>'kind'<>'approved' ORDER BY seq""",(key,))]
            self.assertEqual(recovery.commitment(item,events,{})[:2],("closed",D(0)))
            self.assertEqual(sum(e["kind"]=="settled" for e in events),1)
            with self.assertRaises(ValueError):
                recovery.commitment(item,[e for e in events if e["kind"]!="resolution"],{})

    def test_provider_replay_counts_pending_and_late_settlement_once(self):
        from polysia import execution_orders as desk, execution_recovery as recovery
        for outcome in ("immediate","late","partial","void"):
            peer,s,key,reconcile = self.dispatched_buy()
            size = "2.5" if outcome=="partial" else "5"
            cost = D(size)*D("0.4")+D("0.01")
            if outcome!="immediate":
                reconcile(size,state="matched")
                self.assertEqual(D(desk.report(peer,s).committed),cost)
            for _ in range(2):
                reconcile(size,state="failed" if outcome=="void" else "confirmed")
            if outcome!="void":
                peer.owned = size
            cmd, second = peer.manual("4"),ref()
            _,proof = run.review_immediate(peer,s,cmd,second)
            run.review_immediate(peer,s,cmd,second,review=proof)
            self.assertEqual(D(desk.report(peer,s).committed),D("2.02")+(0 if outcome=="void" else cost))
            with connect() as db:
                record = recovery.ledger(db)
            intents = {i["id"]:i for i in record["intents"] if i["wallet"]==s.wallet}
            events = [e for e in record["events"] if e["wallet"]==s.wallet][1:]
            recovery.verify_provider_limits(events,intents,peer.grant)
            if outcome!="immediate":
                pending = [row for row in events if row["evidence"]["kind"] not in ("settled","void")]
                with self.assertRaisesRegex(run.Withheld,"Unresolved provider"):
                    recovery.verify_provider_limits(pending,intents,peer.grant)
            tight = peer.grant.model_copy(update={"maximum":"3.00"})
            if outcome=="void":
                recovery.verify_provider_limits(events,intents,tight)
            else:
                with self.assertRaisesRegex(run.Withheld,"Intersecting account limit"):
                    recovery.verify_provider_limits(events,intents,tight)

    def test_conflicting_excess_report_remains_visible_without_credit_or_retry(self):
        from polysia import execution_orders as desk
        def unexpected(peer,subject,key):
            before = desk.report(peer,subject)
            changed = peer.readback(subject,key)
            changed["fills"][0]["size"] = changed["cumulative"] = "12.60"
            peer.readback = lambda *_:changed
            for _ in range(2):
                with self.assertRaises(run.Withheld):
                    desk.recover(peer,desk.ReconcileOrder(subject=subject,intent=key,operation=ref(),
                        action="reconcile",mandate=peer.grant.reference))
            after = desk.report(peer,subject)
            self.assertEqual(after.committed,before.committed)
            disputed, = [r for r in after.records if r.status=="disputed"]
            self.assertEqual(disputed.disputed_report.fills[0].size,"12.60")
            self.assertNotEqual(disputed.fills[0].quantity,"12.60")
            self.assertNotIn(key,desk.pending())
            with connect() as db:
                self.assertEqual(db.execute("""SELECT count(*) FROM execution_events
                                WHERE intent=%s AND evidence->>'kind'='conflict'""",(key,)).fetchone(),(1,))
        peer,_ = stopped_provider(True,True,unexpected)
        self.addCleanup(self.cleanup,peer)

    def test_provider_recovery_keeps_manual_and_member_identity_without_authority(self):
        from contextlib import nullcontext
        from copy import deepcopy
        from unittest.mock import patch
        from psycopg.types.json import Jsonb
        from polysia import read_limits, read_recovery
        def contradict(peer,subject,key):
            from polysia import execution_orders as desk
            native = peer.native_receipt(subject,key)
            native.update(cancelled=True,result=dict(status="CANCELED",fills=[],
                          events=["OrderSubmitted","OrderAccepted","OrderCanceled"]))
            report = dict(peer.readback(subject,key),cumulative="0",fills=[])
            peer.native_receipt = lambda *_:native
            peer.readback = lambda *_:report
            with self.assertRaises(run.Withheld):
                desk.recover(peer,desk.ReconcileOrder(subject=subject,intent=key,operation=ref(),
                    action="reconcile",mandate=peer.grant.reference))

        for mixed,settled,change in ((False,False,None),(True,False,None),(True,True,None),(True,True,contradict)):
            peer,s = stopped_provider(mixed,settled,change)
            self.addCleanup(self.cleanup,peer)
            with connect() as db, patch.object(read_limits,"connect",return_value=nullcontext(db)):
                for name in ("execution_accounts","execution_intents","execution_events","account_access",
                             "read_policy","read_changes","schema_metadata"):
                    db.execute(f"CREATE TEMP TABLE {name} (LIKE public.{name} INCLUDING ALL) ON COMMIT DROP")
                db.execute("INSERT INTO schema_metadata SELECT * FROM public.schema_metadata")
                db.execute("INSERT INTO read_policy SELECT singleton,0,caps,'{}',false FROM public.read_policy")
                for name in ("execution_accounts","account_access","execution_events"):
                    db.execute(f"INSERT INTO {name} OVERRIDING SYSTEM VALUE SELECT * FROM public.{name} WHERE wallet=%s",
                               (s.wallet,))
                columns = "id,wallet,draft,source_action,status,reserve,approved"
                db.execute(f"INSERT INTO execution_intents ({columns}) SELECT {columns} FROM public.execution_intents WHERE wallet=%s",
                           (s.wallet,))
                if change:
                    with self.assertRaisesRegex(ValueError,"must be reconciled"):
                        read_recovery.seal()
                    continue
                record = read_recovery.seal()
                target = ref()
                db.execute("UPDATE pg_temp.schema_metadata SET instance_id=%s",(target,))
                db.execute("UPDATE pg_temp.read_policy SET traffic=%s",(Jsonb(dict(restored_from=s.lifetime)),))
                db.execute("UPDATE pg_temp.execution_accounts SET generation=generation+1")
                def restore(receipt):
                    trusted = read_recovery.fingerprint(receipt)
                    read_recovery.recover(receipt,target,trusted,lambda t,d:(t,d)==(target,trusted))
                changed = deepcopy(record)
                changed["execution"]["accounts"][0]["stopped"] = False
                with self.assertRaisesRegex(ValueError,"Stop every"):
                    restore(changed)
                if mixed:
                    changed = deepcopy(record)
                    changed["execution"]["intents"][0]["source_action"] = ref()
                    with self.assertRaisesRegex(ValueError,"approval"):
                        restore(changed)
                restore(record)
                self.assertEqual(db.execute("SELECT paused,stopped FROM execution_accounts").fetchone(),(True,True))
                self.assertEqual(db.execute("SELECT evidence->>'status' FROM account_access").fetchone(),("revoked",))
                self.assertTrue(db.execute("SELECT traffic FROM read_policy").fetchone()[0]["private_held"])
                with self.assertRaisesRegex(ValueError,"Unverified recovery"):
                    restore(record)
                saved = read_recovery.seal()["execution"]
                self.assertEqual(saved["events"],record["execution"]["events"])
                self.assertEqual(saved["intents"],record["execution"]["intents"])
                self.assertEqual({i["approved"]["origin"] for i in saved["intents"]},
                                 {"manual","copy"} if mixed else set())
                self.assertTrue(all(D(i["reserve"])==0 for i in saved["intents"]))
                self.assertEqual(sorted(i["status"] for i in saved["intents"]),
                                 (["closed","withheld"] if settled else ["withheld"]*2) if mixed else [])

    def test_manual_and_simultaneous_leader_occurrences_have_durable_distinct_keys(self):
        from psycopg.errors import CheckViolation, UniqueViolation
        from psycopg.types.json import Jsonb

        other = "0x88888888" + uuid4().hex
        save_selection(dict(address=other, name="Independent leader"))
        member = save_draft(dict(id=ref(), revision=0, name="Second", address=other,
                                 budget_usd="5.00", entry_usd="4.50", policy="hold_to_resolution"))
        action_id = ref()
        wallet = self.subject.wallet

        def claim(draft=None, **changes):
            operation = ref()
            approval = dict(environment="isolated", subject=self.subject.model_dump(), wallet=wallet,
                            order=dict(id=operation), source_action=action_id)
            if draft:
                approval.update(draft=draft["id"], terms=draft, venue=dict(signal=dict(
                    id=action_id, leader=draft["address"])))
            else:
                approval.update(origin="manual", instruction=dict(id=action_id, wallet=wallet))
            approval.update(changes)
            with connect() as db:
                db.execute("""INSERT INTO execution_intents(id,wallet,draft,source_action,status,reserve,approved)
                            VALUES (%s,%s,%s,%s,'withheld',0,%s)""",
                           (operation, wallet, draft and draft["id"], action_id, Jsonb(approval)))

        for draft in (self.drafts[0], member, None):
            claim(draft)
            with self.assertRaises(UniqueViolation):
                claim(draft)
        with self.assertRaises(CheckViolation):
            claim(leader=other)
        with self.assertRaises(CheckViolation):
            claim(member, venue=dict(signal=dict(id=action_id, leader=self.leader)))
        with self.assertRaises(CheckViolation):
            claim(instruction=dict(id=action_id, wallet=other))
        with connect() as db:
            rows = db.execute("SELECT claim_scope,draft::text FROM execution_intents WHERE wallet=%s",
                              (wallet,)).fetchall()
        self.assertCountEqual(rows, [("manual", None), *[
            ("copy/" + draft["id"] + "/" + draft["address"], draft["id"])
            for draft in (self.drafts[0], member)]])
        self.assertFalse(self.peer.admissions)

    def test_manual_and_copy_share_one_wallet_ceiling_after_waiting(self):
        peer = SpendReceiver()
        self.addCleanup(self.cleanup, peer)
        draft = save_draft(dict(id=ref(),revision=0,name="Fixed amount",address=self.leader,
            budget_usd="12.00",entry_usd="6.00",policy="hold_to_resolution"))
        subject = peer.offer([draft],weights={draft["id"]:"100"})
        peer.venue.fee_rate = "0"
        event = action(START+240000,id=ref(),leader=self.leader,asset="8090",price="0.50",
                       complete=True,outcome_index=0)
        copy = run.CopyBuy(draft=draft["id"],signal=event)
        manual = peer.manual("12.00")
        barrier = Barrier(2)
        def reserve(instruction):
            identity = ref()
            a, proof = run.review_immediate(peer,subject,instruction,identity)
            self.assertEqual(D(a["available"]),D("9"))
            self.assertEqual(D(a["reserve"]),D("6.00"))
            barrier.wait(4)
            try:
                run.review_immediate(peer,subject,instruction,identity,review=proof)
                return a
            except run.Withheld as denied:
                self.assertIn("Insufficient verified spendable cash",str(denied))
                return None
        with ThreadPoolExecutor(2) as pool:
            outcomes = list(pool.map(reserve,[manual,copy]))
        winner, = [a for a in outcomes if a]
        self.assertIn(winner["origin"],["manual","copy"])
        with connect() as db:
            entries, _ = run.usage(db,subject.wallet)
        self.assertEqual([(i,r) for i,_,_,r,_ in entries],[(winner["order"]["id"],D("6.00"))])
        with self.assertRaises(run.Withheld):
            run.review_immediate(peer,subject,manual,ref())
        self.assertEqual(peer.admissions,[])

    def test_leader_keys_weights_activation_and_final_qualification(self):
        peer = SpendReceiver()
        self.addCleanup(self.cleanup,peer)
        other = "0x77888888"+uuid4().hex
        save_selection(dict(address=other,name="Different"))
        drafts = [save_draft(dict(id=ref(),revision=0,name="Weighted",address=leader,
                    budget_usd="10.01",entry_usd="3.00",policy="hold_to_resolution"))
                  for leader in (self.leader,other)]
        subject = peer.offer(drafts, maximum="10.01", weights={drafts[0]["id"]:"60", drafts[1]["id"]:"40"})
        occurrence = ref()
        def signal(draft, when=START+240000):
            return run.CopyBuy(draft=draft["id"],signal=action(when,id=occurrence,leader=draft["address"],
                               asset="8090",price="0.50",complete=True,outcome_index=0))
        with self.assertRaisesRegex(run.Withheld,"historical"):
            run.review_immediate(peer,subject,signal(drafts[0],peer.grant.activation_ms),ref())
        manual, key = peer.manual("2"), ref()
        before, proof = run.review_immediate(peer,subject,manual,key)
        revised = save_draft(dict(id=drafts[0]["id"],revision=1,edit_base=drafts[0]["edit_base"],
                             name="Future",address=self.leader,
                             budget_usd="10.01",entry_usd="2.00",policy="hold_to_resolution"))
        self.assertEqual(revised["revision"],2)
        self.assertEqual(run.review_immediate(peer,subject,manual,key),(before,proof))
        self.assertEqual(run.review_immediate(peer,subject,peer.manual("2"),ref())[0]["available"],before["available"])
        with connect() as db:
            frozen,_ = run.immediate_terms(db,peer.grant)
            self.assertEqual(frozen[drafts[0]["id"]]["entry_usd"],"3.00")
            self.assertEqual(frozen[drafts[0]["id"]]["revision"],1)
        for draft,allocation in zip(drafts,("6.00","4.00"),strict=True):
            instruction, identity = signal(draft),ref()
            approval, proof = run.review_immediate(peer,subject,instruction,identity)
            self.assertEqual(approval["allocation"],allocation)
            run.review_immediate(peer,subject,instruction,identity,review=proof)
            with self.assertRaisesRegex(run.Withheld,"claimed"):
                run.review_immediate(peer,subject,instruction,ref())
        peer.qualified = False
        gate = run.ImmediateAdmission(peer,subject,instruction,approval)
        with self.assertRaisesRegex(run.Withheld,"Unqualified"):
            gate.authorize(approval["order"],identity,approval["order"]["size"],"0.50")
        self.assertFalse(peer.admissions)
        with connect() as db:
            self.assertEqual(run.original(db,subject,identity)[0],"reserved")
            self.assertEqual(len(run.usage(db,subject.wallet)[0]),2)
        peer.qualified = True
        operation = ref()
        def pause(member):
            return run.hold_copy(peer,subject,operation,peer.grant.run,member=member["id"])
        held = pause(drafts[0])
        self.assertEqual(len(held["withheld"]),1)
        self.assertEqual(held, pause(drafts[0]))
        with self.assertRaisesRegex(run.Withheld,"Different control"):
            pause(drafts[1])
        with self.assertRaisesRegex(run.Withheld,"held for this member"):
            run.review_immediate(peer,subject,signal(drafts[0]),ref())
        with connect() as db:
            self.assertEqual(run.original(db,subject,identity)[0],"reserved")
        # A run stop leaves the independently approved manual instruction intact.
        manual, key = peer.manual("4"), ref()
        _, proof = run.review_immediate(peer,subject,manual,key)
        run.review_immediate(peer,subject,manual,key,review=proof)
        self.assertEqual(run.hold_copy(peer,subject,ref(),peer.grant.run,stop=True)["withheld"],[identity])
        with connect() as db:
            self.assertEqual(run.original(db,subject,key)[0],"reserved")
            run.restrict_connection(db,peer,subject,"pause",lambda:True)
        with connect() as db:
            self.assertEqual(run.original(db,subject,key)[0],"withheld")
            self.assertEqual(run.usage(db,subject.wallet)[0],[])

    def test_dispatch_after_unrelated_claim_released_preserves_the_original_limit(self):
        from polysia import execution_orders as desk
        other = "0x77888888"+uuid4().hex
        save_selection(dict(address=other,name="Different"))
        drafts = [save_draft(dict(id=ref(),revision=0,name="Weighted",address=leader,
                  budget_usd="10.01",entry_usd="3.00",policy="hold_to_resolution"))
                  for leader in (self.leader,other)]
        for manual in (False,True):
            with self.subTest(manual=manual):
                peer = SpendReceiver()
                self.addCleanup(self.cleanup,peer)
                subject = peer.offer(drafts,maximum="10.01",weights={drafts[0]["id"]:"60",drafts[1]["id"]:"40"})
                keys = [ref(),ref()]
                for index, draft in enumerate(drafts):
                    instruction = peer.manual("4") if manual and index else run.CopyBuy(draft=draft["id"],
                        signal=action(START+240000,id="paired",leader=draft["address"],asset="8090",
                                      price="0.50",complete=True,outcome_index=0))
                    a,proof = run.review_immediate(peer,subject,instruction,keys[index])
                    run.review_immediate(peer,subject,instruction,keys[index],review=proof)
                self.assertEqual(D(a["available"]),D("6.000300"))
                run.hold_copy(peer,subject,ref(),peer.grant.run,member=None if manual else drafts[0]["id"],stop=manual)
                def send(order, gate):
                    return gate.authorize(order,order["id"],order["size"],order["limit"])
                peer.cash = "4.00"
                with self.assertRaisesRegex(run.Withheld,"Insufficient"):
                    desk.deliver(peer,keys[1],send)
                peer.cash = "12.00"
                self.assertTrue(desk.deliver(peer,keys[1],send))
                with self.assertRaises(run.Withheld):
                    desk.deliver(peer,keys[1],send)
                self.assertEqual(peer.admissions,[keys[1]])
                self.assertNotIn(keys[1],desk.pending())
                with connect() as db:
                    self.assertEqual(run.original(db,subject,keys[0])[0],"withheld")
                    self.assertEqual(run.original(db,subject,keys[1]),("uncertain",a))
                    self.assertEqual(db.execute("""SELECT evidence->>'available' FROM execution_events
                        WHERE intent=%s AND evidence->>'kind'='dispatch'""",(keys[1],)).fetchall(),[("9.00",)])

    def test_replacement_preserves_prior_reservation_until_owner_intervention(self):
        from unittest.mock import patch
        from polysia import execution_orders as desk
        peer = SpendReceiver()
        self.addCleanup(self.cleanup,peer)
        s = peer.offer([])
        key,cmd = ref(),peer.manual("4")
        _,proof = run.review_immediate(peer,s,cmd,key)
        run.review_immediate(peer,s,cmd,key,review=proof)
        replacement = ref()
        with patch.object(peer,"writer_session",return_value=replacement):
            self.assertNotIn(key,desk.pending(writer=replacement))
            with self.assertRaisesRegex(run.Withheld,"Previous writer"):
                desk.deliver(peer,key,lambda o,g:g.authorize(o,o["id"],o["size"],o["limit"]))
            with self.assertRaisesRegex(run.Withheld,"Unresolved"):
                run.review_immediate(peer,s,peer.manual("4"),ref())
            row, = desk.report(peer,s).records
            self.assertEqual((row.status,D(row.reserve),peer.admissions),("reserved",D("2.02"),[]))
            with connect() as db:
                run.restrict_connection(db,peer,s,"stop",lambda:True)
            row, = desk.report(peer,s).records
            self.assertEqual((row.status,D(row.reserve)),("withheld",D(0)))

    def test_overlapping_unsent_claim_is_withheld_before_next_dispatch(self):
        from polysia import execution_orders as desk
        other = "0x77888888"+uuid4().hex
        save_selection(dict(address=other,name="Second leader"))
        drafts = [save_draft(dict(id=ref(),revision=0,name="Split",address=leader,
            budget_usd="10.01",entry_usd="3.00",policy="hold_to_resolution"))
            for leader in (self.leader,other)]
        for pair in ((True,True),(False,True),(True,False),(False,False)):
            with self.subTest(copy=pair):
                peer = SpendReceiver()
                self.addCleanup(self.cleanup,peer)
                s = peer.offer(drafts,maximum="10.01",weights={drafts[0]["id"]:"60",drafts[1]["id"]:"40"})
                keys = [ref(),ref()]
                for copied,draft,key in zip(pair,drafts,keys,strict=True):
                    cmd = run.CopyBuy(draft=draft["id"],signal=action(START+240000,id=ref(),
                        leader=draft["address"],asset="8090",price="0.50",complete=True,
                        outcome_index=0)) if copied else peer.manual("4")
                    _,proof = run.review_immediate(peer,s,cmd,key)
                    run.review_immediate(peer,s,cmd,key,review=proof)
                def send(o,g):
                    return g.authorize(o,o["id"],o["size"],o["limit"])
                with self.assertRaisesRegex(run.Withheld,"Final evidence"):
                    desk.deliver(peer,keys[0],send)
                self.assertNotIn(keys[0],desk.pending())
                self.assertTrue(desk.deliver(peer,keys[1],send))
                for key in keys:
                    with self.assertRaises(run.Withheld):
                        desk.deliver(peer,key,send)
                self.assertEqual(peer.admissions,[keys[1]])
                by_id = {r.intent:r for r in desk.report(peer,s).records}
                self.assertEqual((by_id[keys[0]].status,D(by_id[keys[0]].reserve)),("withheld",D(0)))
                self.assertEqual(by_id[keys[1]].status,"uncertain")
                self.assertGreater(D(by_id[keys[1]].reserve),0)

    def test_advancing_clock_keeps_the_reviewed_economics_and_dispatch_deadline(self):
        from polysia import execution_orders as desk
        peer = SpendReceiver()
        self.addCleanup(self.cleanup,peer)
        subject = peer.offer([])
        key,cmd = ref(),peer.manual("4")
        quote,proof = run.review_immediate(peer,subject,cmd,key)
        clock = run.ReviewTime.from_venue(quote["venue"])
        def advance(delta):
            peer.venue.earliest_ms = clock.earliest_ms+delta
            peer.venue.latest_ms = clock.latest_ms+delta
            peer.venue.restriction.observed_ms = clock.observed_ms+delta
        def approve():
            return run.review_immediate(peer,subject,cmd,key,review=proof,clock=clock)
        def send(order,gate):
            return gate.authorize(order,key,order["size"],order["limit"])
        advance(-10)
        with self.assertRaises(run.Withheld):
            approve()
        advance(300)
        peer.venue.fee_rate = "0.02"
        with self.assertRaises(run.Withheld):
            approve()
        peer.venue.fee_rate = "0.01"
        self.assertNotIn(key,desk.pending())
        reserved,_ = approve()
        self.assertEqual(reserved["order"],quote["order"])
        advance(200)
        with self.assertRaises(run.Withheld):
            desk.deliver(peer,key,send)
        advance(700)
        peer.venue.restriction.blocked = True
        with self.assertRaises(run.Withheld):
            desk.deliver(peer,key,send)
        self.assertEqual(peer.admissions,[])
        peer.venue.restriction.blocked = False
        self.assertTrue(desk.deliver(peer,key,send))
        with connect() as db:
            evidence, = db.execute("SELECT evidence FROM execution_events WHERE reference=%s",
                                   ("dispatch:"+key,)).fetchone()
        self.assertEqual((evidence["earliest"],evidence["at"],evidence["route_check"]["observed_ms"]),
                         (clock.earliest_ms+700,clock.latest_ms+700,clock.observed_ms+700))
        self.assertEqual(peer.admissions,[key])

    def test_deadline_retires_only_the_expired_unsent_claim(self):
        from polysia import execution_orders as desk
        from unittest.mock import patch
        draft = save_draft(dict(id=ref(),revision=0,name="Timed",address=self.leader,
            budget_usd="10.01",entry_usd="3.00",policy="hold_to_resolution"))
        for copy in (False,True):
            with self.subTest(copy=copy):
                peer = SpendReceiver()
                self.addCleanup(self.cleanup,peer)
                s = peer.offer([draft],maximum="10.01",weights={draft["id"]:"100"})
                key,other = ref(),ref()
                cmd = run.CopyBuy(draft=draft["id"],signal=action(START+240000,id=ref(),
                    leader=self.leader,asset="8090",price="0.50",complete=True,
                    outcome_index=0)) if copy else peer.manual("4")
                now = peer.venue.latest_ms
                original = peer.venue
                peer.venue = original.model_copy(update=dict(expires_ms=now+1))
                _,proof = run.review_immediate(peer,s,cmd,key)
                approved,_ = run.review_immediate(peer,s,cmd,key,review=proof)
                def send(o,g):
                    return g.authorize(o,o["id"],o["size"],o["limit"])
                peer.venue = peer.venue.model_copy(update=dict(latest_ms=now+1))
                with self.assertRaises(run.Withheld):
                    desk.deliver(peer,key,send)
                self.assertEqual(D(desk.report(peer,s).records[0].reserve),D(approved["reserve"]))
                peer.venue = original.model_copy(update=dict(earliest_ms=now+1,latest_ms=now+2))
                next_cmd = peer.manual("4")
                _,proof = run.review_immediate(peer,s,next_cmd,other)
                run.review_immediate(peer,s,next_cmd,other,review=proof)
                self.assertEqual(desk.pending(writer=peer.writer_session()),[key,other])
                if copy:
                    with self.assertRaisesRegex(run.Withheld,"expired before dispatch"):
                        desk.deliver(peer,key,send)
                else:
                    with patch.object(desk,"time_ns",return_value=now*1_000_000):
                        self.assertFalse(desk.expire_unsent(peer,s,key,approved))
                    with patch.object(desk,"time_ns",return_value=(now+1)*1_000_000):
                        with patch.object(peer,"writer_session",return_value=ref()),self.assertRaises(run.Withheld):
                            desk.expire_unsent(peer,s,key,approved)
                        self.assertTrue(desk.expire_unsent(peer,s,key,approved))
                self.assertTrue(desk.deliver(peer,other,send))
                when = peer.grant.expires_ms+1
                peer.venue = original.model_copy(update=dict(earliest_ms=when,latest_ms=when))
                for identity in (key,other):
                    with self.assertRaises(run.Withheld):
                        desk.deliver(peer,identity,send)
                by_id = {r.intent:r for r in desk.report(peer,s).records}
                self.assertEqual((by_id[key].status,D(by_id[key].reserve)),("withheld",D(0)))
                self.assertEqual((by_id[other].status,D(by_id[other].reserve)),("uncertain",D("2.02")))
                self.assertEqual(peer.admissions,[other])
                self.assertEqual(desk.pending(writer=peer.writer_session()),[])
                with connect() as db:
                    self.assertEqual(db.execute("""SELECT evidence->>'kind' FROM execution_events
                        WHERE intent=%s ORDER BY seq""",(key,)).fetchall(),[("approved",),("withheld",)])

    def test_expiry_and_dispatch_have_one_durable_winner(self):
        from copy import copy
        from polysia import execution_orders as desk
        for racing in (False,True):
            peer = SpendReceiver()
            self.addCleanup(self.cleanup,peer)
            s = peer.offer([])
            key,cmd = ref(),peer.manual("4")
            _,proof = run.review_immediate(peer,s,cmd,key)
            run.review_immediate(peer,s,cmd,key,review=proof)
            expired = copy(peer)
            when = peer.grant.expires_ms+1
            expired.venue = peer.venue.model_copy(update=dict(earliest_ms=when,latest_ms=when))
            barrier = Barrier(2 if racing else 1)
            def attempt(writer):
                def send(o,g):
                    barrier.wait(timeout=10)
                    return g.authorize(o,o["id"],o["size"],o["limit"])
                try:
                    desk.deliver(writer,key,send)
                except run.Withheld:
                    pass
            with ThreadPoolExecutor(2) as pool:
                list(pool.map(attempt,[expired,peer] if racing else [expired]))
            with connect() as db:
                events = db.execute("""SELECT evidence->>'kind' FROM execution_events WHERE intent=%s
                                     ORDER BY seq""",(key,)).fetchall()
            sent = bool(peer.admissions)
            self.assertEqual(events,[("approved",),("dispatch" if sent else "withheld",)])
            row, = desk.report(peer,s).records
            self.assertEqual((row.status,D(row.reserve)),("uncertain",D("2.02")) if sent else ("withheld",D(0)))
            self.assertEqual(peer.admissions,[key] if racing and sent else [])
            self.assertNotIn(key,desk.pending())

    def test_idle_poll_skips_history_and_prioritizes_wallet_recovery(self):
        from contextlib import contextmanager
        from types import SimpleNamespace
        from unittest.mock import Mock, patch
        from polysia import execution_session as session

        writer, mandate = ref(), ref()
        grant = SimpleNamespace(reference=mandate, strategies={}, actions=[])
        wallet = "0x"+"7"*40
        runner = session.Session.__new__(session.Session)
        runner.check,runner.owner,runner.subject = Mock(),SimpleNamespace(wallet=wallet),Mock()
        runner.limit = SimpleNamespace(writer=writer,mandate=mandate)
        runner.coverage = runner.last_recheck = None
        runner.last_poll = session.now()
        runner.stop = Mock()
        active = False

        @contextmanager
        def local():
            nonlocal active
            active = True
            try:
                yield db
            finally:
                active = False

        with (connect() as db, patch.object(session,"connect",local),
              patch.object(session.host,"Host") as host, patch.object(run,"usage") as history,
              patch.object(session.orders,"expire_unsent",return_value=True) as expire):
            db.execute("CREATE TEMP TABLE execution_accounts(wallet text,paused bool,stopped bool)")
            db.execute("INSERT INTO execution_accounts VALUES(%s,false,false)", (wallet,))
            db.execute("CREATE TEMP TABLE execution_intents(id uuid,wallet text,status text,approved jsonb)")
            peer = host.return_value.receiver.return_value
            peer.grant = grant
            for _ in range(10):
                self.assertFalse(runner.refresh())
            grant.strategies = {"a":1}
            with patch.object(runner,"observe") as observe:
                self.assertTrue(runner.refresh())
                observe.assert_not_called()
                runner.last_poll -= 5000
                self.assertTrue(runner.refresh())
                observe.assert_called_once_with(peer,False)
            for other_writer,other_grant in ((ref(),mandate),(writer,ref()),(writer,mandate)):
                reservation = ref()
                db.execute("""INSERT INTO execution_intents VALUES(%s,%s,'reserved',
                    jsonb_build_object('writer',%s::text,'mandate',%s::text))""",
                    (reservation,wallet,other_writer,other_grant))
            disputed = ref()
            db.execute("INSERT INTO execution_intents VALUES(%s,%s,'disputed','{}')",(disputed,wallet))
            runner.reconcile = Mock(side_effect=lambda *_:self.assertFalse(active))
            self.assertTrue(runner.refresh())
            runner.reconcile.assert_called_once_with(peer,disputed)
            db.execute("UPDATE execution_intents SET status='closed' WHERE id=%s",(disputed,))
            self.assertTrue(runner.refresh())
            expire.assert_called_once_with(peer,runner.subject,reservation,dict(writer=writer,mandate=mandate))
            db.execute("UPDATE execution_accounts SET stopped=true")
            self.assertTrue(runner.refresh())
            runner.stop.set.assert_called_once()
            expire.assert_called_once()
            history.assert_not_called()

    def test_slow_readback_keeps_observing_without_a_second_reader_or_send(self):
        from contextlib import nullcontext
        from threading import Event
        from types import SimpleNamespace as Record
        from unittest.mock import Mock, patch
        from polysia import execution_session as session
        key,writer,mandate = ref(),ref(),ref()
        grant = Record(reference=mandate,strategies={key:ref()},actions=["increase"],monitor=writer,
                       activation_ms=START)
        runner = session.Session.__new__(session.Session)
        runner.check,runner.owner,runner.subject = Mock(),Record(wallet="0x"+"7"*40),Mock()
        runner.limit = Record(writer=writer,mandate=mandate)
        runner.coverage = runner.last_recheck = None
        runner.last_poll = START
        runner.stop = Event()
        release,entered = Event(),Event()
        def delayed(*_):
            entered.set()
            release.wait(5)
        runner.reconcile = Mock(side_effect=delayed)
        async def observe(*args,**kwargs):
            return {key:[Record(id=ref(),asset="8090",side="BUY",source_ms=clock-1)]}
        with (connect() as db,patch.object(session,"connect",return_value=nullcontext(db)),
              patch.object(session.host,"Host") as host,patch.object(run,"usage",return_value=([],{})),
              patch.object(run,"immediate_terms",return_value=({key:{}},{})),
              patch.object(session,"now",side_effect=lambda:clock),patch.object(session,"signals",observe),
              patch.object(session,"decide",side_effect=AssertionError("No admission while settling"))):
            db.execute("CREATE TEMP TABLE execution_accounts(wallet text,paused bool,stopped bool)")
            db.execute("INSERT INTO execution_accounts VALUES(%s,false,false)", (runner.owner.wallet,))
            db.execute("CREATE TEMP TABLE execution_intents(id uuid,wallet text,status text,approved jsonb)")
            db.execute("INSERT INTO execution_intents VALUES(%s,%s,'settling','{}')",(ref(),runner.owner.wallet))
            host.return_value.receiver.return_value.grant = grant
            try:
                for elapsed in (5000,11000,17000,23000,28000,34000,40000):
                    clock = START+elapsed
                    self.assertTrue(runner.refresh())
                    self.assertTrue(entered.wait(1))
                    self.assertEqual((runner.coverage.status,runner.cutoff),("current",clock))
                    self.assertEqual([w.reason for w in runner.coverage.waiting],["settlement"])
                    self.assertIsNone(runner.work)
                    self.assertIsNone(runner.snapshot)
                runner.reconcile.assert_called_once()
            finally:
                release.set()
                if runner.readback:
                    runner.readback.result(timeout=2)

    def test_refresh_rotates_after_an_unavailable_item_and_respects_shared_fence(self):
        from contextlib import ExitStack, nullcontext
        from types import SimpleNamespace
        from unittest.mock import Mock, patch
        from polymarket.models.clob.account import ClobTrade, OpenOrder
        from polysia import execution_orders as desk, execution_session as session, read_limits
        from tests.native_receiver import CONDITION
        from tests.installed_orders import matched_buy

        peer = SpendReceiver()
        self.addCleanup(self.cleanup, peer)
        subject = peer.offer([])
        grant = SimpleNamespace(wallet=subject.wallet, credentials=SimpleNamespace(key="fixture"))
        peer._grant = lambda row: grant
        keys = sorted([ref(), ref()])
        venues, attempts, sends = {}, [], []
        when = (START+240000)//1000
        def admit(order, gate):
            key = order["id"]
            venue = "0x"+str(keys.index(key)+2)*64
            venues[venue] = key
            gate.authorize(order, key, order["size"], order["limit"], native_client=True)
            gate.handoff(lambda: sends.append(key))
            gate.acknowledge(key, CONDITION+"-8090.POLYMARKET", venue)

        def inspect(subject, revision, venue, active, **kwargs):
            key = venues[venue]
            if measuring:
                token = ref()
                self.assertEqual(read_limits.admit(token, "book", True), 0)
                attempts.append(key)
                read_limits.finish(token, 504 if len(attempts)==1 else 200)
                if len(attempts)==1:
                    raise TimeoutError
            row = OpenOrder.model_validate(dict(id=venue, market=CONDITION, maker_address=subject.wallet,
                owner="fixture", asset_id="8090", side="BUY", price="0.50", original_size="4",
                size_matched="4", order_type="FAK", created_at=when, expiration="0", status="MATCHED",
                outcome="Yes", associate_trades=[key]))
            wire = matched_buy(subject.wallet, venue, key, "4", "0.5")
            wire.update(match_time=str(when), last_update=str(when+1))
            positions = [SimpleNamespace(condition=CONDITION, archived=False, shares="4" if key==keys[0] else "8")]
            return row, list(access.ledger.legs(ClobTrade.model_validate(wire), grant)), D("9.99"), positions

        measuring = False
        peer.inspect_order = inspect
        for key in keys:
            buy = peer.manual("4")
            _, proof = run.review_immediate(peer, subject, buy, key)
            run.review_immediate(peer, subject, buy, key, review=proof)
            desk.deliver(peer, key, admit)
            if key == keys[0]:
                desk.reconcile(peer, subject, peer.grant.reference, key, provider=peer, active=lambda: True)
                peer.owned = "4"
        # Admit the originals in sequence. Reconstruct the two outstanding
        # acknowledgements in disposable tables without weakening dispatch.
        with connect() as db, ExitStack() as stack:
            db.execute("CREATE TEMP TABLE read_policy AS SELECT * FROM public.read_policy")
            db.execute("UPDATE read_policy SET traffic='{}'")
            db.execute("CREATE TEMP TABLE execution_intents AS SELECT * FROM public.execution_intents WHERE wallet=%s",
                       (subject.wallet,))
            db.execute("""UPDATE execution_intents SET status='uncertain', reserve=(approved->>'reserve')::numeric""")
            db.execute("CREATE TEMP TABLE execution_events (LIKE public.execution_events INCLUDING ALL)")
            db.execute("""INSERT INTO execution_events(wallet,intent,reference,booked_at,evidence)
                SELECT wallet,intent,reference,booked_at,evidence FROM public.execution_events WHERE wallet=%s
                AND evidence->>'kind' IN ('provision','approved','dispatch','acknowledged') ORDER BY seq""",
                (subject.wallet,))
            for module in (session, run, desk, read_limits):
                stack.enter_context(patch.object(module, "connect", return_value=nullcontext(db)))
            host = stack.enter_context(patch.object(session.host, "Host")).return_value
            host.receiver.return_value = peer
            writer = peer.grant.route
            stack.enter_context(patch.object(session.host, "writer_session", return_value=writer))
            owner = access.selected(peer, db, subject)
            proof = SimpleNamespace(installation=subject.lifetime, operation=owner.operation,
                limit=SimpleNamespace(expires_ms=session.now()+60000, writer=writer, mandate=peer.grant.reference))
            stopped = session.Session(None, owner, proof, peer)
            stopped.stop.set()
            measuring = True
            with self.assertRaises(run.Withheld):
                stopped.refresh()
            self.assertEqual(attempts, [])
            runner = session.Session(None, owner, proof, peer)
            runner.stop.wait = Mock()
            with self.assertRaises(TimeoutError):
                runner.refresh()
            self.assertTrue(runner.refresh())
            self.assertEqual([run.original(db, subject, k)[0] for k in keys], ["uncertain","closed"])
            self.assertEqual(attempts, keys)
            self.assertTrue(runner.refresh())
            self.assertEqual([run.original(db, subject, k)[0] for k in keys], ["closed","closed"])
            self.assertEqual(db.execute("""SELECT count(DISTINCT intent), count(*) FROM execution_events
                WHERE evidence->>'kind'='settled'""").fetchone(), (2,2))
            runner.stop.set()
            with self.assertRaises(run.Withheld):
                runner.refresh()
            self.assertEqual(attempts, [*keys, keys[0]])
            self.assertEqual(sends, keys)
            self.assertEqual(db.execute("""SELECT traffic#>>'{routes,book,total_starts}' FROM read_policy""").fetchone(), ("3",))

    def test_native_scope_and_final_recheck(self):
        import json
        from pathlib import Path
        import subprocess
        import sys
        from tempfile import TemporaryDirectory
        for variant, refusal in (
                ("capacity", None),
                ("stream", None),
                ("revoked", "Changed wallet or permission"),
                ("changed", "Native terms changed before handoff")):
            with self.subTest(variant=variant), TemporaryDirectory() as folder:
                peer = SpendReceiver()
                self.addCleanup(self.cleanup, peer)
                assets = [str(8090+2*i) for i in range(16 if variant == "capacity" else 1)]
                subject = peer.offer([], additional=assets[1:])
                order, key = peer.manual(), ref()
                _, review = run.review_immediate(peer, subject, order, key)
                run.review_immediate(peer, subject, order, key, review=review)
                path = Path(folder)/"receipt"
                subprocess.run([sys.executable, "-m", "tests.native_receiver", key, variant, str(path)],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=25, check=True)
                observed = json.loads(path.read_text())
                self.assertEqual(observed["intent"], key)
                self.assertEqual(observed["loaded"], assets)
                self.assertTrue(observed["lookups"])
                if variant == "capacity":
                    self.assertGreater(observed["outside_reads"], 0)
                    self.assertFalse(any("0x"+c*64 in url for url in observed["lookups"] for c in "ab"))
                self.assertEqual(observed["refusal"], refusal)
                self.assertEqual(len(observed["attempts"]), int(refusal is None))
                self.assert_native_requests(observed)
                funds = access.read(peer, subject, "funds")
                self.assertEqual((funds.coverage, D(funds.source.reserved)), ("complete", D(3)))

    def test_native_component_sales_survive_interruption_and_replay(self):
        for case, quantity, price, fee, proceeds in (
                ("S2", "10", ".405", ".16866", "3.881340"),
                ("S3", "10", ".41", ".16926", "3.930740"),
                ("S4", "10", ".41", ".16933", "3.930670"),
                ("S5", "8", ".4075", ".13515", "3.124850")):
            for lost in (True, False):
                with self.subTest(case=case, lost=lost):
                    self.component_sale(case, lost, quantity, price, fee, proceeds)

    def test_cancellation_requires_custody_before_first_release(self):
        from types import SimpleNamespace
        from polymarket.models.clob.account import OpenOrder
        from polysia import execution_orders as desk
        for captured in (True, False):
            with self.subTest(captured=captured):
                peer = SpendReceiver()
                self.addCleanup(self.cleanup, peer)
                subject = peer.offer([])
                peer.venue.opposite_asset, peer.venue.maker_rebate = "8091", "0.15"
                key, buy, venue = ref(), peer.manual(), "0x"+ref().replace("-", "")*2
                approved, proof = run.review_immediate(peer, subject, buy, key)
                run.review_immediate(peer, subject, buy, key, review=proof)
                sends = []
                def submit(order, gate):
                    gate.authorize(order, key, order["size"], order["limit"], native_client=True)
                    gate.handoff(lambda: sends.append(key))
                    instrument = order["condition"]+"-"+order["asset"]+".POLYMARKET"
                    gate.acknowledge(key, instrument, venue)
                    if captured:
                        gate.capture(key, instrument, venue, dict(status="CANCELED", fills=[],
                            events=["OrderSubmitted", "OrderAccepted", "OrderCanceled"]))
                desk.deliver(peer, key, submit)
                report = OpenOrder.model_validate(dict(id=venue, market=approved["condition"],
                    maker_address=subject.wallet, owner="fixture", asset_id="8090", side="BUY", price="0.50",
                    original_size=str(desk.original_shares(approved)), size_matched="0", order_type="FAK",
                    created_at=(START+240000)//1000, expiration="0", status="CANCELED", outcome="Yes",
                    associate_trades=[]))
                peer._grant = lambda row: SimpleNamespace(wallet=subject.wallet, credentials=SimpleNamespace(key="fixture"))
                def reload():
                    desk.reconcile(peer, subject, peer.grant.reference, key, provider=peer, active=lambda: True)
                def state():
                    with connect() as db:
                        self.assertFalse(run.postings(db, subject.wallet, key))
                        return db.execute("SELECT status,reserve FROM execution_intents WHERE id=%s", (key,)).fetchone()
                peer.inspect_order = lambda *a, **k: (report, [], cash, positions)
                for cash, positions in ((None, None), (D(11), [])):
                    with self.assertRaises(run.Withheld):
                        reload()
                    self.assertEqual(state(), ("uncertain", D("5.05")))
                for cash, positions in ((D(12), []), (D(12), []), (None, None)):
                    reload()
                    self.assertEqual(state(), ("closed", D(0)))
                self.assertEqual(sends, [key])
                self.assertNotIn(key, desk.pending())

    def test_first_settlement_under_correction(self):
        self.component_sale("S3", False, "10", ".41", ".16933", "3.930670", delayed=True)

    def test_previously_settled_sale_requires_authorized_correction(self):
        for lost in (True, False):
            with self.subTest(lost=lost):
                self.component_sale("S3", lost, "10", ".41", ".16926", "3.930740", challenge=True)

    def component_sale(self, case, lost, quantity, price, fee, proceeds, *, delayed=False, challenge=False):
        from tests.installed_orders import native_sale, restored_order
        from types import SimpleNamespace
        from polymarket.models.clob.account import ClobTrade, OpenOrder
        from polysia import execution_orders as desk, execution_recovery as recovery
        from tests.native_receiver import component_trade

        peer = SpendReceiver()
        self.addCleanup(self.cleanup, peer)
        subject, key, approved, data = native_sale(peer, case, lost)
        self.assertEqual([(a["side"], a["maker"], a["taker"]) for a in data["attempts"]],
                         [("SELL", "10000000", "4000000")])
        self.assertNotIn(key, desk.pending())
        venue, trade = data["venue"], data["trade"]
        when = (START+240000)//1000
        grant = SimpleNamespace(wallet=subject.wallet, credentials=SimpleNamespace(key="fixture"))
        wire = component_trade(case, subject.wallet, venue, trade)
        wire.update(match_time=str(when), last_update=str(when+1))
        report = OpenOrder.model_validate(dict(id=venue, market=approved["condition"], maker_address=subject.wallet,
            owner="fixture", asset_id="8090", side="SELL", price="0.40", original_size="10", size_matched=quantity,
            order_type="FAK", created_at=when, expiration="0", status="MATCHED", outcome="Yes",
            associate_trades=[trade]))
        with connect() as db:
            self.assertEqual(run.latest_link(db, subject, key) is None, lost)
            self.assertEqual(run.acknowledgment(db, subject, key)["venue_order"], venue)
        legs = []
        positions = [SimpleNamespace(condition=approved["condition"], archived=False, shares=str(10-int(quantity)))]
        peer._grant = lambda row: grant
        peer.inspect_order = lambda *a, **k: (report, legs, D(12)+D(proceeds), positions)
        def reload():
            desk.reconcile(peer, subject, peer.grant.reference, key, provider=peer, active=lambda: True)
        with self.assertRaises(run.Withheld):
            reload()
        with connect() as db:
            self.assertEqual(run.original(db, subject, key)[0], "uncertain")
        next_sale = run.manual_terms(approved).model_copy(update={"id": ref()})
        with self.assertRaisesRegex(run.Withheld, "Unresolved wallet order"):
            run.review_immediate(peer, subject, next_sale, ref())
        if case == "S5":
            invalid = [dict(part, matched_amount="4", price=p)
                       for part, p in zip(wire["maker_orders"], (".409", ".411"))]
            for parts in (invalid, []):
                legs[:] = access.ledger.legs(ClobTrade.model_validate(dict(wire, maker_orders=parts)), grant)
                peer.inspect_order = lambda *a, **k: (report, legs, D("15.14454"), positions)
                with self.assertRaises(run.Withheld):
                    reload()
                with connect() as db:
                    self.assertEqual(run.original(db, subject, key)[0], "uncertain")
                    self.assertFalse(run.postings(db, subject.wallet, key))
                self.assertNotIn(key, desk.pending())
        legs[:] = access.ledger.legs(ClobTrade.model_validate(wire), grant)
        peer.inspect_order = lambda *a, **k: (report, legs, D(12)+D(proceeds), positions)
        if delayed:
            corroborated = peer.inspect_order
            peer.inspect_order = lambda *a, **k: (report, legs, None, None)
            reload()
            with connect() as db:
                self.assertEqual(run.original(db, subject, key)[0], "settling")
            corrected = component_trade("S4", subject.wallet, venue, trade)
            corrected.update(match_time=str(when), last_update=str(when+2))
            legs[:] = access.ledger.legs(ClobTrade.model_validate(corrected), grant)
            peer.inspect_order = corroborated
            with self.assertRaises(run.Withheld):
                reload()
            row = next(r for r in desk.report(peer, subject).records if r.intent == key)
            self.assertEqual(row.status, "disputed")
            self.assertTrue(row.disputed_report.fills[0].balance_verified)
            command = desk.ReconcileOrder(subject=subject, intent=key, action="reconcile",
                operation=ref(), mandate=peer.grant.reference, resolves=row.disputed_report.reference)
            valid = legs[0]
            legs[0] = valid.model_copy(update={"transaction":"0x"+"8"*64})
            with self.assertRaises(run.Withheld):
                desk.recover(peer, command, provider=peer, active=lambda: True)
            legs[0] = valid
            for _ in range(2):
                desk.recover(peer, command, provider=peer, active=lambda: True)
        reload()
        reload()
        with connect() as db:
            item, = [i for i in recovery.ledger(db)["intents"] if i["id"]==key]
            events = [e for e, in db.execute("""SELECT evidence FROM execution_events
                WHERE intent=%s AND evidence->>'kind'<>'approved' ORDER BY seq""", (key,))]
            self.assertEqual(run.original(db, subject, key)[0], "closed")
        result = recovery.commitment(item, events, {})
        self.assertEqual(result[:2], ("closed", D(0)))
        self.assertEqual([e["kind"] for e in events].count("settled"), 1)
        self.assertEqual([e["kind"] for e in events].count("order"), 1)
        native, = [e for e in events if e["kind"] == "native"]
        self.assertEqual(native["cancelled"], case == "S5")
        fill, = result[2].values()
        self.assertEqual(len(fill["components"]), 2)
        self.assertEqual(tuple(D(fill[k]) for k in ("quantity", "price", "fee", "cost")),
                         tuple(map(D, (quantity, price, fee, proceeds))))
        self.assertEqual(D(approved["order"]["signed"]["amount"])-D(fill["quantity"]), 2 if case=="S5" else 0)
        self.assertNotIn(key, desk.pending())
        self.assertEqual(len(data["attempts"]), 1)
        if delayed:
            from copy import deepcopy
            altered = deepcopy(events)
            transaction = next(e for e in altered if e.get("transactions"))
            transaction["transactions"][trade] = "0x"+"8"*64
            with self.assertRaisesRegex(ValueError, "Missing correction transaction"):
                recovery.commitment(item, altered, {})
            with connect() as db:
                self.assertEqual(run.original(db, subject, key)[0], "closed")
        if not challenge:
            self.assertEqual(restored_order(peer, subject, key), [fill])
            return
        if case == "S3":
            # A complete contradiction must reach the locked dispute path even
            # when the mean is plausible. Missing evidence alone is not a dispute.
            original = legs[0]
            for variant in ("N1", "N2", "different-maker"):
                amended = component_trade("S3" if variant=="different-maker" else variant,subject.wallet,venue,trade)
                amended.update(match_time=str(when), last_update=str(when+1))
                if variant == "different-maker":
                    amended["maker_orders"][1]["order_id"] = "0x"+"9"*64
                legs[:] = access.ledger.legs(ClobTrade.model_validate(amended), grant)
                with self.assertRaises(run.Withheld):
                    reload()
                reported = next(r for r in desk.report(peer, subject).records if r.intent == key)
                self.assertEqual((reported.status, D(reported.fills[0].cost)), ("disputed", D(proceeds)))
                command = desk.ReconcileOrder(subject=subject, intent=key, action="reconcile",
                    operation=ref(), mandate=peer.grant.reference, resolves=reported.disputed_report.reference)
                if variant != "different-maker":
                    self.assertFalse(reported.disputed_report.fills[0].balance_verified)
                    with self.assertRaises(run.Withheld):
                        desk.recover(peer, command, provider=peer, active=lambda: True)
                    legs[:] = [original]
                desk.recover(peer, command, provider=peer, active=lambda: True)
                desk.recover(peer, command, provider=peer, active=lambda: True)
                reload()
                with connect() as db:
                    self.assertEqual(run.original(db, subject, key)[0], "closed")
                    posting, = run.postings(db, subject.wallet, key)[key].values()
                    self.assertEqual(D(posting["cost"]), D(proceeds))
                    self.assertEqual(posting["components"], [p.model_dump() for p in legs[0]._components])
            if not lost:
                self.assertEqual(restored_order(peer, subject, key), [posting])
        if case == "S3" and lost:
            from copy import deepcopy
            altered = deepcopy(events)
            for event in altered:
                if event["kind"] in ("fill", "settled"):
                    event["components"][0]["order"] = "0x" + "e"*64
            with self.assertRaisesRegex(ValueError, "Incomplete recovered execution"):
                recovery.commitment(item, altered, {})
            # A temporary loss of the breakdown cannot erase prior evidence.
            original = legs[0]
            legs[0] = original.model_copy()
            legs[0]._components = None
            with self.assertRaises(run.Withheld):
                reload()
            self.assertEqual(next(r for r in desk.report(peer, subject).records if r.intent == key).status, "closed")
            corrected = component_trade("S4", subject.wallet, venue, trade)
            corrected.update(match_time=str(when), last_update=str(when+1))
            legs[:] = access.ledger.legs(ClobTrade.model_validate(corrected), grant)
            with self.assertRaises(run.Withheld):
                reload()
            reported = next(r for r in desk.report(peer, subject).records if r.intent == key)
            self.assertEqual((reported.status, D(reported.fills[0].cost)), ("disputed", D(proceeds)))
            self.assertEqual(D(reported.disputed_report.fills[0].fee), D(".16933"))
            command = desk.ReconcileOrder(subject=subject, intent=key, action="reconcile",
                operation=ref(), mandate=peer.grant.reference, resolves=reported.disputed_report.reference)
            def resolve(body):
                desk.recover(peer, body, provider=peer, active=lambda: True)
            with self.assertRaises(run.Withheld):
                resolve(command)
            peer.inspect_order = lambda *a, **k: (report, legs, D("15.930670"), positions)
            with self.assertRaises(run.Withheld):
                resolve(command.model_copy(update={"resolves":ref()}))
            resolve(command)
            resolve(command)
            reload()
            with connect() as db:
                updated = run.postings(db, subject.wallet, key)[key]
                self.assertEqual(list(updated), [trade])
                self.assertEqual(D(updated[trade]["cost"])-D(fill["cost"]), D("-0.000070"))
                item, = [i for i in recovery.ledger(db)["intents"] if i["id"] == key]
                journal = [v for v, in db.execute("""SELECT evidence FROM execution_events
                    WHERE intent=%s AND evidence->>'kind'<>'approved' ORDER BY seq""", (key,))]
            self.assertEqual(journal[:len(events)], events)
            self.assertEqual([D(event["cost"]) for event in journal if "correction" in event],
                             [D("3.930740"), D("3.930670")])
            self.assertEqual(recovery.commitment(item, journal, {}), ("closed", D(0), updated))
            with self.assertRaises(ValueError):
                recovery.commitment(item, [e for e in journal if e["kind"] != "resolution"], {})
            self.assertEqual(restored_order(peer, subject, key), [updated[trade]])

    def test_native_recovered_after_lost_reply_keeps_original_binding_across_restart(self):
        self.native_settlement("recovered")

    def test_native_stream_repeats_a_trade_without_double_posting(self):
        self.native_settlement("stream")

    def test_native_long_trade_survives_duplicate_delivery(self):
        self.native_settlement("long")

    def test_native_identity_across_acknowledgment_and_order_lookup(self):
        for arrival in ("before", "during"):
            for response in ("stream", "long"):
                for association in ("present", "missing", "empty"):
                    with self.subTest(arrival=arrival, response=response, association=association):
                        self.native_settlement(response, arrival=arrival, association=association)

    def test_native_callback_supersedes_stale_ack_only_read(self):
        self.native_settlement("long", arrival="stale", association="missing")

    def test_native_cancellation_contradicts_settlement_for_both_trade_id_forms(self):
        for variant in ("stream", "long"):
            with self.subTest(variant=variant):
                self.native_settlement(variant, initially_empty=False)

    def assert_native_requests(self, data):
        # The native account reporter refreshes its own exchange cache after fills.
        # This GET is never available to the independent account reader.
        reads = {"/markets/keyset", "/version", "/v2/positions", "/balance-allowance", "/balance-allowance/update",
                 "/data/trades", "/data/orders", "/data/order/{id}"}
        writes = []
        for method, path in data["requests"]:
            if method == "WS":
                self.assertEqual(path, "/")
            elif method == "GET":
                self.assertIn(path, reads)
            else:
                writes.append((method, path))
        self.assertEqual(writes, [("POST", "/order")] * len(data["attempts"]))
        self.assertEqual(data["requests"].count(["GET", "/data/order/{id}"]), data["readbacks"])

    def test_native_copy_timing_tracks_the_settled_receipt(self):
        self.native_settlement("stream", copy=True)

    def test_native_acknowledgment_survives_exit_before_terminal_capture(self):
        self.native_settlement("interrupted")

    def test_acknowledged_order_disputes_new_terminal_trade(self):
        self.native_settlement("interrupted",initially_empty=True)

    def test_acknowledged_order_disputes_missing_terminal_trade(self):
        self.native_settlement("interrupted",initially_empty=False)

    def test_authenticated_contradiction_survives_moving_cash(self):
        self.native_settlement("interrupted",initially_empty=True,unavailable="moving")

    def test_authenticated_contradiction_survives_unavailable_positions(self):
        self.native_settlement("interrupted",initially_empty=False,unavailable="positions")

    def test_authenticated_contradiction_survives_unavailable_balance(self):
        self.native_settlement("interrupted",initially_empty=True,unavailable="balance")

    def test_authenticated_transaction_change_survives_unavailable_balance(self):
        self.native_settlement("interrupted",initially_empty=False,unavailable="transaction")

    def test_native_aggregate_custody_excludes_independently_proven_maker_fill(self):
        self.native_settlement("interrupted",maker=True)

    def test_expired_owner_rechecks_acknowledgment_without_inheriting_send_rights(self):
        self.native_settlement("interrupted",arrival="reconnect")

    def native_settlement(self,response,*,initially_empty=None,maker=False,unavailable=None,copy=False,
                          arrival="before",association=None):
        from datetime import datetime
        import json
        import httpx
        from pathlib import Path
        import subprocess
        import sys
        from tempfile import TemporaryDirectory
        from unittest.mock import patch
        from eth_account import Account
        from polymarket._internal.wallet import derive_beacon_deposit_wallet_address
        from polysia import execution_orders as desk, public_sdk as sdk
        from tests.installed_orders import matched_buy
        peer = SpendReceiver()
        self.addCleanup(self.cleanup, peer)
        signer = Account.create()
        wallet = derive_beacon_deposit_wallet_address(signer.address,sdk.PRODUCTION_CONFIG.wallet_derivation).lower()
        peer.accounts[0].wallet,peer.accounts[0].signer = wallet,signer.address.lower()
        intent = ref()
        if copy:
            draft = save_draft(dict(id=ref(),revision=0,name="Timed native receipt",address=self.leader,
                budget_usd="12.00",entry_usd="5.05",policy="hold_to_resolution"))
            subject = peer.offer([draft],weights={draft["id"]:"100"})
            signal = action(START+240000,id=ref(),leader=self.leader,asset="8090",price="0.50",
                            complete=True,outcome_index=0)
            instruction = run.CopyBuy(draft=draft["id"],signal=signal)
        else:
            subject = peer.offer([])
            instruction = peer.manual()
        approved, proof = run.review_immediate(peer,subject,instruction,intent)
        run.review_immediate(peer,subject,instruction,intent,review=proof)
        output = Path(self.enterContext(TemporaryDirectory()))/"receipt"
        interrupted = response=="interrupted"
        during = arrival in ("during","stale")
        command = [sys.executable,"-m","tests.native_receiver",intent,response,str(output)]
        if during:
            command.append("after-ack")
        child = self.enterContext(subprocess.Popen(command, stdin=subprocess.PIPE,
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL))
        self.addCleanup(child.kill)
        def finish():
            child.communicate(input=b"1" if during else None,timeout=22)
            self.assertEqual(child.returncode,79 if interrupted else 0)
            data = json.loads(output.read_text())
            self.assertEqual((len(data["attempts"]),data["readbacks"],data["unresolved"]),
                             (1,1 if response=="recovered" else 0,interrupted))
            if not interrupted:
                self.assert_native_requests(data)
            return data
        if during:
            from time import monotonic, sleep
            ready = output.with_suffix(".ready")
            end = monotonic()+22
            while not ready.exists():
                self.assertIsNone(child.poll())
                self.assertLess(monotonic(),end)
                sleep(.01)
            data = json.loads(ready.read_text())
        else:
            data = finish()
        expected_id = data["trade"][:27]+"-"+data["venue"][-8:] if response=="long" else data["trade"]
        def check_receipt(native):
            self.assertEqual(run.native_fills(approved,native),{expected_id:(D(10),D(".50"),D(".025"))})
        with connect() as db:
            native = run.latest_link(db,subject,intent)
            if interrupted or during:
                self.assertIsNone(native)
                native = run.acknowledgment(db,subject,intent)
            self.assertIsNotNone(native)
            self.assertEqual((native["review"],native["venue_order"]),(proof,data["venue"]))
            timing = desk.receipt_timing(approved,desk.receipt_times(db,wallet)[intent])
            if interrupted or during or native.get("result",{}).get("recovered"):
                self.assertIsNone(timing.native)
            else:
                self.assertGreater(timing.native.checks_us,0)
                self.assertGreaterEqual(timing.native.terminal_us,timing.native.accepted_us)
                self.assertEqual(timing.native.model_dump(),native["result"]["elapsed"])
                callbacks = timing.native.fill_callbacks
                self.assertIsNotNone(callbacks)
                self.assertEqual(callbacks.first_us,callbacks.last_us)
                self.assertLessEqual(callbacks.last_us,timing.native.terminal_us)
                if copy:
                    at, = db.execute("SELECT booked_at FROM execution_events WHERE reference=%s",
                                     ("native:"+intent,)).fetchone()
                    receipt = desk.receipt_times(db,wallet)[intent]["dispatch"]
                    samples = [(at,intent,approved,native,receipt,0)]
                    measured = desk.copy_sample(samples,peer.grant,approved["grant_revision"])
                    self.assertEqual((measured.intent,measured.count,measured.p95_us),(intent,1,None))
                    self.assertEqual(int(measured.median_us),timing.native.accepted_us)
                    self.assertEqual(measured.leader,self.leader)
                    self.assertEqual(measured.admission_ms,receipt["at"]-signal["source_ms"])
                    self.assertEqual(measured.prior_dispatches,0)
                    busy = (at,intent,approved,native,receipt,1)
                    self.assertEqual(desk.copy_sample(samples+[busy],peer.grant,approved["grant_revision"]).count,1)
                    missing = (at,intent,approved,native,None,None)
                    unpaired = desk.copy_sample([missing,busy],peer.grant,approved["grant_revision"])
                    self.assertIsNone(unpaired.admission_ms)
                    self.assertEqual(unpaired.count,1)
                    self.assertEqual(measured.fill_callbacks,callbacks)
                    gate=desk.NativeAdmission(peer,subject,instruction,approved)
                    gate.handed=1_000_000
                    with patch("polysia.execution_orders.monotonic_ns",side_effect=[1_100_000,1_150_000,1_500_000]):
                        for trade_key in ("a","a","b"):
                            gate.observe_fill(intent,"instrument","venue",trade_key)
                    gate.finished=1_700_000
                    fills=[dict(trade_id=k) for k in ("b","a")]
                    self.assertEqual(gate.fill_offsets(intent,"instrument","venue",fills),
                                     {"fill_callbacks":{"first_us":100,"last_us":500}})
                    self.assertEqual(gate.fill_offsets(intent,"instrument","other",fills),{})
                    self.assertEqual(gate.fill_offsets(intent,"instrument","venue",fills[:1]),{})
                    self.assertEqual((measured.checks_us,measured.accepted_us,measured.terminal_us),
                                     (timing.native.checks_us,timing.native.accepted_us,timing.native.terminal_us))
                    self.assertEqual(measured.observation_ms,signal["received_ms"]-signal["source_ms"])
                    self.assertIsNone(desk.copy_sample(samples,peer.grant,ref()))
                    self.assertIsNone(desk.copy_sample(samples,peer.grant.model_copy(update={"revision":"0"*40}),
                                                       approved["grant_revision"]))
            if not interrupted and not during:
                check_receipt(native)
            self.assertEqual(run.original(db,subject,intent)[0],"uncertain")
        # A native fee and fill are not proof of settlement. No second send on restart.
        with self.assertRaisesRegex(run.Withheld,"Unresolved"):
            run.review_immediate(peer,subject,peer.manual(),ref())
        self.assertNotIn(intent,desk.pending())
        provider = access.Provider()
        provider.actor = peer.actor
        self.addCleanup(provider.close)
        venue = data["venue"]
        moment = (START+240000)//1000
        trade = matched_buy(wallet, venue, data["trade"], "10", "0.50")
        trade.update(match_time=str(moment),last_update=str(moment+1))
        order = dict(id=venue,market=approved["condition"],maker_address=wallet,owner="fixture",
            asset_id="8090",side="BUY",price="0.50",original_size="10",size_matched="10",
            order_type="FAK",created_at=moment,expiration="0",status="MATCHED",outcome="Yes")
        if association=="present" or association is None and response=="long":
            order["associate_trades"] = [data["trade"]]
        elif association=="empty":
            order["associate_trades"] = []
        position = dict(proxy_wallet=wallet,token_id="8090",condition_id=approved["condition"],
            title="Synthetic",outcome="Yes",current_size="10",avg_price="0.5",
            entry_cost_usdc="5",entry_fees_usdc="0.025",total_cost_usdc="5.025",current_price="0.5",
            current_value="5",total_size="10",realized_pnl="0",unrealized_pnl="0",total_pnl="0",
            percent_pnl="0",percent_realized_pnl="0",status="OPEN",redeemable=False,mergeable=False,
            negative_risk=False,archived=False,verified=True)
        samples = []
        def wire(request):
            nonlocal native
            self.assertEqual(request.method,"GET")
            path = request.url.path
            if during and path=="/data/order/"+venue and "result" not in native:
                with connect() as db:
                    self.assertIsNone(run.latest_link(db,subject,intent))
                completed = finish()
                self.assertEqual((completed["venue"],completed["trade"]),(venue,data["trade"]))
                with connect() as db:
                    native = run.latest_link(db,subject,intent)
                    self.assertIsNotNone(native)
                    check_receipt(native)
            outside = "0x"+"c"*64
            if path=="/data/order/"+outside:
                return httpx.Response(200,json=order|dict(id=outside,order_type="GTC",original_size="1",
                    size_matched="1",maker_address="0x"+"7"*40 if mode=="foreign" else wallet))
            if path=="/data/trades":
                self.assertEqual(request.url.params.get("asset_id"),"8090")
                self.assertLess(int(request.url.params["after"]),moment)
                self.assertGreater(int(request.url.params["before"]),moment)
                if maker and mode in ("foreign","weak","proven"):
                    side = trade|dict(id="resting",trader_side="MAKER",side="SELL",size="1",
                        match_time=str(moment+1),last_update=str(moment+2),taker_order_id="other",
                        transaction_hash="0x"+"1"*64,maker_orders=[dict(order_id=outside,owner="fixture",
                        maker_address=wallet,matched_amount="1",price="0.5",asset_id="8090",
                        outcome="Yes",side="BUY",fee_rate_bps="1" if mode=="weak" else "0")])
                    return httpx.Response(200,json=dict(data=[trade,side],next_cursor="LTE=",limit=100,count=2))
            empty = mode in ("empty","later-empty")
            balance = "12000000" if mode=="empty" else "6976000" if mode=="cash" else "6975000"
            if maker:
                balance = "7975000" if mode=="unproven" else "6475000"
                if path=="/v2/positions":
                    return httpx.Response(200,json=dict(data=[position|dict(current_size="11",total_size="11")],
                        pagination=dict(has_more=False,next_cursor=None)))
            if mode.startswith("later-"):
                # Another purchase has debited 1.40 since this dispatch.
                balance = "10600000" if empty else "5575000"
                if mode=="later-"+("complete" if initially_empty else "empty"):
                    if path=="/v2/positions" and unavailable=="positions":
                        return httpx.Response(503)
                    if path=="/balance-allowance":
                        samples.append(path)
                        if unavailable=="balance":
                            return httpx.Response(503)
                        if unavailable=="moving" and len(samples)%2==0:
                            balance = str(int(balance)-1000000)
            receipt = order|dict(status="CANCELED",size_matched="0",associate_trades=[]) if empty else order
            if mode=="mismatch":
                receipt = order|dict(associate_trades=["another-trade"])
            if mode=="incomplete" and path=="/data/trades":
                return httpx.Response(200,json=dict(data=[],next_cursor="LTE=",limit=100,count=0))
            if mode=="collision" and path=="/data/trades":
                halves = [matched_buy(wallet,venue,key,"5","0.50") for key in (data["trade"],data["trade"][:-1]+"a")]
                for part in halves:
                    part.update(match_time=str(moment),last_update=str(moment+1))
                return httpx.Response(200,json=dict(data=halves,next_cursor="LTE=",limit=100,count=2))
            if mode=="transaction":
                balance = "5575000"
                if path=="/data/trades":
                    return httpx.Response(200,json=dict(data=[trade|dict(transaction_hash="0x"+"7"*64)],
                                        next_cursor="LTE=",limit=100,count=1))
            return httpx.Response(200,json={
                "/public-profile":dict(proxyWallet=wallet),
                "/auth/derive-api-key":dict(apiKey="fixture",passphrase="fixture",secret="dGVzdA=="),
                "/auth/api-keys":dict(apiKeys=["fixture"]),
                "/balance-allowance":dict(balance=balance,allowances={}),
                "/data/order/"+venue:receipt|dict(id="0x"+"7"*64 if mode=="wrong" else venue),
                "/data/trades":dict(data=[] if empty else [trade|dict(match_time=str(moment-9) if mode=="old" else str(moment),
                                                        outcome="No" if mode=="outcome" else "Yes",
                                                        price="0.49" if mode=="corrected" else "0.50",
                                                        maker_orders=[dict(trade["maker_orders"][0], price="0.49")]
                                                        if mode=="corrected" else trade["maker_orders"])],
                                    next_cursor="LTE=",limit=100,count=0 if empty else 1),
                "/v2/positions":dict(data=[] if empty or mode=="late" else [position],
                                    pagination=dict(has_more=False,next_cursor=None)),
            }[path])
        self.enterContext(sdk_wire(wire))
        self.enterContext(patch.object(sdk,"Metered",side_effect=lambda http,*_, **kwargs:http))
        mode = "new"
        grant,_ = sdk.protected_read(sdk.existing_owner(signer.key.hex(),lambda:None))
        provider.remember(subject.session,datetime.fromisoformat(peer.accounts[0].expires),grant)
        recorded = subject
        if arrival=="reconnect":
            from polysia import execution_host as host
            provider.fence = run.restrict_connection
            provider.discard(recorded.session)
            account = provider.enroll(access.ExistingAccount(lifetime=recorded.lifetime,operation=ref(),
                key=signer.key.hex(),replace=recorded),lambda:True).account
            subject = access.Subject(lifetime=recorded.lifetime,wallet=wallet,session=account.session,
                                     revision=account.revision)
            self.enterContext(patch.object(host.Host,"actor",peer.actor))
            self.enterContext(patch.object(host.Receiver,"actor",peer.actor))
            venue_host = host.Host()
            reader = venue_host.receiver(subject)
            with connect() as db:
                self.assertFalse(venue_host.bound(db,account))
                self.assertTrue(venue_host.receipts(db,account))
                self.assertFalse(venue_host.receipts(db,account.model_copy(update={"signer":"0x"+"7"*40})))
                with self.assertRaises(run.Withheld):
                    run.immediate_state(db,reader,subject)
            held = desk.report(reader,subject)
            self.assertTrue(held.paused and not held.stopped and not held.ready)
            self.assertEqual(D(held.records[0].reserve),D("5.05"))
            request = desk.ReconcileOrder(subject=subject,intent=intent,operation=ref(),
                                          action="reconcile",mandate=held.mandate)
            for change in (dict(intent=ref()),dict(mandate=ref())):
                with self.assertRaises(run.Withheld):
                    desk.recover(reader,request.model_copy(update=change),provider=provider,active=lambda:True)
            mode = "wrong"
            with self.assertRaises((run.Withheld,run.WorkspaceError)):
                desk.recover(reader,request,provider=provider,active=lambda:True)
            mode = "complete"
            for _ in range(2):
                desk.recover(reader,request,provider=provider,active=lambda:True)
            with connect() as db:
                self.assertEqual(run.original(db,recorded,intent),("closed",approved))
                self.assertEqual(len(run.postings(db,wallet,intent)[intent]),1)
                self.assertEqual(db.execute("""SELECT count(*) FROM execution_events WHERE intent=%s
                    AND evidence->>'kind'='dispatch'""",(intent,)).fetchone(),(1,))
            self.assertFalse(desk.pending(writer=peer.writer_session()))
            return
        if response=="recovered":
            from types import SimpleNamespace
            from polysia import execution_host, execution_session
            with connect() as db:
                owner = access.selected(provider,db,subject)
            writer = ref()
            self.enterContext(patch.object(execution_host,"writer_session",return_value=writer))
            self.enterContext(patch.object(execution_host.Host,"actor",peer.actor))
            self.enterContext(patch.object(execution_host.Receiver,"actor",peer.actor))
            permission = SimpleNamespace(installation=subject.lifetime,operation=owner.operation,
                limit=SimpleNamespace(expires_ms=execution_session.now()+60000,writer=writer))
            worker = execution_session.Session(None,owner,permission,provider)
        def reload():
            if response=="recovered":
                worker.check()
                self.assertEqual(worker.subject,subject)
                return worker.reconcile(execution_host.Host().receiver(worker.subject),intent)
            desk.recover(peer,desk.ReconcileOrder(subject=subject,intent=intent,operation=ref(),
                         action="reconcile",mandate=peer.grant.reference),provider=provider,active=lambda:True)
        if association:
            from tests.installed_orders import restored_order
            if not during and response=="long" and association=="missing":
                mode = "collision"
                with self.assertRaisesRegex(run.Withheld,"Ambiguous venue trade"):
                    reload()
                for mode in ("mismatch","incomplete","wrong","old","outcome"):
                    with self.assertRaises((run.Withheld,run.WorkspaceError)):
                        reload()
                    with connect() as db:
                        self.assertFalse(run.postings(db,wallet,intent))
                        self.assertEqual(run.original(db,subject,intent)[0],"uncertain")
            if arrival=="stale":
                inspect = provider.inspect_order
                reads = []
                def changing(*args, **kwargs):
                    nonlocal mode
                    mode = "complete" if reads else "empty"
                    reads.append(mode)
                    return inspect(*args, **kwargs)
                with patch.object(provider,"inspect_order",changing):
                    reload()
                self.assertEqual(reads,["empty","complete"])
            for mode in ("complete","repeat"):
                reload()
                with connect() as db:
                    self.assertEqual(run.latest_link(db,subject,intent),native)
                    self.assertFalse(native["result"].get("recovered"))
                    self.assertEqual(db.execute("SELECT status,reserve FROM execution_intents WHERE id=%s",
                        (intent,)).fetchone(),("closed",D(0)))
                    self.assertEqual(db.execute("""SELECT evidence->>'kind',count(*) FROM execution_events
                        WHERE intent=%s AND evidence->>'kind' IN ('dispatch','acknowledged','native','settled','conflict')
                        GROUP BY 1 ORDER BY 1""",(intent,)).fetchall(),
                        [("acknowledged",1),("dispatch",1),("native",1),("settled",1)])
            peer.cash,peer.owned,peer.serial = "6.975","10",2
            peer.debits = [dict(venue_order=venue,trade=data["trade"],amount="5.025")]
            next_order, _ = run.review_immediate(peer,subject,peer.manual("2"),ref())
            self.assertEqual(D(next_order["available"]),D("3.975"))
            fill, = restored_order(peer,subject,intent)
            self.assertEqual((fill["kind"],fill["venue_order"],fill["trade"]),("settled",venue,data["trade"]))
            self.assertEqual(tuple(D(fill[k]) for k in ("quantity","price","fee","cost")),
                             (D(10),D(".50"),D(".025"),D("5.025")))
            # The restore check revoked the synthetic grant. A stale reader has no authority.
            with self.assertRaises((run.Withheld,run.WorkspaceError)):
                reload()
            return
        if initially_empty is not None:
            from polysia import execution_recovery
            initial = "empty" if initially_empty else "complete"
            with connect() as db:
                self.assertEqual(db.execute("SELECT status,reserve FROM execution_intents WHERE id=%s",
                    (intent,)).fetchone(), ("uncertain", D(approved["reserve"])))
                self.assertFalse(run.postings(db,subject.wallet,intent))
                self.assertIsNotNone(run.acknowledgment(db,subject,intent))
            if unavailable and unavailable!="transaction":
                mode = "later-"+("complete" if initially_empty else "empty")
                with self.assertRaises((run.Withheld,run.WorkspaceError)):
                    reload()
                with connect() as db:
                    self.assertIsNone(run.latest_link(db,subject,intent))
                    self.assertEqual(run.original(db,recorded,intent)[0],"uncertain")
                samples.clear()
            for mode in (initial,initial):
                reload()
            with connect() as db:
                original = run.latest_link(db,subject,intent)
                self.assertEqual(run.original(db,recorded,intent)[0],"closed")
                self.assertEqual(len(original["result"]["fills"]),int(not initially_empty))
                self.assertEqual(db.execute("SELECT reserve FROM execution_intents WHERE id=%s",
                    (intent,)).fetchone(), (D(0),))
                if initially_empty:
                    self.assertTrue(original["cancelled"])
                    self.assertFalse(run.postings(db,subject.wallet,intent))
            # Cash moving independently of an unchanged receipt is not a new order result.
            mode = "later-"+initial
            reload()
            for mode in ("wrong","old","outcome"):
                with self.assertRaises((run.Withheld,run.WorkspaceError)):
                    reload()
                with connect() as db:
                    self.assertEqual(run.original(db,recorded,intent)[0],"closed")
            alternate = "complete" if initially_empty else "empty"
            for mode in (("transaction","transaction") if unavailable=="transaction" else ("later-"+alternate,alternate)):
                with self.assertRaises(run.Withheld):
                    reload()
                with connect() as db:
                    self.assertEqual(run.original(db,recorded,intent)[0],"disputed")
            with connect() as db:
                self.assertEqual(run.original(db,recorded,intent)[0],"disputed")
                self.assertTrue(run.check_conflict(run.conflict(db,intent),approved))
                self.assertEqual(run.latest_link(db,subject,intent),original)
                item, = [v for v in execution_recovery.ledger(db)["intents"] if v["id"]==intent]
                events = [v for v, in db.execute("""SELECT evidence FROM execution_events
                    WHERE intent=%s AND evidence->>'kind'<>'approved' ORDER BY seq""",(intent,))]
            for kind,n in (("dispatch",1),("native",1),("conflict",1),("settled",int(not initially_empty))):
                self.assertEqual(sum(e["kind"]==kind for e in events),n)
            self.assertEqual(execution_recovery.commitment(item,events,{})[0],"disputed")
            with self.assertRaises(run.Withheld):
                run.review_immediate(peer,subject,peer.manual("2"),ref())
            self.assertNotIn(intent,desk.pending())
            return
        path = (("wrong","uncertain"),("old","uncertain"),("cash","settling"),
                ("late","settling"),("complete","closed"),("repeat","closed"))
        if maker:
            path = (("unproven","uncertain"),("foreign","uncertain"),("weak","uncertain"),
                    ("proven","closed"),("proven","closed"))
        for mode,expected in path:
            if interrupted and expected=="settling":
                expected = "uncertain"
            with self.subTest(mode=mode):
                if mode=="late" and response=="recovered":
                    changed = provider.change(access.Decision(**subject.model_dump(),operation=owner.operation,
                                              action="rename",label="North"),lambda:True)
                    subject = subject.model_copy(update={"revision":changed.revision})
                    self.assertGreater(subject.revision,recorded.revision)
                if expected=="uncertain":
                    with self.assertRaises((run.Withheld,run.WorkspaceError)):
                        reload()
                else:
                    reload()
                with connect() as db:
                    self.assertEqual(run.original(db,recorded,intent)[0],expected)
        with connect() as db:
            self.assertEqual(run.original(db,recorded,intent)[0],"closed")
            if interrupted:
                result = run.latest_link(db,subject,intent)["result"]
                self.assertEqual((result["events"],result["recovered"]),([],"authenticated_fak"))
                self.assertEqual(D(result["fills"][0]["fee"]),D("0.025"))
            self.assertEqual(run.postings(db,subject.wallet)[intent][data["trade"]]["kind"],"settled")
            if response == "long":
                from polysia import execution_recovery
                item, = [v for v in execution_recovery.ledger(db)["intents"] if v["id"]==intent]
                events = [v for v, in db.execute("""SELECT evidence FROM execution_events
                    WHERE intent=%s AND evidence->>'kind'<>'approved' ORDER BY seq""",(intent,))]
                for _ in range(2):
                    status, _, fills = execution_recovery.commitment(item, events, {})
                    self.assertEqual((status, list(fills)), ("closed", [data["trade"]]))
            self.assertEqual(db.execute("""SELECT evidence->>'kind',count(*) FROM execution_events
                WHERE intent=%s AND evidence->>'kind' IN ('acknowledged','native','fill','settled')
                GROUP BY 1 ORDER BY 1""",(intent,)).fetchall(),
                [("acknowledged",1),("fill",1),("native",1),("settled",1)])
        if copy:
            from polymarket.models.clob.account import ClobTrade
            from polysia import execution_statement as ledger, execution_host
            host = execution_host.Host()
            host.actor = peer.actor
            with connect() as db:
                summary = provider.attention(db, host)
                self.assertFalse(summary.pending)
                activity, = summary.snapshot.work
                self.assertEqual(activity.recent,measured)
            leg, = ledger.legs(ClobTrade.model_validate(trade), grant)
            with connect() as db:
                ledger.trace(db,wallet,subject.lifetime,[leg])
            self.assertEqual((leg.receipt.intent,leg.receipt.draft,leg.receipt.leader),
                             (activity.recent.intent,draft["id"],self.leader))
            self.assertEqual(D(leg.shares)*D(leg.price)+D(leg.receipt.fee),D("5.025"))
        if maker:
            # Only the native fill belongs to this wallet journal.
            entry, = desk.report(peer,subject).records
            self.assertEqual((entry.status,D(entry.reserve),len(entry.fills)),("closed",D(0),1))
            self.assertEqual((D(entry.fills[0].cost),D(entry.fills[0].fee)),(D("5.025"),D(".025")))
            return
        with self.assertRaisesRegex(run.Withheld,"Unverified position"):
            run.review_immediate(peer,subject,peer.manual("2"),ref())
        peer.cash,peer.owned,peer.serial = "6.975","10",2
        peer.debits = [dict(venue_order=data["venue"],trade=data["trade"],amount="5.025")]
        next_order, _ = run.review_immediate(peer,subject,peer.manual("2"),ref())
        self.assertEqual(D(next_order["available"]),D("3.975"))
        mode = "corrected"
        with self.assertRaises(run.Withheld):
            reload()
        with connect() as db:
            self.assertEqual(run.original(db,recorded,intent)[0],"disputed")
            self.assertTrue(run.check_conflict(run.conflict(db,intent),approved))
        with self.assertRaises(run.Withheld):
            run.review_immediate(peer,subject,peer.manual("2"),ref())
        self.assertNotIn(intent,desk.pending())

    def test_native_copy_before_and_after_a_halt_or_worker_exit(self):
        import json
        from pathlib import Path
        import subprocess
        import sys
        from tempfile import TemporaryDirectory
        from polysia import execution_orders as desk
        for response in ("halt","worker_exit","lost"):
            with self.subTest(response=response),TemporaryDirectory() as folder:
                peer = SpendReceiver()
                self.addCleanup(self.cleanup,peer)
                draft=save_draft(dict(id=ref(),revision=0,name="Native copy",address=self.leader,
                    budget_usd="12.00",entry_usd="5.05",policy="hold_to_resolution"))
                subject=peer.offer([draft],weights={draft["id"]:"100"})
                signal=action(START+240000,id=ref(),leader=self.leader,asset="8090",price="0.50",
                              complete=True,outcome_index=0)
                instruction=run.CopyBuy(draft=draft["id"],signal=signal)
                key=ref()
                approval,proof=run.review_immediate(peer,subject,instruction,key)
                run.review_immediate(peer,subject,instruction,key,review=proof)
                path=Path(folder)/"receipt"
                result=subprocess.run([sys.executable,"-m","tests.native_receiver",key,response,str(path)],
                    stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,timeout=22)
                self.assertEqual(result.returncode,79 if response=="worker_exit" else 0)
                evidence=json.loads(path.read_text())
                self.assertEqual(len(evidence["attempts"]),int(response=="lost"))
                if response=="halt":
                    self.assertTrue(evidence["refusal"])
                with connect() as db:
                    self.assertEqual(run.original(db,subject,key),("uncertain",approval))
                    timing=desk.receipt_timing(approval,desk.receipt_times(db,subject.wallet)[key])
                    self.assertEqual(timing.observed_ms,signal["received_ms"])
                    self.assertEqual(timing.basis.reference,timing.bid_or_ask)
                    self.assertEqual(timing.basis.source_kind,signal["side"])
                    self.assertIsNone(timing.last_fill_recorded_at)
                    self.assertIsNone(timing.acknowledged_at)
                with self.assertRaises(run.Withheld):
                    desk.deliver(peer,key,lambda *_:self.fail("Second invocation"))

    def test_native_signed_ioc_one_post_after_425_429_server_error_or_disconnect(self):
        import json
        from pathlib import Path
        import subprocess
        import sys
        from tempfile import TemporaryDirectory
        observed = []
        for reply in ("425", "429", "503", "lost", "fee"):
            with self.subTest(reply=reply), TemporaryDirectory() as folder:
                # The unresolved wallet stays blocked. Each fault therefore needs its own permission.
                peer = SpendReceiver()
                self.addCleanup(self.cleanup, peer)
                subject = peer.offer([])
                wallet, intent, instruction = subject.wallet, ref(), peer.manual()
                approved, proof = run.review_immediate(peer,subject,instruction,intent)
                run.review_immediate(peer,subject,instruction,intent,review=proof)
                order = approved["order"]
                output = Path(folder)/"receipt"
                subprocess.run([sys.executable,"-m","tests.native_receiver",intent,reply,str(output)],
                               stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=22,check=True)
                data = json.loads(output.read_text())
                self.assertEqual(data["intent"], intent)
                self.assert_native_requests(data)
                if reply == "fee":
                    self.assertEqual(data["order_responses"], [])
                    self.assertEqual(data["fee_rates"], [0.02])
                    self.assertTrue(data["refusal"])
                    self.assertEqual(data["attempts"], [])
                    with connect() as db:
                        self.assertEqual(run.original(db, subject, intent)[0], "reserved")
                    observed.append("fee")
                    continue
                self.assertEqual(data["order_responses"], [reply])
                self.assertEqual(data["attempts"], [dict(status="uncertain",reserve="5.050000",tif="FAK",
                    maker="5000000",taker="10000000",token="8090",side="BUY",wallet=wallet,signature=3)])
                self.assertGreater(data["readbacks"], 0)
                self.assertTrue(data["unresolved"])
                with connect() as db:
                    with self.assertRaises(run.Withheld):
                        run.commit_dispatch(db,approved,order,intent,"10","0.5",{})
                    row = db.execute("""SELECT status,reserve,count(e.seq) FROM execution_intents i
                        JOIN execution_events e ON i.id=e.intent WHERE i.id=%s GROUP BY status,reserve""",
                        (intent,)).fetchone()
                    self.assertEqual(row,("uncertain", D("5.05"),2))
                    with self.assertRaisesRegex(run.Withheld, "Native result still pending"):
                        run.captured_link(db,subject,intent)
                with self.assertRaisesRegex(run.Withheld, "Unresolved"):
                    run.review_immediate(peer,subject,peer.manual(),ref())
                if reply=="lost":
                    with connect() as db:
                        run.restrict_connection(db,peer,subject,"expire",lambda:True)
                        self.assertEqual(run.position(db,peer,subject)[2:],(True,1,False))
                        self.assertEqual(db.execute("SELECT status,reserve FROM execution_intents WHERE id=%s",
                            (intent,)).fetchone(),("uncertain",D("5.05")))
                        with self.assertRaisesRegex(run.Withheld,"Native result still pending"):
                            run.captured_link(db,subject,intent,read_pending=True)
                observed.extend(data["order_responses"])
        self.assertCountEqual(observed, ("425", "429", "503", "lost", "fee"))

    def test_statement_joins_only_the_exact_confirmed_leg_and_original_installation(self):
        from psycopg.types.json import Jsonb
        from polysia import execution_statement as ledger
        wallet, lifetime = self.subject.wallet, self.subject.lifetime
        when = "2026-01-03T11:00:00+00:00"
        at = ledger.epoch(when)*1000
        def leg(order, trade="leg-1"):
            return ledger.TradeLeg(trade=trade,order=order,transaction="same-transaction",
                role="TAKER",state="CONFIRMED",asset="77",side="BUY",price="0.5",
                shares="2",matched=when,updated=when,fee_rate_bps="50")
        venue, manual, outside = ref(),ref(),ref()
        lines = [leg(venue),leg(venue,"leg-2"),leg(manual),leg(outside)]
        from types import SimpleNamespace
        from datetime import datetime
        grant = SimpleNamespace(wallet=wallet,credentials=SimpleNamespace(key="owner"))
        resting = lines[-1].model_copy(update=dict(role="MAKER",condition="market"))
        proof = dict(id=outside,order_type="GTC",owner="owner",maker_address=wallet,
            asset_id="77",side="BUY",price=D(".5"),size_matched=D(2),original_size=D(3),
            condition_id="market",created_at=datetime.fromisoformat(when),status="LIVE")
        self.assertTrue(ledger.resting_maker(resting,SimpleNamespace(**proof),grant))
        for change in (dict(id=manual),dict(owner="other"),dict(maker_address="different"),
                       dict(order_type="FAK"),dict(status="REJECTED"),dict(condition_id="another"),
                       dict(price=D(".49")),dict(size_matched=D(1))):
            self.assertFalse(ledger.resting_maker(resting,SimpleNamespace(**(proof|change)),grant))
        self.assertFalse(ledger.resting_maker(lines[-1],SimpleNamespace(**proof),grant))
        draft = self.drafts[0]
        with connect() as db, db.transaction(force_rollback=True):
            for copy,order in ((True,venue),(False,manual)):
                intent,action,writer = ref(),ref(),ref()
                route = dict(subject="executor_egress",route=ref(),blocked=False,observed_ms=at-1100)
                signed = dict(amount="2.00" if copy else "1.00",unit="pUSD")
                approved = dict(environment="provider",subject=self.subject.model_dump(),wallet=wallet,
                    order=dict(id=intent,side="BUY",asset="77",signed=signed,time_in_force="IOC"),source_action=action,
                    grant_revision=ref(),generation=1,mandate_expires_ms=at+3000,writer=writer,
                    venue=dict(earliest_ms=at-1100,latest_ms=at-1000,expires_ms=at+2000,
                               route_expires_ms=at+4000,route=route["route"],restriction=route))
                if copy:
                    approved.update(origin="copy",draft=draft["id"],terms=draft,run=ref(),
                        terms_id=run.terms_id(draft),revision=draft["revision"],
                        venue=dict(approved["venue"],signal=dict(leader=draft["address"],id=action)))
                else:
                    approved.update(origin="manual",instruction=dict(wallet=wallet,id=action))
                db.execute("""INSERT INTO execution_intents(id,wallet,draft,source_action,status,reserve,approved)
                            VALUES (%s,%s,%s,%s,'closed',0,%s)""",
                           (intent,wallet,draft["id"] if copy else None,action,Jsonb(approved)))
                run.record(db,wallet,"approved:"+intent,dict(kind="approved",
                    review=run.instance_stamp(lifetime,"provider-entry-v1",wallet,approved)),intent)
                run.record(db,wallet,"dispatch:"+intent,dict(kind="dispatch",client_id=intent,
                    generation=1,grant_revision=approved["grant_revision"],session=self.subject.session,
                    signed=signed,writer=writer,earliest=at,at=at+80,native_client=True,
                    route_check=dict(route,observed_ms=at)),intent)
                run.record(db,wallet,"acknowledged:"+intent,dict(kind="acknowledged",venue_order=order),intent)
                for line in (l for l in lines if l.order==order):
                    posting = dict(kind="settled",side=line.side,trade=line.trade,cost="1.005",
                        quantity="2",price="0.50",fee="0.005",venue_order=order)
                    run.record(db,wallet,run.posting_reference(posting),posting,intent)
                ledger.trace(db,wallet,lifetime,lines)
                self.assertIsNone(next(l for l in lines if l.order==order).receipt)
                run.record(db,wallet,"order:"+ref(),dict(kind="order",terminal=True,venue_order=order),intent)
                ledger.trace(db,wallet,lifetime,lines)
                self.assertIsNone(next(l for l in lines if l.order==order).receipt)
                run.record(db,wallet,"reconcile:"+ref(),dict(kind="reconcile",venue_order=order,
                    transactions={l.trade:l.transaction for l in lines if l.order==order}),intent)
            for install in (lifetime,ref(),lifetime):
                ledger.trace(db,wallet,install,lines)
                self.assertEqual([l.receipt and l.receipt.origin for l in lines],
                    ["copy","copy","manual",None] if install==lifetime else [None]*4)
            for change in (dict(role="MAKER"),dict(transaction="unrelated"),dict(transaction=None),
                           dict(matched="2025-01-03T11:00:00+00:00"),
                           dict(matched="2026-01-03T10:59:59+00:00"),
                           dict(matched="2026-01-03T11:00:00.079+00:00",updated="2026-01-03T11:00:00.500+00:00"),
                           dict(matched="2026-01-03T11:00:03+00:00",updated="2026-01-03T11:00:04+00:00")):
                disputed = lines[0].model_copy(update=change)
                ledger.trace(db,wallet,lifetime,[disputed])
                self.assertIsNone(disputed.receipt)
            lines[1].price = "0.499"
            run.record(db,wallet,"void:"+ref(),dict(kind="void",trade="leg-1"),intent)
            ledger.trace(db,wallet,lifetime,lines)
            self.assertEqual([bool(l.receipt) for l in lines],[True,False,False,False])

    def test_unusable_asset_cannot_enter_a_mandate(self):
        from unittest.mock import patch

        grant = self.peer.grant
        for invalid in ("oops", "0" * 79, "00", str(2**256)):
            with self.subTest(asset=invalid), patch.object(run, "connect") as database:
                self.peer.grant = grant.model_copy(update={"assets": [*grant.assets, invalid]})
                with self.assertRaises(ValueError):
                    run.provision(self.peer, self.subject)
                database.assert_not_called()
        self.peer.grant = grant
        run.provision(self.peer, self.subject)
        self.assertEqual(historical.inspect(self.peer, self.subject, activity=True).assets, grant.assets)

    def test_intervention_and_readback_must_be_available_before_exposure(self):
        from unittest.mock import patch
        p = Receiver()
        self.addCleanup(self.cleanup,p)
        s = prepare(p,self.drafts,rights=["increase"])
        p.venue = observation(p,self.leader)
        with self.assertRaisesRegex(run.Withheld,"[Rr]econciliation"):
            identity = historical.reserve(p,s,self.key,p.venue)
            historical.dispatch(p,s,identity)
        self.assertEqual(p.admissions,[])
        report = historical.inspect(p,s,activity=True)
        self.assertEqual((report.orders,report.can_reconcile,report.can_increase),([],False,False))

        p,s = self.peer,self.subject
        with patch.object(p,"controls",return_value=False):
            with self.assertRaisesRegex(run.Withheld,"[Ii]ntervention"):
                self.reserve()
            self.assertFalse(historical.inspect(p,s,activity=True).can_increase)
        with (patch.dict("sys.modules",{"polysia.shadow_match":None}),
              patch.object(run.shadow_match_worker, "_failed", False)):
            with self.assertRaisesRegex(run.Withheld,"[Ee]ngine"):
                self.reserve()
            report = historical.inspect(p,s,activity=True)
            self.assertFalse(report.engine_loaded)
            self.assertTrue(report.can_reconcile)
            self.assertEqual(report.orders,[])
        report = historical.inspect(p,s,activity=True)
        self.assertTrue(report.engine_loaded and report.can_increase)
        identity = self.reserve()
        # Receiver acquired the queue slot. Permission goes away before final admission.
        with patch.object(p,"controls",side_effect=[True,False]) as controls:
            with self.assertRaisesRegex(run.Withheld,"[Ii]ntervention"):
                historical.dispatch(p,s,identity)
            self.assertEqual(controls.call_count,2)
        self.assertEqual(p.admissions,[])
        self.assertEqual(D(historical.inspect(p,s)["committed"]),D(0))
        identity = self.reserve()
        self.assertEqual(historical.dispatch(p,s,identity)["status"],"partial")
        self.assertEqual(p.admissions,[identity])

    def test_controls_win_before_recipient_acceptance(self):
        for control in ("stop","pause","tighten","handover"):
            with self.subTest(action=control), ThreadPoolExecutor(2) as pool:
                peer = Receiver()
                subject = prepare(peer,self.drafts)
                self.addCleanup(self.cleanup,peer)
                peer.venue = observation(peer,self.leader)
                identity = historical.reserve(peer,subject,self.key,peer.venue)
                waiting,release = Event(),Event()
                accept = peer.accepts
                def before(*args):
                    waiting.set()
                    self.assertTrue(release.wait(10))
                    return accept(*args)
                peer.accepts = before
                def intervene():
                    try:
                        self.assertTrue(waiting.wait(10))
                        self.assertEqual(peer.admissions,[])
                        response = historical.control(peer,subject,ref(),1,control,
                                               maximum="2.00" if control=="tighten" else None)
                        self.assertEqual(response["revision"],2)
                        self.assertEqual(peer.admissions,[])
                    finally:
                        release.set()
                pending = pool.submit(intervene)
                # Keep the native engine on its owning thread across all interleavings.
                with self.assertRaises(run.Withheld):
                    historical.dispatch(peer,subject,identity)
                pending.result(10)
                self.assertEqual((peer.admissions,peer.orders_seen),([],{}))
                self.assertEqual(D(historical.inspect(peer,subject)["committed"]),0)

    def resume_reading(self,p,s):
        from polysia.errors import WorkspaceError
        with connect() as db:
            operation = access.selected(p,db,s).operation
        def change(action,revision):
            return access.decide(p,access.Decision(**dict(s.model_dump(),revision=revision),
                                                  operation=operation,action=action))
        paused = change("pause",s.revision)
        self.assertEqual(paused.revision,3)
        with self.assertRaises(run.Withheld):
            historical.inspect(p,s.model_copy(update={"revision":3}))
        resumed = change("resume",paused.revision)
        self.assertEqual((resumed.revision,resumed.operation),(4,operation))
        with self.assertRaises(WorkspaceError):
            historical.inspect(p,s)
        return s.model_copy(update={"revision":resumed.revision})

    def test_original_partial_requires_current_access_to_the_same_grant(self):
        from unittest.mock import patch
        from polysia.errors import WorkspaceError
        p,s = self.peer,self.subject
        p.venue = observation(p,self.leader)
        quote = historical.preview(p,historical.Exercise(subject=s,draft=self.key,revision=1,
                            terms_id=self.drafts[0]["terms_id"],operation=ref()))
        approval = historical.Approval(**quote.model_dump(include=set(historical.Exercise.model_fields)),
                                review=quote.review,action="dispatch")
        current = self.resume_reading(p,s)
        with self.assertRaises(WorkspaceError):
            historical.exercise(p,approval)
        with self.assertRaisesRegex(run.Withheld,"Review expired"):
            historical.exercise(p,approval.model_copy(update={"subject":current}))
        self.assertEqual((p.admissions,historical.inspect(p,current)["orders"]),([],[]))

        p = Receiver()
        self.addCleanup(self.cleanup,p)
        s = prepare(p,self.drafts)
        p.venue = observation(p,self.leader)
        identity = historical.reserve(p,s,self.key,p.venue)
        self.assertEqual(historical.dispatch(p,s,identity)["status"],"partial")
        original = historical.inspect(p,s)["orders"][0]["approved"]
        current = self.resume_reading(p,s)
        request = run.Recheck(subject=current,intent=identity,operation=ref(),action="reconcile")
        with patch.object(p,"readback",wraps=p.readback) as read:
            for field,value in (("lifetime",ref()),("wallet","0x"+"7"*40),("session",ref()),("revision",2)):
                with self.subTest(field=field),self.assertRaises((WorkspaceError,run.Withheld)):
                    historical.reconcile(p,current.model_copy(update={field:value}),identity)
            with patch.object(p,"actor",ref()),self.assertRaises((WorkspaceError,run.Withheld)):
                historical.reconcile(p,current,identity)
            read.assert_not_called()
            result = historical.exercise(p,request)
            self.assertEqual(result,historical.exercise(p,request))
            read.assert_called_once_with(current,identity)
        order, = result.orders
        self.assertEqual((result.revision,order.subject,order.last_recheck,len(order.fills),order.reserve),
                         (4,s,request.operation,1,"1.767500"))
        self.assertEqual(historical.inspect(p,current)["orders"][0]["approved"],original)
        with connect() as db:
            owner = access.selected(p,db,current)
            recorded, = db.execute("""SELECT evidence->>'review' FROM execution_events
                WHERE intent=%s AND evidence->>'kind'='approved'""", (identity,)).fetchone()
            self.assertEqual(order.review, recorded)
        for key in ("terms_id","mandate","grant_revision"):
            with self.subTest(key=key),self.assertRaises(run.Withheld):
                run.verify_ownership(dict(original,**{key:ref()}),identity,current,owner,p.grant)

        # A revoke during readback fences the returned result. Reconnecting with
        # the same wallet and session still cannot inherit the original grant.
        def revoke(subject,key):
            reply = p.orders_seen[key]
            access.decide(p,access.Decision(**current.model_dump(),operation=owner.operation,action="revoke"))
            return dict(reply,terminal=True)
        with patch.object(p,"readback",revoke),self.assertRaises(WorkspaceError):
            historical.reconcile(p,current,identity,operation=ref())
        replacement = access.decide(p,access.Decision(**dict(current.model_dump(),revision=6),
                                                    operation=ref(),action="connect"))
        with self.assertRaises(run.Withheld):
            historical.reconcile(p,current.model_copy(update={"revision":replacement.revision}),identity)
        with connect() as db:
            self.assertEqual(db.execute("SELECT status,reserve FROM execution_intents WHERE id=%s",
                                       (identity,)).fetchone(),("partial",D("1.767500")))
        self.assertEqual(p.admissions,[identity])

    def test_cancel_before_send_and_native_remainder_need_separate_proof(self):
        p,s = self.peer,self.subject
        key = self.reserve()
        def request(subject,identity):
            return run.Cancel(subject=subject,operation=ref(),intent=identity,action="cancel",control=1)
        with self.assertRaises(run.Withheld):
            historical.exercise(p,request(s,key))
        self.assertEqual(historical.inspect(p,s)["committed"],"2.777500")
        p = Receiver()
        s = prepare(p,self.drafts,rights=["increase","cancel","reconcile"])
        self.addCleanup(self.cleanup,p)
        p.venue = observation(p,self.leader)
        from polysia.shadow_evidence import Fragment
        p.venue.signal.fragments = [Fragment(id="unsent", source_ms=p.venue.signal.source_ms, shares="11", price="0.50")]
        key = historical.reserve(p,s,self.key,p.venue)
        s = self.resume_reading(p,s)
        cancel = request(s,key)
        first = historical.exercise(p,cancel)
        self.assertEqual(first.orders[0].subject.revision,2)
        self.assertEqual(first,historical.exercise(p,cancel))
        self.assertEqual((first.orders[0].status,first.orders[0].cancelled_by),("withheld",cancel.operation))
        self.assertEqual(D(first.committed),0)
        with self.assertRaises(run.Withheld):
            historical.dispatch(p,s,key)
        # Cancellation releases the unsent fragment, never the unique intent key.
        with self.assertRaisesRegex(run.Withheld, "already recorded"):
            historical.reserve(p,s,self.key,p.venue)
        p.venue.signal.id = ref()
        dispatched = historical.reserve(p,s,self.key,p.venue)
        p.lost = True
        with self.assertRaises(TimeoutError):
            historical.dispatch(p,s,dispatched)
        with self.assertRaises(run.Withheld):
            historical.exercise(p,request(s,dispatched))
        activity = historical.inspect(p,s,activity=True)
        self.assertTrue(activity.orders[0].ioc_cancelled)
        self.assertEqual(activity.committed,"2.777500")
        historical.control(p,s,ref(),1,"stop")
        self.assertEqual(historical.reconcile(p,s,dispatched)["reserved"],"1.767500")
        p.orders_seen[dispatched]["terminal"] = True
        historical.reconcile(p,s,dispatched)
        self.assertEqual(historical.inspect(p,s)["committed"],"1.010000")
        self.assertEqual(p.admissions,[dispatched])
        self.verify_stopped(p, s)

    def test_reduction_after_pause_reconciles_one_late_partial_and_exact_inventory(self):
        rules = dict(RULE,windows=[window(80,100)],stop_loss="10",sell_floor="0.35",max_entries=1)
        draft = save_draft(dict(id=ref(),revision=0,name="Exit during pause",address=self.leader,
            budget_usd="5.00",entry_usd="4.50",policy="exit_on_later_sale",
            sizing=dict(mode="percentage",percent="50"),rules=rules))
        p = Receiver()
        s = prepare(p,[draft],rights=["increase","reduce","reconcile"],turnover="10.00")
        self.addCleanup(self.cleanup,p)
        p.venue = observation(p,self.leader)
        p.venue.book.minimum = "1"
        key = historical.reserve(p,s,draft["id"],p.venue)
        historical.dispatch(p,s,key)
        reply = p.orders_seen[key]
        s = self.resume_reading(p,s)
        reply.update(terminal=True)
        reply["fills"][0].update(state="confirmed",balance_verified=True)
        historical.reconcile(p,s,key)
        historical.control(p,s,ref(),1,"pause")
        def offer(bid,delay,*,sale=False):
            when = START+300000+delay
            signal = dict(action(when),side="SELL" if sale else "TICK",leader=self.leader,id=ref(),price=bid,outcome_index=0)
            if not sale:
                del signal["price"],signal["shares"]
            p.venue = observation(p,self.leader,signal=signal,earliest_ms=when+60,latest_ms=when+65,
                expires_ms=when+4000,route_expires_ms=when+20000,cash_min="0",
                book=dict(ask="0.50",bid=bid,bid_size="1",ask_size="20",tick="0.01",minimum="1",
                          source_ms=when+20,received_ms=when+30))
        def review():
            return historical.preview(p,historical.Exercise(subject=s,draft=draft["id"],revision=1,
                               terms_id=draft["terms_id"],operation=ref(),opening=key))
        offer("0.44",100)
        with self.assertRaises(run.Withheld):
            review()
        p.owned = "2"
        offer("0.34",150)
        with self.assertRaises(run.Withheld):
            review()
        offer("0.49",180)
        with self.assertRaises(run.Withheld):
            review()
        offer("0.44",200)
        quote = review()
        self.assertEqual((quote.side,quote.quantity,quote.exit_reason),("SELL","2.00","stop loss"))
        self.assertEqual((quote.basis.source_kind,quote.basis.trigger_bid),("TICK","0.44"))
        self.assertIsNone(quote.basis.source_gross)
        self.assertIsNone(quote.basis.adverse_cents)
        command = historical.Approval(**quote.model_dump(include=set(historical.Exercise.model_fields)),
                               review=quote.review,action="reduce")
        p.lost = True
        with self.assertRaises(TimeoutError):
            historical.exercise(p,command)
        with self.assertRaises(run.Withheld):
            historical.exercise(p,command)
        sold = p.orders_seen[quote.operation]
        self.assertEqual(D(sold["cumulative"]),1)
        self.assertEqual(historical.reconcile(p,s,quote.operation)["status"],"partial")
        offer("0.49",300)
        with self.assertRaises(run.Withheld):
            review()
        sold["terminal"] = True
        sold["fills"][0].update(state="confirmed",balance_verified=True)
        for _ in range(2):
            historical.reconcile(p,s,quote.operation)
        account = historical.inspect(p,s)
        self.assertEqual((D(account["confirmed"]["77"]),D(account["committed"])),(1,D("1.01")))
        p.owned = "1"
        summary = historical.inspect(p,s,activity=True)
        self.assertEqual(D(next(o for o in summary.orders if o.operation==key).holding.remaining),1)
        self.assertEqual(summary.orders[0].fills[0].side,"SELL")
        # No leader trade occurred. A recovered bid does not erase the request or
        # relax its original zero slippage guard after a restart.
        offer("0.43",400)
        with self.assertRaises(run.Withheld):
            review()
        offer("0.49",500,sale=True)
        next_exit = review()
        self.assertEqual((D(next_exit.quantity),next_exit.exit_reason),(1,"stop loss"))
        self.assertEqual((next_exit.basis.reference,next_exit.basis.trigger_bid),("0.49","0.44"))
        # Sale proceeds must never cancel out a local debit in an increase check.
        with connect() as db:
            rows,ledger = run.usage(db,s.wallet)
            self.assertEqual(run.postings(db, s.wallet, quote.operation),
                             {quote.operation: ledger[quote.operation]})
        trade = sold["fills"][0]["trade"]
        p.debits = [dict(venue_order=sold["venue_order"],trade=trade,
                         amount=ledger[quote.operation][trade]["cost"])]
        with self.assertRaises(run.Withheld):
            run.reflected(run.facts(p,s),rows,ledger)
        p.debits = []
        self.assertEqual(run.reflected(run.facts(p,s),rows,ledger),0)
        historical.control(p,s,ref(),2,"stop")
        with self.assertRaises(run.Withheld):
            review()
        self.assertEqual(p.admissions,[key,quote.operation])
        self.verify_stopped(p, s)

    def verify_stopped(self, p, s, *, fractional=None):
        from polysia import execution_recovery
        with connect() as db:
            owner = access.selected(p, db, s)
        revoked = access.decide(p, access.Decision(**s.model_dump(), operation=owner.operation, action="revoke"))
        with connect() as db:
            ledger = execution_recovery.ledger(db)
            subset = {name:[r for r in rows if r["wallet"] == s.wallet] for name, rows in ledger.items()}
            grants = {owner.operation:(p.actor, revoked.model_dump())}
            if fractional:
                # A sale of ten out of 120 would permit 1.00, not the recorded 1.20.
                a = next(r["approved"] for r in subset["intents"] if r["id"] == fractional)
                receipt = next(r["evidence"] for r in subset["events"] if r["intent"] == fractional)
                original = receipt["review"]
                a["venue"]["signal"]["before_shares"] = "120"
                receipt["review"] = run.approval_stamp(s.lifetime, a)
                with self.assertRaisesRegex(ValueError, "reduction quantity"):
                    execution_recovery.verify(db, subset, s.lifetime, 0, grants)
                a["venue"]["signal"]["before_shares"] = "100"
                receipt["review"] = original
            execution_recovery.verify(db, subset, s.lifetime, 0, grants)
            return subset

    def portfolio(self, *, repeat=True, proportional=True, exposure=None, maximum="30.00", **protection):
        draft = save_draft(dict(id=ref(),revision=0,name="Attributed buys",address=self.leader,
            budget_usd="30.00",entry_usd="10.00",policy="exit_on_later_sale",
            sizing=dict(mode="mirror"),rules=dict(RULE,repeat=repeat,fraction_sold=proportional,**protection)))
        p = Receiver()
        p.cash,p.owned,p.other_asset = "50.00","0","76"
        drafts = [draft]
        if exposure:
            drafts.append(save_draft(dict(id=ref(),revision=0,name="Stricter sibling",address=self.leader,
                budget_usd="30.00",entry_usd="10.00",policy="hold_to_resolution",rules=dict(RULE,account_usd=exposure))))
        s = prepare(p,drafts,rights=["increase","reduce","reconcile"],turnover="50.00",ceiling=maximum,
                    per_order="10.00")
        self.addCleanup(self.cleanup,p)
        at = START+240000
        def offer(size, opening=None, *, before=None, depth="30", minimum="1", other=False, contiguous=True,
                  fragment=None):
            nonlocal at
            at += 1000
            signal = action(at,leader=self.leader,id=ref(),price="0.49" if opening else "0.50",
                            shares=size,outcome_index=0,side="SELL" if opening else "BUY")
            if fragment:
                signal.update(complete=True, fragments=[dict(id=fragment, shares=size, price=signal["price"], source_ms=at)])
            if before is not None:
                signal.update(before_shares=before,contiguous=contiguous)
            if other:
                signal.update(asset="76",condition="0x"+"cd"*32)
                signal["market"] = dict(signal["market"],condition=signal["condition"])
            p.venue = observation(p,self.leader,signal=signal,earliest_ms=at+60,latest_ms=at+65,
                expires_ms=at+4000,route_expires_ms=at+10000,cash_min="0",
                book=dict(ask="0.50",bid="0.49",bid_size=depth,ask_size="30",tick="0.01",minimum=minimum,
                          source_ms=at+20,received_ms=at+30))
            return historical.Exercise(subject=s,draft=draft["id"],revision=1,terms_id=draft["terms_id"],
                                operation=ref(),opening=opening)
        def take(request,expected,*,pending=False):
            quote = historical.preview(p,request)
            self.assertEqual(D(quote.quantity),D(expected))
            historical.exercise(p,historical.Approval(**request.model_dump(),review=quote.review,
                                         action="reduce" if request.opening else "dispatch"))
            receipt = p.orders_seen[request.operation]
            if not pending:
                receipt.update(terminal=True)
                for fill in receipt["fills"]:
                    fill.update(state="confirmed",balance_verified=True)
                historical.reconcile(p,s,request.operation)
                if receipt["asset"]=="77":
                    p.owned = str(D(p.owned)+D(receipt["cumulative"])*(-1 if request.opening else 1))
                p.serial += 1
            return request.operation
        return p,s,offer,take

    def after_restart(self, peer, request):
        """Start without Python position state. Only the test peer and fresh offer cross the process boundary."""
        import json
        import subprocess
        import sys
        evidence = dict(actor=peer.actor, account=peer.accounts[0].model_dump(), results=peer.results,
                        cash=peer.cash, owned=peer.owned, serial=peer.serial, mandate=peer.grant.model_dump(),
                        venue=peer.venue.model_dump(exclude_unset=True), request=request.model_dump())
        result = subprocess.run([sys.executable,"-c","""
import json,sys
from tests.test_execution import Receiver, run, historical, database_enabled
if not database_enabled("POLYSIA_TEST_DATABASE"):
    raise RuntimeError("Isolated receipt required")
state = json.load(sys.stdin)
peer = Receiver()
peer.accounts[0] = type(peer.accounts[0]).model_validate(state.pop("account"))
peer.grant = run.Mandate.model_validate(state.pop("mandate"))
peer.venue = run.Venue.model_validate(state.pop("venue"))
request = historical.Exercise.model_validate(state.pop("request"))
peer.actor,peer.results = state["actor"],state["results"]
peer.owned,peer.cash,peer.serial = state["owned"],state["cash"],state["serial"]
report = historical.inspect(peer,request.subject,activity=True)
quote = historical.preview(peer,request)
print(json.dumps([report.model_dump(),quote.model_dump()]))
"""],text=True,input=json.dumps(evidence),stdout=subprocess.PIPE,timeout=30,check=True)
        report,quote = json.loads(result.stdout)
        return historical.Activity.model_validate(report),historical.ProposedOrder.model_validate(quote)

    def test_guarded_entry_and_actual_taker_terms_reach_the_receiver(self):
        for cents,cap,expected in (("2","5.60",None),("2","5.78","5.774912"),("0","5.60","5.555000")):
            draft = save_draft(dict(id=ref(),revision=0,name="Guarded debit",address=self.leader,
                budget_usd="20.00",entry_usd=cap,policy="hold_to_resolution",sizing=dict(mode="mirror"),
                rules=dict(RULE,slippage_cents=cents,adverse_cents=cents)))
            peer = Receiver()
            self.addCleanup(self.cleanup,peer)
            peer.cash = "20.40"
            subject = prepare(peer,[draft],turnover="20.00",ceiling="20.00")
            peer.venue = observation(peer,self.leader)
            peer.venue.book.ask_size = "30"
            request = historical.Exercise(subject=subject,draft=draft["id"],revision=1,terms_id=draft["terms_id"],
                                   operation=ref())
            if not expected:
                with self.assertRaisesRegex(run.Withheld,"all-in entry ceiling"):
                    historical.preview(peer,request)
                self.assertEqual((peer.admissions,historical.inspect(peer,subject)["orders"]),([],[]))
                continue
            quote = historical.preview(peer,request)
            self.assertEqual((quote.limit,quote.amount),("0.52" if cents=="2" else "0.50",expected))
            historical.exercise(peer,historical.Approval(**request.model_dump(),review=quote.review,action="dispatch"))
            self.assertEqual(peer.admissions,[request.operation])

    def test_open_limit_releases_only_verified_risk_while_mandate_stays_spent(self):
        for cap,maximum in (("4.00","20.00"),("7.00","20.00"),("4.00","4.00")):
            with self.subTest(cap=cap,maximum=maximum):
                p,s,offer,take = self.portfolio(exposure=cap,maximum=maximum)
                opening = take(offer("6"),"6")
                second = offer("6",other=True)
                if cap=="4.00":
                    with self.assertRaises(run.Withheld):
                        historical.preview(p,second)
                else:
                    self.assertEqual(D(historical.preview(p,second).amount),D("3.03"))
                self.assertEqual(p.admissions,[opening])
                take(offer("100",opening,before="100"),"6")
                second = offer("6",other=True)
                if maximum=="4.00":
                    with self.assertRaisesRegex(run.Withheld,"Intersecting account limit"):
                        historical.preview(p,second)
                    self.assertEqual(len(p.admissions),2)
                else:
                    report,quote = self.after_restart(p,second)
                    self.assertEqual(D(quote.amount),D("3.03"))
                    take(second,"6")
                    self.assertEqual(len(p.admissions),3)
                historical.control(p,s,ref(),1,"handover")
                report = historical.inspect(p,s,activity=True)
                self.assertEqual((report.maximum,report.account_usd),(maximum,cap))
                spent = D("3.03") if maximum=="4.00" else D("6.06")
                self.assertEqual((D(report.committed),D(report.remaining)),(spent,D(maximum)-spent))
                self.assertTrue(report.stopped and not report.writer)

    def test_confirmed_repeat_position_and_reopening_do_not_reuse_closed_inventory(self):
        p,s,offer,take = self.portfolio()
        first = take(offer("6"),"6")
        second = offer("6", fragment="addition")
        p.owned = "6.01"
        with self.assertRaisesRegex(run.Withheld,"inventory"):
            historical.preview(p,second)
        p.owned = "6"
        from unittest.mock import patch
        with patch.object(run.shadow_match_worker, "binding", return_value="b" * 64):
            with self.assertRaisesRegex(run.Withheld, "incompatible"):
                historical.preview(p, second)
            with patch.object(p, "venue", p.venue), self.assertRaisesRegex(run.Withheld, "incompatible"):
                historical.preview(p, offer("25", first, before="100"))
        self.assertEqual(p.admissions, [first])
        take(second,"6")
        with self.assertRaises(run.Withheld):
            historical.preview(p,second)
        self.assertEqual(p.owned,"12.00")
        with self.assertRaisesRegex(run.Withheld, "already claimed"):
            historical.preview(p,offer("25",first,before="100",fragment="addition"))
        sale = take(offer("25",first,before="100",fragment="closed"),"3")
        self.assertEqual(D(p.owned),9)
        with self.assertRaisesRegex(run.Withheld, "before adding"):
            historical.preview(p, offer("2"))
        report = historical.inspect(p,s,activity=True)
        self.assertEqual(D(report.committed),D("6.06"))
        self.assertEqual([D(o.holding.remaining) for o in report.orders if o.holding],[9])
        self.assertEqual(D(historical.inspect(p,s)["confirmed"]["77"]),9)
        self.assertEqual(len(p.admissions),3)
        again = offer("75",first,before="75")
        reloaded,quote = self.after_restart(p,again)
        self.assertEqual(report,reloaded)
        self.assertEqual(D(quote.quantity),9)
        self.assertEqual(quote.position_before,report.orders[-1].holding)
        self.assertEqual((D(quote.position_before.acquired),D(quote.position_before.cost)),(12,D("6.06")))
        with connect() as db:
            lots = run.inventory_by_opening(*run.usage(db,s.wallet))
            self.assertEqual(lots[first].exposure,D("4.545"))
            self.assertEqual(len(lots),1)
        self.assertEqual(report.orders[0].operation,sale)
        take(again,"9")
        self.assertEqual(D(p.owned),0)
        with self.assertRaisesRegex(run.Withheld, "already claimed"):
            historical.preview(p,offer("6",fragment="closed"))
        third = take(offer("6"),"6")
        with self.assertRaises(run.Withheld):
            historical.preview(p,offer("25",first,before="100"))
        take(offer("100",third,before="100"),"6")
        self.assertEqual(D(p.owned),0)
        take(offer("6",other=True),"6")
        self.assertEqual(len(p.admissions),7)
        self.assertEqual(D(historical.inspect(p,s)["committed"]),D("12.12"))
        historical.control(p, s, ref(), 1, "stop")
        self.verify_stopped(p, s)
        p,_,offer,take = self.portfolio(repeat=False)
        take(offer("6"),"6")
        with self.assertRaisesRegex(run.Withheld,"First entry"):
            historical.preview(p,offer("6"))
        self.assertEqual(len(p.admissions),1)

    def test_proportional_sale_retains_subminimum_observation_across_restart(self):
        for minimum in ("2","1"):
            with self.subTest(minimum=minimum):
                p,s,offer,take = self.portfolio()
                first = take(offer("12"),"12")
                for basis,continuous in ((None,True),("100",False),("4",True)):
                    with self.assertRaises(run.Withheld):
                        historical.preview(p,offer("10",first,before=basis,contiguous=continuous))
                small = offer("10",first,before="100",minimum=minimum)
                if minimum=="1":
                    take(small,"1.20")
                else:
                    with self.assertRaisesRegex(run.Withheld,"minimum"):
                        historical.preview(p,small)
                    self.assertEqual(len(historical.inspect(p,s)["orders"]),1)
                with self.assertRaises(run.Withheld):
                    historical.preview(p,small.model_copy(update={"operation":ref()}))
                with self.assertRaisesRegex(run.Withheld,"discontinuous"):
                    historical.preview(p,offer("15",first,before="91",minimum=minimum))
                next_sale = offer("15",first,before="90",minimum=minimum,depth="1" if minimum=="2" else "30")
                if minimum=="2":
                    reloaded,quote = self.after_restart(p,next_sale)
                    self.assertEqual(D(quote.quantity),3)
                    self.assertEqual(len(reloaded.orders),1)
                take(next_sale,"3" if minimum=="2" else "1.80",pending=minimum=="2")
                changes = historical.inspect(p,s,activity=True).orders[-1].trace.skipped_sales
                self.assertEqual([(row.before,row.sold) for row in changes],[("100","10")] if minimum=="2" else [])
                if minimum=="2":
                    self.assertEqual(D(p.orders_seen[next_sale.operation]["cumulative"]),1)
                    with self.assertRaises(run.Withheld):
                        historical.preview(p,offer("20",first,before="75"))
                    self.assertEqual(len(p.admissions),2)
                else:
                    self.assertEqual(D(p.owned),9)
                    self.assertEqual(len(p.admissions),3)
                historical.control(p, s, ref(), 1, "stop")
                self.verify_stopped(p, s, fractional=small.operation if minimum == "1" else None)

    def test_withheld_reduction_preserves_source_and_opening_basis(self):
        from copy import deepcopy

        for protection in ({}, dict(stop_loss="2", sell_floor="0.35")):
            with self.subTest(protection=protection):
                p,s,offer,take = self.portfolio(proportional=not protection, **protection)
                opening = take(offer("2"), "2")
                sale = offer("2", opening, before="4", fragment="W")
                venue = p.venue

                def withhold(request):
                    quote = historical.preview(p, request)
                    approval = historical.Approval(**request.model_dump(), review=quote.review,
                                            action="reduce" if request.opening else "dispatch")
                    historical.reserve(p, s, request.draft, p.venue, review=approval)
                    if request.opening:
                        with self.assertRaisesRegex(run.Withheld, "before adding"):
                            historical.preview(p, offer("2"))
                        p.venue = venue
                    p.after = lambda: setattr(p, "allowed", False)
                    with self.assertRaisesRegex(run.Withheld, "Receiver rejected"):
                        historical.dispatch(p, s, request.operation)
                    p.allowed, p.after = True, lambda: None
                    return D(quote.quantity)

                # Both approvals are genuine. Only the BUY can release its fragment.
                addition = offer("2", fragment="X")
                self.assertEqual(withhold(addition), 2)
                p.venue = venue
                self.assertEqual(withhold(sale), 2 if protection else 1)
                before = historical.inspect(p, s, activity=True)
                for fragment, reason in (("X", "before adding"), ("W", "already claimed")):
                    request = offer("2", fragment=fragment)
                    with self.assertRaisesRegex(run.Withheld, reason):
                        historical.reserve(p, s, request.draft, p.venue)
                with self.assertRaisesRegex(run.Withheld, "already claimed"):
                    historical.preview(p, offer("1", opening, before="2", fragment="W"))
                self.assertEqual(D(historical.preview(p, offer("2", other=True)).quantity), 2)
                self.assertEqual(historical.inspect(p, s, activity=True), before)
                self.assertEqual((p.admissions, D(before.committed), D(p.owned)), ([opening], D("1.01"), 2))

                # 2/4 followed by 1/2 leaves 1/4 of the original units. Protection exits all.
                next_sale = offer("1", opening, before="2", fragment="X")
                if protection:
                    p.venue.book.bid, p.venue.book.ask = "0.50", "0.51"
                report, quote = self.after_restart(p, next_sale)
                if protection:
                    self.assertEqual((quote.exit_reason, quote.basis.trigger_bid), ("stop loss", "0.49"))
                remaining = D(0) if protection else D("0.50")
                self.assertEqual(report, before)
                self.assertEqual(D(quote.quantity), 2 - remaining)
                take(next_sale, 2 - remaining)
                self.assertEqual((D(p.owned), p.admissions), (remaining, [opening, next_sale.operation]))
                if not remaining:
                    with self.assertRaisesRegex(run.Withheld, "already claimed"):
                        historical.preview(p, offer("2", fragment="W"))
                    fresh = historical.preview(p, offer("2"))
                    self.assertEqual((fresh.position_id, fresh.position_before), (fresh.operation, None))
                historical.control(p, s, ref(), 1, "stop")
                valid = self.verify_stopped(p, s)

                # Move the same approved addition past the withheld sale. Even
                # a later refusal cannot legitimize its original reservation.
                invalid = []
                for change in ("addition", "parallel", "reuse"):
                    changed = deepcopy(valid)
                    events = changed["events"]
                    start = next(i for i,row in enumerate(events) if row["intent"] == addition.operation)
                    events[start:start+4] = events[start+2:start+4] + events[start:start+2]
                    for row, original in zip(events, valid["events"], strict=True):
                        row["seq"], row["booked_at"] = original["seq"], original["booked_at"]
                    buy = next(r["approved"] for r in changed["intents"] if r["id"] == addition.operation)
                    if change == "parallel":
                        buy.update(position_id=addition.operation, position_before=None)
                    elif change == "reuse":
                        buy["venue"]["signal"]["fragments"][0]["id"] = "W"
                    events[start+2]["evidence"]["review"] = run.approval_stamp(s.lifetime, buy)
                    invalid.append((changed, "already claimed" if change == "reuse" else "before adding"))
                self.check_transfer(s, opening, valid, invalid, remaining)

    def test_deferred_sale_requires_settled_inventory_at_observation(self):
        from copy import deepcopy

        p,s,offer,take = self.portfolio()
        opening = take(offer("2", fragment="A"), "2")
        original = p.venue.signal.id
        for duplicate in ("id", "fragment"):
            request = offer("1", opening, before="5", fragment="A" if duplicate == "fragment" else "B")
            if duplicate == "id":
                p.venue.signal.id = original
            with self.assertRaisesRegex(run.Withheld, "already claimed"):
                historical.preview(p, request)
        with self.assertRaisesRegex(run.Withheld, "minimum"):
            historical.preview(p, offer("1", opening, before="5", fragment="B"))
        with self.assertRaisesRegex(run.Withheld, "before adding"):
            historical.preview(p, offer("2"))
        for fragment in ("A", "B"):
            with self.assertRaisesRegex(run.Withheld, "already claimed"):
                historical.preview(p, offer("2", opening, before="4", fragment=fragment))
        sale = take(offer("2", opening, before="4", fragment="C"), "1.20")
        self.assertEqual(D(p.owned), D("0.80"))
        with connect() as db:
            def receipts():
                return db.execute("SELECT reference FROM execution_events WHERE intent=%s ORDER BY seq", (sale,)).fetchall()
            before = receipts()
            for amount in ("1.200", "1.2"):
                p.orders_seen[sale]["cumulative"] = amount
                self.assertEqual(historical.reconcile(p, s, sale)["status"], "closed")
                self.assertEqual(receipts(), before)
        for fragment in ("A", "B", "C"):
            with self.assertRaisesRegex(run.Withheld, "already claimed"):
                historical.preview(p, offer("1", opening, before="2", fragment=fragment))
        with self.assertRaisesRegex(run.Withheld, "minimum"):
            historical.preview(p, offer("1", opening, before="2", fragment="D"))
        historical.control(p, s, ref(), 1, "stop")
        valid = self.verify_stopped(p, s)
        early = deepcopy(valid)
        events = early["events"]
        observation = next(row for row in events if row["evidence"]["kind"] == "leader_sale")
        events.remove(observation)
        events.insert(next(i for i,row in enumerate(events) if row["evidence"]["kind"] == "fill"), observation)
        for row, original in zip(events, valid["events"], strict=True):
            row["seq"] = original["seq"]

        invalid = [(early, "Reconcile every outstanding order")]
        for change in ("id", "deferred fragment", "sale fragment", "closed fragment", "token"):
            changed = deepcopy(valid)
            first, last = [r["evidence"]["signal"] for r in changed["events"] if r["evidence"]["kind"] == "leader_sale"]
            if change == "id":
                first["id"] = next(r["source_action"] for r in changed["intents"] if r["id"] == opening)
            elif change == "token":
                first["asset"] = "76"
            elif change == "deferred fragment":
                first["fragments"][0]["id"] = "A"
            elif change == "closed fragment":
                last["fragments"][0]["id"] = "C"
            else:
                approved = next(r["approved"] for r in changed["intents"] if r["id"] == sale)
                approved["venue"]["signal"]["fragments"][0]["id"] = "A"
                receipt = next(r["evidence"] for r in changed["events"] if r["intent"] == sale)
                receipt["review"] = run.approval_stamp(s.lifetime, approved)
            invalid.append((changed, "market identity" if change == "token" else "already claimed"))

        self.check_transfer(s, opening, valid, invalid, D("0.80"))

    def check_transfer(self, s, opening, valid, invalid, remaining):
        from contextlib import nullcontext
        from unittest.mock import patch
        from psycopg.types.json import Jsonb
        from polysia import execution_recovery, read_limits, read_recovery
        from tests.recovery_fixture import held_snapshot

        # Isolate this wallet and its provision prefix on one disposable connection.
        with connect() as db, patch.object(read_limits, "connect", return_value=nullcontext(db)):
            for name in ("execution_accounts", "execution_intents", "execution_events", "account_access",
                         "read_policy", "read_changes", "schema_metadata"):
                db.execute(f"CREATE TEMP TABLE {name} (LIKE public.{name} INCLUDING ALL) ON COMMIT DROP")
            db.execute("INSERT INTO schema_metadata SELECT * FROM public.schema_metadata")
            db.execute("INSERT INTO read_policy SELECT singleton,0,caps,'{}',false FROM public.read_policy")
            db.execute("INSERT INTO account_access SELECT * FROM public.account_access WHERE wallet=%s", (s.wallet,))
            db.execute("""INSERT INTO execution_accounts SELECT wallet,lifetime,owner_ref,1,policy,true,2,true
                          FROM public.execution_accounts WHERE wallet=%s""", (s.wallet,))
            db.execute("""INSERT INTO execution_events OVERRIDING SYSTEM VALUE SELECT * FROM public.execution_events
                          WHERE wallet=%s AND evidence->>'kind'='provision'""", (s.wallet,))
            prefix = held_snapshot(db)
            for changed, error in invalid:
                with patch.object(execution_recovery, "ledger", return_value=changed), self.assertRaisesRegex(ValueError, error):
                    read_recovery.seal()
                self.assertEqual(held_snapshot(db), prefix)
            with patch.object(execution_recovery, "ledger", return_value=valid):
                record = read_recovery.seal()
            target = ref()
            db.execute("UPDATE pg_temp.schema_metadata SET instance_id=%s", (target,))
            db.execute("UPDATE pg_temp.read_policy SET traffic=%s", (Jsonb(dict(restored_from=s.lifetime)),))
            prefix = held_snapshot(db)

            def restore(evidence):
                digest = read_recovery.fingerprint(evidence)
                read_recovery.recover(evidence, target, digest, lambda t,d: (t,d) == (target,digest))

            for changed, error in invalid:
                with self.assertRaisesRegex(ValueError, error):
                    restore(dict(record, execution=changed))
                self.assertEqual(held_snapshot(db), prefix)
            restore(record)
            self.assertEqual(run.inventory_by_opening(*run.usage(db, s.wallet))[opening].remaining, remaining)
            self.assertEqual(read_recovery.seal()["execution"]["events"], valid["events"])

    def test_sibling_positions_share_a_token_but_never_each_others_inventory(self):
        def strategy(name):
            return save_draft(dict(id=ref(),revision=0,name=name,address=self.leader,
                budget_usd="10.00",entry_usd="4.50",policy="exit_on_later_sale",
                sizing=dict(mode="percentage",percent="50"),rules=dict(RULE,repeat=True)))
        a,b = strategy("Port"),strategy("Starboard")
        p = Receiver()
        p.cash = "20.00"
        s = prepare(p,[a,b],rights=["increase","reduce","reconcile"],turnover="20.00",ceiling="10.00")
        self.addCleanup(self.cleanup,p)
        def confirm(key,owned):
            reply = p.orders_seen[key]
            reply["terminal"]=True
            reply["fills"][0].update(state="confirmed",balance_verified=True)
            historical.reconcile(p,s,key)
            p.owned = owned
            p.serial += 1
        openings = []
        shared_action = ref()
        for draft,balance in ((a,"2"),(b,"4")):
            p.venue = observation(p,self.leader)
            p.venue.signal.id = shared_action
            key = historical.reserve(p,s,draft["id"],p.venue)
            historical.dispatch(p,s,key)
            confirm(key,balance)
            openings.append(key)
        when = START+241000
        signal = action(when,leader=self.leader,id=ref(),side="SELL",price="0.49",outcome_index=0)
        book = dict(p.venue.book.model_dump(),source_ms=when,received_ms=when+5,minimum="1")
        p.venue = observation(p,self.leader,signal=signal,book=book,earliest_ms=when+50,latest_ms=when+55,cash_min="0")
        request = historical.Exercise(subject=s,draft=a["id"],terms_id=a["terms_id"],revision=1,
                               operation=ref(),opening=openings[0])
        with self.assertRaises(run.Withheld):
            historical.preview(p,request.model_copy(update={"opening":openings[1]}))
        p.owned="2"
        with self.assertRaisesRegex(run.Withheld,"inventory"):
            historical.preview(p,request)
        p.owned="4"
        quote = historical.preview(p,request)
        self.assertEqual(D(quote.quantity),2)
        historical.exercise(p,historical.Approval(**request.model_dump(),review=quote.review,action="reduce"))
        confirm(request.operation,"2")
        report = historical.inspect(p,s,activity=True)
        self.assertEqual([(o.operation,D(o.holding.remaining)) for o in report.orders if o.holding],
                         [(openings[1],2),(openings[0],0)])
        self.assertEqual(D(report.committed),D("2.02"))
        self.assertEqual(p.admissions,[*openings,request.operation])
        historical.control(p,s,ref(),1,"stop")
        self.verify_stopped(p,s)

    def test_market_slot_releases_only_after_confirmed_sale_without_refilling_allowance(self):
        from tests.test_strategy_policy import MARKET
        draft = save_draft(dict(id=ref(),revision=0,name="One active market",address=self.leader,
            budget_usd="5.00",entry_usd="4.50",policy="exit_on_later_sale",
            sizing=dict(mode="percentage",percent="50"),rules=dict(RULE,max_markets=1,max_entries=2)))
        p = Receiver()
        p.other_asset = "76"
        s = prepare(p,[draft],rights=["increase","reduce","reconcile"],turnover="10.00")
        self.addCleanup(self.cleanup,p)
        p.venue = observation(p,self.leader)
        opening = historical.reserve(p,s,draft["id"],p.venue)
        historical.dispatch(p,s,opening)
        p.orders_seen[opening].update(terminal=True)
        p.orders_seen[opening]["fills"][0].update(state="confirmed",balance_verified=True)
        historical.reconcile(p,s,opening)
        p.owned = "2"
        different = "0x"+"cd"*32
        def second():
            when = START+242000
            value = dict(action(when),leader=self.leader,id=ref(),asset="76",price="0.50",shares="11",
                         condition=different,market=dict(MARKET,condition=different),outcome_index=1)
            book = dict(observation(p,self.leader).book.model_dump(),source_ms=when,received_ms=when+5)
            p.venue = observation(p,self.leader,signal=value,book=book,earliest_ms=when+50,latest_ms=when+55)
            return historical.reserve(p,s,draft["id"],p.venue)
        with self.assertRaisesRegex(run.Withheld,"active market"):
            second()
        when = START+241000
        signal = dict(action(when),leader=self.leader,id=ref(),side="SELL",price="0.49",outcome_index=0)
        book = dict(p.venue.book.model_dump(),source_ms=when,received_ms=when+5,minimum="1")
        p.venue = observation(p,self.leader,signal=signal,book=book,earliest_ms=when+50,latest_ms=when+55,cash_min="0")
        quote = historical.preview(p,historical.Exercise(subject=s,draft=draft["id"],terms_id=draft["terms_id"],
                                           revision=1,operation=ref(),opening=opening))
        historical.exercise(p,historical.Approval(**quote.model_dump(include=set(historical.Exercise.model_fields)),
                                   review=quote.review,action="reduce"))
        reply = p.orders_seen[quote.operation]
        reply["terminal"]=True
        historical.reconcile(p,s,quote.operation)
        with self.assertRaisesRegex(run.Withheld,"active market"):
            second()
        reply["fills"][0].update(state="confirmed",balance_verified=True)
        historical.reconcile(p,s,quote.operation)
        with self.assertRaisesRegex(run.Withheld,"inventory"):
            second()
        p.owned = "0"
        p.serial += 1
        self.assertEqual(D(historical.inspect(p,s)["committed"]),D("1.010000"))
        next_order = second()
        self.assertEqual(D(historical.inspect(p,s)["committed"]),D("3.787500"))
        historical.dispatch(p,s,next_order)
        self.assertEqual(p.admissions,[opening,quote.operation,next_order])

    def test_operator_reads_the_original_pause_and_fences_only_its_account(self):
        from polysia.execution_operator import supervise
        with self.assertRaises(run.Withheld):
            supervise(self.peer.grant.reference,None)
        p = Receiver()
        s = prepare(p,self.drafts,host=True)
        self.addCleanup(self.cleanup,p)
        target = p.grant.reference
        p.venue = observation(p,self.leader)
        key = historical.reserve(p,s,self.key,p.venue)
        operation = ref()
        state = supervise(target,operation)
        self.assertEqual((state["outstanding"],state["receipt"],state["paused"]),(1,None,False))
        self.assertTrue(state["oldest"])
        self.assertNotIn(s.wallet,str(state))
        def pause(installation):
            return supervise(target,operation,revision=1,installation=installation,pause=True)
        with self.assertRaises(run.Withheld):
            pause(ref())
        p.allowed = False
        first = pause(s.lifetime)
        self.assertEqual(first["receipt"],dict(action="pause",revision=2,source="host",withheld=1))
        self.assertEqual(first,pause(s.lifetime))
        self.assertEqual(first,supervise(target,operation))
        self.assertEqual((first["paused"],first["outstanding"]),(True,0))
        p.allowed = True
        with self.assertRaises(run.Withheld):
            historical.dispatch(p,s,key)
        self.assertEqual(p.admissions,[])
        actual = historical.inspect(p,s,activity=True)
        self.assertEqual((actual.last_control,actual.host_target,actual.control),(operation,target,2))
        historical.control(p, s, ref(), 2, "stop")
        self.verify_stopped(p, s)
        other = self.reserve()
        historical.dispatch(self.peer,self.subject,other)
        self.assertEqual(self.peer.admissions,[other])

        from polysia import execution_orders as desk
        a,b = SpendReceiver(),SpendReceiver()
        for wallet in (a,b):
            self.addCleanup(self.cleanup,wallet)
        first,second = a.offer([],host=True),b.offer([])
        target,operation = a.grant.reference,ref()
        with self.assertRaises(run.Withheld):
            supervise(b.grant.reference,None)
        with self.assertRaises(run.Withheld):
            supervise(ref(),None)
        def reserve(peer,subject):
            key,cmd = ref(),peer.manual("4")
            _,proof = run.review_immediate(peer,subject,cmd,key)
            run.review_immediate(peer,subject,cmd,key,review=proof)
            return key
        unsent,pending = reserve(a,first),reserve(a,first)
        independent = reserve(b,second)
        def send(o,g):
            return g.authorize(o,o["id"],o["size"],o["limit"])
        self.assertTrue(desk.deliver(a,pending,send))
        before = desk.report(b,second)
        a.allowed = False
        state = supervise(target,operation)
        self.assertEqual((state["environment"],state["outstanding"],state["receipt"]),("provider",2,None))
        with self.assertRaisesRegex(run.Withheld,"Stale control"):
            supervise(target,operation,revision=2,installation=first.lifetime,pause=True)
        with self.assertRaises(run.Withheld):
            pause(ref())
        self.assertEqual(state,supervise(target,operation))
        receipt = pause(first.lifetime)
        self.assertEqual(receipt["receipt"],dict(action="pause",revision=2,source="host",withheld=1))
        self.assertEqual(receipt,supervise(target,operation))
        self.assertEqual(receipt,pause(first.lifetime))
        self.assertEqual((receipt["outstanding"],receipt["paused"],receipt["stopped"]),(1,True,False))
        a.allowed = True
        rows = {r.intent:r for r in desk.report(a,first).records}
        self.assertEqual((rows[unsent].status,D(rows[unsent].reserve)),("withheld",D(0)))
        self.assertEqual((rows[pending].status,D(rows[pending].reserve)),("uncertain",D("2.02")))
        for key in (unsent,pending):
            with self.assertRaises(run.Withheld):
                desk.deliver(a,key,send)
        with self.assertRaises(run.Withheld):
            run.review_immediate(a,first,a.manual("4"),ref())
        self.assertEqual(a.admissions,[pending])
        self.assertEqual(before,desk.report(b,second))
        self.assertTrue(desk.deliver(b,independent,send))
        self.assertEqual(b.admissions,[independent])

    def test_external_reserve_and_debit_consume_cash_once_without_refilling_the_limit(self):
        p,s = self.peer,self.subject
        first = self.reserve()
        historical.dispatch(p,s,first)
        reply = p.orders_seen[first]
        fill = reply["fills"][0]
        p.debits = [dict(venue_order=reply["venue_order"],trade=fill["trade"],amount="1.010000")]
        p.open_buy = dict(id=reply["venue_order"],asset_id="77",price="0.50",
                          original_size="5.50",size_matched="2")
        p.cash,p.held = "3.99","1.75"
        p.serial += 1
        p.venue = observation(p,self.leader)
        p.venue.book.ask,p.venue.book.bid = "0.32","0.31"
        key = self.drafts[1]["id"]
        request = historical.Exercise(subject=s,draft=key,revision=1,terms_id=self.drafts[1]["terms_id"],operation=ref())
        for wrong in ("debit","size","duplicate"):
            with self.subTest(wrong=wrong),self.assertRaises(run.Withheld):
                if wrong=="debit":
                    p.debits[0]["amount"] = "1.02"
                elif wrong=="size":
                    p.debits[0]["amount"] = "1.01"
                    p.open_buy.update(original_size="6.50",size_matched="3")
                else:
                    p.open_buy.update(original_size="5.50",size_matched="2")
                    p.debits.append(p.debits[0])
                historical.preview(p,request)
        p.debits.pop()
        quote = historical.preview(p,request)
        # 3.99 cash less 1.75 external principal and 0.0175 unbooked fee.
        self.assertEqual(D(quote.available),D("2.2225"))
        self.assertEqual(D(historical.inspect(p,s)["committed"]),D("2.7775"))
        second = historical.reserve(p,s,key,p.venue)
        state = historical.inspect(p,s)
        self.assertEqual(D(state["committed"]),D("2.7775")+D(quote.amount))
        self.assertEqual(D(state["remaining"]),D("4.60")-D(state["committed"]))
        self.assertEqual(p.admissions,[first])
        p.cash="10.00"
        p.serial += 1
        with self.assertRaises(run.Withheld):
            historical.dispatch(p,s,second)
        self.assertEqual(D(historical.inspect(p,s)["remaining"]),D("1.8225"))

    def test_canonical_opposite_outcome_under_review_and_at_delivery(self):
        from tests.test_strategy_policy import MARKET
        market = "0x"+"ab"*32
        upper = "0x"+"AB"*32
        different = "0x"+"cd"*32
        for rule,same in ((dict(exclude_conditions=[market]),False),(dict(condition_usd="3.00"),False),
                          (dict(max_markets=1),True)):
            draft = save_draft(dict(id=ref(),revision=0,name="Opposite",address=self.leader,
                budget_usd="5.00",entry_usd="4.50",policy="hold_to_resolution",
                sizing=dict(mode="percentage",percent="50"),rules=dict(RULE,**rule)))
            p = Receiver()
            p.other_asset = "76"
            s = prepare(p,[self.drafts[0],draft])
            self.addCleanup(self.cleanup,p)
            def offer(asset,condition,index):
                venue = observation(p,self.leader)
                value = dict(venue.signal.model_dump(exclude_unset=True),condition=condition,asset=asset,
                             outcome_index=index,market=dict(MARKET,condition=condition))
                return observation(p,self.leader,signal=value)
            p.venue = offer("76",upper,0)
            first = historical.reserve(p,s,self.key,p.venue)
            historical.dispatch(p,s,first)
            p.orders_seen[first].update(terminal=True,condition=market)
            historical.reconcile(p,s,first)
            for condition,index in ((market,0),("bad",1),(different if same else upper,1)):
                with self.assertRaises(run.Withheld):
                    historical.reserve(p,s,draft["id"],offer("77",condition,index))
                self.assertEqual(len(historical.inspect(p,s)["orders"]),1)
            conflicting = offer("77",market if same else different,1)
            conflicting.signal.market.condition = different if same else market
            with self.assertRaisesRegex(run.Withheld,"market identity"):
                historical.reserve(p,s,draft["id"],conflicting)
            self.assertEqual(len(historical.inspect(p,s)["orders"]),1)
            p.venue = offer("77",market if same else different,1)
            second = historical.reserve(p,s,draft["id"],p.venue)
            if same:
                p.venue.signal.condition = upper
                p.venue.signal.market.condition = upper
            historical.dispatch(p,s,second)
            self.assertEqual(p.admissions,[first,second])
            self.assertEqual(D(historical.inspect(p,s)["committed"]),D("3.7875"))

    def test_account_changed_or_expired_while_waiting_for_the_wallet_lock(self):
        from datetime import UTC, datetime, timedelta
        from unittest.mock import patch
        p,s = self.peer,self.subject
        acquire = run.position
        for reason in ("obligation","coverage","expiry","session"):
            identity = self.reserve()
            waiting = Event()
            def hold():
                with connect() as db:
                    db.execute("SELECT wallet FROM execution_accounts WHERE wallet=%s FOR UPDATE",(s.wallet,))
                    locked.set()
                    self.assertTrue(waiting.wait(10))
                    if reason=="obligation":
                        p.cash = "2.00"
                        p.serial += 1
                    elif reason=="coverage":
                        p.coverage = False
                    elif reason=="expiry":
                        clock.current += timedelta(seconds=30)
                    else:
                        p.scope = ref()
            def position(*args,**kwargs):
                if kwargs.get("lock"):
                    waiting.set()
                return acquire(*args,**kwargs)
            class clock(datetime):
                current = datetime.now(UTC)+timedelta(seconds=1)
                @classmethod
                def now(cls, zone=None):
                    return cls.current
            locked = Event()
            with self.subTest(reason=reason), ThreadPoolExecutor(1) as pool, patch.object(
                    run,"position",position),patch.object(access,"datetime",clock):
                blocker = pool.submit(hold)
                self.assertTrue(locked.wait(10))
                with self.assertRaises(run.Withheld):
                    historical.dispatch(p,s,identity)
                blocker.result(10)
            p.cash,p.coverage,p.scope = "5.00",True,None
            p.serial += 1
        self.assertEqual(p.admissions,[])
        key = self.reserve()
        historical.dispatch(p,s,key)
        self.assertEqual(p.admissions,[key])

    def test_receiver_refreshes_after_wait_and_preserves_a_prior_acceptance(self):
        p,s = self.peer,self.subject
        original = p.accepts
        for change in ("expired","fee","scope"):
            identity = self.reserve()
            def queued(*args):
                if change=="scope":
                    p.allowed = False
                else:
                    update = {"latest_ms":p.venue.expires_ms} if change=="expired" else {"fee_rate":"0.03"}
                    p.venue = p.venue.model_copy(update=update)
                return original(*args)
            p.accepts = queued
            with self.subTest(change=change), self.assertRaises(run.Withheld):
                historical.dispatch(p,s,identity)
            p.allowed = True
        self.assertEqual(p.admissions,[])
        key = self.reserve()
        accepted,release = Event(),Event()
        def received(*args):
            result = original(*args)
            accepted.set()
            self.assertTrue(release.wait(10))
            return result
        p.accepts = received
        def stop():
            try:
                self.assertTrue(accepted.wait(10))
                self.assertEqual(p.admissions,[key])
                self.assertEqual(historical.control(p,s,ref(),1,"stop")["withheld"],[])
            finally:
                release.set()
        with ThreadPoolExecutor(1) as pool:
            stopped = pool.submit(stop)
            p.lost = True
            with self.assertRaises(TimeoutError):
                historical.dispatch(p,s,key)
            stopped.result(10)
        self.assertEqual(historical.inspect(p,s)["committed"],"2.777500")
        with self.assertRaises(run.Withheld):
            historical.dispatch(p,s,key)
        self.assertEqual(historical.reconcile(p,s,key)["reserved"],"1.767500")
        self.assertEqual(p.admissions,[key])

    def test_competing_first_reports_for_one_venue_order(self):
        p,s = self.peer,self.subject
        # Construct the loss of the first observation from two real isolated receipts.
        keys = []
        for draft in self.drafts:
            p.venue = observation(p,self.leader)
            p.venue.book.ask,p.venue.book.bid = "0.39","0.38"
            key = historical.reserve(p,s,draft["id"],p.venue)
            keys.append(key)
            historical.dispatch(p,s,key)
        with connect() as db:
            db.execute("""DELETE FROM execution_events WHERE wallet=%s AND
                           evidence->>'kind' IN ('order','fill')""",(s.wallet,))
            db.execute("""UPDATE execution_intents SET status='uncertain',
                          reserve=(approved->>'reserve')::numeric WHERE wallet=%s""",(s.wallet,))
        common = ref()
        first_reads = Barrier(2)
        def readback(subject,key):
            result = p.orders_seen[key]
            first_reads.wait(10)
            return dict(result,venue_order=common)
        p.readback = readback
        def check(key):
            try:
                return historical.reconcile(p,s,key)["status"]
            except run.Withheld as exc:
                return str(exc)
        with ThreadPoolExecutor(2) as pool:
            outcomes = list(pool.map(check,keys))
        self.assertCountEqual(outcomes,["partial","Venue order already owned by another intent"])
        activity = historical.inspect(p,s,activity=True)
        self.assertCountEqual([row.status for row in activity.orders],["partial","disputed"])
        self.assertEqual(sum(len(row.fills) for row in activity.orders),1)
        self.assertEqual(p.admissions,keys)
        disputed = next(row for row in activity.orders if row.status=="disputed")
        del p.readback
        p.orders_seen[disputed.operation].update(resolves=disputed.conflict)
        self.assertEqual(historical.reconcile(p,s,disputed.operation)["status"],"partial")
        self.assertEqual(sum(len(row.fills) for row in historical.inspect(p,s,activity=True).orders),2)

    def test_joint_ceiling_applies_before_either_strategy(self):
        for ceiling in ("3.00","4.00"):
            other = "0x88888888"+uuid4().hex
            save_selection(dict(address=other,name="Other leader"))
            limited = save_draft(dict(id=ref(),revision=0,name="Account limit",address=other,
                budget_usd="5.00",entry_usd="4.50",policy="hold_to_resolution",
                sizing=dict(mode="percentage",percent="50"),rules=dict(RULE,account_usd=ceiling)))
            for first,second in ((limited,self.drafts[0]),(self.drafts[0],limited)):
                with self.subTest(ceiling=ceiling,first=first["id"]):
                    peer = Receiver()
                    subject = prepare(peer,[first,second])
                    self.addCleanup(self.cleanup,peer)
                    peer.venue = observation(peer,first["address"])
                    identity = historical.reserve(peer,subject,first["id"],peer.venue)
                    historical.dispatch(peer,subject,identity)
                    peer.orders_seen[identity]["terminal"] = True
                    historical.reconcile(peer,subject,identity)
                    self.assertEqual(D(historical.inspect(peer,subject)["committed"]),D("1.010000"))
                    peer.venue = observation(peer,second["address"])
                    if ceiling=="3.00":
                        with self.assertRaises(run.Withheld):
                            historical.reserve(peer,subject,second["id"],peer.venue)
                        self.assertEqual(peer.admissions,[identity])
                    else:
                        other_id = historical.reserve(peer,subject,second["id"],peer.venue)
                        self.assertEqual(D(historical.inspect(peer,subject)["committed"]),D("3.787500"))
                        historical.dispatch(peer,subject,other_id)
                        self.assertEqual(peer.admissions,[identity,other_id])

    def test_signal_identity_survives_redelivery_and_restart(self):
        repeated = save_draft(dict(id=ref(),revision=0,name="Repeat fills",address=self.leader,
            budget_usd="10.00",entry_usd="4.50",policy="hold_to_resolution",
            sizing=dict(mode="percentage",percent="50"),rules=dict(RULE,repeat=True)))
        peer = Receiver()
        subject = prepare(peer,[repeated])
        self.addCleanup(self.cleanup,peer)
        base = observation(peer,self.leader).signal.model_dump(exclude_unset=True)
        for changes in (dict(unsupported="not a completed buy"),dict(complete=False),
                        dict(received_ms=base["source_ms"]-2000)):
            with self.subTest(changes=changes),self.assertRaises(run.Withheld):
                historical.reserve(peer,subject,repeated["id"],observation(peer,self.leader,signal=dict(base,id=ref())|changes))
        self.assertEqual(historical.inspect(peer,subject)["orders"],[])
        part = dict(id="fill-one",shares="11",price="0.50",source_ms=base["source_ms"])
        def reserve_fragment(*parts):
            signal = dict(base,fragments=list(parts),id=ref(),complete=True)
            peer.venue = observation(peer,self.leader,signal=signal)
            peer.venue.book.received_ms += len(peer.admissions)
            return historical.reserve(peer,subject,repeated["id"],peer.venue)
        identity = reserve_fragment(part)
        historical.dispatch(peer,subject,identity)
        peer.orders_seen[identity]["terminal"] = True
        historical.reconcile(peer,subject,identity)
        for parts in ([part],[dict(part,price="0.49")],[dict(part,shares="5"),dict(part,id="new",shares="6")]):
            with self.assertRaises(run.Withheld):
                reserve_fragment(*parts)
        with self.assertRaisesRegex(run.Withheld,"uncertain inventory"):
            reserve_fragment(dict(part,id="fill-two"))
        peer.orders_seen[identity]["fills"][0].update(state="confirmed",balance_verified=True)
        historical.reconcile(peer,subject,identity)
        peer.owned = "2"
        peer.serial += 1
        with self.assertRaisesRegex(run.Withheld,"already claimed"):
            reserve_fragment(part)
        next_id = reserve_fragment(dict(part,id="fill-two"))
        historical.dispatch(peer,subject,next_id)
        self.assertEqual(peer.admissions,[identity,next_id])
        self.assertEqual(D(historical.inspect(peer,subject)["committed"]),D("3.787500"))

    def test_final_scope_economics_and_receiver_fences(self):
        p,s = self.peer,self.subject
        from pydantic import ValidationError
        with self.assertRaises(ValidationError):
            run.RouteCheck.model_validate(dict(subject="server_egress",observed_ms=START,
                                                route=p.grant.route,blocked=False))
        for key,value in (("status","suspended"),("status","closed"),("status","cancel_only"),
                          ("status","post_only"),("status","unknown"),("fee_rate",None),("fee_rate","0.03"),
                          ("blocked",True),("route",ref()),("executor",ref()),("old",True),("future",True),("latest_ms",START+245000),("quantity_bound",False),
                          ("tick","0.02"),("minimum","6"),("coverage",False),("allowed",False),("generation",2)):
            phase = "economics" if key in {"fee_rate", "minimum", "tick", "quantity_bound"} else (
                "authority" if key in {"allowed", "coverage", "generation", "route", "executor"} else "receiver")
            with self.subTest(stage=phase, key=key, value=value):
                identity = self.reserve()
                def change():
                    if key in ("allowed","coverage","generation"):
                        setattr(p,key,value)
                    elif key=="executor":
                        p.venue.restriction.route=value
                    elif key=="blocked":
                        p.venue.restriction=route_check(p,p.venue.earliest_ms,blocked=value)
                    elif key=="old":
                        p.venue.restriction.observed_ms=p.venue.latest_ms-60000
                    elif key=="future":
                        p.venue.restriction.observed_ms=p.venue.earliest_ms+1
                    elif key in ("tick","minimum"):
                        setattr(p.venue.book,key,value)
                    else:
                        setattr(p.venue,key,value)
                p.after = change
                with self.assertRaises(run.Withheld):
                    historical.dispatch(p,s,identity)
                p.allowed = p.coverage = True
                p.generation = 1
                self.assertEqual(p.admissions,[])
                self.assertEqual(historical.inspect(p,s)["orders"],[])
        p.after = lambda:None
        identity = self.reserve()
        reply = historical.dispatch(p,s,identity)
        self.assertEqual(reply["status"],"partial")
        self.assertEqual(p.admissions,[identity])
        self.assertEqual(p.orders_seen[identity]["fills"][0]["fee"],"0.010000")

    def test_scoped_conflict_survives_refusal_and_requires_authoritative_resolution(self):
        p,s = self.peer,self.subject
        identity = self.reserve()
        historical.dispatch(p,s,identity)
        reply = p.orders_seen[identity]
        reply["terminal"] = True
        fill = reply["fills"][0]
        fill.update(state="confirmed",balance_verified=True)
        historical.reconcile(p,s,identity)
        # Match the confirmed inventory, isolating the dispute as the only denial.
        p.owned = fill["size"]
        for change in (dict(fills=[dict(fill,price="0.4900")]),dict(cumulative="0",fills=[])):
            p.orders_seen[identity] = reply | change
            with self.assertRaises(run.Withheld):
                historical.reconcile(p,s,identity)
            order = historical.inspect(p,s,activity=True).orders[0]
            self.assertEqual((order.status,D(order.fills[0].price)),("disputed",D("0.50")))
            self.assertTrue(order.conflict)
            p.venue = observation(p,self.leader)
            with self.assertRaisesRegex(run.Withheld,"Unresolved"):
                historical.reserve(p,s,self.drafts[1]["id"],p.venue)
            p.orders_seen[identity] = reply
            with self.assertRaises(run.Withheld):
                historical.reconcile(p,s,identity)
            p.orders_seen[identity] = dict(reply, resolves=ref())
            with self.assertRaisesRegex(run.Withheld, "original conflict"):
                historical.reconcile(p,s,identity)
            p.orders_seen[identity] = dict(reply, resolves=order.conflict, complete=False)
            with self.assertRaisesRegex(run.Withheld, "incomplete"):
                historical.reconcile(p,s,identity)
            self.assertEqual(historical.inspect(p,s,activity=True).orders[0].conflict, order.conflict)
            p.orders_seen[identity] = reply
            reply.update(resolves=order.conflict)
            fill.update(fee="0.01",price="0.5000")
            self.assertEqual(historical.reconcile(p,s,identity)["status"],"closed")
            self.assertEqual(historical.inspect(p,s)["committed"],"1.010000")
            self.assertEqual(p.admissions,[identity])
            del reply["resolves"]
        second = historical.reserve(p,s,self.drafts[1]["id"],p.venue)
        p.lost = True
        with self.assertRaises(TimeoutError):
            historical.dispatch(p,s,second)
        other = p.orders_seen[second]
        distinct = other["venue_order"]
        other.update(venue_order=reply["venue_order"])
        original_trade = other["fills"][0]["trade"]
        other["fills"][0].update(trade="different")
        with self.assertRaisesRegex(run.Withheld,"owned"):
            historical.reconcile(p,s,second)
        held = historical.inspect(p,s,activity=True).orders[0]
        self.assertEqual((held.status,held.fills),("disputed",[]))
        other.update(venue_order=distinct,resolves=held.conflict)
        with self.assertRaisesRegex(run.Withheld, "native"):
            historical.reconcile(p,s,second)
        self.assertEqual(historical.inspect(p,s,activity=True).orders[0].conflict,held.conflict)
        other["fills"][0].update(trade=original_trade)
        self.assertEqual(historical.reconcile(p,s,second)["status"],"partial")
        self.assertEqual(p.admissions,[identity,second])

    def test_unrepresentable_amount_keeps_original_reservation_and_evidence(self):
        p,s = self.peer,self.subject
        identity = self.reserve()
        p.lost = True
        with self.assertRaises(TimeoutError):
            historical.dispatch(p,s,identity)
        reply = p.orders_seen[identity]
        fill = reply["fills"][0]
        reply.update(cumulative="2.000001",fills=[dict(fill,size="2.000001")])
        with self.assertRaisesRegex(run.Withheld,"precision"):
            historical.reconcile(p,s,identity)
        held = historical.inspect(p,s,activity=True)
        self.assertEqual((held.committed,held.orders[0].fills),("2.777500",[]))
        with connect() as db:
            value, = db.execute("""SELECT evidence->'reported'->>'cumulative' FROM execution_events
                WHERE intent=%s AND evidence->>'kind'='conflict'""",(identity,)).fetchone()
        self.assertEqual(value,"2.000001")
        reply.update(cumulative="2",resolves=held.orders[0].conflict,
                     fills=[dict(fill,size="1",fee="0.005"),dict(fill,trade="more",size="1",fee="0.005000")])
        historical.reconcile(p,s,identity)
        self.assertEqual(len(historical.inspect(p,s,activity=True).orders[0].fills),2)
        self.assertEqual(historical.reconcile(p,s,identity)["reserved"],"1.767500")
        from polysia import execution_recovery
        for terminal, expected in ((False, ("partial", D("1.7675"))), (True, ("closed", D(0)))):
            if terminal:
                reply.update(terminal=True)
                for part in reply["fills"]:
                    part.update(state="confirmed", balance_verified=True)
                historical.reconcile(p,s,identity)
            with connect() as db:
                ledger = execution_recovery.ledger(db)
            row = next(r for r in ledger["intents"] if r["id"] == identity)
            events = [r["evidence"] for r in ledger["events"] if r["intent"] == identity
                      and r["evidence"]["kind"] != "approved"]
            status, balance, postings = execution_recovery.commitment(row, events, {})
            self.assertEqual((status, balance), expected)
            self.assertEqual((row["status"], D(row["reserve"])), expected)
            self.assertEqual(set(postings), {fill["trade"], "more"})
            self.assertEqual(sum(D(f["cost"]) for f in postings.values()), D("1.01"))
        self.assertEqual(p.admissions, [identity])

    def test_comparison_codes_preserve_side_depth_and_book_identity(self):
        from polysia.execution_report import index_reference, reference
        from polysia.joint_identity import snapshot_digest
        self.reserve()
        approved = historical.inspect(self.peer,self.subject)["orders"][0]["approved"]
        venue = approved["venue"]
        signal = venue["signal"]
        request = dict(events=[signal])
        config = dict(members={self.key:dict(approved["terms"],leader=self.leader)},
                      engine="simulated",fee_model="modeled")
        link = dict(account=ref(),intent=ref())
        first = dict(kind="approved",intent_id=link["intent"],member=self.key,
                     event_index=0,source_id=signal["id"],size="5.50")
        book = dict(venue["book"])
        order = dict(approved["order"],id=link["intent"],size="5.50",book=book)
        fill = dict(kind="matched",order=order,source_id=signal["id"],member=self.key,
                    source_ms=signal["source_ms"],received_ms=signal["received_ms"],
                    condition=approved["condition"],outcome_index=signal["outcome_index"],
                    booked_ms=signal["received_ms"],result=dict(fills=[]),gross_usd="0",fee_usd="0")
        def paired(*extra):
            link["snapshot"] = config["snapshot_sha256"] = snapshot_digest(request,config)
            return reference(approved,index_reference(request,config,dict(journal=[first,fill,*extra])),link,None,None)

        self.assertIsNone(paired(first))
        self.assertIsNone(paired(fill))

        base = {"capital","currency","fees","timing","unverified_result"}
        for side, depth, other in (("BUY","ask_size","bid_size"),("SELL","bid_size","ask_size")):
            signal["side"] = order["side"] = approved["order"]["side"] = side
            book.update(venue["book"])
            self.assertEqual(set(paired().difference_codes),base)
            book[depth] = format(D(book[depth]),".6f")
            self.assertEqual(set(paired().difference_codes),base|{"book_differs"})
            book.update(venue["book"])
            book[other] = "11"
            self.assertEqual(set(paired().difference_codes),base|{"book_differs"})
            book[depth] = "11"
            self.assertEqual(set(paired().difference_codes),base|{"depth_differs"})
            self.assertEqual(paired().depth,"11")
        first["size"] = order["size"] = "1"
        self.assertIn("target_differs",paired().difference_codes)
        link["intent"] = first["intent_id"] = order["id"] = approved["order"]["id"]
        self.assertIn("reference_identity",paired().difference_codes)
        comparison = paired()
        # Retained journal comparisons keep their open wire vocabulary after route retirement.
        import re
        pattern = type(comparison).model_json_schema()["properties"]["difference_codes"]["items"]["pattern"]
        for token in ("depth_differs","future_reason_2"):
            self.assertRegex(token,pattern)
        for bad in ("","Depth changed","x"*49,"_unknown"):
            self.assertIsNone(re.fullmatch(pattern,bad))
        with self.assertRaises(ValueError):
            type(comparison).model_validate(comparison.model_dump() | {"difference_codes":["future_reason"]})

    def test_observed_difference_requires_compatible_complete_evidence(self):
        from polysia.execution_report import observed_difference
        first = dict(subject="one-account",period=(0,60000),clock="recorded",policy="v4",
                     capital="equal allocations",currency="USD",fees="net",liquidity="same",
                     timing="same",coverage=("opportunity","miss"),revision="model-1",complete=True,value="200")
        other = dict(first,revision="receipt-2",value="190")
        for key in ("subject","period","clock","policy","capital","currency","fees","liquidity","timing","coverage"):
            self.assertEqual(observed_difference(first,dict(other,**{key:"different"})),(None,[key]))
        for changes in (dict(value=None),dict(complete=False),dict(revision="model-1")):
            self.assertIsNone(observed_difference(first,other|changes)[0])
        self.assertEqual(observed_difference(first,other),(D("-10"),[]))
        self.assertEqual(observed_difference(first,dict(other,value="200.000001")),(D("0.000001"),[]))

    def test_lost_reply_across_wallet_switch_and_reconciliation_restart(self):
        from polysia import shadow_match_worker
        other = Receiver()
        self.addCleanup(self.cleanup,other)
        b = prepare(other,self.drafts)
        other.venue = observation(other,self.leader)
        control = historical.reserve(other,b,self.key,other.venue)
        historical.dispatch(other,b,control)
        baseline = historical.inspect(other,b,activity=True)
        identity = self.reserve()
        self.peer.lost = True
        with self.assertRaises(TimeoutError):
            historical.dispatch(self.peer,self.subject,identity)
        self.assertEqual(historical.inspect(other,b,activity=True),baseline)
        shadow_match_worker.shutdown()
        held = historical.inspect(self.peer,self.subject,activity=True)
        self.assertEqual((held.orders[0].status,held.committed),("uncertain","2.777500"))
        with self.assertRaises(run.Withheld):
            historical.dispatch(self.peer,self.subject,identity)
        reply = self.peer.orders_seen[identity]
        reply["terminal"] = True
        for fill in reply["fills"]:
            fill.update(state="confirmed",balance_verified=True)
        for _ in range(2):
            historical.reconcile(self.peer,self.subject,identity)
        final = historical.inspect(self.peer,self.subject,activity=True)
        self.assertEqual((final.orders[0].status,D(final.committed)),("closed",D("1.01")))
        self.assertEqual((self.peer.admissions,other.admissions),([identity],[control]))
        self.assertEqual(historical.inspect(other,b,activity=True).orders,baseline.orders)
        with connect() as db:
            journal = [kind for kind, in db.execute(
                "SELECT evidence->>'kind' FROM execution_events WHERE wallet=%s AND intent=%s",
                (self.subject.wallet,identity))]
        self.assertEqual([journal.count(k) for k in ("approved","dispatch","fill","settled")],[1]*4)

    def test_lost_partial_pause_restart_and_terminal_void(self):
        p,s = self.peer,self.subject
        identity = self.reserve()
        p.lost = True
        with self.assertRaises(TimeoutError):
            historical.dispatch(p,s,identity)
        first = historical.inspect(p,s)
        with self.subTest(stage="lost reply"):
            self.assertEqual((first["orders"][0]["status"],first["committed"]),("uncertain","2.777500"))
        with self.assertRaises(run.Withheld):
            historical.dispatch(p,s,identity)
        with self.assertRaises(run.Withheld):
            self.reserve()
        command = ref()
        paused = historical.control(p,s,command,1,"pause")
        with self.subTest(stage="idempotent pause"):
            self.assertEqual(paused,historical.control(p,s,command,1,"pause"))
        reply = p.orders_seen[identity]
        reply["complete"] = False
        with self.assertRaises(run.Withheld):
            historical.reconcile(p,s,identity)
        reply["complete"] = True
        partial = historical.reconcile(p,s,identity)
        self.assertEqual(D(partial["reserved"]),D("1.767500"))
        with self.subTest(stage="restarted reconciliation"):
            self.assertEqual(historical.reconcile(p,s,identity),partial)
        self.assertFalse(historical.inspect(p,s)["confirmed"])
        reply["authoritative"] = False
        reply["fills"][0]["state"] = "failed"
        with self.assertRaises(run.Withheld):
            historical.reconcile(p,s,identity)
        self.assertEqual(historical.inspect(p,s)["committed"],"2.777500")
        reply["authoritative"] = True
        historical.reconcile(p,s,identity)
        self.assertEqual(D(historical.inspect(p,s)["committed"]),D("1.767500"))
        reply["terminal"] = True
        for _ in range(2):
            historical.reconcile(p,s,identity)
        final = historical.inspect(p,s)
        self.assertTrue(final["paused"])
        with self.subTest(stage="terminal void"):
            self.assertEqual(D(final["committed"]),0)
        self.assertEqual(p.admissions,[identity])
        with connect() as db:
            kinds = [r[0] for r in db.execute("SELECT evidence->>'kind' FROM execution_events WHERE intent=%s",(identity,))]
        self.assertEqual((kinds.count("fill"),kinds.count("void"),kinds.count("dispatch")),(1,1,1))
        activity = historical.inspect(p,s,activity=True)
        order, = activity.orders
        self.assertEqual((activity.report_version,order.trace.attempts,order.trace.source_action),
                         (1,1,first["orders"][0]["approved"]["source_action"]))
        self.assertNotEqual(order.trace.source_action,p.venue.signal.id)
        self.assertEqual([link.change for link in order.trace.corrections].count("void"),1)
        self.assertEqual(order.trace,historical.inspect(p,s,activity=True).orders[0].trace)
        self.assertIsNone(order.trace.comparison)
        self.assertEqual(p.admissions,[identity])

    def test_concurrent_claim_and_other_wallet_remain_independent(self):
        p,s = self.peer,self.subject
        p.venue = observation(p,self.leader)
        def claim(draft):
            try:
                return historical.reserve(p,s,draft["id"],p.venue)
            except run.Withheld:
                return None
        with ThreadPoolExecutor(2) as pool:
            claims = list(filter(None,pool.map(claim,self.drafts)))
        self.assertEqual(len(claims),1)
        other = Receiver()
        account = prepare(other,self.drafts)
        self.addCleanup(self.cleanup,other)
        other.venue = observation(other,self.leader,fee_rate="0")
        with self.assertRaises(run.Withheld):
            historical.dispatch(other,account,claims[0])
        key = historical.reserve(other,account,self.key,other.venue)
        p.after = lambda:historical.control(p,s,ref(),1,"tighten",maximum="2.00")
        with self.assertRaises(run.Withheld):
            historical.dispatch(p,s,claims[0])
        self.assertFalse(p.admissions)
        historical.dispatch(other,account,key)
        reply = other.orders_seen[key]
        reply["terminal"] = True
        historical.control(other,account,ref(),1,"stop")
        from polysia.release_request import maintenance_holds
        def maintenance_blocked(*, include_access=False):
            with connect() as db:
                # The installed check is global. Project this wallet alone so the
                # unrelated active sibling cannot mask accidental clearance.
                db.execute("SELECT set_config('polysia.fixture_wallet',%s,true)",(account.wallet,))
                db.execute("""CREATE TEMP VIEW execution_accounts AS SELECT * FROM public.execution_accounts
                           WHERE wallet=current_setting('polysia.fixture_wallet')""")
                db.execute("""CREATE TEMP VIEW execution_intents AS SELECT * FROM public.execution_intents
                           WHERE wallet=current_setting('polysia.fixture_wallet')""")
                # Exercise the execution hold independently of the read grant, then
                # restore that grant to the projection to test its own veto.
                db.execute("SELECT set_config('polysia.fixture_access',%s,true)",
                           ("on" if include_access else "off",))
                db.execute("""CREATE TEMP VIEW account_access AS SELECT * FROM public.account_access
                           WHERE wallet=current_setting('polysia.fixture_wallet')
                           AND current_setting('polysia.fixture_access')='on'""")
                self.assertEqual(db.execute("SELECT stopped,paused FROM execution_accounts").fetchall(),[(True,True)])
                self.assertEqual(db.execute("SELECT count(*) FROM account_access WHERE NOT archived").fetchone(),
                                 (int(include_access),))
                return "execution" in maintenance_holds(db)
        for state in ("mined","retrying","confirmed"):
            reply["fills"][0]["state"] = state
            self.assertEqual(historical.reconcile(other,account,key)["status"],"settling")
            self.assertFalse(historical.inspect(other,account)["confirmed"])
            progress = historical.inspect(other,account,activity=True).progress
            self.assertEqual(progress.outstanding,1)
            self.assertTrue(maintenance_blocked())
        reply["fills"][0]["balance_verified"] = True
        self.assertEqual(historical.reconcile(other,account,key)["status"],"closed")
        reply["fills"][0]["state"] = "matched"
        self.assertEqual(historical.reconcile(other,account,key)["status"],"closed")
        self.assertEqual(historical.inspect(other,account,activity=True).progress.outstanding,0)
        self.assertFalse(maintenance_blocked())
        self.assertTrue(maintenance_blocked(include_access=True))
        self.assertEqual(D(historical.inspect(other,account)["confirmed"]["77"]),D(2))
        self.assertEqual(D(historical.inspect(other,account)["committed"]),1)
        self.assertEqual(other.admissions,[key])
        self.assertEqual(D(historical.inspect(p,s)["remaining"]),2)
