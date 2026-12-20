"""Source-clock and posting controls that need no operator database."""
from contextlib import nullcontext
from copy import deepcopy
from decimal import Decimal
from unittest import TestCase
from uuid import uuid4

from polysia import execution, execution_recovery, read_recovery
from polysia.preview import terms_id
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
        for case, ledger, error in (*receipt_variants(source, reply), *authority_variants(settled, reply)):
            with self.subTest(case=case):
                with self.assertRaisesRegex(ValueError, error) if error else nullcontext():
                    execution_recovery.verify_account(ledger["accounts"][0], ledger["events"], {key:ledger["intents"][0]},
                                                      {(draft,1):digest}, grants, 0)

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
