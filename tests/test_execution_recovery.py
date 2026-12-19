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
