"""Exact fixed-entry reservations and causal Shadow book boundaries."""

from decimal import Decimal
from itertools import product
import unittest

from hypothesis import example, given, settings, strategies as st

from polysia.pricing import executable_price, fixed_entry
from polysia.shadow_evidence import validate_observation, validate_replay


class ShadowProperties(unittest.TestCase):
    def test_exact_copy_targets_and_binding_limits(self):
        from polysia.pricing import entry_target
        from polysia.research import CopySize

        def decide(mode, shares, cap="5", minimum="5", cash="50"):
            option = dict(mode=mode)
            if mode == "percentage":
                option["percent"] = "50"
            return entry_target(option, Decimal(cap), Decimal("0.50"), Decimal(minimum), shares, Decimal(cash))

        for mode, leader, target, total, allowed in [
            ("fixed", "9", "9.90", "4.999500", True), ("fixed", "11", "9.90", "4.999500", True),
            ("minimum", "9", "5", "2.525000", True),
            ("percentage", "9", "4.50", "2.272500", False), ("percentage", "11", "5.50", "2.777500", True),
            ("mirror", "9", "9", "4.545000", True), ("mirror", "11", "11", "5.555000", False),
            ("percentage", "11.02", "5.51", "2.782550", True),
        ]:
            with self.subTest(mode=mode, leader=leader):
                size, debit, reason = decide(mode, leader)
                self.assertEqual((size, debit, reason is None), (Decimal(target), Decimal(total), allowed))
        self.assertIsNotNone(decide("fixed", "9", cash="4.50")[2])
        self.assertEqual(decide("minimum", "9", minimum="10")[1:], (
            Decimal("5.050000"), "target exceeds all-in entry ceiling"))
        self.assertIsNone(decide("mirror", "9", cap="4.545000")[2])
        self.assertIsNotNone(decide("mirror", "9", cap="4.544999")[2])
        self.assertIsNotNone(decide("mirror", "9.005")[2])
        for invalid in ("0", "100", "-1", "99.9999999", "NaN"):
            with self.assertRaises(ValueError):
                CopySize(mode="percentage", percent=invalid)
        with self.assertRaises(ValueError):
            CopySize(mode="other")

    def test_each_observed_level_is_wholly_present_or_unavailable(self):
        metadata = dict(source_ms=1000, received_ms=1001, minimum="1", tick="0.01")
        event = dict(id="trade", asset="11", leader="0x" + "1" * 40, side="BUY", price="0.50",
                     shares="0.01", source_ms=999, received_ms=1002)
        omitted = object()
        keys = ("ask", "ask_size", "bid", "bid_size")
        fields = [(omitted, None, v) for v in ("0.50", "0", "0.49", "1000000000.00")]
        for values in product(*fields):
            book = metadata | {k: v for k, v in zip(keys, values, strict=True) if v is not omitted}
            row = dict(event, book=book)
            quoted = {k for k in keys if isinstance(book.get(k), str)}
            with self.subTest(book=book):
                if quoted in (set(), set(keys[:2]), set(keys[2:]), set(keys)):
                    validate_observation(row)
                    validate_replay([row])
                else:
                    with self.assertRaises(ValueError):
                        validate_observation(row)
                    with self.assertRaises(ValueError):
                        validate_replay([row])

    @settings(max_examples=150, derandomize=True, deadline=None)
    @given(cents=st.integers(1, 100_000_000), ticks=st.integers(1, 9999))
    @example(cents=2, ticks=1)  # Rounding the modeled fee down loses one microdollar.
    @example(cents=1, ticks=9999)
    @example(cents=101, ticks=5000)
    def test_reservation_covers_largest_affordable_whole_lot_including_fee(self, cents, ticks):
        budget = Decimal(cents).scaleb(-2)
        quantity, reserve = fixed_entry(budget, Decimal(ticks).scaleb(-4))
        lots = quantity * 100
        self.assertEqual(lots, int(lots))
        self.assertGreaterEqual(lots, 0)
        # One price tick times one 0.01-share lot is one microdollar.
        gross_micros = int(lots) * ticks
        charged_micros = reserve * 1_000_000 - gross_micros
        self.assertEqual(charged_micros, int(charged_micros))
        self.assertLessEqual(gross_micros, charged_micros * 100)
        self.assertGreater(gross_micros, (charged_micros - 1) * 100)
        self.assertLessEqual(reserve, budget)
        self.assertGreater((gross_micros + ticks) * 101, cents * 10_000 * 100)

    @settings(max_examples=100, derandomize=True, deadline=None)
    @given(source_lag=st.integers(-2, 30_002), processing_lag=st.integers(-2, 30_002),
           signal_age=st.integers(-2, 30_002))
    @example(source_lag=29_999, processing_lag=1, signal_age=30_000)
    @example(source_lag=29_999, processing_lag=2, signal_age=30_000)
    @example(source_lag=29_999, processing_lag=1, signal_age=30_001)
    @example(source_lag=-1, processing_lag=1, signal_age=30_000)
    @example(source_lag=1, processing_lag=-1, signal_age=30_000)
    @example(source_lag=1, processing_lag=2, signal_age=1)
    def test_later_sale_uses_causal_book_within_thirty_seconds(self, source_lag, processing_lag, signal_age):
        received = 1_800_000_100_000
        event = dict(side="SELL", price="0.50", received_ms=received, source_ms=received-signal_age)
        book = dict(bid="0.50", bid_size="1.00", tick="0.01", received_ms=received-processing_lag,
                    source_ms=received-processing_lag-source_lag)
        valid = (source_lag >= 0 and 0 <= processing_lag <= signal_age <= 30_000
                 and source_lag + processing_lag <= 30_000)
        for one_sided in (True, False):
            quote = book if one_sided else dict(book, ask="0.51", ask_size="1.00")
            price, reason = executable_price(event, quote, one_sided=one_sided)
            if valid:
                self.assertEqual((price, reason), (Decimal("0.50"), None))
            else:
                self.assertIsNone(price)
                self.assertIn("timing", reason)
