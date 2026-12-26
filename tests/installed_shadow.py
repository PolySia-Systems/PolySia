"""Seed only a fresh, explicitly selected nontrading decision exercise."""
from unittest.mock import patch

from polysia import foundation, shadow_report, shadow_cycle, shadow_store
from tests.research_fixture import PublicObservations, review, reviewed, save_draft, save_selection, trade
from tests.qa_database import database_enabled
from tests.test_joint_shadow import observation, START

LEADER = "0x" + "e03a" * 10
FIRST = "550abb4a-116e-49b6-9f8b-b47e7987e921"
SECOND = "1688a5f4-665b-44b5-bcdf-1e4fd5de40aa"
CLOCK = 1797206200000


def seed():
    if not database_enabled("POLYSIA_SHADOW_TEST_DB"):
        raise RuntimeError("Require isolated nontrading QA.")
    with foundation.connect() as db:
        if db.execute("SELECT EXISTS(SELECT FROM discovery_drafts WHERE id IN (%s,%s))",
                      (FIRST, SECOND)).fetchone()[0]:
            raise RuntimeError("Use a fresh exercise.")
    shared_evidence()
    partial_evidence()
    fractional_exposure()
    settlement_evidence()
    save_selection(dict(name="Atlas", address=LEADER))
    draft = dict(id=FIRST, revision=0, address=LEADER, name="Harbor",
                 budget_usd="6.00", entry_usd="4.00", policy="hold_to_resolution")
    saved = save_draft(draft)
    with patch.object(shadow_store, "now_ms", return_value=CLOCK):
        run = shadow_store.activate_draft(FIRST, 1, review=review(saved, "activate_supervised"), supervised=True)
    for n, offset in enumerate((200005, 387000), 1):
        event = observation("fill-" + str(n), LEADER, CLOCK - START + offset,
                            asset=str(8010 + n), transaction="0x" + str(n) * 64)
        event["book"]["ask_size"] = "20"
        with patch.object(shadow_cycle, "now_ms", return_value=event["received_ms"]):
            decision = shadow_cycle.observe(run, event, source="public")
        if decision == "recorded":
            with patch.object(shadow_cycle, "now_ms", return_value=CLOCK + offset + 10):
                shadow_cycle.recover(run)
    report = shadow_report.report(run, export=True)
    assert report["spendable_usd"] == "2.000400"
    assert report["latest_decision"]["evidence"]["required_entry_usd"] == "4.00"
    save_draft(dict(draft, id=SECOND, budget_usd="25.00"))
    capacity_evidence()


def capacity_evidence():
    """Keep the one-micro-dollar boundary and exhausted limit backed by actual postings."""
    from decimal import Decimal
    from uuid import UUID
    from polysia.pricing import MAX_INTENTS

    if not database_enabled("POLYSIA_SHADOW_TEST_DB"):
        raise RuntimeError("Require isolated nontrading QA.")
    for n, budget, cash in ((1, "5.01", "4.000000"), (2, "5.15", "3.999999"), (3, "4.00", "4.00")):
        identity = UUID(f"da3b2fb0-8d90-48ca-bacd-9b349a50000{n}")
        with foundation.connect() as db, patch.object(shadow_store, "uuid4", return_value=identity):
            run = shadow_store.create(db, leader=LEADER, budget=Decimal(budget), entry=Decimal("4.00"),
                                      policy="hold_to_resolution", source="public", start_ms=CLOCK)
        # Expired reservations consume approvals without spending any of the cash.
        expired = n == 3
        for i in range(MAX_INTENTS if expired else 1):
            when = CLOCK + 200005 + i * 40000
            event = observation(f"capacity-{i}", LEADER, when - START, asset=str(8100+i),
                                transaction=f"0x{i+1:064x}")
            event["book"]["ask_size"] = "2"
            if n == 2:
                event["book"].update(ask="0.1741", bid="0.1740", tick="0.0001", ask_size="6.54")
                event["price"] = "0.1741"
            with patch.object(shadow_cycle, "now_ms", return_value=event["received_ms"]):
                decision = shadow_cycle.observe(run, event, source="public")
            assert decision == "recorded", decision
            with patch.object(shadow_cycle, "now_ms", return_value=when + (31000 if expired else 10)):
                shadow_cycle.recover(run)
        report = shadow_report.report(run)
        assert report["spendable_usd"] == cash, report["spendable_usd"]
        assert report["entry_capacity"]["remaining_approvals"] == (0 if expired else MAX_INTENTS - 1)


def verify():
    if not database_enabled("POLYSIA_SHADOW_TEST_DB"):
        raise RuntimeError("Require isolated nontrading QA.")
    with foundation.connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        actual = db.execute("""
            SELECT config->'draft'->>'id', config->'draft'->>'revision',
                   state->>'supervised', state->>'cash', state->>'reserved',
                   (SELECT count(*) FROM shadow_journal WHERE run_id=r.id AND kind='activated'),
                   (SELECT count(*) FROM shadow_intents WHERE run_id=r.id)
            FROM shadow_runs r WHERE config->'draft'->>'id' IN (%s,%s) ORDER BY 1
        """, (FIRST, SECOND)).fetchall()
        assert actual == [(SECOND, "1", "false", "25.00", "0", 1, 0),
                          (FIRST, "1", "true", "2.000400", "0", 1, 1)], actual
        print("Verified both activations, monitoring, balances, reservations and intents.")


def settlement_evidence():
    """One quiet receipt, native partial fills and an unresolved public payout."""
    from decimal import Decimal
    from uuid import UUID
    from polysia import shadow_public
    from tests.test_shadow_sale import LEADER as trader, trade

    if not database_enabled("POLYSIA_SHADOW_TEST_DB"):
        raise RuntimeError("Require isolated nontrading QA.")
    identity = UUID("f63bc09c-bf4f-4696-9dc8-7fd382fc48ae")
    before_midnight = CLOCK + 199000
    with foundation.connect() as db, patch.object(shadow_store, "uuid4", return_value=identity):
        run = shadow_store.create(db, leader=trader, budget=Decimal("20.00"), entry=Decimal("10.00"),
                                  policy="exit_on_later_sale", source="public", start_ms=before_midnight)

    def poll(at, *events, clipped=False):
        with patch.object(shadow_public, "fetch", return_value=(list(events), clipped, at, {})), \
                patch.object(shadow_public, "now_ms", return_value=at), \
                patch.object(shadow_cycle, "now_ms", return_value=at):
            shadow_public.poll(run)

    poll(before_midnight + 500)
    with patch("tests.test_shadow_sale.START", before_midnight):
        disputed = dict(asset="12", condition="0x" + "3" * 64)
        for event in (trade(1, "BUY"), trade(2, "SELL", liquidity="2"),
                      trade(3, "BUY", **disputed), trade(4, "BUY", asset="13", condition="0x" + "4" * 64)):
            poll(event["received_ms"], event)
        poll(before_midnight + 6100, trade(5, "RESOLVE", payout="1", **disputed),
             trade(6, "RESOLVE", payout="0", **disputed), clipped=True)
    actual = shadow_report.report(run, export=True)
    assert actual["spendable_usd"] == "0" and actual["state"]["paused"]
    assert Decimal(actual["state"]["lots"]["11"]["size"]) == 8
    assert actual["settlement_scenarios"]["11"]["status"] == "previous_sale"
    assert actual["settlement_scenarios"]["12"]["status"] == "disputed"
    assert actual["settlement_scenarios"]["13"]["status"] == "illustrated"
    assert actual["observation_coverage"]["public_polls"]["incomplete_pages"] == 1


def partner(index):
    """Two public identities that share the usual abbreviated address."""
    return "0x" + "e030"*4 + ("e03" + str(index))*2 + "e030"*4


def shared_evidence():
    """Distinct wallets deliver the same source ID in two independent accounts."""
    from uuid import UUID
    from polysia import joint_forward, joint_shadow

    if not database_enabled("POLYSIA_SHADOW_TEST_DB"):
        raise RuntimeError("Require isolated nontrading QA.")
    forward = UUID("9a0a9c11-30ba-426f-8fd9-2424b6c50001")
    replay = UUID("9a0a9c11-30ba-426f-8fd9-2424b6c50002")
    members = []
    feed = {}
    for n in range(2):
        leader = partner(n)
        key = f"78f23215-80e1-4ad3-9bc5-b17b5d99460{n}"
        save_selection(dict(name="Partner", address=leader))
        save_draft(dict(id=key, revision=0, address=leader, name="Partner", budget_usd="10.00",
                        entry_usd="2.02", policy="exit_on_later_sale"))
        members.append((key, 1))
        feed[leader] = dict(trade(8+n, "BUY", leader, CLOCK + 10_001, "10", str(8020+n)), id="ref-8",
                            event_id="47008", outcome_index=n)

    async def read(cfg, *_):
        return [feed[cfg["leader"]]], False, CLOCK + 10_001, {}

    with patch.object(joint_forward, "now_ms", return_value=CLOCK) as clock, \
            patch.object(shadow_store, "now_ms", return_value=CLOCK), \
            patch("polysia.shadow_public.fetch", side_effect=read):
        reviewed(joint_forward.create, forward, members, "10.00", "6.00")
        generation = joint_forward.subscribe(forward, True)["generation"]
        try:
            for key, _ in members:
                joint_shadow.control(forward, "resume", key)
            clock.return_value = CLOCK + 10_001
            joint_forward.poll(forward, generation)
        finally:
            joint_forward.subscribe(forward, False)
    terminal_history(members)
    reviewed(joint_shadow.create, replay, members, "10.00", CLOCK, list(reversed(feed.values())))
    for _ in range(4):
        joint_shadow.advance(replay)
    for account in (forward, replay):
        report = joint_shadow_report.report(account)
        group, = report["exposure"]["events"]
        assert group["event_id"] == "47008" and len(group["outcomes"]) == 2
        from decimal import Decimal
        assert Decimal(group["held_usd"]) == sum(Decimal(lot["cost_basis_usd"])
            for m in report["state"]["members"].values() for lot in m["lots"].values())
        rows = report["state"]["journal"]
        assert [r["financial_effect"] for r in rows] == ["reserve", "match"] * 2
        assert [r["order"]["asset"] for r in rows if "order" in r] == ["8020", "8021"]


def partial_evidence():
    """A public-reader fixture. Keep polling off after the single controlled observation."""
    from decimal import Decimal
    from uuid import UUID
    from polysia import joint_forward, joint_shadow

    if not database_enabled("POLYSIA_SHADOW_TEST_DB"):
        raise RuntimeError("Require isolated nontrading QA.")
    account = UUID("9a0a9c11-30ba-426f-8fd9-2424b6c50003")
    leader = "0x" + "e03b" * 10
    save_selection(dict(name="Breakwater", address=leader))
    members = []
    for n in range(2):
        key = f"78f23215-80e1-4ad3-9bc5-b17b5d99461{n}"
        save_draft(dict(id=key, revision=0, address=leader, name="Breakwater", budget_usd="10.00",
                        entry_usd="5.00", policy="exit_on_later_sale"))
        members.append((key, 1))
    event = trade(42, "BUY", leader, CLOCK + 10_001, "5", "8090")
    event["price"] = event["book"]["ask"] = "0.39"

    async def read(*_):
        return [event], False, event["received_ms"], {}

    with patch.object(joint_forward, "now_ms", return_value=CLOCK) as clock, \
            patch.object(shadow_store, "now_ms", return_value=CLOCK), \
            patch("polysia.shadow_public.fetch", side_effect=read):
        reviewed(joint_forward.create, account, members, "10.00", "10.00")
        generation = joint_forward.subscribe(account, True)["generation"]
        try:
            for key, _ in members:
                joint_shadow.control(account, "resume", key)
            clock.return_value = event["received_ms"]
            joint_forward.poll(account, generation)
        finally:
            joint_forward.subscribe(account, False)
    state = joint_shadow_report.report(account)["state"]
    buy, = (r for r in state["journal"] if r["financial_effect"] == "match")
    assert buy["order"]["size"] == "12.69" and buy["result"]["status"] == "CANCELED"
    assert Decimal(state["cash_usd"]) == Decimal("8.030500")
    assert Decimal(state["fees_usd"]) == Decimal("0.019500")

    # Two equal approvals compete for one book. Their fills cannot be interchanged.
    comparison = UUID("9a0a9c11-30ba-426f-8fd9-2424b6c50006")
    event["price"] = event["book"]["ask"] = "0.50"
    event["book"]["ask_size"] = "12"
    reviewed(joint_shadow.create, comparison, members, "10.00", CLOCK, [event])
    for step in ("approved", "matched", "approved", "matched"):
        assert joint_shadow.advance(comparison) == step
    result = joint_shadow_report.report(comparison)
    assert [Decimal(result["state"]["members"][key]["lots"]["8090"]["shares"])
            for key, _ in members] == [Decimal("9.90"), Decimal("2.10")]


def fractional_exposure():
    """A repeating cost proportion backed by real IOC receipts and a partial sale."""
    from uuid import UUID
    from polysia import joint_shadow

    if not database_enabled("POLYSIA_SHADOW_TEST_DB"):
        raise RuntimeError("Require isolated nontrading QA.")
    account = UUID("9a0a9c11-30ba-426f-8fd9-2424b6c50004")
    members = [(f"78f23215-80e1-4ad3-9bc5-b17b5d99460{n}", 1) for n in range(2)]
    leader = partner(0)
    buy = trade(10, "BUY", leader, CLOCK + 1000, "3.01", "8080")
    buy.update(price="0.3333", event_id="47010")
    buy["book"].update(ask="0.3333", tick="0.0001")
    sale = dict(trade(11, "SELL", leader, CLOCK + 201_000, "2.01", "8080"), event_id="47010")
    reviewed(joint_shadow.create, account, members, "10.00", CLOCK, [buy, sale])
    for step in ("approved", "matched", "approved", "matched"):
        assert joint_shadow.advance(account) == step
    result = joint_shadow_report.report(account)
    assert result["exposure"]["events"][0]["held_usd"] == "0.3366332225913621262458471761"


def terminal_history(members):
    """Two members share an outcome. Keep each historical settlement boundary observable."""
    from uuid import UUID
    from polysia import joint_forward, joint_shadow

    if not database_enabled("POLYSIA_SHADOW_TEST_DB"):
        raise RuntimeError("Require isolated nontrading QA.")
    account = UUID("9a0a9c11-30ba-426f-8fd9-2424b6c50005")
    first, second = (partner(n) for n in range(2))
    feed = {}

    async def read(cfg, *_):
        return feed.get(cfg["leader"], []), False, clock.return_value, {}

    with patch.object(joint_forward, "now_ms", return_value=CLOCK) as clock, \
            patch.object(shadow_store, "now_ms", return_value=CLOCK), \
            patch("polysia.shadow_public.fetch", side_effect=read):
        reviewed(joint_forward.create, account, members, "10.00", "10.00")
        generation = joint_forward.subscribe(account, True)["generation"]
        try:
            for key, _ in members:
                joint_shadow.control(account, "resume", key)
            clock.return_value = CLOCK + 10_001
            feed = {w: [trade(50, "BUY", w, clock.return_value, "8", "8075")] for w in (first, second)}
            joint_forward.poll(account, generation)
            for offset, leader, payout in ((190_000, first, "1"), (251_000, None, None),
                                           (86_651_000, second, "0")):
                clock.return_value = CLOCK + offset
                feed = {}
                if leader:
                    event = trade(51, "SELL", leader, clock.return_value, "1", "8075")
                    feed[leader] = [dict(event, id="resolution:8075", side="RESOLVE", payout=payout, book=None)]
                joint_forward.poll(account, generation)
        finally:
            joint_forward.subscribe(account, False)
    rows = joint_shadow_report.report(account)["state"]["journal"]
    assert [r["financial_effect"] for r in rows if r["financial_effect"] != "none"] == [
        "reserve", "match", "reserve", "match", "resolve", "return", "return", "dispute"]


def matched_replay():
    import json
    from pathlib import Path
    from uuid import UUID

    match = json.loads(Path("/tmp/replay.json").read_text())
    for field in ("account", "draft"):
        UUID(match[field])
    if not match["intent"] or not match["snapshot"] or match["revision"] != 1:
        raise ValueError("Incomplete Replay handoff")
    return match


def controlled():
    """Exercise the saved, matched late-window revision. Fixture inputs never ship."""
    from polysia import execution, web
    from tests.test_execution import Receiver, prepare, observation
    if not database_enabled("POLYSIA_TEST_DATABASE") or not foundation.status()["ready"]:
        raise RuntimeError("Requires the verified disposable installation.")
    match = matched_replay()
    with foundation.connect() as db:
        records = db.execute("""SELECT d.id::text, s.request->'events'->0,
            s.id::text, s.config->>'snapshot_sha256', s.state->'journal'->0->>'intent_id'
            FROM discovery_drafts d JOIN shadow_shared_accounts s ON s.config->'members' ? d.id::text
            WHERE d.id = %s AND s.id = %s
              AND (s.config->'members'->(d.id::text)->>'revision')::int = %s
              AND s.state->'journal'->1->>'kind'='matched'
              AND s.state->'journal'->1->>'member'=d.id::text""",
            (match["draft"], match["account"], match["revision"])).fetchall()
        [(key,signal,account,snapshot,intent)] = records
        assert (snapshot, intent) == (match["snapshot"], match["intent"])
        draft,receipt = execution.draft_terms(db,key)
    assert draft["revision"]==1 and signal["market"]["revision"]=="7810021"
    peer = Receiver()
    sibling = save_draft(dict(draft,id="34954d16-fdb0-4af6-93c0-afe63b436848",address=partner(1),revision=0))
    subject = prepare(peer,[dict(id=key,terms_id=receipt),sibling],asset=signal["asset"],host=True,exposure="4.00",
                      rights=["increase","cancel","reduce","reconcile"],turnover="10.00")
    assert subject.wallet==peer.accounts[0].wallet
    now = signal["received_ms"]
    peer.venue = observation(peer,draft["address"],signal=signal,
        shadow=dict(account=account,snapshot=snapshot,intent=intent),
        book=dict(signal["book"],ask_size="2"),earliest_ms=now,latest_ms=now+5,
        expires_ms=now+5000,route_expires_ms=now+30000)
    alternative = peer.venue.model_copy(deep=True)
    alternative.signal.leader = sibling["address"]
    alternative.shadow = None
    original_offer = peer.opportunity
    def opportunity(subject,selected):
        return alternative if selected==sibling["id"] else original_offer(subject,selected)
    peer.opportunity = opportunity
    queued = peer.venue.model_copy(deep=True)
    queued.signal.id = "prior-buy"
    queued.shadow = None
    execution.reserve(peer,subject,key,queued)
    peer.lost = True
    original = peer.readback
    checks = iter(range(1,8))
    def readback(account,identity):
        step = next(checks)
        reply = original(account,identity)
        if step in (5,7):
            reply["terminal"] = True
            reply["fills"][0].update(state="confirmed",balance_verified=True)
            peer.owned = "2" if step==5 else "1"
            peer.serial += 1
        if step==7:
            peer.cash = "4.475010"
        if step==5:
            peer.cash = "3.99"
            peer.debits = [dict(venue_order=reply["venue_order"],trade=reply["fills"][0]["trade"],amount="1.010000")]
            when = now+1000
            book = dict(signal["book"],minimum="1",bid_size="1",source_ms=when,received_ms=when+5)
            sale = dict(signal,id="subsequent-sale",side="SELL",shares="2",price="0.49",
                        source_ms=when,received_ms=when+5,book=book)
            peer.venue = observation(peer,draft["address"],signal=sale,book=book,
                earliest_ms=when+10,latest_ms=when+15,cash_min="0",
                expires_ms=when+5000,route_expires_ms=when+30000)
        return dict(reply,complete=step!=2)
    peer.readback = readback
    app = web.application(provider=PublicObservations)
    app.state.execution_peer = app.state.account_peer = peer
    return app


def verify_execution():
    from decimal import Decimal
    if not database_enabled("POLYSIA_TEST_DATABASE"):
        raise RuntimeError("Require isolated QA")
    match = matched_replay()
    with foundation.connect() as db:
        [(wallet,identity,approved,reserve,revision,paused,stopped,original)] = db.execute("""
            SELECT i.wallet,i.id,i.approved,i.reserve,a.revision,a.paused,a.stopped,s.state->'journal'->1
            FROM execution_intents i JOIN execution_accounts a USING(wallet)
            JOIN shadow_shared_accounts s ON s.config->'members' ? i.draft::text
            WHERE i.draft = %s AND s.id = %s
              AND s.state->'journal'->1->>'member'=i.draft::text AND i.source_action='buy' AND i.approved->'venue' ? 'shadow'
            """, (match["draft"], match["account"])).fetchall()
        assert (reserve,revision,paused,stopped)==(0,3,True,True)
        assert approved["subject"]["revision"]==2
        assert db.execute("""SELECT draft::text,approved->'subject'->>'revision' FROM execution_intents
            WHERE wallet=%s ORDER BY approved->'subject'->>'revision'""",(wallet,)).fetchall()==[
                (approved["draft"],"2"),(approved["draft"],"2"),(approved["draft"],"4")]
        assert original["order"]["size"]==approved["order"]["size"]=="5.50"
        assert original["gross_usd"] and Decimal(original["gross_usd"])+Decimal(original["fee_usd"])==Decimal("2.7775")
        events = [r[0] for r in db.execute("SELECT evidence FROM execution_events WHERE wallet=%s ORDER BY seq",(wallet,))]
        assert [event["kind"] for event in events]==[
            "provision","approved","withheld","approved","dispatch","native","control","fill","order","reconcile",
            "conflict","resolution","reconcile","reconcile","settled","order","reconcile",
            "approved","dispatch","native","fill","order","reconcile","control","settled","order","reconcile"]
        assert (events[0]["maximum"], events[0]["account_usd"])==("4.60","4.00")
        assert len({e["operation"] for e in events if e["kind"]=="reconcile"})==6
        assert events[5]["cancelled"] and events[19]["cancelled"]
        assert events[2]["reason"]=="Cancelled before dispatch"
        buy,sale = [e for e in events if e["kind"]=="settled"]
        assert (buy["side"],sale["side"])==("BUY","SELL")
        assert Decimal(buy["cost"])==Decimal("1.010000") and Decimal(buy["fee"])==Decimal("0.01")
        assert Decimal(buy["quantity"])-Decimal(sale["quantity"])==1
        assert Decimal(sale["cost"])+Decimal(sale["fee"])==Decimal("0.49")
        assert approved["source_action"]==original["source_id"] and str(identity)==approved["order"]["id"]
        from copy import deepcopy
        from polysia.execution_report import traces
        from polysia.execution import usage
        _,fills = usage(db,wallet)
        def traces_for(a):
            return traces(db,wallet,[(str(identity),a,"closed")],fills)[str(identity)]
        original_trace = traces_for(approved)
        assert original_trace.comparison.matched=="5.50" and original_trace.depth=="2"
        assert original_trace.comparison.depth=="11" and original_trace.attempts==1
        codes = set(original_trace.comparison.difference_codes)
        assert {"capital","currency","fees","depth_differs"} <= codes
        assert not codes.intersection({"book_differs","target_differs","unverified_result"})
        assert [link.change for link in original_trace.corrections]==["resolution"]
        unlinked = deepcopy(approved)
        del unlinked["venue"]["shadow"]
        absent = traces_for(unlinked)
        assert absent.comparison is None and not absent.reference_missing
        for field in ("revision","source","intent","account"):
            bad = deepcopy(approved)
            if field=="revision":
                bad["revision"] += 1
            if field=="source":
                bad["venue"]["signal"]["id"]="other"
            if field=="intent":
                bad["venue"]["shadow"]["intent"]=str(identity)
            if field=="account":
                bad["venue"]["shadow"]["account"]="invalid"
            broken = traces_for(bad)
            assert broken.reference_missing and broken.comparison is None
        assert traces_for(approved)==original_trace
        assert db.execute("SELECT count(*),sum(reserve) FROM execution_intents WHERE wallet=%s",(wallet,)).fetchone()==(3,0)


if __name__ == "__main__":
    from polysia import server
    server.launch("tests.installed_shadow:controlled")
