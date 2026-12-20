"""Source-clock and posting controls that need no operator database."""
from copy import deepcopy
from decimal import Decimal
from unittest import TestCase
from uuid import uuid4

from polysia import execution_recovery, read_recovery
from tests.account_peer import Peer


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
