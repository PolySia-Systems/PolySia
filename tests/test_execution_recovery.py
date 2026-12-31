"""Source-clock and posting controls that need no operator database."""
from contextlib import nullcontext
from copy import deepcopy
from decimal import Decimal
from unittest import TestCase
from uuid import uuid4

from polysia import execution, execution_recovery, read_recovery
from polysia.strategy_terms import terms_id
from tests.account_peer import Peer


def authority_variants(ledger, reply):
    """Use the original admission, including any earlier cancelled order and later controls."""
    key = reply["identity"]
    def variant():
        data = deepcopy(ledger)
        events = data["events"]
        account = data["accounts"][0]
        approval = next(r["approved"] for r in data["intents"] if r["id"] == key)
        dispatch = next(r["evidence"] for r in events if r["evidence"]["kind"] == "dispatch")
        return data, events, account["policy"], approval, dispatch

    for right in ("increase", "reconcile"):
        data, _, policy, _, _ = variant()
        policy["actions"].remove(right)
        yield right, data, "not authorized" if right == "increase" else "Reconciliation permission"
    for field, value, reason in (
        ("assets", ["88"], "Different account or grant"), ("route", str(uuid4()), "Executor route"),
        ("per_order", "2.019999", "Intersecting account limit"), ("loss", "2.019999", "Intersecting account limit"),
        ("turnover", "2.019999", "Intersecting account limit"), ("fees", "0.019999", "Fee allowance"),
        ("account_usd", "2.019999", "account money limit")):
        data, events, policy, _, _ = variant()
        policy[field] = value
        if field == "account_usd":
            events[0]["evidence"][field] = value
        yield field, data, reason
    data, events, policy, _, _ = variant()
    policy.update(per_order="2.020000", loss="2.020000", turnover="2.020000", fees="0.020000", account_usd="2.020000")
    events[0]["evidence"]["account_usd"] = policy["account_usd"]
    yield "exact limits", data, None

    for field in ("revision", "pause", "before", "equal", "after"):
        data, events, policy, approval, _ = variant()
        approved = next(r for r in events if r["intent"] == key and r["evidence"]["kind"] == "approved")
        tighten = next(r for r in events if r["evidence"]["kind"] == "control")
        control = tighten["evidence"]
        if field == "revision":
            approval["subject"]["revision"] = 0
        else:
            amount = "2.020000" if field == "equal" else "2.019999"
            control["request"]["maximum"] = policy["maximum"] = amount
            if field == "pause":
                control["request"].update(action="pause", maximum=None)
                control["paused"] = True
                policy["maximum"] = events[0]["evidence"]["maximum"]
            if field != "after":
                seq = [r["seq"] for r in events]
                events.remove(tighten)
                events.insert(events.index(approved), tighten)
                for row, number in zip(events, seq, strict=True):
                    row["seq"] = number
                approval["control"] = approved["evidence"]["control"] = control["revision"]
        approved["evidence"]["review"] = execution.approval_stamp(approval["subject"]["lifetime"], approval)
        yield field, data, {"revision":"Different account or grant", "pause":"not authorized",
                            "before":"Intersecting account limit"}.get(field)

    for field in ("subject", "future", "backwards", "expiry", "expired", "boundary"):
        data, _, policy, approval, dispatch = variant()
        if field == "subject":
            dispatch["route_check"]["subject"] = "user"
        elif field in ("future","boundary"):
            dispatch["route_check"]["observed_ms"] = dispatch["at"] + 1 if field == "future" else dispatch["earliest"]
        elif field == "backwards":
            dispatch["at"] = dispatch["earliest"] - 10
        else:
            dispatch["at"] = min(approval["venue"]["expires_ms"], policy["expires_ms"]) + (field == "expired")
        yield field, data, None if field == "boundary" else "dispatch evidence"
    # Keep route and mandate valid across the signal's inclusive lifetime.
    # Installed examples use the default age. The portable draft has a tighter one.
    for offset in (0, 1):
        data, events, policy, approval, dispatch = variant()
        venue = approval["venue"]
        age = approval["terms"].get("rules", {}).get("age_seconds", 30)
        boundary = venue["signal"]["source_ms"] + age * 1000
        venue["expires_ms"] = max(venue["expires_ms"], boundary + 2)
        approved = next(r["evidence"] for r in events if r["intent"] == key and r["evidence"]["kind"] == "approved")
        approved["review"] = execution.approval_stamp(approval["subject"]["lifetime"], approval)
        dispatch["at"] = boundary + offset
        yield "dispatch age +" + str(offset), data, "signal expired before dispatch" if offset else None
    for field in ("foreign actor", "host stop", "empty reference", "stop limit", "provision"):
        data, events, _, _, _ = variant()
        last = next(r for r in reversed(events) if r["evidence"]["kind"] == "control")
        if field == "provision":
            events[0]["evidence"]["revision"] = 99
        elif field == "empty reference":
            last["reference"] = ""
        elif field == "stop limit":
            last["evidence"]["request"]["maximum"] = "1"
        else:
            last["evidence"]["operator"] = "host" if field == "host stop" else str(uuid4())
        yield field, data, "provision" if field == "provision" else "control"


def receipt_variants(ledger, reply):
    """Extend the lost-reply history. Keep each outer journal key independent of its payload."""
    key, venue = reply["identity"], reply["venue_order"]
    native = next(r for r in ledger["events"] if r["evidence"]["kind"] == "native")
    trade = reply["fills"][0]["trade"]
    part = dict(kind="fill", side="BUY", trade=trade, venue_order=venue,
                quantity="1", price="0.50", fee="0.005", cost="0.505000")
    extra = dict(part, trade="part:2")
    terminal = dict(kind="order", terminal=True, cumulative="2", venue_order=venue)
    hard, soft = str(uuid4()), str(uuid4())
    report = dict(reply, cumulative="0", fills=[])
    dispute = dict(kind="conflict", reference=hard, reported=report, reason="Mismatch", requires_resolution=True)
    incomplete = dict(dispute, reference=soft, reported=dict(report, complete=False), requires_resolution=False)

    def history(*rows, disputed=False):
        result = deepcopy(ledger)
        claim = next(r for r in result["intents"] if r["id"] == key)
        claim.update(status="disputed" if disputed else "closed",
                     reserve="2.020000" if disputed else "0.000000")
        events = result["events"]
        for reference, entry in rows:
            events.append(dict(native, reference=reference, seq=events[-1]["seq"]+1, evidence=entry))
        return result

    postings = [(kind + ":" + venue + ":" + f["trade"], dict(f, kind=kind))
                for f in (extra, part) for kind in ("fill", "settled")]
    order = ("order:" + str(uuid4()), terminal)
    valid = history(*postings, order)
    yield "split", valid, None
    changed = deepcopy(valid)
    changed["events"][-2]["evidence"]["kind"] = "void"
    yield "settlement", changed, "posting reference"
    # Keep the child unsettled so no second copy of its ID can mask the defect.
    pending = history(postings[0], *postings[2:], order)
    next(r for r in pending["intents"] if r["id"] == key)["status"] = "settling"
    yield "pending split", pending, None
    for alias in ("", "&", "other"):
        changed = deepcopy(pending)
        changed["events"][-4]["evidence"]["trade"] = alias
        yield "child " + repr(alias), changed, "posting reference"
    changed = deepcopy(pending)
    child = changed["events"][-4]
    child["reference"] = "fill:" + venue + ":&"
    child["evidence"]["trade"] = "&"
    yield "invalid even with matching key", changed, "posting reference"
    zero = history((order[0], dict(terminal, cumulative="0")))
    event = next(r["evidence"] for r in zero["events"] if r["evidence"]["kind"] == "native")
    event["result"].update(events=["OrderSubmitted", "OrderCanceled"], fills=[])
    yield "zero", zero, None
    changed = deepcopy(zero)
    changed["events"][-1]["evidence"]["venue_order"] = ""
    yield "empty venue", changed, "venue order"
    a, b = ("conflict:" + hard, dispute), ("conflict:" + soft, incomplete)
    yield "hard", history(a, disputed=True), None
    redacted = dict(dispute, reported=None, coverage=[True, True])
    yield "foreign", history((a[0], redacted), disputed=True), None
    yield "foreign downgrade", history((a[0], dict(redacted, requires_resolution=False)), disputed=True), "classification"
    yield "downgrade", history((a[0], dict(dispute, requires_resolution=False)), disputed=True), "classification"
    resolve = ("resolved:" + soft, dict(kind="resolution", conflict=soft))
    yield "soft repair", history(b, *postings, order, resolve), None
    yield "replacement", history(a, b, *postings, order, resolve), "unresolved conflict"
    unfinished = history(a, *postings, order)
    next(r for r in unfinished["intents"] if r["id"] == key)["status"] = "disputed"
    yield "dropped resolution", unfinished, "Missing dispute resolution"
    yield "wrong resolution", history(b, *postings, order, ("resolved:" + hard, resolve[1])), "resolution reference"


class StoppedSource(TestCase):
    def test_explicit_capacity_is_cumulative_and_finite(self):
        from types import SimpleNamespace
        from polysia import execution_host as host
        config = dict(wallet="0x"+"1"*40,slug="first",outcome=0,asset="8090",maximum="500",fees="2",
            per_order="4",entries=128,minutes=1440,manual=False,automatic=True,reductions=True,
            additional=[dict(slug=str(i)*80,outcome=0,asset=str(8090+i),when_open=True) for i in range(1,16)])
        scope = host.FixedScope.model_validate(config)
        scope.check()
        self.assertLess(len(scope.model_dump_json()),8192)
        for change in (dict(minutes=1441),dict(entries=129),dict(additional=config["additional"]*2)):
            with self.assertRaises(ValueError):
                host.FixedScope.model_validate(config|change)
        grant = SimpleNamespace(entries=128,per_order="4",turnover="500",maximum="500",loss="500",
                                account_usd=None,fees="2")
        entries = [(str(i),None,"closed",0,dict(order=dict(side="BUY"),max_fee="0.01")) for i in range(128)]
        fills = {k:{"t":dict(kind="settled",side="BUY",cost="2")} for k,*_ in entries}
        def capacity(n):
            return execution.headroom(grant,entries[:n],fills,used=Decimal(2*n),available=Decimal(500),unposted=0)
        capacity(127).check(False,Decimal(2),Decimal("0.01"))
        with self.assertRaisesRegex(ValueError,"exhausted"):
            capacity(128).check(False,Decimal(2),Decimal("0.01"))
        self.assertEqual(capacity(128).fee,Decimal("0.72"))

    def test_exit_headroom_includes_the_entry_and_each_remaining_lot(self):
        from types import SimpleNamespace
        buy = dict(order=dict(id="new",side="BUY",signed={"amount":"2"},minimum="1",
                              book={"ask":"0.5","bid":"0.49"},fee_rate="0.02"),
                   venue=dict(cash_min="1"),origin="manual",instruction={},reserve="2.04",max_fee="0.04")
        def verify(*,count=2,fees="0.06",turnover="6.04",single="4"):
            grant = SimpleNamespace(actions=["increase","reduce"],per_order=single,turnover=turnover)
            room = SimpleNamespace(remaining=count,fee=Decimal(fees))
            execution.exit_capacity(grant,[],{},room,buy)
        verify()
        for field,value,reason in (("count",1,"instruction"),("single","3.99","per-order"),
                ("fees","0.059999","fee"),("turnover","6.039999","turnover")):
            with self.subTest(field=field), self.assertRaisesRegex(ValueError,reason):
                verify(**{field:value})
        # A cash order may settle at a better price. Check each constraint in isolation
        # on the actual closed quantity and on review of the successor.
        identity = str(uuid4())
        buy.update(mandate=str(uuid4()),run=str(uuid4()))
        buy["order"].update(id=identity,asset="12")
        history = [(identity,None,"closed",Decimal(0),buy)]
        fills = {identity:{"first":dict(kind="settled",side="BUY",quantity="3",price="0.40",cost="1.2144"),
                           "second":dict(kind="settled",side="BUY",quantity="2",price="0.40",cost="0.8096")}}
        for policy in ("manual","copied","protective"):
            purchase = deepcopy(buy)
            if policy!="manual":
                purchase.update(origin="copy",terms=dict(policy="exit_on_later_sale" if policy=="copied"
                    else "hold_to_resolution",rules={"stop_loss":"10"}))
            history[0] = identity,None,"closed",Decimal(0),purchase
            original = dict(actions=["increase","reduce"],per_order="6",turnover="20",fees="1",entries=4)
            lots = execution.settled_lots(history,fills)
            for field,value,index in (("per_order","4",1),("turnover","6.04",2),("fees","0.06",3),("entries",1,0)):
                grant = SimpleNamespace(**(original|{field:value}))
                coverage = execution.exit_coverage(grant,history,fills)
                self.assertEqual(coverage.holds,[execution.EXIT_HOLDS[index]])
                self.assertEqual(coverage.lots,{identity:"5"})
                self.assertEqual((Decimal(coverage.turnover),Decimal(coverage.fees)),(Decimal("7.024"),Decimal(".065")))
                with self.assertRaises(execution.Withheld):
                    execution.handover_capacity(history,fills,lots,grant.entries,grant.per_order,grant.turnover,grant.fees)
                with self.assertRaises(execution.Withheld):
                    execution.exit_capacity(grant,history,fills,
                        SimpleNamespace(remaining=grant.entries-1,fee=Decimal(grant.fees)-Decimal(".04")),buy)
            self.assertFalse(execution.exit_coverage(SimpleNamespace(**original),history,fills).holds)
            execution.handover_capacity(history,fills,lots,2,"5","7.024","0.065")
        buy["order"]["book"]["ask"] = "0.40"
        with self.assertRaisesRegex(ValueError,"per-order"):
            verify()

    def test_expiry_needs_the_original_grant_and_source_clock(self):
        value = dict(Peer().accounts[0].model_dump(), revision=2, status="readable",
                     paused=False, operation=str(uuid4()), expires="2026-01-01T01:00:00+01:00")
        boundary = 1767225600000
        with self.assertRaises(ValueError):
            read_recovery.terminal(value, boundary - 1)
        expired = read_recovery.terminal(value, boundary)
        self.assertEqual(expired, dict(value, revision=3, status="expired"))
        self.assertEqual(read_recovery.terminal(expired, boundary + 1), expired)
        with self.assertRaises(ValueError):
            read_recovery.terminal(expired, boundary - 1)
        for status in ("pending", "revoking", "changed"):
            with self.subTest(status=status), self.assertRaises(ValueError):
                read_recovery.terminal(dict(value, status=status), boundary + 1)

    def test_journal_references_and_dispute_transitions(self):
        peer = Peer().accounts[0]
        lifetime, grant, mandate, key, draft, route = (str(uuid4()) for _ in range(6))
        terms = dict(id=draft, revision=1, name="Test", address=peer.wallet,
                     budget_usd="3.00", entry_usd="2.02", policy="hold_to_resolution")
        from tests.test_strategy_policy import RULE
        from polysia.strategy_models import CopyRules
        terms["rules"] = CopyRules.model_validate(dict(RULE, age_seconds=1)).model_dump(exclude_unset=True)
        digest = terms_id(terms)
        policy = dict(wallet=peer.wallet, session=peer.session, signer=peer.signer, environment="isolated",
                      network="Polygon", reference=mandate, generation=1, route=route, expires_ms=10000,
                      entries=1, maximum="3", per_order="3", turnover="3", loss="3", fees="0.02",
                      assets=["77"], strategies={draft:digest}, actions=["increase","reconcile"])
        account = dict(wallet=peer.wallet, owner_ref="owner", policy=policy, lifetime=lifetime,
                       stopped=True, paused=True, generation=2, revision=3)
        subject = dict(wallet=peer.wallet, session=peer.session, lifetime=lifetime, revision=1)
        signal = dict(id="buy", asset="77", source_ms=1, received_ms=2, condition="0x"+"1"*64,
                      outcome_index=0, leader=peer.wallet, side="BUY", price="0.50", shares="11")
        book = dict(ask="0.50", bid="0.49", tick="0.01", minimum="1", ask_size="2", bid_size="20",
                    source_ms=10, received_ms=20)
        check = dict(route=route, subject="executor_egress", blocked=False, observed_ms=99)
        venue = execution.Venue.model_validate(dict(environment="isolated", route=route, generation=1,
            restriction=check, route_expires_ms=11000, status="open", book=book, signal=signal, fee_rate="0.02",
            cash_min="1", earliest_ms=100, latest_ms=105, expires_ms=10000, quantity_bound=True))
        order = dict(id=key, asset="77", side="BUY", size="4.00", limit="0.50", book=book, book_model="L2_MBP")
        approval = dict(order=order, generation=1, reserve="2.020000", max_fee="0.020000", control=1,
                        subject=subject, wallet=peer.wallet, draft=draft, revision=1, terms=terms,
                        terms_id=digest, source_action="buy", position_id=key, condition=signal["condition"],
                        venue=venue.model_dump(exclude_unset=True), grant_revision=grant, mandate=mandate,
                        mode="live", environment="isolated", currency="pUSD", available="3", window=None)
        claim = dict(id=key, draft=draft, source_action="buy", approved=approval)
        events = []

        def add(reference, kind, intent=key, **values):
            events.append(dict(seq=len(events)+1, intent=intent, wallet=peer.wallet, reference=reference,
                               evidence=dict(kind=kind, **values)))

        add(mandate, "provision", None, grant_revision=grant, maximum="3", revision=1, account_usd=None)
        add("approved:"+key, "approved", control=1, review=execution.approval_stamp(lifetime, approval))
        add("dispatch:"+key, "dispatch", generation=1, quantity="4", price="0.50",
            route_check=check, earliest=100, at=105)
        add("native:"+key, "native", cancelled=True, result=dict(status="CANCELED",
            events=["OrderSubmitted","OrderFilled","OrderCanceled"],
            fills=[dict(trade_id="t", size="2", price="0.50", fee="0.010000")]))
        add(str(uuid4()), "control", None, operator="owner", revision=2, paused=False, stopped=False, withheld=[],
            request=dict(revision=1, action="tighten", session=peer.session, maximum="3"))
        add(str(uuid4()), "control", None, operator="owner", revision=3, paused=True, stopped=True, withheld=[],
            request=dict(revision=2, action="stop", session=peer.session, maximum=None))
        grants = {grant:("owner", dict(peer.model_dump(), status="revoked", revision=2, operation=grant, paused=True))}
        reply = dict(wallet=peer.wallet, session=peer.session, identity=key, asset="77", currency="pUSD",
                     condition=signal["condition"], venue_order=str(uuid4()), terminal=True, complete=True,
                     authoritative=True, fills=[dict(trade="t")])
        source = dict(accounts=[account], events=events, intents=[claim])
        _, settled, _ = next(receipt_variants(source, reply))
        temporal = set()
        for case, ledger, error in (*receipt_variants(source, reply), *authority_variants(settled, reply)):
            with self.subTest(case=case):
                rows = ledger["events"]
                with self.assertRaisesRegex(ValueError, error) if error else nullcontext():
                    execution_recovery.verify_account(ledger["accounts"][0], rows, {key:ledger["intents"][0]},
                                                      {(draft,1):digest}, grants, 0)
                for row in rows:
                    request = row["evidence"].get("request", {})
                    if request.get("maximum") in ("2.019999", "2.020000"):
                        approved = next(r["seq"] for r in rows if r["evidence"]["kind"] == "approved")
                        dispatched = next(r["seq"] for r in rows if r["evidence"]["kind"] == "dispatch")
                        when = "prior" if row["seq"] < approved else "later" if row["seq"] > dispatched else "queued"
                        temporal.add((when, request["maximum"], error is None))
        self.assertEqual(temporal, {("prior", "2.019999", False), ("prior", "2.020000", True),
                                    ("later", "2.019999", True)})
        self.check_fractional_exit(settled, key, grants, draft)

    def check_fractional_exit(self, ledger, key, grants, draft):
        # The same two owned units and the same two sold by the leader can
        # authorize a different quantity when the leader's opening differs.
        from tests.test_strategy_policy import RULE
        data = deepcopy(ledger)
        account, = data["accounts"]
        policy = account["policy"]
        policy.update(actions=["increase", "reduce", "reconcile"], fees="1", turnover="10", per_order="3")
        buy, = data["intents"]
        a = buy["approved"]
        a["terms"].update(policy="exit_on_later_sale", rules=dict(RULE, fraction_sold=True))
        digest = policy["strategies"][draft] = a["terms_id"] = terms_id(a["terms"])
        events = data["events"]
        events[1]["evidence"]["review"] = execution.approval_stamp(account["lifetime"], a)
        stop = next(r for r in events if r["evidence"].get("request", {}).get("action") == "stop")
        events.remove(stop)
        identity = str(uuid4())
        signal = dict(a["venue"]["signal"], id="exit", side="SELL", shares="2", price="0.49",
                      source_ms=200, received_ms=201, contiguous=True, before_shares="2")
        book = dict(a["order"]["book"], source_ms=202, received_ms=203)
        route = dict(a["venue"]["restriction"], observed_ms=204)
        sell = dict(a, opening=key, owned="2", source_action="exit", reserve="0", max_fee="0.010000",
                    control=2, protective=False, trigger_bid=None, exit_reason="later leader sale",
                    position_before=dict(acquired="2", cost="1.010000", remaining="2"),
                    venue=dict(a["venue"], cash_min="0", signal=signal, book=book, earliest_ms=205, latest_ms=206, restriction=route),
                    order=dict(a["order"], id=identity, side="SELL", size="2.00", limit="0.49", book=book))
        exit_row = dict(buy, id=identity, approved=sell, source_action="exit")
        native = dict(kind="native", cancelled=True, result=dict(status="CANCELED",
                      events=["OrderSubmitted","OrderCanceled"], fills=[]))
        approved = dict(kind="approved", control=2)
        dispatch = dict(kind="dispatch", route_check=route, earliest=205, at=206, generation=1, quantity="2", price="0.49")
        order = dict(kind="order", terminal=True, cumulative="0", venue_order=str(uuid4()))
        for entry in (approved, dispatch, native, order):
            suffix = str(uuid4()) if entry is order else identity
            events.append(dict(intent=identity, wallet=account["wallet"], reference=entry["kind"]+":"+suffix, evidence=entry))
        events.append(stop)

        def check(before, error=None):
            for seq, row in enumerate(events, 1):
                row["seq"] = seq
            signal["before_shares"] = before
            approved["review"] = execution.approval_stamp(account["lifetime"], sell)
            with self.assertRaisesRegex(ValueError, error) if error else nullcontext():
                execution_recovery.verify_account(account, events, {key:buy, identity:exit_row}, {(draft,1):digest}, grants, 0)

        def fill(size, maximum, fee, proceeds):
            venue = order["venue_order"]
            sell["order"]["size"] = dispatch["quantity"] = order["cumulative"] = size
            sell["max_fee"] = maximum
            trade = dict(trade_id="exit", size=size, price="0.49", fee=fee)
            native.update(cancelled=False, result=dict(status="FILLED", events=["OrderSubmitted","OrderFilled"], fills=[trade]))
            for row in postings:
                row["evidence"].update(trade="exit", side="SELL", venue_order=venue, quantity=size,
                                       price="0.49", fee=fee, cost=proceeds)

        # A zero-fill cancellation still needs authority for the full order.
        check("2")
        check("4", "reduction quantity")
        check("2")
        postings = [dict(events[-2], reference=kind+":"+order["venue_order"]+":exit", evidence=dict(kind=kind))
                    for kind in ("fill", "settled")]
        events[-2:-2] = postings
        fill("2.00", "0.010000", "0.009996", "0.970004")
        check("2")
        check("4", "reduction quantity")
        check("2")

        prior = dict(signal, id="small", shares="1", before_shares="5", source_ms=150, received_ms=151)
        observation = dict(intent=key, wallet=account["wallet"], reference="leader-sale:"+str(uuid4()),
                           evidence=dict(kind="leader_sale", signal=prior, reason="Below minimum"))
        events.insert(-1, observation)
        check("2", "No remaining attributed inventory")
        events.remove(observation)

        # A prior sale of 1/5 followed by 2/4 permits 1.20 instead of 1.00.
        fill("1.00", "0.005000", "0.004998", "0.485002")
        check("4")
        fill("1.20", "0.006000", "0.005998", "0.582002")
        check("4", "reduction quantity")
        sale_start = next(i for i, row in enumerate(events) if row["intent"] == identity)
        events.insert(sale_start, observation)
        check("4")
        events.remove(observation)
        for kind in ("fill", "settled", "order"):
            index = next(i for i, row in enumerate(events) if row["evidence"]["kind"] == kind
                         and row["intent"] == key)
            events.insert(index, observation)
            with self.subTest(before=kind):
                check("4", "Reconcile every outstanding order")
            events.remove(observation)
        events.insert(sale_start, observation)
        check("4")

        # A follower cannot consume the opening's execution again under a
        # different action or fragment arrangement. Keep the economics fixed.
        original = a["venue"]["signal"]
        prior["id"] = original["id"]
        check("4", "already claimed")
        prior["id"] = "small"
        for parts, error in (("ABC", None), ("AAC", "already claimed"), ("ABA", "already claimed"),
                             ("ABB", "already claimed"), ("ABC", None)):
            for action, part in zip((original, prior, signal), parts, strict=True):
                action["fragments"] = [dict(id=part, shares=action["shares"], price=action["price"],
                                            source_ms=action["source_ms"])]
            events[1]["evidence"]["review"] = execution.approval_stamp(account["lifetime"], a)
            with self.subTest(fragments=parts):
                check("4", error)
        part = dict(signal["fragments"][0], shares="1")
        signal["fragments"] = [part, dict(part, id="A")]
        check("4", "already claimed")
        signal["fragments"][1]["id"] = "D"
        check("4")
        for action in (original, prior, signal):
            del action["fragments"]
        events[1]["evidence"]["review"] = execution.approval_stamp(account["lifetime"], a)

        # Older journals can contain equivalent terminal totals in different
        # decimal formats. A dispute can reopen the order, a repeat cannot.
        later = dict(prior, id="later", before_shares="2", source_ms=250, received_ms=251)
        events.insert(-1, dict(observation, reference="leader-sale:"+str(uuid4()),
                               evidence=dict(observation["evidence"], signal=later)))
        check("4")
        repeated = dict(events[-3], reference="order:"+str(uuid4()), evidence=dict(order, cumulative="1.2"))
        events.insert(-2, repeated)
        check("4")
        dispute = str(uuid4())
        events.insert(-2, dict(repeated, reference="conflict:"+dispute,
            evidence=dict(kind="conflict", reference=dispute, reason="Foreign", reported=None,
                          coverage=[True, True], requires_resolution=True)))
        resolution = dict(repeated, reference="resolved:"+dispute, evidence=dict(kind="resolution", conflict=dispute))
        events.insert(-1, resolution)
        check("4", "Reconcile every outstanding order")
        events.remove(resolution)
        events.insert(-2, resolution)
        check("4")

    def test_partial_terminal_dispute_and_void_preserve_trade_ownership(self):
        order = dict(side="BUY", size="4.00", limit="0.50", book=dict(tick="0.01"))
        approval = dict(order=order, generation=1, reserve="2.020000", max_fee="0.020000", venue=dict(route="A"))
        row = dict(id="original", approved=approval)
        result = dict(events=["OrderSubmitted", "OrderFilled", "OrderCanceled"], status="CANCELED",
                      fills=[dict(trade_id="t", size="2", price="0.50", fee="0.010000")])
        events = [dict(kind="dispatch", generation=1, price="0.5000", quantity="4",
                       route_check=dict(route="A", blocked=False)),
                  dict(kind="native", result=result, cancelled=True)]
        venue = str(uuid4())
        trade = dict(kind="fill", trade="t", venue_order=venue, price="0.50",
                     quantity="2", fee="0.010000", cost="1.010000", side="BUY")
        partial = dict(kind="order", terminal=False, cumulative="2", venue_order=venue)
        terminal = dict(partial, terminal=True)

        def check(status, balance):
            actual = execution_recovery.commitment(row, events, {})
            self.assertEqual(actual[:2], (status, Decimal(balance)))

        # Order completion, venue coverage and final settlement are independent.
        native = events[1]
        submitted, filled, cancelled = result["events"]
        executed = result["fills"][0]
        closed = [trade, dict(trade, kind="settled"), terminal]
        for status, sequence, flag in (
            ("FILLED", result["events"], True),
            ("FILLED", [submitted, filled], False),
            ("CANCELED", [submitted, filled], False),
            ("CANCELED", result["events"], False),
            (None, result["events"], True),
            ("ACCEPTED", result["events"], True),
            ("CANCELED", [submitted, cancelled, filled], True),
            ("CANCELED", [submitted, filled, cancelled, cancelled], True),
            ("CANCELED", [submitted, "OrderRejected", filled, cancelled], True),
            ("CANCELED", [submitted, filled, filled, cancelled], True),
        ):
            changed = dict(result, status=status, events=sequence)
            if status is None:
                del changed["status"]
            with self.subTest(status=status, events=sequence, flag=flag), self.assertRaises(ValueError):
                execution_recovery.commitment(row, [events[0], dict(native, result=changed, cancelled=flag), *closed], {})

        def verify(receipt, flag, posted, expected):
            proof = [events[0], dict(native, result=receipt, cancelled=flag), *posted]
            self.assertEqual(execution_recovery.commitment(row, proof, {})[:2], expected)

        verify(result, True, closed, ("closed", Decimal(0)))
        verify(dict(result, events=[submitted, cancelled], fills=[]), True,
               [dict(terminal, cumulative="0")], ("closed", Decimal(0)))
        full = dict(status="FILLED", events=["OrderInitialized", submitted, "OrderAccepted", filled, filled],
                    fills=[executed, dict(executed, trade_id="u")])
        verify(full, False, [], ("uncertain", Decimal("2.02")))
        verify(full, False, [trade, partial], ("partial", Decimal("1.01")))
        verify(full, False, [trade, dict(trade, trade="u"), dict(terminal, cumulative="4")],
               ("settling", Decimal(0)))
        with self.assertRaises(ValueError):
            verify(dict(full, fills=[executed, executed]), False, [], None)
        with self.assertRaises(ValueError):
            verify(dict(full, status="CANCELED", events=full["events"] + [cancelled]), True, [], None)
        first = dict(trade, quantity="1", fee="0.005", cost="0.505")
        second = dict(first, trade="more")
        verify(result, True, [first, second, partial, terminal], ("settling", Decimal(0)))
        for parts in ([dict(first, trade="unknown"), second],
                      [dict(first, fee="0.004", cost="0.504"), dict(second, fee="0.006", cost="0.506")],
                      [first, dict(partial, cumulative="1"), second]):
            with self.subTest(parts=parts), self.assertRaises(ValueError):
                verify(result, True, [*parts, terminal], None)

        check("uncertain", "2.02")
        events.extend([trade, partial])
        check("partial", "1.01")
        events.append(terminal)
        check("settling", "0")
        events.append(dict(trade, kind="void"))
        check("closed", "0")
        events.append(dict(kind="conflict", reference="review"))
        check("disputed", "0")
        events.append(dict(kind="resolution", conflict="review"))
        check("closed", "0")
        for extra in (dict(trade, kind="settled"), partial, dict(terminal, venue_order=str(uuid4()))):
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                execution_recovery.commitment(row, events + [extra], {})
        for field in ("cost", "price", "fee", "quantity"):
            changed = deepcopy(events)
            changed[2][field] = "0"
            with self.subTest(field=field), self.assertRaises(ValueError):
                execution_recovery.commitment(row, changed, {})
