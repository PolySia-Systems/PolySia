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
        from polysia.strategy_models import CopySize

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

    def test_independent_execution_terms_and_exact_shortage(self):
        from unittest.mock import Mock, patch
        from polysia import shadow_cycle as cycle, shadow_store as store

        db = Mock()
        terms = dict(leader="0x"+"1"*40, budget=Decimal("10"), entry=Decimal("5.00"),
                     policy="hold_to_resolution", start_ms=1000)
        with patch.object(store, "validate_mode"), patch.object(store, "required_package_version", return_value="test"):
            for source in ("public", "replay"):
                with self.assertRaisesRegex(ValueError, "advanced rules"):
                    store.create(db, **terms, source=source,
                                 rules=dict(version=1, scope="all", clock="recorded", price_max="0.40"))
            for sizing in (dict(mode="percentage", percent="50"), dict(mode="mirror")):
                with self.assertRaisesRegex(ValueError, "recorded"):
                    store.create(db, **terms, source="public", sizing=sizing)
            db.execute.assert_not_called()
            run = store.create(db, **terms, source="replay", sizing=dict(mode="minimum"))
        config, initial = [v.obj for v in db.execute.call_args_list[0].args[1][1:]]
        book = dict(source_ms=2000, received_ms=2000, ask="0.50", ask_size="20", bid="0.49",
                    bid_size="20", minimum="5", tick="0.01")
        event = dict(id="buy", asset="77", side="BUY", received_ms=2000, source_ms=2000,
                     price="0.50", shares="10", book=book)
        db.execute.side_effect = lambda sql, params: Mock(fetchone=lambda: (0,) if "count(*)" in sql else None)
        for cash in ("3.00", "2.525000", "2.524999"):
            state = dict(initial, cash=cash)
            db.reset_mock()
            result = cycle.decide(db, run, config, state, event, False)
            if cash != "2.524999":
                self.assertIsNone(result)
                self.assertEqual(Decimal(state["reserved"]), Decimal("2.525000"))
                continue
            self.assertEqual(result, cycle.CashShortfall(cash, "2.525000", "target exceeds remaining spendable cash"))
            self.assertIsNone(state["pending"])
            self.assertEqual(state["reserved"], "0")
            self.assertFalse(any("INSERT" in call.args[0] for call in db.execute.call_args_list))
            cycle.journal_skip(db, run, event, result)
            self.assertEqual(db.execute.call_args.args[1][-1].obj, dict(source_id="buy", **result._asdict()))
        for mask in range(32):
            state = dict(disputes={"a": 1} if mask & 1 else {}, intent_limit=bool(mask & 2),
                         capacity_reached=bool(mask & 4), paused=bool(mask & 8), gap=bool(mask & 16))
            reason = cycle.resume_blocker(state)
            self.assertEqual(bool(reason), bool(mask & 7))
            if mask & 1:
                self.assertIn("disputed", reason)

    def test_sale_shape_decimal_bounds_and_frozen_notice_identity(self):
        from polysia.shadow_evidence import IgnoredSale, SaleNotice, SourceTrade

        sale = dict(id="sale", asset="2", leader="0x" + "1" * 40, side="SELL",
                    price="000.57000000000", shares="1000000000.00", source_ms=5, received_ms=11,
                    book=dict(source_ms=3, received_ms=4, minimum="1.00", tick="0.00010",
                              ask="0.59000", ask_size="0.00", bid=None))
        partial = {k: v for k, v in sale.items() if k != "shares"}
        frozen = dict(sale, sale_policy="hold_to_resolution")
        for raw, kind in ((sale, SourceTrade), (partial, SaleNotice), (frozen, IgnoredSale)):
            delivery, = validate_replay([raw])
            self.assertIs(type(delivery), kind)
            self.assertEqual(delivery.model_dump(exclude_unset=True), raw)
            validate_observation(raw)
            if kind is SourceTrade:
                validate_observation(raw, sale_policy=True)
            else:
                with self.assertRaises(ValueError):
                    validate_observation(raw, sale_policy=True)
        for changes in (dict(price=None), dict(price="0.0000000000"), dict(price="0.123456789"),
                        dict(shares="1000000000.01"), dict(shares=None), dict(shares="0"),
                        dict(sale_policy=None), dict(book=dict(sale["book"], minimum="00.000")),
                        dict(book=dict(sale["book"], tick="0.00001")),
                        dict(book=dict(sale["book"], ask_size="0.001"))):
            with self.subTest(changes=changes):
                with self.assertRaises(ValueError):
                    validate_observation(sale | changes)
                with self.assertRaises(ValueError):
                    validate_replay([sale | changes])
        other = dict(sale, side="UNSUPPORTED")
        validate_observation(other, sale_policy=True)
        with self.assertRaises(ValueError):
            validate_replay([other])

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
