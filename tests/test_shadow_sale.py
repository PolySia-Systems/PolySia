"""The public-sale trigger uses follower holdings and observed native L2 liquidity."""

from tests.qa_database import database_enabled
import json
import unittest
from decimal import Decimal
from unittest.mock import patch

from polysia import foundation
from polysia.shadow_cycle import replay
from polysia.shadow_report import report
from polysia.shadow_cycle import control, observe, recover
from polysia.shadow_public import poll
from polysia.shadow_store import create, read


START = 1_800_000_000_000
LEADER = "0x" + "1" * 40


def trade(i, side, *, source=None, asset="11", liquidity="10", shares="0.01", **changes):
    observed = START + (i if source is None else source) * 1000
    arrived = START + i * 1000 + 100
    field, px = ("ask", "0.40") if side == "BUY" else ("bid", "0.39")
    book = {field: px, field + "_size": liquidity, "tick": "0.01", "minimum": "1",
            "received_ms": arrived, "source_ms": arrived - 10}
    return {"id": f"trade-{i}", "transaction": f"0x{i:064x}", "asset": asset, "condition": "0x" + "2" * 64,
            "outcome_index": 0, "leader": LEADER, "side": side, "price": px, "shares": shares,
            "source_ms": observed, "received_ms": arrived, "book": book, **changes}


@unittest.skipUnless(database_enabled("POLYSIA_SHADOW_TEST_DB"), "requires isolated PostgreSQL")
class LaterSale(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from polysia.initialize import initialize_schema
        initialize_schema()

    def new(self, source="replay", policy='exit_on_later_sale'):
        with foundation.connect() as db:
            return create(db, leader=LEADER, budget=Decimal(20), entry=Decimal(10),
                          policy=policy, source=source, start_ms=START)

    def public_poll(self, run, when, rows=(), *, error=None):
        with patch("polysia.shadow_cycle.now_ms", return_value=when), \
                patch("polysia.shadow_public.now_ms", return_value=when), \
                patch("polysia.shadow_public.fetch", side_effect=error, return_value=(rows, False, when, {})):
            return poll(run)["decisions"]

    def public_trade(self, run, trade_event):
        return self.public_poll(run, trade_event["received_ms"], [trade_event])[0]

    @staticmethod
    def receipt_bytes(row):
        return len(json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8"))

    def check_usage(self, run, count, omitted=0):
        with foundation.connect() as db:
            _, state = read(db, run)
            rows = db.execute("SELECT event FROM shadow_observations WHERE run_id=%s", (run,)).fetchall()
            self.assertIsNone(db.execute("SELECT 1 FROM shadow_intents WHERE run_id=%s", (run,)).fetchone())
        self.assertEqual(len(rows), count)
        usage = state["admission"]
        self.assertEqual(usage["observations"], count)
        self.assertEqual(usage["bytes"], sum(self.receipt_bytes(row) for row, in rows))
        self.assertEqual(usage["omitted_deliveries"], omitted)
        self.assertEqual(state["paused"], bool(omitted))
        self.assertIsNone(state["pending"])
        self.assertEqual((Decimal(state["cash"]), Decimal(state["reserved"])), (20, 0))
        return usage

    def test_interrupted_sale_counts_once_at_the_public_window_limit(self):
        run = self.new("public")
        for start in range(1, 512, 50):
            page = [trade(i, "SELL", source=1, received_ms=START + 1100, book=None)
                    for i in range(start, min(start + 50, 512))]
            self.public_poll(run, START + 1100, page)
        self.check_usage(run, 511)
        with self.assertRaisesRegex(RuntimeError, "interrupted"):
            self.public_poll(run, START + 10_000, error=TimeoutError())
        missed = trade(512, "SELL", source=19, received_ms=START + 20_000, book=None)
        reason = "observed during interruption · awaiting a fresh opportunity"
        decision = self.public_trade(run, missed)
        with self.subTest(stage="recovery"):
            self.check_usage(run, 512)
        with self.subTest(stage="decision"):
            self.assertEqual(decision, reason)
        self.assertEqual(self.public_trade(run, dict(missed, received_ms=START + 21_000)), "duplicate")
        with self.subTest(stage="duplicate"):
            self.check_usage(run, 512)
        with foundation.connect() as db:
            skips = db.execute("SELECT evidence->>'reason' FROM shadow_journal WHERE run_id=%s "
                               "AND kind='skipped' AND evidence->>'source_id'=%s", (run, missed["id"])).fetchall()
        with self.subTest(stage="journal"):
            self.assertEqual(skips, [(reason,)])
        fresh = trade(513, "SELL", source=22, received_ms=START + 22_000, book=None)
        decision = self.public_trade(run, fresh)
        usage = self.check_usage(run, 512, omitted=1)
        self.assertEqual(decision, "ordinary receipt window limit")
        self.assertEqual(usage["entry_capture_closed"], decision)

    def test_recovered_sale_at_and_one_byte_over_the_utf8_limit(self):
        for extra in (0, 1):
            with self.subTest(extra=extra):
                run = self.new("public")
                first = trade(1, "SELL", detail="é")
                missed = trade(20, "SELL", source=19)
                room = 2 * 1024 * 1024 - self.receipt_bytes(first) - self.receipt_bytes(missed)
                first["detail"] += "x" * (room + extra)
                self.public_trade(run, first)
                with self.assertRaisesRegex(RuntimeError, "interrupted"):
                    self.public_poll(run, START + 10_000, error=TimeoutError())
                decision = self.public_trade(run, missed)
                usage = self.check_usage(run, 2 - extra, omitted=extra)
                if extra:
                    self.assertEqual(decision, "ordinary receipt byte limit")
                else:
                    self.assertEqual(usage["bytes"], 2 * 1024 * 1024)
                    self.assertEqual(decision, "observed during interruption · awaiting a fresh opportunity")

    def test_sale_terms_are_required_before_an_actionable_batch_can_write(self):
        run = self.new()
        ignored = self.new(policy="hold_to_resolution")
        before = report(run, export=True)
        for missing in ("price", "shares"):
            sale = trade(2, "SELL")
            del sale[missing]
            with self.subTest(missing=missing):
                with self.assertRaises(ValueError):
                    replay(run, [trade(1, "BUY"), sale])
                with self.assertRaises(ValueError):
                    observe(run, sale)
                self.assertEqual(report(run, export=True), before)
        self.assertIn("policy holds", observe(ignored, sale))

    def test_native_held_quantity_partial_exit_retry_and_settlement(self):
        run = self.new("public")
        def act(event):
            if event["side"] == "BUY":
                return self.public_trade(run, event)
            with patch("polysia.shadow_cycle.now_ms", return_value=event["received_ms"]):
                decision = observe(run, event, source="public")
                if decision == "recorded":
                    recover(run)
                return decision

        self.assertEqual(act(trade(1, "BUY")), "recorded")
        self.assertIn("already attempted", act(trade(2, "BUY")))
        self.assertIn("ambiguous", act(trade(3, "SELL", source=1)))
        self.assertIn("differs", act(trade(4, "SELL", outcome_index=1)))
        self.assertIn("identity", act(trade(5, "SELL", transaction=None)))
        self.assertIn("no copied exposure", act(trade(6, "SELL", asset="12")))
        self.assertIn("no executable bid", act(trade(7, "SELL", book=trade(7, "BUY")["book"])))
        self.assertIn("zero adverse", act(trade(8, "SELL", price="0.40")))
        self.assertEqual(act(trade(9, "SELL", liquidity="2")), "recorded")
        self.assertEqual(act(trade(9, "SELL", liquidity="2")), "duplicate")
        second = trade(10, "SELL", liquidity="3")
        with patch("polysia.shadow_cycle.now_ms", return_value=second["received_ms"]):
            control(run, "pause")
            self.assertEqual(observe(run, second, source="public"), "recorded")
            pending = report(run, export=True)["intents"][-1]
            self.assertEqual(Decimal(pending["intent"]["size"]), 8)
            self.assertIsNone(pending["result"])
            self.assertEqual(recover(run)["fills"][0]["size"], "3.00")
            self.assertEqual(recover(run), "idle")
        self.assertIn("delay", act(trade(41, "SELL", source=10)))
        self.assertIn("paused", act(trade(42, "BUY", asset="12")))
        self.assertEqual(act(trade(43, "RESOLVE", payout="1")), "recorded")
        self.assertEqual(act(trade(105, "TICK")), "recorded")
        snap = report(run, export=True)
        self.assertEqual([Decimal(i["intent"]["size"]) for i in snap["intents"]],
                         [Decimal("24.75"), Decimal(10), Decimal(8)])
        self.assertTrue(all("source_qty" not in i["intent"] for i in snap["intents"]))
        self.assertEqual(Decimal(snap["state"]["cash"]), Decimal("22.8905"))
        self.assertEqual(Decimal(snap["state"]["fees"]), Decimal(".0595"))
        self.assertEqual(snap["state"]["lots"]["11"]["size"], "0")
        self.assertEqual(snap["state"]["receivables"], [])

    def test_expired_public_recovery_preserves_holding_and_allows_later_sale(self):
        run = self.new("public")
        buy, sale = trade(1, "BUY"), trade(2, "SELL")
        self.assertEqual(self.public_trade(run, buy), "recorded")
        with patch("polysia.shadow_cycle.now_ms", return_value=sale["received_ms"]):
            self.assertEqual(observe(run, sale, source="public"), "recorded")
        with patch("polysia.shadow_cycle.now_ms", return_value=sale["source_ms"] + 30_001), \
                patch("polysia.shadow_match_worker.match") as matcher:
            self.assertEqual(recover(run), "expired")
            self.assertEqual(recover(run), "idle")
            matcher.assert_not_called()
        state = report(run)["state"]
        self.assertEqual(Decimal(state["lots"]["11"]["size"]), 10)
        self.assertIsNone(state["pending"])
        subsequent = trade(38, "SELL")
        with patch("polysia.shadow_cycle.now_ms", return_value=subsequent["received_ms"]):
            observe(run, subsequent, source="public")
            self.assertEqual(recover(run)["status"], "FILLED")
        snap = report(run, export=True, dates=("2027-01-15", "2027-01-15"))
        self.assertEqual(Decimal(snap["period"]["closing_cash_usd"]), Decimal("19.821"))
        self.assertEqual(snap["period"]["closing"]["pending_intents"], 0)

    def test_matching_outage_stops_supervision_without_discarding_approval(self):
        from polysia.errors import EngineUnavailable
        from polysia.shadow_store import subscribe
        from polysia import shadow_worker

        run = self.new("public")
        buy = trade(1, "BUY")
        when = buy["received_ms"]
        with (patch("polysia.clock.now_ms", return_value=START),
              patch("polysia.shadow_cycle.now_ms", return_value=when),
              patch("polysia.shadow_public.now_ms", return_value=when),
              patch("polysia.shadow_public.fetch", return_value=([buy], False, when, {})),
              patch("polysia.shadow_match_worker.match", side_effect=EngineUnavailable("lost")) as native):
            generation = subscribe(run, True)["generation"]
            row = (run, generation, False)
            self.assertEqual(shadow_worker.poll_one(row)["error"], "EngineUnavailable")
            self.assertIn("deferred", shadow_worker.poll_one(row))
            native.assert_called_once()
        snapshot = report(run, export=True)
        self.assertFalse(snapshot["state"]["supervised"])
        self.assertTrue(snapshot["state"]["paused"])
        self.assertIsNotNone(snapshot["state"]["pending"])
        self.assertIsNone(snapshot["intents"][0]["result"])
        self.assertEqual(Decimal(snapshot["state"]["cash"]), 20)
        self.assertGreater(Decimal(snapshot["state"]["reserved"]), 0)

    def test_supervised_admission_failure_keeps_an_undisputed_due_return(self):
        from polysia import shadow_store, shadow_worker

        def poll_at(second, *rows):
            when = START + second * 1000 + 100
            with (patch("polysia.clock.now_ms", return_value=when),
                  patch("polysia.shadow_cycle.now_ms", return_value=when),
                  patch("polysia.shadow_public.now_ms", return_value=when),
                  patch("polysia.shadow_public.fetch", return_value=(list(rows), False, when, {}))):
                return shadow_worker.poll_one(subscription)

        for policy, side in (("hold_to_resolution", "BUY"), ("exit_on_later_sale", "BUY"),
                             ("exit_on_later_sale", "SELL")):
            with self.subTest(policy=policy, side=side):
                run = self.new("public", policy)
                with patch("polysia.clock.now_ms", return_value=START):
                    generation = shadow_store.subscribe(run, True)["generation"]
                self.addCleanup(shadow_store.subscribe, run, False)
                subscription = (run, generation, False)
                buy = trade(11, "BUY")
                buy["book"].update(bid="0.39", bid_size="10")
                self.assertEqual(poll_at(11, buy)["decisions"], ["recorded"])
                terminal = trade(22, "RESOLVE", payout="1")
                self.assertEqual(poll_at(22, terminal)["decisions"], ["recorded"])
                other = dict(asset="12", condition="0x"+"3"*64)
                if side == "SELL":
                    self.assertEqual(poll_at(42, trade(42, "BUY", **other))["decisions"], ["recorded"])
                else:
                    self.assertEqual(poll_at(42)["decisions"], [])
                self.assertEqual(poll_at(62)["decisions"], [])
                before = report(run, export=True)
                due, = before["state"]["receivables"]
                order = trade(82, side, **other)
                order["book"].update(bid="0.39", bid_size="10")
                self.assertEqual(order["received_ms"], due["due_ms"])
                repeated = dict(terminal, received_ms=due["due_ms"])
                with (patch.dict("os.environ", POLYSIA_MATCHING_DISABLED="1"),
                      patch("polysia.shadow_match_worker.match") as native):
                    self.assertEqual(poll_at(82, repeated, order)["error"], "EngineUnavailable")
                    self.assertIn("deferred", poll_at(93, order))
                    native.assert_not_called()
                after = report(run, export=True)
                state = after["state"]
                self.assertEqual(Decimal(state["cash"]), Decimal(before["state"]["cash"]) + Decimal(due["amount"]))
                self.assertEqual(state["receivables"], [])
                self.assertEqual(state["cursor_ms"], due["due_ms"])
                self.assertTrue(state["paused"])
                self.assertFalse(state["supervised"])
                self.assertEqual(state["generation"], generation+1)
                for key in ("pending", "reserved", "admission", "lots"):
                    self.assertEqual(state.get(key), before["state"].get(key))
                for key in ("observations", "intents"):
                    self.assertEqual(after[key], before[key])
                self.assertEqual(after["journal"][:-2], before["journal"])
                self.assertEqual([r["kind"] for r in after["journal"][-2:]],
                                 ["modeled_capital_return", "subscription_stopped"])

    def test_revalidated_public_reservation_does_not_block_an_unrelated_return(self):
        from polysia import shadow_store, shadow_worker

        run = self.new("public")
        with patch("polysia.clock.now_ms", return_value=START):
            generation = shadow_store.subscribe(run, True)["generation"]
        self.addCleanup(shadow_store.subscribe, run, False)
        self.assertEqual(self.public_trade(run, trade(11, "BUY")), "recorded")
        self.assertEqual(self.public_trade(run, trade(22, "RESOLVE", payout="1")), "recorded")
        for second in (42, 62):
            self.public_poll(run, START + second*1000)
        order = trade(72, "BUY", asset="12", condition="0x"+"7"*64)
        order["book"]["hash"] = "q"+"2"*39
        with patch("polysia.shadow_cycle.now_ms", return_value=order["received_ms"]):
            self.assertEqual(observe(run, order, source="public"), "recorded")
        before = report(run, export=True)
        self.assertTrue(before["state"]["pending"])
        when = before["state"]["receivables"][0]["due_ms"]
        page = ([dict(order, received_ms=when)], False, when, {})
        with (patch("polysia.clock.now_ms", return_value=when),
              patch("polysia.shadow_cycle.now_ms", return_value=when),
              patch("polysia.shadow_public.now_ms", return_value=when),
              patch("polysia.shadow_public.fetch", return_value=page),
              patch.dict("os.environ", POLYSIA_MATCHING_DISABLED="1")):
            self.assertEqual(shadow_worker.poll_one((run, generation, False))["error"], "EngineUnavailable")
        after = report(run, export=True)
        self.assertEqual(after["intents"], before["intents"])
        self.assertEqual(after["state"]["pending"], before["state"]["pending"])
        self.assertEqual(after["state"]["reserved"], before["state"]["reserved"])
        self.assertEqual(Decimal(after["state"]["cash"]), Decimal("25.96"))
        self.assertEqual(after["state"]["receivables"], [])
        self.assertFalse(after["state"]["supervised"])
        self.assertEqual([r["kind"] for r in after["journal"][-2:]],
                         ["modeled_capital_return", "subscription_stopped"])

    def test_unwritten_outage_stop_fences_the_next_poll_until_reconciled(self):
        from contextlib import contextmanager
        from polysia import shadow_store, shadow_worker
        from polysia.errors import EngineUnavailable

        run = self.new("public")
        buy = trade(1, "BUY")
        when = buy["received_ms"]
        with patch("polysia.clock.now_ms", return_value=START):
            generation = shadow_store.subscribe(run, True)["generation"]
        self.addCleanup(shadow_store.subscribe, run, False)
        row = (run, generation, False)

        @contextmanager
        def bounded():
            # The match transaction has now rolled back its own row lock.
            blocker.execute("SELECT id FROM shadow_runs WHERE id=%s FOR UPDATE", (run,))
            with foundation.connect() as db:
                db.execute("SET LOCAL lock_timeout='80ms'")
                yield db

        with foundation.connect() as blocker:
            with (patch.object(shadow_store, "connect", bounded),
                  patch("polysia.shadow_cycle.now_ms", return_value=when),
                  patch("polysia.shadow_public.now_ms", return_value=when),
                  patch("polysia.shadow_public.fetch", return_value=([buy], False, when, {})),
                  patch("polysia.shadow_match_worker.match", side_effect=EngineUnavailable("lost")) as native):
                self.assertEqual(shadow_worker.poll_one(row)["error"], "LockNotAvailable")
                native.assert_called_once()

        before = report(run, export=True)
        self.assertTrue(before["state"]["poll_token"])
        self.assertTrue(before["state"]["pending"])
        self.assertEqual(Decimal(before["state"]["reserved"]), Decimal("9.999"))
        with (patch("polysia.shadow_public.now_ms", return_value=when+10001),
              patch("polysia.shadow_public.fetch") as feed,
              patch("polysia.shadow_match_worker.match") as native):
            self.assertIn("deferred", shadow_worker.poll_one(row))
            self.assertNotIn(row, shadow_worker.subscriptions())
            feed.assert_not_called()
            native.assert_not_called()
        after = report(run, export=True)
        self.assertEqual(after["intents"], before["intents"])
        self.assertEqual(after["observations"], before["observations"])
        self.assertEqual(after["journal"][:-1], before["journal"])
        self.assertEqual(after["journal"][-1]["kind"], "subscription_stopped")
        self.assertEqual(after["state"]["generation"], generation+1)
        self.assertTrue(after["state"]["paused"])
        for key in ("pending", "cash", "reserved"):
            self.assertEqual(after["state"][key], before["state"][key])

    def test_interrupted_public_buy_waits_for_current_poll(self):
        run = self.new("public")
        buy = trade(1, "BUY")
        with patch("polysia.shadow_cycle.now_ms", return_value=buy["received_ms"]):
            observe(run, buy, source="public")
        self.assertIn("awaits a current public observation poll", recover(run))
        snap = report(run, export=True)
        self.assertIsNone(snap["intents"][0]["result"])
        self.assertEqual(Decimal(snap["state"]["cash"]), 20)
        self.assertGreater(Decimal(snap["state"]["reserved"]), 0)

    def test_superseded_increase_and_hold_policy(self):
        buy = trade(3,"BUY",source=2)
        tied = trade(4,"SELL",source=2,received_ms=buy["received_ms"])
        early = trade(5,"SELL",source=1,received_ms=buy["received_ms"])
        with patch("polysia.shadow_cycle._process_observation",side_effect=lambda *a,**k:k["superseded"]):
            self.assertEqual(replay(self.new(),[tied,buy,early])["decisions"], [False,True,False])
            self.assertFalse(any(replay(self.new(),[early,buy,trade(6,"SELL",source=3)])["decisions"]))
        for sell_first in (True, False):
            run = self.new()
            buy, sale = trade(1, "BUY"), trade(2, "SELL", source=1)
            buy["received_ms"] = sale["received_ms"]
            replay(run, [sale, buy] if sell_first else [buy, sale])
            self.assertEqual(report(run, export=True)["intents"], [])
        run = self.new()
        observe(run, trade(1, "BUY"))
        observe(run, trade(2, "SELL", source=1))
        self.assertEqual(recover(run), "idle")
        self.assertEqual(Decimal(report(run)["state"]["cash"]), 20)
        hold = self.new(policy="hold_to_resolution")
        self.assertNotEqual(observe(hold, trade(1, "BUY")), "recorded")
        self.assertEqual(report(hold, export=True)["intents"], [])
