"""Forward public-reader, PostgreSQL and native IOC boundaries of a shared account."""

import asyncio
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from threading import Event
from unittest.mock import patch
from uuid import uuid4

from polysia import foundation, joint_forward as forward, joint_shadow as joint
from polysia.discovery_schema import save_draft, save_selection
from polysia.shadow_store import ObsoletePoll, create, now_ms, subscribe
from polysia.shadow_worker import cycle


A, B = "0x" + "1" * 40, "0x" + "2" * 40


def trade(i, side, wallet, when, depth, asset="11"):
    field, px = ("ask", "0.50") if side == "BUY" else ("bid", "0.49")
    return {"id": f"trade-{i}", "leader": wallet, "side": side, "asset": asset,
            "condition": "0x" + "c"*64, "outcome_index": 0, "transaction": f"0x{i:064x}",
            "source_ms": when-80, "received_ms": when, "price": px, "shares":"0.01",
            "book": {field: px, field+"_size": depth, "tick":"0.01", "minimum":"1",
                     "hash":f"book-{i}", "source_ms":when-20, "received_ms":when}}


@unittest.skipUnless(os.getenv("POLYSIA_SHADOW_TEST_DB") == "1", "requires isolated PostgreSQL")
class Forward(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        foundation.migrate()

    def setUp(self):
        self.clock = now_ms()
        self.feed = {}
        self.reads = []
        self.runs = []
        self.start_patch("polysia.joint_forward.now_ms", side_effect=lambda:self.clock)
        self.start_patch("polysia.shadow_store.now_ms", side_effect=lambda:self.clock)
        self.start_patch("polysia.shadow_public.fetch", side_effect=self.fetch)

    def start_patch(self, name, **kwargs):
        mock = patch(name, **kwargs)
        self.addCleanup(mock.stop)
        return mock.start()

    async def fetch(self, cfg, floor, lots):
        self.reads.append((cfg["leader"], floor, lots))
        value = self.feed.get(cfg["leader"], [])
        if isinstance(value, Exception):
            raise value
        return value, False, self.clock, {}

    def new(self, wallets=(A, A), cap="4.04"):
        drafts = []
        for wallet in wallets:
            save_selection(dict(name="Joint forward QA", address=wallet))
            key = str(uuid4())
            save_draft(dict(id=key, revision=0, address=wallet, name="Forward QA", budget_usd="20",
                            entry_usd="2.02", policy_version=3))
            drafts.append((key,1))
        run = forward.create(uuid4(), drafts, "4.04", cap)
        self.assertEqual(forward.create(run, drafts, "4.04", cap), run)
        self.assertFalse(joint.report(run)["state"]["supervised"])
        self.addCleanup(forward.subscribe, run, False)
        generation = forward.subscribe(run, True)["generation"]
        self.assertEqual(forward.subscribe(run, True)["generation"], generation)
        for key, _ in drafts:
            joint.control(run, "resume", key)
        return run, generation

    def round(self, run, generation, side=None, depth="5"):
        self.clock += 10_001
        if side:
            self.feed[A] = [trade(self.clock, side, A, self.clock, depth)]
        return forward.poll(run, generation)

    def test_one_reader_two_claims_restart_partial_sale_and_settlement(self):
        run, gen = self.new()
        self.assertEqual(self.round(run,gen,"BUY")["readers"], 1)
        first = joint.report(run)
        self.assertEqual([Decimal(m["lots"]["11"]["shares"]) for _,m in sorted(first["state"]["members"].items())],
                         [4,1])
        self.assertIn("deferred", forward.poll(run,gen))
        self.assertEqual(len(self.reads), 1)
        self.clock += 10_001
        self.feed[A] = [trade(2, "SELL", A, self.clock, "4.5")]
        with patch("polysia.joint_shadow._post", side_effect=RuntimeError("native interrupted")):
            with self.assertRaisesRegex(RuntimeError, "interrupted"):
                forward.poll(run,gen)
        pending = joint.report(run)["state"]["pending"]
        self.assertEqual(pending["order"]["side"], "SELL")
        with self.assertRaisesRegex(ValueError, "active public polling"):
            joint.advance(run)
        self.round(run,gen)
        after = joint.report(run)["state"]
        self.assertIsNone(after["pending"])
        self.assertEqual(Decimal(after["cash_usd"]), Decimal("3.69795"))
        self.assertEqual([Decimal(m["lots"]["11"]["shares"]) for _,m in sorted(after["members"].items())], [0,Decimal(".5")])
        self.assertIn("11", self.reads[-1][2])
        self.clock += 10_001
        self.feed[A] = [dict(trade(3,"SELL",A,self.clock,"1"),id="resolution:11",side="RESOLVE",payout="1")]
        forward.poll(run,gen)
        self.feed[A] = []
        self.clock += 61_000
        forward.poll(run,gen)
        state = joint.report(run)["state"]
        self.assertEqual(Decimal(state["cash_usd"]), Decimal("4.19795"))
        self.assertEqual(Decimal(state["fees_usd"]), Decimal(".04705"))
        self.assertIsNone(state["poll_token"])
        self.assertEqual(state["receipts"][-1]["new"], 0)

    def test_concentration_and_source_conflict(self):
        run, gen = self.new(cap="2.02")
        self.round(run, gen, "BUY")
        state = joint.report(run)["state"]
        self.assertEqual(len([j for j in state["journal"] if j["kind"] == "matched"]),1)
        self.assertIn("fixed entry exceeds shared outcome exposure limit", [j["kind"] for j in state["journal"]])
        self.feed[A] = [dict(self.feed[A][0], price="0.99")]
        self.round(run,gen)
        state = joint.report(run)["state"]
        self.assertTrue(all(m["gap"] and m["paused"] for m in state["members"].values()))
        self.assertEqual(state["invalid_observations"],[0])

    def test_distinct_readers_scoped_failure_and_shared_workspace_capacity(self):
        run, gen = self.new((A,B))
        with foundation.connect() as db:
            single = create(db, leader=A, budget=Decimal(10), entry=Decimal(1), policy=1, source="public",
                            start_ms=self.clock)
        with self.assertRaisesRegex(ValueError, "Two supervised"):
            subscribe(single, True)
        self.clock += 10_001
        self.feed = {A:TimeoutError(), B:[trade(1,"BUY",B,self.clock,"4")]}
        result = cycle()
        self.assertEqual(result["subscriptions"],1)
        self.assertEqual(result["polls"][0]["issues"],{A:"TimeoutError"})
        snap = joint.report(run)
        for key, cfg in snap["config"]["members"].items():
            member = snap["state"]["members"][key]
            self.assertEqual(member["paused"], cfg["leader"] == A)
            self.assertEqual("11" in member["lots"], cfg["leader"] == B)
        self.assertEqual(sorted(wallet for wallet,_,_ in self.reads),[A,B])
        stopped = forward.subscribe(run, False)
        self.assertTrue(all(m["paused"] for m in stopped["members"].values()))
        with self.assertRaises(ObsoletePoll):
            forward.poll(run,gen)
        subscribe(single, True)
        self.addCleanup(subscribe, single, False)
        with self.assertRaisesRegex(ValueError, "Two supervised"):
            forward.subscribe(run, True)

    def test_inflight_removal_and_restore_hold(self):
        run, gen = self.new()
        entered, returned = Event(), Event()
        async def delayed(*_):
            entered.set()
            await asyncio.to_thread(returned.wait, 8)
            return [trade(1,"BUY",A,self.clock,"5")], False, self.clock, {}
        self.clock += 1000
        with patch("polysia.shadow_public.fetch", side_effect=delayed), ThreadPoolExecutor(1) as pool:
            active = pool.submit(forward.poll,run,gen)
            self.assertTrue(entered.wait(4))
            forward.subscribe(run,False)
            returned.set()
            with self.assertRaises(ObsoletePoll):
                active.result(5)
        self.assertFalse(joint.report(run)["state"]["observations"])
        with foundation.connect() as db:
            db.execute("UPDATE shadow_joint_replays SET state=jsonb_set(state,'{restore_hold}','true') WHERE id=%s",(run,))
        with self.assertRaisesRegex(ValueError, "restore hold"):
            forward.subscribe(run,True)
        joint.control(run, "release")
        self.assertTrue(all(m["paused"] for m in forward.subscribe(run,True)["members"].values()))

    def test_pause_between_simulated_match_and_posting(self):
        run, gen = self.new()
        self.clock += 1000
        self.feed[A] = [trade(1,"BUY",A,self.clock,"5")]
        entered, returned = Event(), Event()
        original_match = joint._match_pending
        def delayed(state, **kwargs):
            result = original_match(state, **kwargs)
            entered.set()
            self.assertTrue(returned.wait(8))
            return result
        with patch.object(joint,"_match_pending",side_effect=delayed), ThreadPoolExecutor(1) as pool:
            active = pool.submit(forward.poll,run,gen)
            try:
                self.assertTrue(entered.wait(35))
                snapshot = joint.report(run)
                self.assertIsNotNone(snapshot["state"]["pending"])
                for key in snapshot["state"]["members"]:
                    joint.control(run,"pause",key)
            finally:
                returned.set()
            active.result(8)
        snapshot = joint.report(run)
        self.assertEqual(Decimal(snapshot["state"]["cash_usd"]),Decimal("4.04"))
        self.assertFalse(any(j["kind"] == "matched" for j in snapshot["state"]["journal"]))
