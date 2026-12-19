"""Calendar boundaries for the frozen shared account, PostgreSQL, actual IOC and both report adapters."""

import argparse
from copy import deepcopy
from datetime import UTC, datetime
from decimal import Decimal as D
from tests.qa_database import database_enabled
import unittest
from unittest.mock import patch
from uuid import uuid4

from polysia import joint_cli, joint_forward as forward, joint_period, joint_shadow as joint
from tests.research_fixture import save_selection
from tests.research_fixture import save_draft, reviewed
from fastapi.testclient import TestClient
from polysia.web import application
from tests.test_joint_forward import A, B, trade


MIDNIGHT = int(datetime(2026, 8, 2, tzinfo=UTC).timestamp()*1000)
FIRST, SECOND = "2026-08-01", "2026-08-02"


@unittest.skipUnless(database_enabled("POLYSIA_SHADOW_TEST_DB"),"requires isolated PostgreSQL")
class JointCalendar(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from polysia.initialize import initialize_schema
        initialize_schema()

    def setUp(self):
        self.drafts = []
        for wallet in (A,B):
            key = str(uuid4())
            save_selection(dict(name="UTC calendar",address=wallet))
            save_draft(dict(id=key, revision=0, address=wallet, name="Calendar strategy",
                            budget_usd="10",entry_usd="2.02",policy='exit_on_later_sale'))
            self.drafts.append((key,1))
        self.run_id = uuid4()

    def export(self, first, last):
        with TestClient(application(), base_url="http://localhost") as client:
            response = client.get("/api/joint-period", params={"shared_account_id":str(self.run_id),
                                                               "from":first,"through":last})
            self.assertEqual(response.status_code, 400 if first > last else 200, response.text[:160])
            return response.json()

    def test_replay_boundary_pending_cancellation_resolution_and_checked_attribution(self):
        start = MIDNIGHT-30000
        buy_a = trade(1,"BUY",A,start+1000,"4")
        buy_b = dict(trade(2,"BUY",B,start+2000,"4","22"),outcome_index=1)
        sale = trade(3,"SELL",A,MIDNIGHT,"2")
        settle = dict(trade(4,"SELL",A,MIDNIGHT+1000,"1"),id="final",side="RESOLVE",payout="1",book=None)
        tick = dict(settle,side="TICK",id="return",received_ms=MIDNIGHT+61000,source_ms=MIDNIGHT+61000)
        reviewed(joint.create, self.run_id,self.drafts,"4.04",start,[buy_a,buy_b,sale,settle,tick])
        self.assertEqual(joint.advance(self.run_id),"approved")
        current = self.export(FIRST,FIRST)["period"]
        self.assertEqual(current["closing"]["pending_intents"],1)
        self.assertEqual(D(current["closing"]["reserved_usd"]),D("2.02"))
        self.assertEqual(joint.advance(self.run_id),"matched")
        self.assertEqual(joint.advance(self.run_id),"approved")
        joint.control(self.run_id,"pause",self.drafts[1][0])
        while joint.advance(self.run_id) != "finished":
            pass
        first = self.export(FIRST,FIRST)
        second = self.export(SECOND,SECOND)
        parser = argparse.ArgumentParser()
        joint_cli.arguments(parser.add_subparsers())
        args = parser.parse_args(["joint","export",str(self.run_id),"--from",SECOND,"--through",SECOND])
        cli = joint_cli.execute(args)
        self.assertGreaterEqual(cli["period"]["exported_ms"], second["period"]["exported_ms"])
        self.assertGreater(second["period"]["exported_ms"], second["period"]["as_of_ms"])
        self.assertEqual(second["period"]["journal_through_seq"], len(joint.report(self.run_id)["state"]["journal"]))
        self.assertEqual(dict(cli, period=dict(cli["period"], exported_ms=second["period"]["exported_ms"])), second)
        self.assertEqual(first["period"]["closing"],second["period"]["opening"])
        self.assertEqual(first["period"]["status"],"reconciled")
        self.assertEqual(second["period"]["status"],"reconciled")
        self.assertEqual(second["mode"],"joint_shadow_replay")
        self.assertEqual(set(second["member_names"]), {k for k,_ in self.drafts})
        day = second["period"]
        self.assertEqual(D(day["opening"]["cash_usd"]),D("2.02"))
        self.assertEqual(D(day["closing"]["cash_usd"]),D("4.9902"))
        self.assertEqual(D(day["activity"]["sale_gross_usd"]),D(".98"))
        self.assertEqual(D(day["activity"]["returned_usd"]),2)
        self.assertEqual(D(day["activity"]["fees_usd"]),D(".0098"))
        self.assertEqual(D(day["activity"]["members"][self.drafts[1][0]]["fees_usd"]),0)
        self.assertEqual(day["closing"]["members"][self.drafts[0][0]]["assets"]["11"]["settlement"],"returned")
        self.assertEqual(D(day["closing"]["receivable_usd"]),0)
        self.assertTrue(any(d["kind"]=="unsent_entry_suppressed" and d["intent_id"] for d in first["period"]["decisions"]))
        future = self.export("2026-08-03","2026-08-03")["period"]
        self.assertIsNone(future["closing"])
        self.assertEqual(future["status"],"incomplete")
        quiet = self.export("2026-07-30","2026-07-30")["period"]
        self.assertEqual(D(quiet["opening"]["cash_usd"]),0)
        self.assertEqual(quiet["opening"],quiet["closing"])
        self.assertEqual(self.export(SECOND,FIRST)["outcome"],"refused")

    def test_reopened_lot_and_triggered_sale_survive_restart_and_export(self):
        from tests.test_strategy_policy import RULE
        key = str(uuid4())
        save_draft(dict(id=key, revision=0, address=A, name="Repeat", budget_usd="100", entry_usd="10",
                        policy="exit_on_later_sale", sizing=dict(mode="mirror"),
                        rules=dict(RULE, repeat=True, stop_loss="10", sell_floor="0.35")))
        members = [(key, 1), self.drafts[1]]
        orders = [dict(trade(i, side, A, MIDNIGHT+100*i, "20"), shares=amount)
                  for i, (side, amount) in enumerate((("BUY","12"), ("SELL","12"),
                                                       ("BUY","6"), ("TICK","6")), 1)]
        orders[-1]["book"]["bid"] = "0.44"
        def start():
            return reviewed(joint.create, self.run_id, members, "100", MIDNIGHT, orders)
        start()
        for _ in range(3):
            self.assertEqual(joint.advance(self.run_id), "approved")
            self.assertEqual(joint.advance(self.run_id), "matched")
        self.assertEqual(start(), self.run_id)
        period = self.export(SECOND, SECOND)["period"]
        self.assertEqual(period["status"], "reconciled", period["limitations"])
        closing = period["closing"]
        self.assertEqual(D(closing["cash_usd"]), D("96.731200"))
        asset = closing["members"][key]["assets"]["11"]
        self.assertEqual((D(asset["purchase_cost_usd"]), D(asset["open_units"])), (D("3.03"), 6))
        self.assertEqual(D(closing["buy_gross_usd"]), 9)
        self.assertEqual(joint.advance(self.run_id), "approved")
        pending = self.export(SECOND, SECOND)["period"]
        self.assertEqual(pending["closing"]["pending_intents"], 1)
        self.assertEqual(pending["decisions"][-1]["evidence"]["protection"]["bid"], "0.44")
        self.assertEqual(start(), self.run_id)
        self.assertEqual(joint.advance(self.run_id), "matched")
        self.assertEqual(joint.advance(self.run_id), "finished")
        closed = self.export(SECOND, SECOND)["period"]["closing"]
        self.assertEqual(D(closed["members"][key]["assets"]["11"]["open_units"]), 0)
        self.assertEqual(D(closed["cash_usd"]), D("99.344800"))

    def test_forward_restart_booking_dispute_and_deficient_journal(self):
        clock = MIDNIGHT-15500
        source = trade(1,"BUY",A,MIDNIGHT-500,"4")
        step = "buy"
        async def feed(cfg, floor, held):
            rows, metadata = [], {}
            if cfg["leader"] == A:
                if step == "buy":
                    rows = [dict(source, received_ms=clock)]
                elif step == "dispute":
                    metadata = {source["condition"]:{"status":"challenged"}}
            return rows,False,clock,metadata
        with patch.object(forward,"now_ms",side_effect=lambda:clock), patch("polysia.shadow_store.now_ms",side_effect=lambda:clock), patch("polysia.shadow_public.fetch",side_effect=feed):
            reviewed(forward.create, self.run_id,self.drafts,"4.04","4.04")
            gen = forward.subscribe(self.run_id,True)["generation"]
            try:
                for key,_ in self.drafts:
                    joint.control(self.run_id,"resume",key)
                clock = MIDNIGHT-500
                with patch.object(joint,"_match_pending",side_effect=RuntimeError("controlled restart")):
                    with self.assertRaisesRegex(RuntimeError,"controlled restart"):
                        forward.poll(self.run_id,gen)
                clock += 10001
                forward.poll(self.run_id,gen)
                step = "dispute"
                clock += 10001
                forward.poll(self.run_id,gen)
            finally:
                forward.subscribe(self.run_id,False)
        previous = self.export(FIRST,FIRST)["period"]
        current = self.export(SECOND,SECOND)["period"]
        self.assertEqual(previous["status"],"reconciled")
        self.assertEqual(previous["closing"],current["opening"])
        self.assertEqual(D(current["opening"]["cash_usd"]),D("4.04"))
        self.assertEqual(D(current["opening"]["reserved_usd"]),D("2.02"))
        self.assertEqual(D(current["activity"]["buy_gross_usd"]),2)
        self.assertEqual(D(current["activity"]["fees_usd"]),D(".02"))
        self.assertEqual(D(current["closing"]["spendable_usd"]),0)
        self.assertEqual(current["closing"]["members"][self.drafts[0][0]]["assets"]["11"]["settlement"],"disputed")
        self.assertEqual([r["occurred_ms"] for r in current["decisions"] if r["kind"]=="matched"],[MIDNIGHT+9501])
        snapshot = joint.report(self.run_id)
        req, cfg, state = (snapshot[k] for k in ("request","config","state"))
        for field in ("booked_ms", "financial_effect", "intent_id", "reserve_usd", "asset", "side", "member", "size"):
            with self.subTest(field=field):
                deficient = deepcopy(state)
                approval = next(row for row in deficient["journal"] if row["kind"] == "approved")
                del approval[field]
                result = joint_period.period_report(self.run_id,req,cfg,deficient,FIRST,FIRST,clock)["period"]
                self.assertEqual(result["status"],"incomplete")
                self.assertIsNone(result["closing"])
                self.assertIsNone(result["activity"])
        old = deepcopy(state)
        old["cash_usd"] = "900"
        broken = joint_period.period_report(self.run_id,req,cfg,old,FIRST,SECOND,clock)["period"]
        self.assertEqual(broken["status"],"incomplete")
        self.assertIsNone(broken["closing"])
        self.assertIn("cash",broken["limitations"][-1])
