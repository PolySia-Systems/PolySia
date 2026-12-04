"""Exercise independent later-sale capacity through PostgreSQL and the native matcher."""

import os
import unittest
from decimal import Decimal
from unittest.mock import patch

from polysia import foundation
from polysia.shadow import replay, report
from polysia.shadow_cycle import control, observe, recover
from polysia.shadow_store import create
from test_shadow_sale import LEADER, START, trade


@unittest.skipUnless(os.getenv("POLYSIA_SHADOW_TEST_DB") == "1", "requires isolated PostgreSQL")
class PositionCapacity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        foundation.initialize_schema()

    def new(self):
        with foundation.connect() as db:
            return create(db, leader=LEADER, budget=Decimal("1000"), entry=Decimal("2.02"),
                          policy=3, source="replay", start_ms=START)

    def test_sustained_entries_and_reserved_native_exit_recovery(self):
        run = self.new()
        def action(seq, side, asset, **kwargs):
            return trade(seq, side, asset=str(asset), condition=f"0x{asset:064x}", **kwargs)
        for i in range(1, 65):
            row = action(i, "BUY" if i <= 33 else "SELL", i if i <= 33 else i - 33)
            self.assertEqual(replay(run, [row])["decisions"], ["recorded"])
        # Exactly the previously refused 65th approval. Crash after durable approval.
        partial = action(65, "SELL", 32, liquidity="1")
        self.assertEqual(observe(run, partial), "recorded")
        self.assertIsNone(report(run, export=True)["intents"][-1]["result"])
        self.assertEqual(recover(run)["fills"][0]["size"], "1.00")
        self.assertEqual(recover(run), "idle")
        self.assertEqual(observe(run, partial), "duplicate")
        self.assertIn("delay", observe(run, action(66, "SELL", 32, source=33)))
        self.assertIn("no executable bid", observe(run, action(67, "SELL", 32, liquidity="0")))
        for i in range(68, 71):
            self.assertEqual(replay(run, [action(i, "SELL", 32, liquidity="1")])["decisions"], ["recorded"])
        self.assertIn("next window", observe(run, action(71, "SELL", 32)))
        self.assertEqual(replay(run, [action(72, "SELL", 33)])["decisions"], ["recorded"])
        self.assertEqual(replay(run, [action(601, "SELL", 32)])["decisions"], ["recorded"])
        snapshot = report(run, export=True)
        self.assertEqual(len(snapshot["intents"]), 70)
        self.assertEqual(sum(len(row["result"]["fills"]) for row in snapshot["intents"]), 67)
        nonfills = [row for row in snapshot["intents"] if not row["result"]["fills"]]
        self.assertEqual([row["intent"]["source_id"] for row in nonfills], ["trade-68", "trade-69", "trade-70"])
        self.assertTrue(all(row["result"]["status"] == "CANCELED" for row in nonfills))
        self.assertEqual(snapshot["intents"][-1]["result"]["fills"][0]["size"], "4.00")
        self.assertTrue(all(Decimal(lot["size"]) == 0 for lot in snapshot["state"]["lots"].values()))
        self.assertEqual(snapshot["state"]["admission"]["entries"], 33)
        self.assertIsNone(snapshot["state"]["pending"])
        self.assertEqual(Decimal(snapshot["state"]["reserved"]), 0)
        # Spend the remaining entry approvals. Exhaustion affects purchases only.
        for i in range(602, 633):
            self.assertEqual(replay(run, [action(i, "BUY", i)])["decisions"], ["recorded"])
        self.assertIn("entry approval capacity", observe(run, action(633, "BUY", 633)))
        self.assertEqual(replay(run, [action(634, "SELL", 602)])["decisions"], ["recorded"])
        self.assertEqual(report(run)["state"]["admission"]["entries"], 64)

    def test_window_rollover_then_capture_overload_preserves_two_exits_and_settlement(self):
        run = self.new()
        for i in range(1, 516):
            when = START + (i if i < 510 else 600_000 + i)
            row = dict(id=f"noise-{i}", side="UNSUPPORTED", leader=LEADER, asset="other",
                       received_ms=when, source_ms=when)
            self.assertEqual(observe(run, row), "unsupported action")
        self.assertEqual(replay(run, [trade(602, "BUY"), trade(603, "BUY", asset="12")])["decisions"],
                         ["recorded", "recorded"])
        # Fill the measured ordinary byte budget using bounded replay batches.
        blob = "x" * 100_000
        for i in range(604, 635):
            reason = observe(run, dict(id=f"large-{i}", side="UNSUPPORTED", leader=LEADER, asset="other",
                                      source_ms=START+i*1000, received_ms=START+i*1000, detail=blob))
            if reason == "ordinary receipt byte limit":
                break
        self.assertEqual(reason, "ordinary receipt byte limit")
        with self.assertRaisesRegex(ValueError, "finished admitting"):
            control(run, "resume")
        self.assertIn("byte limit", observe(run, trade(636, "BUY", asset="13")))
        bad = trade(637, "SELL", liquidity="0")
        self.assertIn("no executable bid", observe(run, bad))
        self.assertIn("omitted source", observe(run, {**bad, "book":trade(637, "SELL")["book"]}))
        good = dict(trade(637, "SELL", liquidity="2"), id="different-sale", transaction="0x"+"7"*64)
        self.assertEqual(replay(run, [good,good])["decisions"], ["recorded","duplicate"])
        self.assertEqual(replay(run, [trade(638, "SELL", asset="12")])["decisions"], ["recorded"])
        self.assertEqual(replay(run, [trade(639, "RESOLVE", payout="1"), trade(701, "TICK")])["decisions"],
                         ["recorded","recorded"])
        snap = report(run, export=True)
        self.assertGreater(len(snap["observations"]), 512)
        self.assertLessEqual(snap["state"]["admission"]["bytes"], snap["config"]["capacity"]["ordinary_receipt_bytes"])
        self.assertEqual(sum(r["kind"] == "modeled_capital_return" for r in snap["journal"]), 1)
        self.assertEqual(snap["state"]["receivables"], [])
        self.assertEqual(Decimal(snap["state"]["lots"]["11"]["size"]), 0)
        self.assertIsNone(snap["state"]["pending"])

    def test_legacy_activation_receipt_remains_bounded(self):
        old = dict(leaders=1, max_observations=512, max_intents=64, pending_orders=1)
        with patch("polysia.shadow_store.sale_capacity", return_value=old):
            run = self.new()
        with foundation.connect() as db:
            db.execute("UPDATE shadow_runs SET state=state-'admission' WHERE id=%s", (run,))
            db.execute("INSERT INTO shadow_observations SELECT %s,'old-'||n,"
                       """'{"side":"UNSUPPORTED"}'::jsonb FROM generate_series(1,512) n""", (run,))
        self.assertIn("run observation limit", observe(run, trade(1, "BUY")))
        snapshot = report(run, export=True)
        self.assertEqual(snapshot["config"]["capacity"], old)
        self.assertEqual(snapshot["journal"][0]["evidence"]["capacity"], old)
        self.assertNotIn("admission", snapshot["state"])
        self.assertEqual(snapshot["intents"], [])

    def test_saturated_future_sale_and_invalid_terminal_receipts_cannot_move_cash(self):
        run = self.new()
        self.assertEqual(replay(run, [trade(1, "BUY")])["decisions"], ["recorded"])
        wrong_market = trade(2, "RESOLVE", condition="0x"+"b"*64, payout="1")
        self.assertIn("terminal outcome identity", observe(run, wrong_market))
        for i in range(3, 16):
            decision = observe(run, trade(i, "UNSUPPORTED", detail="x"*200_000))
            if decision == "ordinary receipt byte limit":
                break
        self.assertEqual(decision, "ordinary receipt byte limit")
        early = trade(16, "SELL", source=17, book=None)
        self.assertIn("outside active", observe(run, early))
        later = trade(26, "SELL")
        self.assertIn("omitted future", observe(run, dict(early, received_ms=later["received_ms"], book=later["book"])))
        corrected = trade(27, "SELL", source=15, transaction=early["transaction"], id=early["id"])
        self.assertIn("omitted future", observe(run, corrected))
        self.assertIn("omitted future", observe(run, dict(corrected, id="alternate-spelling")))
        self.assertIn("omitted future", observe(run, dict(corrected, transaction="0x"+"7"*64)))
        self.assertTrue(report(run)["state"]["gap"])
        before = report(run, export=True)
        for i in range(31, 51):
            self.assertNotEqual(observe(run, trade(i, "RESOLVE", source=i+1, payout="0", detail="x"*120_000)), "recorded")
        self.assertIn("terminal outcome identity", observe(run, trade(52, "RESOLVE", outcome_index=1, payout="1")))
        rejected = report(run, export=True)
        self.assertEqual(rejected["observations"], before["observations"])
        self.assertEqual(rejected["intents"], before["intents"])
        self.assertEqual(rejected["state"]["cash"], before["state"]["cash"])
        self.assertEqual(rejected["state"]["lots"]["11"]["size"], "5.00")
        self.assertIn("outside active", observe(run, trade(53, "SELL", source=31_536_053)))
        for i in range(64):
            noise = trade(54, "SELL", id=f"absent-{i}", transaction=f"0x{i+1000:064x}", book=None)
            self.assertIn("missing", observe(run, noise))
        self.assertEqual(replay(run, [trade(55, "SELL", liquidity="1")])["decisions"], ["recorded"])
        valid = trade(56, "RESOLVE", payout="1")
        self.assertEqual(replay(run, [valid, valid, trade(117, "TICK")])["decisions"], ["recorded", "duplicate", "recorded"])
        snap = report(run, export=True)
        self.assertEqual(Decimal(snap["state"]["cash"]), Decimal("1002.3661"))
        self.assertEqual(sum(r["kind"] == "modeled_capital_return" for r in snap["journal"]), 1)
