import unittest
from dataclasses import replace
from decimal import Decimal

from polysia.engine_probe import SyntheticIntent, simulate


class EngineProbeTests(unittest.TestCase):
    def test_fill_follows_approved_identity_and_quantity_across_two_quotes(self):
        intent = SyntheticIntent(intent_id="M0-SECOND-CASE", quantity=Decimal("3.00"))
        result = simulate(intent)
        self.assertEqual(result["intent_id"], result["client_order_id"])
        self.assertEqual(result["client_order_id"], "M0-SECOND-CASE")
        self.assertEqual(result["filled_quantity"], "3.00")
        self.assertEqual(result["fill_price"], "0.40")
        self.assertEqual(
            result["events"],
            ["OrderInitialized", "OrderSubmitted", "OrderAccepted", "OrderFilled"],
        )

    def test_underfunded_unapproved_and_unrepresentable_intents_fail_before_submission(
        self,
    ):
        for change in (
            {"approved": False},
            {"reserved_usd": Decimal("2.09")},
            {"limit_price": Decimal("0.419")},
            {"quantity": Decimal("4.999")},
            {"quantity": Decimal("NaN")},
            {"instrument_id": "COPY-YES.POLYMARKET"},
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                simulate(replace(SyntheticIntent(), **change))

    def test_non_crossing_limit_cannot_report_successful_fill(self):
        with self.assertRaisesRegex(RuntimeError, "completely filled"):
            simulate(SyntheticIntent(limit_price=Decimal("0.39")))
