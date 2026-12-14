"""Exact fixed-entry reservations and causal Shadow book boundaries."""

from decimal import Decimal
from itertools import product
import unittest

from hypothesis import example, given, settings, strategies as st

from polysia.pricing import executable_price, fixed_entry
from polysia.shadow_evidence import validate_observation, validate_replay


class ShadowProperties(unittest.TestCase):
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
    @given(source_lag=st.integers(-2, 30_002), processing_lag=st.integers(-2, 30_002))
    @example(source_lag=29_999, processing_lag=1)
    @example(source_lag=29_999, processing_lag=2)
    @example(source_lag=-1, processing_lag=1)
    def test_later_sale_uses_causal_book_within_thirty_seconds(self, source_lag, processing_lag):
        received = 1_800_000_100_000
        event = dict(side="SELL", price="0.50", received_ms=received, source_ms=received - 30_002)
        book = dict(bid="0.50", bid_size="1.00", tick="0.01", received_ms=received-processing_lag,
                    source_ms=received-processing_lag-source_lag)
        price, reason = executable_price(event, book, one_sided=True)
        valid = source_lag >= 0 and processing_lag >= 0 and source_lag + processing_lag <= 30_000
        if valid:
            self.assertEqual((price, reason), (Decimal("0.50"), None))
        else:
            self.assertIsNone(price)
            self.assertIn("timing", reason)
