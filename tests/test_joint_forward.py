"""Forward public-reader, PostgreSQL and native IOC boundaries of a shared account."""

import asyncio
from contextlib import redirect_stdout
from io import StringIO
import json
from tests.qa_database import database_enabled
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from decimal import Decimal
from threading import Event
from time import monotonic, sleep
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from uuid import uuid4

from polysia import foundation, joint_forward as forward, joint_shadow as joint, shadow_worker
from tests.research_fixture import A, B, listed_run, reviewed, save_draft, save_selection, trade
from polysia.shadow_public import fetch as sdk_fetch
from polysia.clock import now_ms
from polysia.operating import ObsoletePoll
from polysia.shadow_store import create, subscribe


class Exposure(unittest.TestCase):
    def test_resolution_cannot_precede_a_delayed_public_fill(self):
        members = {A:dict(leader=A, budget_usd="10", entry_usd="2.02", policy="exit_on_later_sale")}
        state = joint.initial_state(1, "10.00", members)
        buy = trade(1, "BUY", A, 500, "20")
        request = dict(events=[buy], recorded={"source":"public"})
        cfg = dict(members=members, mode="joint_shadow_forward")
        self.assertEqual(joint._claim(uuid4(), cfg, state, A, buy, buy["book"], request), "approved")
        joint._post(state, dict(fills=[dict(size="4", price="0.50")]), booked_ms=700)
        state.update(observations=[buy], capacity_reached=False)
        resolution = dict(buy, id="final", side="RESOLVE", source_ms=600, received_ms=800, payout="1")
        forward.inspect_terminal_batch(state, {A:([resolution], False, 800, {}, None)}, 800)
        self.assertIn("11", state["disputes"])
        self.assertEqual(state["members"][A]["lots"]["11"]["shares"], "4")
        self.assertEqual(state["terminal"], {})

    def test_scoped_cost_and_event_identity_do_not_turn_into_an_event_limit(self):
        from polysia.joint_exposure import exposure
        members = {wallet: dict(leader=wallet, entry_usd="4.00", budget_usd="10.00",
                                policy="exit_on_later_sale") for wallet in (A, B)}
        cfg = {"members":members}
        state = joint.initial_state(1, "10.00", members)
        first = dict(trade(1, "BUY", A, 500, "20"), event_id="800")
        state["members"][A]["lots"]["11"] = dict(shares="4", acquired_shares="8",
            cost_basis_usd="8.00", condition=first["condition"], outcome_index=0)
        second = dict(trade(2, "BUY", B, 600, "20", "12"), event_id="800", outcome_index=1)
        state.update(observations=[first, dict(first), second], queue=[[2, B]])
        request = dict(asset_cap_usd="6.00")
        def claim(event):
            return joint._claim(uuid4(), cfg, state, B, event, event["book"],
                                dict(request, recorded={"source":"public"}, events=state["observations"]))
        group, = exposure(request, cfg, state)["events"]
        self.assertEqual((group["event_id"], group["held_usd"], group["proposed_usd"]), ("800", "4.00", "4.00"))
        self.assertEqual(len(group["outcomes"]), 2)
        self.assertEqual(group["outcomes"][0]["held_by_member"], {A: "4.00"})
        self.assertEqual(group["outcomes"][1]["held_by_member"], {})
        partial = dict(shares="1", acquired_shares="3", cost_basis_usd="1.00",
                       condition=first["condition"], outcome_index=0)
        state["members"][B]["lots"]["11"] = partial
        split, = exposure(request, cfg, state)["events"]
        self.assertEqual(split["outcomes"][0]["held_by_member"][B], "0." + "3" * 28)
        self.assertEqual(split["held_usd"], "4." + "3" * 28)
        del state["members"][B]["lots"]["11"]
        for change in ({"event_id":"801"}, {"outcome_index":0}):
            state["observations"].append(dict(second, **change))
            self.assertEqual(len(exposure(request, cfg, state)["unlinked"]), 2)
            state["observations"].pop()
        del second["event_id"]
        # The condition alone cannot assign this different asset to an event.
        self.assertEqual(len(exposure(request, cfg, state)["unlinked"]), 1)
        second["event_id"] = "800"
        self.assertEqual(claim(dict(second,asset="11",outcome_index=0)), "fixed entry exceeds shared outcome exposure limit")
        self.assertIsNone(state["pending"])
        self.assertEqual(claim(second), "approved")
        updated, = exposure(request, cfg, state)["events"]
        self.assertEqual(Decimal(updated["reserved_usd"]), Decimal(state["pending"]["reserve_usd"]))
        self.assertEqual(Decimal(updated["proposed_usd"]), 0)
        self.assertEqual(Decimal(updated["held_usd"]), 4)


@unittest.skipUnless(database_enabled("POLYSIA_SHADOW_TEST_DB"), "requires isolated PostgreSQL")
class Forward(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from polysia.initialize import initialize_schema
        initialize_schema()

    def setUp(self):
        self.clock = now_ms()
        self.feed = {}
        self.reads = []
        self.runs = []
        self.start_patch("polysia.joint_forward.now_ms", side_effect=lambda:self.clock)
        self.start_patch("polysia.clock.now_ms", side_effect=lambda:self.clock)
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

    def test_weighted_forward_freezes_each_leader_and_keeps_rounding_unassigned(self):
        run = uuid4()
        drafts = []
        for wallet in (A, B):
            save_selection(dict(name="Joint allocation", address=wallet))
            key = str(uuid4())
            save_draft(dict(id=key, revision=0, address=wallet, name="Allocation", budget_usd="10",
                            entry_usd="2.02", policy="exit_on_later_sale"))
            drafts.append((key, 1))
        weights = {drafts[0][0]: "60", drafts[1][0]: "40"}
        args = (run, drafts, "10.01", "5.00")
        proof = forward.create(*args, review=joint.PREVIEW, weights=weights)
        reversed_weights = {drafts[0][0]: "40", drafts[1][0]: "60"}
        with self.assertRaises(ValueError):
            forward.create(*args, review=proof["review"], weights=reversed_weights)
        forward.create(*args, review=proof["review"], weights=weights)
        with self.assertRaises(ValueError):
            forward.create(*args, review=proof["review"])
        report = joint.report(run)
        self.assertEqual(report["request"]["weights"], weights)
        self.assertEqual([report["state"]["members"][k]["available_usd"] for k in weights], ["6.00", "4.00"])
        self.assertEqual(report["request"]["starting_cash_usd"], "10.01")
        self.assertFalse(report["state"]["supervised"])
        self.assertFalse(self.reads)

    def new(self, wallets=(A, A), cap="4.04"):
        drafts = []
        for wallet in wallets:
            save_selection(dict(name="Joint forward QA", address=wallet))
            key = str(uuid4())
            save_draft(dict(id=key, revision=0, address=wallet, name="Forward QA", budget_usd="20",
                            entry_usd="2.02", policy='exit_on_later_sale'))
            drafts.append((key,1))
        run = reviewed(forward.create, uuid4(), drafts, "4.04", cap)
        self.assertEqual(reviewed(forward.create, run, drafts, "4.04", cap), run)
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

    def test_idle_poll_writes_only_its_receipt_and_repeated_controls_do_not_rewrite_state(self):
        run, generation = self.new()
        member = next(iter(joint.report(run)["state"]["members"]))
        with patch.object(joint, "_save", wraps=joint._save) as save:
            self.assertEqual(self.round(run, generation)["observed"], 0)
            self.assertEqual(save.call_count, 1)
            state = joint.report(run)["state"]
            self.assertEqual(state["last_poll_ms"], self.clock)
            self.assertEqual(state["receipts"][-1]["new"], 0)
            for action, key in (("release", None), ("resume", member)):
                self.assertEqual(joint.control(run, action, key)["outcome"], "unchanged")
            self.assertEqual(save.call_count, 1)
            pause = joint.control(run, "pause", member)
            self.assertEqual(pause["outcome"], "committed")
            repeat = joint.control(run, "pause", member, expected=pause["version"])
            self.assertEqual(repeat["outcome"], "unchanged")
            self.assertEqual(repeat["version"], pause["version"])
            self.assertEqual(save.call_count, 2)
            self.assertTrue(joint.report(run)["state"]["members"][member]["paused"])

    def test_partial_and_complete_readers_enforce_the_same_source_contract(self):
        from polysia.shadow_public import ActivityUnavailable

        valid = dict(trade(1, "BUY", A, self.clock, "5"), side="RESOLVE", payout="1", book=None)
        malformed = trade(2, "SELL", A, self.clock, "5")
        del malformed["book"]["bid_size"]
        incomplete = trade(3, "SELL", A, self.clock, "5")
        del incomplete["price"]
        for rows in ([valid], [malformed], [incomplete]):
            for partial in (True, False):
                self.feed[A] = ActivityUnavailable(TimeoutError(), rows, self.clock, {}) if partial else rows
                observed, _, _, _, issue = asyncio.run(forward.read_one(A, self.clock, {}))
                self.assertEqual(observed, rows if rows == [valid] else [])
                self.assertEqual(issue is not None, partial or rows != [valid])

    def test_recovery_proves_continuity_for_only_the_affected_reader(self):
        from polysia.joint_workspace import listing
        run,gen = self.new()
        def listed():
            return listed_run(listing, "accounts", run, mode="joint_shadow_forward")
        prior = joint.report(run)["version"]
        self.feed[A] = TimeoutError()
        self.round(run,gen)
        held = joint.report(run)["version"]
        members = joint.report(run)["state"]["members"]
        self.assertEqual(listed()["interrupted"], {key:self.clock for key in members})
        self.assertNotEqual(prior, held)
        self.assertTrue(all(not m["paused"] and not m["gap"] and m["interrupted_ms"]==self.clock
                            for m in members.values()))
        self.round(run,gen,"BUY")
        self.assertNotIn("interrupted", listed())
        self.assertNotIn(joint.report(run)["version"], (prior, held))
        recovered = joint.report(run)["state"]
        self.assertFalse(any(m["lots"] for m in recovered["members"].values()))
        self.assertEqual([row["kind"] for row in recovered["journal"] if row.get("source_id") == self.feed[A][0]["id"]],
                         ["observed during interruption · awaiting a fresh opportunity"] * len(members))
        self.round(run,gen,"BUY")
        self.assertTrue(any(m["lots"] for m in joint.report(run)["state"]["members"].values()))
        self.feed[A] = ConnectionError()
        for _ in range(3):
            self.round(run,gen)
        self.feed[A] = []
        self.round(run,gen)
        self.assertTrue(all(m["gap"] and m["paused"] for m in joint.report(run)["state"]["members"].values()))

    def test_lost_stop_reply_and_stale_owner_cannot_release_or_stop_a_successor(self):
        import psycopg
        from polysia.errors import MatchInterrupted
        from polysia.operating import PollOwner
        from polysia.shadow_store import PollLedger

        run, generation = self.new()
        original = PollLedger._stop_owned
        attempts = []

        def lost_reply(ledger, key, owner):
            original(ledger, key, owner)
            attempts.append(owner)
            if len(attempts) == 1:
                raise psycopg.OperationalError("lost commit reply")

        with (patch.object(PollLedger, "_stop_owned", lost_reply),
              patch("polysia.shadow_match_worker.match", side_effect=MatchInterrupted("lost"))):
            with self.assertRaises(MatchInterrupted):
                self.round(run, generation, "BUY")
        state = joint.report(run)["state"]
        self.assertEqual(attempts, [attempts[0]] * 2)
        self.assertFalse(state["supervised"])
        self.assertTrue(all(m["paused"] for m in state["members"].values()))
        self.assertEqual(state["generation"], generation+1)
        self.assertEqual([x["action"] for x in state["controls"]].count("unsupervise"), 1)
        self.assertEqual([x["kind"] for x in state["journal"]], ["approved"])
        self.assertEqual(Decimal(state["pending"]["reserve_usd"]), Decimal("2.02"))
        self.assertEqual(Decimal(state["cash_usd"]), Decimal("4.04"))
        self.assertNotIn((run, generation, True), shadow_worker.subscriptions())

        # Only an explicit control may replace that generation.
        current = forward.subscribe(run, True)["generation"]
        with foundation.connect() as db:
            _, _, fresh = joint._read(db, run, lock=True)
            owner = PollLedger.SHARED.claim(db, run, fresh, current, self.clock)
        for stale in (attempts[0], PollOwner(generation, owner.token), PollOwner(current, attempts[0].token)):
            with self.assertRaises(MatchInterrupted), PollLedger.SHARED.holding(run, stale):
                raise MatchInterrupted("old process")
            self.assertEqual(joint.report(run)["state"], fresh)
        with PollLedger.SHARED.holding(run, owner):
            pass
        self.assertIsNone(joint.report(run)["state"]["poll_token"])

    def test_one_reader_two_claims_restart_partial_sale_and_settlement(self):
        run, gen = self.new()
        with self.subTest(stage="one public read"):
            self.assertEqual(self.round(run,gen,"BUY")["readers"], 1)
        first = joint.report(run)
        with self.subTest(stage="two claims"):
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
        with self.subTest(stage="interrupted sale"):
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
        with self.subTest(stage="settlement"):
            self.assertEqual(Decimal(state["cash_usd"]), Decimal("4.19795"))
        self.assertEqual(Decimal(state["fees_usd"]), Decimal(".04705"))
        self.assertIsNone(state["poll_token"])
        self.assertEqual(state["receipts"][-1]["new"], 0)

    def test_complete_forward_receipt_keeps_due_returns_when_admission_fails(self):
        run, gen = self.new((A, B))
        self.clock += 10_001
        self.feed = {w: [trade(1, "BUY", w, self.clock, "8")] for w in (A, B)}
        forward.poll(run, gen)
        self.clock += 10_001
        self.feed = {w: [dict(trade(2, "SELL", w, self.clock, "1"), id="resolution:11", side="RESOLVE",
                              payout="1", book=None)] for w in (A, B)}
        forward.poll(run, gen)
        self.feed = {}
        for _ in range(5):
            self.round(run, gen)
        before = joint.report(run)["state"]
        self.assertEqual(Decimal(before["cash_usd"]), 0)
        self.clock += 10_001
        self.feed[A] = [dict(trade(3, "BUY", A, self.clock, "8", asset="12"), condition="0x"+"7"*64)]
        row = (run, gen, True)
        with (patch.dict("os.environ", POLYSIA_MATCHING_DISABLED="1"),
              patch.object(joint, "_match_pending") as native):
            self.assertEqual(shadow_worker.poll_one(row)["error"], "EngineUnavailable")
            self.assertIn("deferred", shadow_worker.poll_one(row))
            native.assert_not_called()
        after = joint.report(run)["state"]
        self.assertTrue(after["receipts"][-1]["complete"])
        self.assertEqual(after["clock_ms"], self.clock)
        self.assertEqual(after["cursor"], before["cursor"])
        self.assertEqual(len(after["queue"]), after["cursor"]+1)
        self.assertIsNone(after["pending"])
        self.assertFalse(after["supervised"])
        self.assertEqual(Decimal(after["cash_usd"]), 8)
        self.assertEqual(after["journal"][:-2], before["journal"])
        self.assertEqual({r["member"] for r in after["journal"][-2:] if r["kind"] == "capital_return"},
                         set(after["members"]))
        for key, member in after["members"].items():
            self.assertTrue(member["paused"])
            self.assertEqual(Decimal(member["available_usd"]), Decimal(before["members"][key]["available_usd"])+4)
            self.assertEqual(member["lots"]["11"]["receivable_usd"], "0")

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

    def test_gap_cause_survives_receipt_rotation_and_preserves_legacy_unknowns(self):
        from polysia import joint_coverage

        run, gen = self.new()
        self.feed[A] = TimeoutError("fixture")
        self.round(run,gen)
        first = joint.report(run)
        first_time = first["state"]["receipts"][0]["readers"][A]["received_ms"]
        self.feed[A] = []
        self.assertTrue(all(m["interrupted_ms"]==first_time for m in first["state"]["members"].values()))
        for _ in range(34):
            self.round(run,gen)
        final = joint.report(run)
        self.assertEqual(len(final["state"]["receipts"]),32)
        self.assertTrue(all(not r["issues"] for r in final["state"]["receipts"]))
        self.assertEqual(final["observation_coverage"]["wallets"][A],
                         dict(affected_receipts=1,first_ms=first_time,last_ms=first_time,last_reason="TimeoutError"))
        self.assertEqual(final["observation_coverage"]["earlier_unknown"],0)
        old = dict(final["state"])
        del old["earlier_receipts"]
        self.assertEqual(joint_coverage.report(old)["earlier_unknown"],3)
        self.assertFalse(joint_coverage.report(old)["wallets"])

    def test_terminal_batch_disputes_before_maturity_after_return_and_consensus(self):
        for scenario in ("same batch", "at maturity", "after return", "metadata", "agreement"):
            with self.subTest(scenario=scenario):
                run, gen = self.new((A,B))
                try:
                    self.clock += 10_001
                    self.feed = {w:[trade(1,"BUY",w,self.clock,"8")] for w in (A,B)}
                    forward.poll(run,gen)
                    self.assertEqual(Decimal(joint.report(run)["state"]["cash_usd"]), 0)
                    self.clock += 10_001
                    def resolution(w, payout):
                        return dict(trade(2,"SELL",w,self.clock,"1"),id="resolution:11",side="RESOLVE",
                                    payout=payout,book=None)
                    self.feed = {A:[resolution(A,"1.0")], B:[resolution(B,"0" if scenario=="same batch" else "1")]}
                    forward.poll(run,gen)
                    self.clock += 61_000
                    if scenario == "at maturity":
                        self.feed = {A:[resolution(A,"0")],B:[]}
                    else:
                        self.feed = {A:[],B:[]}
                    if scenario == "metadata":
                        async def metadata(cfg, floor, lots):
                            self.assertTrue(lots["11"]["monitor_resolution"])
                            return [], False, self.clock, {"0x"+"c"*64:{"status":"challenged"}}
                        with patch("polysia.shadow_public.fetch",side_effect=metadata):
                            forward.poll(run,gen)
                    else:
                        forward.poll(run,gen)
                    if scenario == "after return":
                        self.assertEqual(Decimal(joint.report(run)["state"]["cash_usd"]), 8)
                        self.clock += 10_001
                        self.feed[B]=[resolution(B,"0")]
                        forward.poll(run,gen)
                    snap = joint.report(run)
                    state = snap["state"]
                    lots = [m["lots"]["11"] for m in state["members"].values()]
                    if scenario == "agreement":
                        self.assertEqual(Decimal(snap["shared_spendable_usd"]),8)
                        self.assertFalse(state.get("disputes"))
                        continue
                    self.assertEqual(Decimal(snap["shared_spendable_usd"]),0)
                    self.assertEqual(Decimal(state["cash_usd"]),8 if scenario=="after return" else 0)
                    self.assertTrue(all(lot["settlement_disputed"] for lot in lots))
                    self.assertTrue(all(m["gap"] and m["paused"] for m in state["members"].values()))
                    self.assertEqual(Decimal(state["disputes"]["11"]["restricted_return_usd"]),
                                     8 if scenario=="after return" else 0)
                    if scenario == "same batch":
                        self.assertNotIn("11",state["terminal"])
                        self.assertEqual(sum(Decimal(l["shares"]) for l in lots),8)
                    elif scenario != "after return":
                        self.assertEqual(sum(Decimal(l["receivable_usd"]) for l in lots),8)
                    self.assertIn("settlement", snap["resume_blocker"])
                    with self.assertRaisesRegex(ValueError,"settlement"):
                        joint.control(run,"resume",next(iter(state["members"])))
                    self.round(run,gen,"BUY")
                    self.assertEqual(sum(j["kind"]=="capital_return" for j in joint.report(run)["state"]["journal"]),
                                     2 if scenario=="after return" else 0)
                finally:
                    forward.subscribe(run,False)

    def test_overlapping_sdk_resolutions_remain_independent_at_credit_maturity(self):
        from polymarket import AsyncPublicClient
        from polymarket.models.data.resolutions import Resolution

        run, gen = self.new((A, B))
        self.clock += 10_001
        self.feed = {w: [trade(1, "BUY", w, self.clock, "8")] for w in (A, B)}
        forward.poll(run, gen)
        self.clock += 10_001
        self.feed = {w: [dict(trade(2, "SELL", w, self.clock, "1"), id="resolution:11", side="RESOLVE",
                              payout="1", book=None)] for w in (A, B)}
        forward.poll(run, gen)
        state = joint.report(run)["state"]
        self.assertEqual(sum(Decimal(m["lots"]["11"]["receivable_usd"]) for m in state["members"].values()), 8)
        self.clock += 61_000
        wallets, queries = {}, {}
        condition = "0x" + "c" * 64

        def listing(client, *, user, **_):
            wallets[client] = user
            return SimpleNamespace(first_page=AsyncMock(return_value=SimpleNamespace(items=[], next_cursor=None)))

        async def resolution(client, *, condition_ids):
            wallet = wallets[client]
            queries[wallet] = condition_ids
            await asyncio.sleep(.1)
            stamp = datetime.fromtimestamp(self.clock / 1000, timezone.utc).isoformat()
            return [Resolution.parse_response(dict(condition_id=condition, status="resolved", extended_review=False,
                        was_disputed=False, new_version_q=False, last_update_timestamp=stamp, resolved_at=stamp,
                        payouts=[1000000, 0] if wallet == A else [0, 1000000]))]

        with patch("polysia.shadow_public.fetch", sdk_fetch), patch("polysia.shadow_public.now_ms", return_value=self.clock), \
                patch.object(AsyncPublicClient, "list_activity", listing), patch.object(AsyncPublicClient, "get_resolutions", resolution):
            forward.poll(run, gen)
        self.assertEqual(queries, {A: [condition], B: [condition]})
        account = joint.report(run)
        state = account["state"]
        self.assertEqual({w: claims[condition]["payouts"] for w, claims in state["latest_resolution_evidence"].items()},
                         {A: ["1", "0"], B: ["0", "1"]})
        self.assertIn("11", state["disputes"])
        self.assertEqual(Decimal(account["shared_spendable_usd"]), 0)
        self.assertFalse(any(j["kind"] == "capital_return" for j in state["journal"]))

    def test_interrupted_sale_requires_same_decimals_source_quote_and_no_terminal(self):
        for change in ("equivalent","changed quote","missing","changed source","terminal","stale"):
            with self.subTest(change=change):
                run, gen = self.new()
                try:
                    self.round(run,gen,"BUY",depth="8")
                    self.clock += 10_001
                    sale = trade(2,"SELL",A,self.clock,"2")
                    self.feed[A] = [sale]
                    with patch("polysia.joint_shadow._match_pending",side_effect=RuntimeError("interruption")):
                        with self.assertRaisesRegex(RuntimeError,"interruption"):
                            forward.poll(run,gen)
                    self.clock += 35_000 if change=="stale" else 10_001
                    echo = dict(sale,received_ms=self.clock,id="same-tx-alt-id",price="0.4900",shares="0.010000",
                                book=dict(sale["book"],received_ms=self.clock,bid="0.490",bid_size="2.00"))
                    if change == "changed quote":
                        echo["book"]["bid_size"] = "3"
                    if change == "changed source":
                        echo["source_ms"] -= 1
                    self.feed[A] = [] if change=="missing" else [echo]
                    if change == "terminal":
                        self.feed[A].append(dict(echo,id="resolution:11",side="RESOLVE",payout="1",book=None))
                    forward.poll(run,gen)
                    state = joint.report(run)["state"]
                    sales = [j for j in state["journal"] if j["kind"]=="matched" and j["order"]["side"]=="SELL"]
                    self.assertEqual(len(sales), int(change=="equivalent"))
                    self.assertEqual(sum(e["side"]=="SELL" for e in state["observations"]),1)
                    self.assertEqual(bool(state["invalid_observations"]),change=="changed source")
                    if change!="terminal":
                        self.assertEqual(sum(Decimal(m["lots"]["11"]["shares"]) for m in state["members"].values()),
                                         6 if change=="equivalent" else 8)
                    self.assertIsNone(state["pending"])
                finally:
                    forward.subscribe(run,False)

    def test_distinct_readers_scoped_failure_and_shared_workspace_capacity(self):
        from polysia.api.runs import supervision
        run, gen = self.new((A,B))
        state = supervision()
        self.assertEqual(state["occupied"], 2)
        self.assertEqual(state["holders"], [dict(mode="joint_shadow_forward", target=str(run),
                                                slots=2, last_poll_ms=None)])
        with foundation.connect() as db:
            single = create(db, leader=A, budget=Decimal(10), entry=Decimal(1), policy='hold_to_resolution', source="public",
                            start_ms=self.clock)
        with self.assertRaisesRegex(ValueError, "Two supervised"):
            subscribe(single, True)
        self.clock += 10_001
        self.feed = {A:TimeoutError(), B:[trade(1,"BUY",B,self.clock,"4")]}
        with redirect_stdout(StringIO()) as output:
            shadow_worker.run(1)
        scan, completed = map(json.loads, output.getvalue().splitlines())
        self.assertEqual(scan["subscriptions"], 1)
        [poll] = completed["polls"]
        self.assertEqual(poll["run"], str(run))
        self.assertEqual(poll["issues"], {A: "TimeoutError"})
        snap = joint.report(run)
        for key, cfg in snap["config"]["members"].items():
            member = snap["state"]["members"][key]
            self.assertFalse(member["paused"] or member["gap"])
            self.assertEqual("interrupted_ms" in member,cfg["leader"]==A)
            self.assertEqual("11" in member["lots"], cfg["leader"] == B)
        self.assertEqual(sorted(wallet for wallet,_,_ in self.reads),[A,B])
        stopped = forward.subscribe(run, False)
        self.assertTrue(all(m["paused"] for m in stopped["members"].values()))
        with self.assertRaises(ObsoletePoll):
            forward.poll(run,gen)
        subscribe(single, True)
        self.addCleanup(subscribe, single, False)
        self.assertEqual(supervision()["holders"], [dict(mode="independent", target=str(single),
                                                        slots=1, last_poll_ms=None)])
        with self.assertRaisesRegex(ValueError, "Two supervised"):
            forward.subscribe(run, True)

    def test_last_slot_is_atomic_across_independent_and_shared_accounts(self):
        from polysia.api.runs import supervision
        from polysia.shadow_store import ReaderLimit
        from threading import Barrier

        shared, _ = self.new((A,A))
        self.assertEqual(supervision()["occupied"], 1)
        occupants = []
        for leader in (A,B):
            with foundation.connect() as db:
                target = create(db, leader=leader, budget=Decimal(10), entry=Decimal(1),
                                policy="hold_to_resolution", source="public", start_ms=self.clock)
            occupants.append(target)
            self.addCleanup(subscribe, target, False)
        start = Barrier(2, timeout=5)

        def compete(run):
            start.wait()
            try:
                subscribe(run, True)
                return run
            except ReaderLimit:
                return None

        with ThreadPoolExecutor(2) as pool:
            winner, = filter(None, pool.map(compete, occupants))
        mixed = supervision()
        self.assertEqual(mixed["occupied"], mixed["limit"])
        self.assertCountEqual([(h["target"], h["mode"], h["slots"]) for h in mixed["holders"]],
                              [(str(shared),"joint_shadow_forward",1), (str(winner),"independent",1)])
        self.assertEqual({row[0] for row in shadow_worker.subscriptions()}, {shared, winner})
        for member in joint.report(shared)["config"]["members"]:
            joint.control(shared, "pause", member)
        self.assertEqual(supervision(), mixed)

    def test_scheduled_early_wakeup_reads_at_due_time_and_fences_replacement(self):
        self.start_patch("polysia.shadow_public.now_ms", side_effect=lambda: self.clock)
        shared, _ = self.new()
        with foundation.connect() as db:
            single = create(db, leader=B, budget=Decimal(10), entry=Decimal(1), policy='hold_to_resolution',
                            source="public", start_ms=self.clock)
        self.addCleanup(subscribe, single, False)
        for run, subscription, lock_key in ((shared, forward.subscribe, 7312), (single, subscribe, 7301)):
            with self.subTest(run=run):
                subscription(run, True)
                self.reads.clear()
                shadow_worker.run(cycles=1)
                self.assertEqual(len(self.reads), 1)

                def at_deadline(seconds):
                    self.assertEqual(seconds, .003)
                    with foundation.connect() as db:
                        self.assertTrue(db.execute("SELECT pg_try_advisory_xact_lock(hashtextextended(%s,%s))",
                                                   (str(run), lock_key)).fetchone()[0])
                    self.clock += 3

                self.clock += 9_997
                with patch.object(shadow_worker, "sleep", side_effect=at_deadline) as wait:
                    shadow_worker.run(cycles=1)
                wait.assert_called_once()
                self.assertEqual(len(self.reads), 2)

                def replace(seconds):
                    at_deadline(seconds)
                    subscription(run, False)
                    subscription(run, True)

                self.clock += 9_997
                with patch.object(shadow_worker, "sleep", side_effect=replace) as wait:
                    shadow_worker.run(cycles=1)
                wait.assert_called_once()
                self.assertEqual(len(self.reads), 2)
                subscription(run, False)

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
            db.execute("UPDATE shadow_shared_accounts SET state=jsonb_set(state,'{restore_hold}','true') WHERE id=%s",(run,))
        with self.assertRaisesRegex(ValueError, "restore hold"):
            forward.subscribe(run,True)
        before = joint.report(run)
        self.assertIn("restore hold", before["resume_blocker"])
        released = joint.control(run, "release", expected=before["version"])
        self.assertEqual((released["action"], released["member"], released["restore_hold"]), ("release", None, False))
        off = joint.report(run)
        self.assertEqual(released["version"], off["version"])
        self.assertIn("Start monitoring", off["resume_blocker"])
        member = next(iter(off["state"]["members"]))
        with self.assertRaisesRegex(ValueError, "Start monitoring"):
            joint.control(run, "resume", member, expected=off["version"])
        self.assertEqual(joint.report(run), off)
        for enabled in (True, True, False):
            version = joint.report(run)["version"]
            result = forward.subscribe(run, enabled, expected=version, receipt=True)
            after = joint.report(run)
            self.assertEqual(after["resume_blocker"] is None, enabled)
            self.assertTrue(all(m["paused"] for m in after["state"]["members"].values()))
            self.assertEqual(result, dict(action="supervise" if enabled else "unsupervise", member=None,
                                          shared_account_id=str(run), reviewed_version=version, version=after["version"],
                                          outcome="committed" if version != after["version"] else "unchanged",
                                          paused={k: True for k in after["state"]["members"]},
                                          supervised=enabled, restore_hold=False))

    def test_resume_limits_apply_to_both_review_and_commit(self):
        run, _ = self.new()
        member = next(iter(joint.report(run)["state"]["members"]))
        joint.control(run, "pause", member)
        for limit in ("capacity", "history"):
            with foundation.connect() as db:
                _, _, state = joint._read(db, run, lock=True)
                state["capacity_reached"] = limit == "capacity"
                if limit == "history":
                    state["controls"] = state["controls"][-1:] * 128
                joint._save(db, run, state)
            before = joint.report(run)
            self.assertIn(limit, before["resume_blocker"])
            with self.assertRaisesRegex(ValueError, limit):
                joint.control(run, "resume", member, expected=before["version"])
            self.assertEqual(joint.report(run), before)

    def prepare_distinct_readers(self, *, shared_condition=False, shared_asset=False):
        run, gen = self.new((A,B))
        self.clock += 10_001
        other = trade(2, "BUY", B, self.clock, "8", "11" if shared_asset else "22")
        if not shared_condition:
            other["condition"] = "0x" + "d" * 64
        elif not shared_asset:
            other["outcome_index"] = 1
        self.feed = {A:[trade(1, "BUY", A, self.clock, "8")], B:[other]}
        forward.poll(run, gen)
        self.feed = {}
        for _ in range(3):
            self.round(run, gen)
        self.clock += 10_001
        return run, gen, other

    def fill_general_observation_capacity(self, run):
        # Seed the diagnostic prefix in one transaction. Entries and all subsequent
        # reductions use the normal polling, WAL-backed intent and native matching path.
        with foundation.connect() as db:
            _, _, state = joint._read(db, run, lock=True)
            for i in range(len(state["observations"]), 512):
                event = dict(id=f"diag-{i}", side="UNSUPPORTED", leader=A, asset="UNKNOWN",
                             source_ms=state["clock_ms"], received_ms=state["clock_ms"])
                state["observations"].append(event)
                state["queue"].append([i, ""])
                joint.record_decision(state, "unsupported activity", event, i, "", state["clock_ms"])
            state["cursor"] = len(state["queue"])
            joint._save(db, run, state)

    def test_declined_sale_cannot_reprice_and_overflow_fences_only_its_holding(self):
        run, gen, other = self.prepare_distinct_readers()
        self.fill_general_observation_capacity(run)
        no_book = dict(trade(700, "SELL", A, self.clock, "4"), book=None)
        self.feed = {A: [no_book]}
        forward.poll(run, gen)
        self.clock += 10_001
        updated = trade(700, "SELL", A, self.clock, "4")
        updated["source_ms"] = no_book["source_ms"]
        self.feed[A] = [updated, *[dict(trade(i, "SELL", A, self.clock, "4"), book=None)
                                  for i in range(701, 764)]]
        forward.poll(run, gen)
        state = joint.report(run)["state"]
        self.assertEqual(len(state["observations"]), 512)
        self.assertEqual(len(state["exit_declines"][A]["11"]["events"]), 64)
        self.clock += 10_001
        self.feed = {A: [dict(trade(764, "SELL", A, self.clock, "4"), book=None), updated],
                     B: [dict(trade(765, "SELL", B, self.clock, "4", "22"), condition=other["condition"])]}
        forward.poll(run, gen)
        state = joint.report(run)["state"]
        self.assertEqual(state["exit_declines"][A]["11"]["floor_ms"], no_book["source_ms"])
        self.assertEqual(len(state["observations"]), 513)
        self.assertEqual(Decimal(state["cash_usd"]), Decimal("1.9404"))

        self.clock += 10_001
        self.feed = {A: [trade(766, "SELL", A, self.clock, "4")]}
        forward.poll(run, gen)
        self.assertEqual(Decimal(joint.report(run)["state"]["cash_usd"]), Decimal("3.8808"))

    def test_far_future_sales_cannot_poison_current_holding_or_reprice_on_return(self):
        run, gen, _ = self.prepare_distinct_readers()
        self.fill_general_observation_capacity(run)
        future = self.clock + 365 * 86400_000
        bad = [dict(trade(i, "SELL", A, self.clock, "8"), source_ms=future, book=None)
               for i in range(900, 965)]
        self.feed[A] = bad[:64]
        forward.poll(run, gen)
        self.clock += 10_001
        self.feed[A] = bad[64:]
        forward.poll(run, gen)
        self.clock += 10_001
        self.feed[A] = [trade(970, "SELL", A, self.clock, "2")]
        forward.poll(run, gen)
        state = joint.report(run)["state"]
        self.assertEqual(Decimal(state["cash_usd"]), Decimal(".9702"))
        self.assertEqual(state["exit_declines"][A]["11"]["floor_ms"], 0)
        membership = state["exit_declines"][A]["11"]["future_sale_filter"]
        self.assertTrue(0 < len(membership) <= 2048)
        self.clock += 10_001
        corrected = trade(900, "SELL", A, self.clock, "8")
        self.feed[A] = [dict(corrected, id="alternate-provider-spelling")]
        result = forward.poll(run, gen)
        self.assertIn("earlier future-dated receipt", result["issues"][A])
        self.assertEqual(Decimal(joint.report(run)["state"]["cash_usd"]), Decimal(".9702"))
        self.clock = future
        self.feed[A] = []
        forward.poll(run, gen)
        self.clock += 10_001
        self.feed[A] = [dict(trade(900, "SELL", A, self.clock, "8"), source_ms=future)]
        forward.poll(run, gen)
        self.assertEqual(Decimal(joint.report(run)["state"]["cash_usd"]), Decimal(".9702"))

    def test_repeated_trade_current_book_conflicts_with_other_wallet_held_asset(self):
        run, gen, _ = self.prepare_distinct_readers(shared_condition=True, shared_asset=True)
        old = dict(trade(980, "SELL", A, self.clock, "4"), book=None)
        self.feed[A] = [old]
        forward.poll(run, gen)
        self.fill_general_observation_capacity(run)
        self.clock += 10_001
        repeat = dict(trade(980, "SELL", A, self.clock, "4"), source_ms=old["source_ms"])
        repeat["book"]["bid"] = "0.10"
        self.feed = {A:[repeat], B:[trade(981, "SELL", B, self.clock, "4")]}
        result = forward.poll(run, gen)
        self.assertEqual(set(result["issues"]), {A,B})
        state = joint.report(run)["state"]
        self.assertFalse(any(j["kind"]=="matched" and j["order"]["side"]=="SELL" for j in state["journal"]))
        self.assertNotIn(2, state["invalid_observations"])  # Original sale had no book.

    def test_wrong_terminal_identity_holds_credit_before_and_after_capacity(self):
        for bounded, change in ((False, {"condition":"0x"+"e"*64}), (True, {"outcome_index":1})):
            with self.subTest(bounded=bounded):
                run, gen, _ = self.prepare_distinct_readers()
                try:
                    if bounded:
                        self.fill_general_observation_capacity(run)
                    wrong = dict(trade(800, "SELL", A, self.clock, "2"), id="resolution:11", side="RESOLVE",
                                 payout="1", book=None)
                    wrong.update(change)
                    self.feed[A] = [wrong]
                    forward.poll(run, gen)
                    self.feed = {}
                    self.clock += 61_000
                    forward.poll(run, gen)
                    snap = joint.report(run)
                    self.assertIn("11", snap["state"]["disputes"])
                    self.assertNotIn("11", snap["state"]["terminal"])
                    self.assertEqual(Decimal(snap["shared_spendable_usd"]), 0)
                    self.assertFalse(any(j["kind"]=="capital_return" for j in snap["state"]["journal"]))
                finally:
                    forward.subscribe(run, False)

    def test_capacity_stale_sales_cannot_strand_other_holding(self):
        run, gen, other = self.prepare_distinct_readers()
        self.fill_general_observation_capacity(run)
        before = joint.report(run)
        self.feed[A] = [dict(trade(i, "SELL", A, self.clock, "4"), source_ms=self.clock-31_000, book=None)
                        for i in range(100, 164)]
        forward.poll(run, gen)
        self.clock += 10_001
        self.feed = {B: [dict(trade(400, "SELL", B, self.clock, "2", "22"), condition=other["condition"])]}
        forward.poll(run, gen)
        result = joint.report(run)
        state = result["state"]
        by_wallet = {cfg["leader"]: state["members"][k] for k, cfg in result["config"]["members"].items()}
        self.assertEqual(Decimal(by_wallet[B]["lots"]["22"]["shares"]), 2)
        self.assertEqual(Decimal(by_wallet[A]["lots"]["11"]["shares"]), 4)
        self.assertEqual(result["config"], before["config"])
        self.assertEqual(state["observations"][:512], before["state"]["observations"])
        self.assertEqual(len(state["observations"]), 513)
        self.assertEqual(state["omitted"], 64)
        self.assertEqual(Decimal(state["cash_usd"]), Decimal(".9702"))
        # A previously full raw tail may already exist after upgrade. Retain
        # its receipts verbatim and use the per-holding reserve from here.
        with foundation.connect() as db:
            _, _, old = joint._read(db, run, lock=True)
            for i in range(len(old["observations"]), 576):
                stale = dict(trade(1000+i, "SELL", A, self.clock, "1"), source_ms=self.clock-31_000, book=None)
                old["observations"].append(stale)
                key = next(k for k, cfg in result["config"]["members"].items() if cfg["leader"] == A)
                old["queue"].append([i, key])
                joint.record_decision(old, "expired, incomplete or terminal public evidence", stale, i, key, self.clock)
            old["cursor"] = len(old["queue"])
            joint._save(db, run, old)

        self.clock += 10_001
        first = dict(trade(401, "SELL", B, self.clock, "2", "22"), condition=other["condition"])
        second = dict(trade(404, "SELL", B, self.clock, "4", "22"), condition=other["condition"])
        second["book"]["source_ms"] += 1
        self.feed[B] = [first, second]
        with patch.object(joint, "_match_pending", side_effect=RuntimeError("controlled restart")):
            with self.assertRaisesRegex(RuntimeError, "controlled restart"):
                forward.poll(run, gen)
        interrupted = joint.report(run)["state"]
        self.assertEqual(interrupted["pending"]["source_id"], first["id"])
        self.assertEqual(len(interrupted["observations"]), 577)
        self.clock += 10_001
        self.feed[B] = [dict(first, received_ms=self.clock)]
        forward.poll(run, gen)
        after_nonfill = joint.report(run)["state"]
        self.assertEqual(after_nonfill["journal"][-1]["result"]["fills"], [])
        self.assertEqual(Decimal(after_nonfill["cash_usd"]), Decimal(".9702"))
        self.clock += 10_001
        self.feed[B] = [dict(trade(402, "SELL", B, self.clock, "2", "22"), condition=other["condition"])]
        forward.poll(run, gen)
        self.assertEqual(len(joint.report(run)["state"]["observations"]), 577)
        self.clock += 10_001
        replenished = dict(trade(403, "SELL", B, self.clock, "1", "22"), condition=other["condition"])
        replenished["book"]["bid"] = "0.50"
        self.feed[B] = [replenished]
        forward.poll(run, gen)
        smaller = joint.report(run)["state"]
        self.assertEqual([Decimal(f["size"]) for f in smaller["journal"][-1]["result"]["fills"]], [1])
        self.clock += 10_001
        self.feed[B] = [dict(trade(405, "SELL", B, self.clock, "4", "22"), condition=other["condition"])]
        forward.poll(run, gen)
        last = joint.report(run)["state"]
        self.assertEqual(last["observations"][:576], old["observations"])
        self.assertEqual(len(last["observations"]), 579)
        self.assertEqual(Decimal(last["cash_usd"]), Decimal("1.9503"))
        self.assertTrue(all(m["paused"] for m in last["members"].values()))
        self.assertEqual(Decimal(last["fees_usd"]), Decimal(".0597"))
        self.clock += 10_001
        terminal = dict(trade(500, "SELL", A, self.clock, "2"), id="resolution:11", side="RESOLVE",
                        source_ms=self.clock-50, payout="1", book=None)
        self.feed = {A: [terminal]}
        forward.poll(run, gen)
        settled = joint.report(run)["state"]
        self.assertIn("11", settled["terminal"])
        self.assertEqual(len(settled["observations"]), 580)
        self.clock += 61_000
        self.feed = {A: [dict(terminal, payout="0", received_ms=self.clock)]}
        forward.poll(run, gen)
        disputed = joint.report(run)
        self.assertEqual(Decimal(disputed["shared_spendable_usd"]), 0)
        self.assertIn("11", disputed["state"]["disputes"])
        self.assertFalse(any(j["kind"] == "capital_return" for j in disputed["state"]["journal"]))

    def test_independent_sale_commits_while_unrelated_wallet_read_is_outstanding(self):
        run, gen, _ = self.prepare_distinct_readers()
        sale = dict(trade(3, "SELL", A, self.clock, "3"), source_ms=self.clock-28_000)
        entry = trade(4, "BUY", A, self.clock, "8", "33")
        waiting, release = Event(), Event()
        async def fetch(cfg, floor, held):
            if cfg["leader"] == A:
                self.assertEqual(set(held), {"11"})
                return [entry, sale], False, self.clock, {}
            self.assertEqual(set(held), {"22"})
            waiting.set()
            await asyncio.to_thread(release.wait, 6)
            raise TimeoutError()
        with patch("polysia.shadow_public.fetch", side_effect=fetch), ThreadPoolExecutor(1) as pool:
            active = pool.submit(forward.poll, run, gen)
            try:
                self.assertTrue(waiting.wait(3))
                deadline = monotonic() + 3
                while True:
                    snap = joint.report(run)
                    member = next(m for k,m in snap["state"]["members"].items() if snap["config"]["members"][k]["leader"] == A)
                    if Decimal(member["lots"]["11"]["shares"]) == 1 or monotonic() >= deadline:
                        break
                    sleep(.015)
                self.assertEqual(Decimal(member["lots"]["11"]["shares"]), 1)
                self.assertFalse(snap["state"]["receipts"][-1]["complete"])
                self.assertEqual(set(snap["state"]["receipts"][-1]["readers"]), {A})
                self.assertNotIn("33", member["lots"])
                self.assertFalse(active.done())
            finally:
                self.clock += 4_000
                release.set()
            self.assertEqual(active.result(5)["issues"], {B: "TimeoutError"})
        state = joint.report(run)["state"]
        self.assertTrue(state["receipts"][-1]["complete"])
        self.assertEqual(state["receipts"][-1]["readers"][A]["received_ms"], self.clock-4_000)
        fills = [j for j in state["journal"] if j["kind"] == "matched" and j["order"]["side"] == "SELL"]
        self.assertEqual([Decimal(f["size"]) for f in fills[0]["result"]["fills"]], [3])

    def test_related_slow_reader_keeps_condition_finality_and_bid_priority(self):
        for competing in (False, True):
            with self.subTest(competing=competing):
                run, gen, other = self.prepare_distinct_readers(shared_condition=True, shared_asset=competing)
                try:
                    when = self.clock
                    sale = trade(3, "SELL", A, when, "5")
                    async def fetch(cfg, floor, held):
                        if cfg["leader"] == A:
                            return [sale], False, when, {}
                        await asyncio.sleep(.2)
                        if competing:
                            return [dict(sale, leader=B)], False, when, {}
                        opposite = dict(other, side="RESOLVE", id="resolution:22", payout="1", book=None,
                                        received_ms=when, source_ms=when-5)
                        return [opposite], False, when, {other["condition"]: {"status":"resolved"}}
                    with patch("polysia.shadow_public.fetch", side_effect=fetch):
                        forward.poll(run, gen)
                    state = joint.report(run)["state"]
                    sales = [j for j in state["journal"] if j["kind"] == "matched" and j["order"]["side"] == "SELL"]
                    if competing:
                        self.assertEqual([j["member"] for j in sales], sorted(state["members"]))
                        self.assertEqual([sum(Decimal(f["size"]) for f in j["result"]["fills"]) for j in sales], [4,1])
                    else:
                        self.assertFalse(sales)
                        self.assertIn("22", state["terminal"])
                finally:
                    forward.subscribe(run, False)

    def test_interrupted_exclusive_exit_recovers_before_slow_reader_and_stop_fences_late_entry(self):
        run, gen, _ = self.prepare_distinct_readers()
        sale = dict(trade(3, "SELL", A, self.clock, "3"), source_ms=self.clock-17_000)
        self.feed[A] = [sale]
        with patch.object(joint, "_match_pending", side_effect=RuntimeError("controlled restart")):
            with self.assertRaisesRegex(RuntimeError, "controlled restart"):
                forward.poll(run, gen)
        approved = joint.report(run)["state"]["pending"]["order"]["id"]
        self.clock += 10_001
        posted, release = Event(), Event()
        native_post = joint._post
        def finish(state, result, *, booked_ms):
            native_post(state, result, booked_ms=booked_ms)
            posted.set()
        async def fetch(cfg, floor, held):
            if cfg["leader"] == A:
                return [dict(sale,received_ms=self.clock)], False, self.clock, {}
            await asyncio.to_thread(release.wait, 6)
            return [trade(4, "BUY", B, self.clock, "8", "33")], False, self.clock, {}
        with patch("polysia.shadow_public.fetch", side_effect=fetch), patch.object(joint, "_post", side_effect=finish), ThreadPoolExecutor(1) as pool:
            active = pool.submit(forward.poll, run, gen)
            try:
                self.assertTrue(posted.wait(3))
                stopped = forward.subscribe(run, False)
                self.assertFalse(stopped["receipts"][-1]["complete"])
                self.assertIsNone(stopped["pending"])
            finally:
                release.set()
            with self.assertRaises(ObsoletePoll):
                active.result(5)
        state = joint.report(run)["state"]
        self.assertEqual([j["order"]["id"] for j in state["journal"]
                          if j["kind"] == "matched" and j["order"]["side"] == "SELL"], [approved])
        self.assertTrue(all(e["asset"] != "33" for e in state["observations"]))
        self.assertFalse(state["supervised"])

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
