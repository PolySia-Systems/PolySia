"""Two real saved v1 drafts, one simulated account, PostgreSQL and the pinned Nautilus matcher."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from decimal import Decimal as D
from importlib.metadata import version
from io import BytesIO, TextIOWrapper
import json
from tests.qa_database import database_enabled
import unittest
from unittest.mock import patch
from uuid import uuid4

import psycopg

from polysia.errors import RunMissing, SharedAccountMissing
from polysia import foundation, joint_cli, joint_shadow as joint
from tests.research_fixture import save_selection
from tests.research_fixture import save_draft, reviewed, post_reviewed

START = 1_800_000_000_000
A = "0x" + "1" * 40
B = "0x" + "2" * 40


def observation(source="entry", leader=A, received=100, **changes):
    when = START + received
    return dict(dict(id=source, leader=leader, asset="YES01", side="BUY", source_ms=when - 10,
                     received_ms=when, price="0.50", shares="100", book=dict(
                         ask="0.50", bid="0.49", tick="0.01", minimum="1", bid_size="5",
                         ask_size="5", source_ms=when - 5, received_ms=when)), **changes)


class ReplayChronology(unittest.TestCase):
    def setUp(self):
        from tests.test_strategy_policy import RULE
        self.run = uuid4()
        self.cfg = dict(mode="joint_shadow_replay", members={A:dict(leader=A, budget_usd="100",
                        policy="exit_on_later_sale", sizing=dict(mode="mirror"), entry_usd="10",
                        rules=dict(RULE, repeat=True, fraction_sold=True))})
        self.state = joint.initial_state(START, "100", self.cfg["members"])
        self.state["remaining_bids"] = {}

    def claim(self, received, source, side="BUY", **terms):
        event = observation(str(received), received=received, source_ms=START+source, side=side,
                            condition="0x"+"7"*64, outcome_index=1)
        event.update(shares="6", price="0.50" if side=="BUY" else "0.49")
        event.update(terms)
        event["book"].update(ask_size="20", bid_size="20")
        self.state["clock_ms"] = event["received_ms"]
        return joint._claim(self.run, self.cfg, self.state, A, event, event["book"], {"events":[event]})

    def fill(self, size):
        self.state = json.loads(json.dumps(self.state))
        price = self.state["pending"]["order"]["limit"]
        joint._post(self.state, dict(fills=[dict(size=size, price=price)] if size else []))

    def test_strict_source_intervals_survive_partial_fills_and_restart(self):
        self.assertEqual(self.claim(100, 90, shares="12"), "approved")
        self.fill("12")
        def reduce(received, source, before="90", **terms):
            return self.claim(received, source, "SELL", shares="10" if before=="100" else "15",
                              before_shares=before, contiguous=True, **terms)
        self.assertEqual(reduce(210, 200, "100", source_until_ms=START+205), "approved")
        self.assertEqual(D(self.state["pending"]["order"]["size"]), D("1.20"))
        self.fill("1")
        for received, source in enumerate((190, 200, 205), 220):
            self.assertIn("ordering", reduce(received, source))
            self.assertIsNone(self.state["pending"])
        self.assertIn("discontinuous", reduce(240, 230, "89"))
        self.assertEqual(reduce(260, 250), "approved")
        self.assertEqual(D(self.state["pending"]["order"]["size"]), 2)
        self.fill("2")
        self.assertEqual(D(self.state["members"][A]["lots"]["YES01"]["shares"]), 9)

    def test_purchase_fragments_and_latest_contributing_fill_fence_resolution(self):
        fragments = [dict(id=str(t), source_ms=START+t, shares="3", price="0.50") for t in (80, 95)]
        self.assertEqual(self.claim(100, 80, fragments=fragments, source_until_ms=START+95), "approved")
        self.fill("6")
        self.assertIn("ordering", self.claim(120, 94, "SELL", before_shares="100", contiguous=True))
        self.assertEqual(self.claim(200, 150), "approved")
        self.fill("6")
        self.assertEqual(self.claim(240, 230), "approved")
        self.fill(None)
        terminal = observation("resolution", received=300, side="RESOLVE", condition="0x"+"7"*64,
                               outcome_index=1, payout="1", source_ms=START+180)
        with self.assertRaisesRegex(ValueError, "predates"):
            joint._resolve(self.state, terminal)
        self.assertFalse(self.state["terminal"])
        self.assertEqual(joint._resolve(self.state, dict(terminal, source_ms=START+210)), "modeled resolution")
        lot = self.state["members"][A]["lots"]["YES01"]
        self.assertEqual((D(lot["settlement_shares"]), D(lot["receivable_usd"])), (12, 12))


class EngineReceipts(unittest.TestCase):
    def test_condition_identity_across_restored_opposite_exposure(self):
        from polysia.joint_tape import canonical_request
        from polysia.strategy_models import CopyRules
        from tests.test_strategy_policy import RULE
        a,other = "0x"+"ab"*32,"0x"+"cd"*32
        upper = "0x"+"AB"*32
        left,right = [str(uuid4()) for _ in range(2)]
        for rule,same,different in ((dict(exclude_conditions=[a]),False,True),
                                    (dict(condition_usd="5.00"),False,True),
                                    (dict(max_markets=1),True,False)):
            rules = CopyRules.model_validate(RULE|rule).model_dump(exclude_unset=True)
            terms = dict(policy="hold_to_resolution",budget_usd="10.00",entry_usd="2.00")
            members = {left:dict(terms,leader=A),right:dict(terms,leader=B,rules=rules)}
            cfg = dict(mode="joint_shadow_replay",members=members)
            for held,incoming,allowed in ((a,a,same),(a,upper,same),(upper,a,same),(upper,other,different),
                                         (a,"0xBad",False)):
                with self.subTest(rule=rule,held=held,incoming=incoming):
                    event = observation("decision",B,asset="77",price="0.40",condition=incoming,outcome_index=1)
                    event["book"].update(ask="0.40",bid="0.39",ask_size="20")
                    req = canonical_request([(left,1),(right,1)],"10",START,[event])
                    state = joint.initial_state(START,"6.00",members)
                    state["members"][left]["lots"]["76"] = dict(condition=held,outcome_index=0,
                        cost_basis_usd="4.00",shares="10",acquired_shares="10")
                    restored = json.loads(json.dumps(state))
                    result = joint._claim(uuid4(),cfg,restored,right,req["events"][0],event["book"],req)
                    self.assertEqual(result=="approved",allowed,result)
                    self.assertEqual(req["events"][0]["condition"],incoming)
                    if allowed:
                        self.assertEqual(D(restored["pending"]["reserve_usd"]),D("1.999800"))
                    else:
                        self.assertEqual(restored,state)

    def test_native_ioc_history_and_depth_at_the_approved_limit(self):
        from polysia import shadow_match as engine

        top = observation()["book"]
        top.update(ask="0.40", ask_size="2", bid="0.39")
        buy = dict(id="entry", side="BUY", asset="ALPHA", limit="0.40", size="5", book=top)
        for model in ("L1_MBP", "L2_MBP"):
            order = dict(buy, book_model=model)
            partial = engine.match_history([order], "10.00")
            self.assertEqual(partial["events"][-3:], ["OrderAccepted", "OrderFilled", "OrderCanceled"])
            self.assertEqual(partial["status"], "CANCELED")
            self.assertEqual([D(f["size"]) for f in partial["fills"]], [2])
            self.assertEqual(engine.match_history([dict(order, size="2")], "10.00")["status"], "FILLED")
            miss = engine.match_history([dict(order, limit="0.39")], "10.00")
            self.assertEqual((miss["fills"], miss["status"]), ([], "CANCELED"))
            sale = dict(order, id="exit", side="SELL", size="2", limit="0.39")
            prior = dict(order, result=partial)
            self.assertEqual(engine.match_history([prior, sale], "10.00")["status"], "FILLED")
            with self.assertRaisesRegex(RuntimeError, "Historical fill changed"):
                engine.match_history([dict(prior, result=miss), sale], "10.00")

        del top["bid"], top["bid_size"]
        self.assertEqual(engine.match_history([order], "10.00"), partial)
        deeper = dict(order, limit="0.41")
        self.assertEqual(engine.match_history([deeper], "10.00")["fills"], partial["fills"])
        snapshot = engine.depth_snapshot

        def two_levels(instrument, book, ns, sequence):
            levels = snapshot(instrument, book, ns, sequence).deltas
            second = engine.BookOrder(engine.OrderSide.SELL, engine.price("0.41"), engine.quantity("3"), 0)
            last = engine.RecordFlag.F_LAST.value
            return engine.OrderBookDeltas(instrument, [levels[0],
                engine.OrderBookDelta(instrument, engine.BookAction.ADD, levels[1].order, 0, sequence + 1, ns, ns),
                engine.OrderBookDelta(instrument, engine.BookAction.ADD, second, last, sequence + 2, ns, ns)])

        with patch.object(engine, "depth_snapshot", two_levels):
            self.assertEqual(engine.match_history([order], "10.00"), partial)
            fills = engine.match_history([deeper], "10.00")["fills"]
            self.assertEqual([(D(f["size"]), D(f["price"])) for f in fills], [(2, D(".40")), (3, D(".41"))])
            self.assertEqual(sum(D(f["size"]) * D(f["price"]) for f in fills), D("2.03"))


@unittest.skipUnless(database_enabled("POLYSIA_SHADOW_TEST_DB"), "requires explicitly isolated PostgreSQL")
class JointReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from polysia.initialize import initialize_schema
        initialize_schema()

    def drafts(self, leaders=(A, A), cap="20.00", policies=("hold_to_resolution", "hold_to_resolution"), entry="2.02"):
        ids = sorted([str(uuid4()), str(uuid4())])
        for key, leader, policy in zip(ids, leaders, policies, strict=True):
            save_selection(dict(address=leader, name="Joint Shadow fixture"))
            save_draft(dict(id=key, revision=0, address=leader, name="Joint fixture",
                            budget_usd=cap, entry_usd=entry, policy=policy))
        return [(key, 1) for key in ids]

    def test_ignored_sales_cannot_commit_invalid_tape_or_receipts(self):
        from fastapi.testclient import TestClient
        from polysia.web import application

        origin = "http://localhost"
        account = str(uuid4())
        request = dict(shared_account_id=account, cash="4.04", drafts=self.drafts(), start_ms=START)
        sale = observation("ignored", side="SELL")
        with TestClient(application(), base_url=origin, headers={"origin": origin}) as client:
            for change in (dict(price=0.5), dict(price="-0.01"), dict(shares="-2.5"), dict(shares=False),
                           dict(extra=True), dict(book=dict(sale["book"], ask=1)), dict(book=dict(sale["book"], extra=0)),
                           dict(book=dict(sale["book"], ask_size=None)), dict(book=dict(sale["book"], bid=None)),
                           dict(side="RESOLVE", payout="0.1234567"), dict(side="RESOLVE")):
                with self.subTest(change=change):
                    tape = json.dumps([observation(), dict(sale, **change)])
                    response = client.post("/api/joint-review", json=dict(request, tape=tape))
                    self.assertIn(response.status_code, (400, 409))
                    self.assertEqual(response.json()["outcome"], "refused")
                    self.assertEqual(client.get("/api/joint-report", params={"shared_account_id":account}).status_code, 404)
            good = post_reviewed(client, "/api/joint-start", json=dict(request, tape=json.dumps([sale])))
            self.assertEqual(good.status_code, 200)
            self.assertEqual(good.json()["current"]["request"]["events"], [sale])

    def test_sale_notices_cannot_override_the_frozen_member_policies(self):
        sale = observation("notice", side="SELL")
        hold = self.drafts()
        mixed = self.drafts(policies=("hold_to_resolution", "exit_on_later_sale"))
        for key in ("price", "shares"):
            del sale[key]
            account = uuid4()
            reviewed(joint.create, account, hold, "4.04", START, [sale])
            report = joint.report(account)
            self.assertTrue(report["config"]["sale_notices_allowed"])
            frozen = report["request"]["events"][0]
            self.assertEqual(frozen, dict(sale, sale_policy="hold_to_resolution"))
            self.assertEqual(reviewed(joint.create, account, hold, "4.04", START, [sale]), account)
            self.assertEqual(reviewed(joint.create, account, hold, "4.04", START, [frozen]), account)
            self.assertEqual(joint.report(account), report)
            for event in (sale, frozen):
                blocked = uuid4()
                with self.assertRaises(ValueError):
                    reviewed(joint.create, blocked, mixed, "4.04", START, [event])
                with self.assertRaises(SharedAccountMissing):
                    joint.report(blocked)

    def test_identical_snapshots_have_distinct_control_authority(self):
        drafts = self.drafts()
        left, right = uuid4(), uuid4()
        for account in (left, right):
            reviewed(joint.create, account, drafts, "40", START, [observation()])
        original, target = joint.report(left), joint.report(right)
        self.assertEqual(original["state"], target["state"])
        member = drafts[0][0]
        with self.assertRaisesRegex(ValueError, "changed"):
            joint.control(right, "pause", member, expected=original["version"])
        with self.assertRaisesRegex(ValueError, "changed"):
            joint.advance(right, expected=original["version"], intent_id=str(uuid4()))
        self.assertEqual(target, joint.report(right))
        receipt = joint.control(right, "pause", member, expected=target["version"])
        after = joint.report(right)
        self.assertTrue(after["state"]["members"][member]["paused"])
        self.assertEqual(receipt, dict(action="pause", member=member, shared_account_id=str(right),
                                       reviewed_version=target["version"], version=after["version"],
                                       outcome="committed", supervised=None, restore_hold=False,
                                       paused={k: v["paused"] for k, v in after["state"]["members"].items()}))
        again = joint.control(right, "pause", member, expected=after["version"])
        self.assertEqual(again, dict(receipt, reviewed_version=after["version"], outcome="unchanged"))

    def test_directory_paginates_each_mode_before_applying_the_limit(self):
        from psycopg.types.json import Jsonb
        from polysia.joint_workspace import listing

        forward, replay = "joint_shadow_forward", "joint_shadow_replay"
        with foundation.connect() as db:
            db.execute("CREATE TEMP TABLE shadow_shared_accounts (LIKE public.shadow_shared_accounts INCLUDING ALL)")

            def insert(mode, start):
                key = uuid4()
                db.execute("INSERT INTO shadow_shared_accounts VALUES (%s,%s,%s,'{}')",
                           (key, Jsonb({"start_ms":start}), Jsonb({"mode":mode, "members":{}})))
                return str(key)

            groups = {mode:sorted(insert(mode, start) for _ in range(51))
                      for mode, start in ((forward, START), (replay, START+1))}
            with patch("polysia.joint_workspace.connect", return_value=nullcontext(db)):
                self.assertEqual([r["id"] for r in listing({})["accounts"]], groups[replay][:50])
                for mode, keys in groups.items():
                    first = listing({"mode":mode})
                    self.assertEqual([r["id"] for r in first["accounts"]], keys[:50])
                    insert(mode, START+2)
                    last = listing({"mode":mode, "cursor":first["next_cursor"]})
                    self.assertEqual([r["id"] for r in last["accounts"]], keys[50:])
                    self.assertIsNone(last["next_cursor"])
                for fields in ({"mode":"wrong"}, {"cursor":""}, {"cursor":f"{2**63}:{keys[0]}"}, {"offset":"50"}):
                    with self.subTest(fields=fields), self.assertRaises(ValueError):
                        listing(fields)

    def test_later_sale_claims_share_finite_bids_and_exact_attributed_inventory(self):
        drafts = self.drafts(policies=("exit_on_later_sale", "exit_on_later_sale"))
        condition = {"condition": "0x" + "3" * 64, "outcome_index": 1}
        entry = observation(**condition)
        del entry["book"]["bid"], entry["book"]["bid_size"]
        def sale(key, received, depth):
            event = observation(key, received=received, side="SELL", shares="0.01", price="0.49", **condition)
            del event["book"]["ask"], event["book"]["ask_size"]
            event["book"]["bid_size"] = depth
            return event
        stale = sale("stale", 500, "20")
        stale["source_ms"] = entry["source_ms"]
        unknown = dict(sale("unknown", 600, "20"), condition=None)
        first = sale("partial", 1000, "4.50")
        second = sale("close", 2000, "5")
        resolution = dict(sale("resolve", 3000, "0"), side="RESOLVE", payout="1", book=None)
        clock = dict(sale("clock", 64000, "0"), side="TICK", book=None)
        run = reviewed(joint.create, uuid4(), drafts, "4.04", START,
                           [entry, first, unknown, stale, first, second, resolution, clock])
        for _ in range(20):
            if joint.advance(run) == "approved" and joint.report(run)["state"]["pending"]["order"]["side"] == "SELL":
                break
        pending = joint.report(run)["state"]["pending"]
        self.assertEqual(pending["member"], drafts[0][0])
        joint.control(run, "pause", drafts[0][0])
        self.assertEqual(joint.report(run)["state"]["pending"], pending)
        with patch("polysia.joint_shadow._save", side_effect=RuntimeError("simulated commit failure")):
            with self.assertRaisesRegex(RuntimeError, "commit failure"):
                joint.advance(run)
        self.assertEqual(joint.report(run)["state"]["pending"], pending)
        state = self.complete(run)["state"]
        matches = [j for j in state["journal"] if j["kind"] == "matched"]
        self.assertEqual([D(j["result"]["fills"][0]["size"]) for j in matches], [4, 1, 4, D(".50")])
        sales = matches[2:]
        self.assertEqual([j["member"] for j in sales], [drafts[0][0], drafts[1][0]])
        self.assertEqual([(D(j["bid_before"]), D(j["bid_after"])) for j in sales],
                         [(D("4.5"), D(".5")), (D(".5"), 0)])
        self.assertEqual(D(state["cash_usd"]), D("4.19795"))
        self.assertEqual(D(state["fees_usd"]), D(".04705"))
        self.assertTrue(all(D(m["lots"]["YES01"]["shares"]) == 0 for m in state["members"].values()))
        reasons = [j["kind"] for j in state["journal"]]
        self.assertIn("rounded IOC below market minimum", reasons)
        self.assertEqual(sum(D(j["returned_usd"]) for j in state["journal"] if j["kind"] == "capital_return"), D(".5"))
        self.assertIn("sale precedes copied entry or source ordering is ambiguous", reasons)
        self.assertIn("missing or invalid trade outcome identity", reasons)

    def test_mixed_exit_policies_preserve_hold_and_gate_superseded_increase(self):
        drafts = self.drafts(policies=("hold_to_resolution", "exit_on_later_sale"))
        condition = {"condition": "0x" + "3" * 64, "outcome_index": 0}
        buy = observation(**condition)
        sell = observation("simultaneous", side="SELL", price="0.49", **condition)
        state = self.complete(reviewed(joint.create, uuid4(), drafts, "4.04", START, [buy, sell]))["state"]
        self.assertEqual(D(state["members"][drafts[0][0]]["lots"]["YES01"]["shares"]), 4)
        self.assertFalse(state["members"][drafts[1][0]]["lots"])
        self.assertIn("a later or concurrent sale supersedes this entry", [j["kind"] for j in state["journal"]])

    def test_saved_observations_keep_capture_identity_and_survive_a_lost_ack(self):
        from polysia import joint_source, shadow_cycle, shadow_store
        with foundation.connect() as db:
            source = shadow_store.create(db, leader=A, budget=D("20"), entry=D("2"), source="replay",
                                         policy='hold_to_resolution', start_ms=START)
        entry = observation("no-book", book=None)
        shadow_cycle.observe(source, entry, source="replay")
        origin, = joint_source.preview(source)["windows"]
        with foundation.connect() as db:
            _, preview_blocks = joint_source.windows(db, source, include_events=False)
            self.assertEqual(preview_blocks, [(origin, None)])
            with self.assertRaisesRegex(RunMissing, "Shadow run not found"):
                joint_source.windows(db, uuid4(), include_events=False)
        self.assertEqual(origin["source"], "replay")
        self.assertEqual(origin["coverage"]["observations"], 1)
        drafts = self.drafts()
        recorded = (source, origin["digest"])
        run = reviewed(joint.create, uuid4(), drafts, "4.04", None, None, recorded=recorded)
        report = joint.report(run)
        self.assertEqual(report["request"]["events"], [entry])
        self.assertEqual(report["request"]["recorded"], origin)
        self.assertEqual(self.complete(run)["state"]["cash_usd"], "4.04")
        with self.assertRaisesRegex(ValueError, "recorded wallet"):
            reviewed(joint.create, uuid4(), self.drafts((A, B)), "4.04", None, None, recorded=recorded)
        shadow_cycle.observe(source, dict(entry, price="0.48"), source="replay")
        summary = joint_source.preview(source)
        self.assertEqual((summary["gaps"], summary["excluded"], summary["windows"]), (1, 1, []))
        self.assertEqual(reviewed(joint.create, run, drafts, "4.04", None, None, recorded=recorded), run)
        with self.assertRaisesRegex(ValueError, "window changed"):
            reviewed(joint.create, uuid4(), drafts, "4.04", None, None, recorded=recorded)
        with self.assertRaisesRegex(ValueError, "different request"):
            reviewed(joint.create, run, drafts, "4.05", None, None, recorded=recorded)

    def test_creation_records_installed_engine_and_retry_preserves_earlier_snapshot(self):
        revisions = self.drafts()
        earlier = uuid4()
        event = observation()
        args = earlier, revisions, "4.04", START, [event, observation("second", received=200)]
        with patch.object(joint, "schedule", wraps=joint.schedule) as build:
            preview = joint.create(*args, review=joint.PREVIEW)
            self.assertEqual(build.call_count, 1)
        with patch("polysia.foundation.installed_release", return_value={"packages": {}}):
            disabled = joint.create(*args, review=joint.PREVIEW)
            self.assertFalse(disabled["activation_available"])
            self.assertEqual(preview["review"], disabled["review"])
            with self.assertRaisesRegex(RuntimeError, "Matching unavailable"):
                joint.create(*args, review=preview["review"])
        schedule = joint.schedule(*build.call_args.args)
        for changed in (schedule[::-1], schedule[:2] + schedule[2:][::-1]):
            with patch.object(joint, "schedule", return_value=changed):
                with self.assertRaisesRegex(ValueError, "Shared terms changed"):
                    joint.create(*args, review=preview["review"])
            with self.assertRaises(SharedAccountMissing):
                joint.report(earlier)
        with patch.object(joint, "schedule", wraps=joint.schedule) as build:
            joint.create(*args, review=preview["review"])
            self.assertEqual(build.call_count, 1)
        snapshot = joint.report(earlier)
        self.assertEqual(snapshot["config"]["schedule"], schedule)
        with (patch.object(joint, "schedule", side_effect=AssertionError),
              patch("polysia.foundation.installed_release", return_value={"packages": {}})):
            self.assertEqual(joint.create(*args, review=preview["review"]), earlier)

        current = reviewed(joint.create, uuid4(), revisions, "4.04", START, [event])
        current_engine = version("nautilus-trader")
        self.assertEqual(joint.report(current)["config"]["engine"], f"NautilusTrader {current_engine}")
        self.assertEqual(reviewed(joint.create, *args), earlier)
        self.assertEqual(joint.report(earlier), snapshot)

    def complete(self, run):
        for _ in range(260):
            if joint.advance(run) == "finished":
                return joint.report(run)
        self.fail("Replay did not reach its declared bound")

    def test_step_receipts_distinguish_interruption_report_failure_and_replay(self):
        from fastapi.testclient import TestClient
        from queue import LifoQueue
        from unittest.mock import Mock
        from polysia import shadow_match_worker as worker
        from polysia.web import application
        run = uuid4()
        reviewed(joint.create, run, self.drafts(), "4.04", START, [observation()])
        original = joint.report(run)
        request = dict(shared_account_id=str(run), step_id=str(uuid4()), version=original["version"])
        origin = "http://localhost"
        with TestClient(application(),base_url=origin,headers={"origin":origin}) as client:
            def post(body):
                return client.post("/api/joint-step", json=body)
            with patch.object(joint,"_save",side_effect=TimeoutError()):
                self.assertEqual(post(request).json()["outcome"],"unknown")
            self.assertEqual(joint.report(run), original)
            with patch.object(joint,"report",side_effect=ValueError("private text")):
                accepted = post(request).json()
            self.assertEqual((accepted["outcome"],accepted["current"]),("committed",None))
            reservation = joint.report(run)
            self.assertEqual(D(reservation["reserved_usd"]),D("2.02"))
            self.assertEqual(post(request).json()["step_id"],request["step_id"])
            self.assertEqual(joint.report(run),reservation)
            version = reservation["version"]
            self.assertEqual(post(dict(request,version=version)).status_code,409)
            posting = dict(request, version=version, step_id=str(uuid4()))
            slot = LifoQueue(1)
            pool = Mock(identity=worker.runtime())
            pool.exited.return_value = False
            slot.put(pool)
            with (patch.object(worker, "_replay", slot), patch.object(worker, "_failed", False)):
                pool.submit.return_value.result.side_effect = worker.BrokenProcessPool("private text")
                reply = post(posting)
                self.assertEqual(reply.json()["outcome"],"unknown")
                self.assertNotIn("private text",reply.text)
                pool.kill_workers.assert_called_once()
            self.assertEqual(joint.report(run),reservation)
            # Exercise the actual spawned child. Discard its reply after SQL commit.
            slot = LifoQueue(1)
            slot.put(None)
            with worker.process(slot) as pool:
                self.addCleanup(pool.shutdown)
            submit = pool.submit
            def lose_reply(*args, **kwargs):
                future = submit(*args, **kwargs)
                result = future.result
                def interrupted(*, timeout):
                    self.assertEqual(timeout, 45)
                    result(timeout=timeout)
                    raise TimeoutError
                future.result = interrupted
                return future
            with (patch.object(worker, "_replay", slot),
                  patch.object(pool, "submit", side_effect=lose_reply)):
                self.assertEqual(post(posting).json()["outcome"], "unknown")
            committed = joint.report(run)
            self.assertEqual(committed["state"]["cursor"],1)
            self.assertIsNone(committed["state"]["pending"])
            self.assertEqual(D(committed["reserved_usd"]),0)
            self.assertLess(D(committed["state"]["cash_usd"]),D("4.04"))
            self.assertEqual(committed["state"]["journal"][-1]["step_id"], posting["step_id"])
            self.assertEqual(post(posting).json()["outcome"],"committed")
            self.assertEqual(joint.report(run),committed)
            self.assertEqual(post(dict(posting,step_id=str(uuid4()))).status_code,409)

            # Count only the account and lifetime queries through the installed API.
            execute = psycopg.Connection.execute
            calls = []
            def observed(db, query, *args, **kwargs):
                if isinstance(query, str) and ("shadow_shared_accounts" in query or "schema_metadata" in query):
                    calls.append(query)
                return execute(db, query, *args, **kwargs)

            command = dict(request, version=committed["version"], step_id=str(uuid4()), compact=True)
            with patch.object(psycopg.Connection, "execute", observed):
                first = post(command).json()
                self.assertEqual(first["decision"], "approved")
                self.assertLessEqual(len(calls), 5)
                self.assertEqual(sum("UPDATE shadow_shared_accounts" in q for q in calls), 1)
                calls.clear()
                # The pending matcher may be occupied even though this step already committed.
                with patch.object(worker, "_replay", LifoQueue(1)):
                    self.assertEqual(post(command).json(), first)
                    self.assertLessEqual(len(calls), 2)
                    self.assertEqual(post(dict(command, version=first["current"]["version"],
                                               step_id=str(uuid4()))).status_code, 409)
            actual = joint.report(run)
            self.assertEqual(actual["version"], first["current"]["version"])
            self.assertEqual([r.get("step_id") for r in actual["state"]["journal"]],
                             [request["step_id"], posting["step_id"], command["step_id"]])

    def test_weighted_timed_repeat_and_fraction_follow_the_reviewed_action(self):
        from tests.test_strategy_policy import RULE, window
        strategy = dict(RULE,windows=[window(80,100)],repeat=True,fraction_sold=True,max_entries=2)
        members = []
        for leader,entry in ((A,"7.00"),(B,"20.01")):
            key = str(uuid4())
            save_selection(dict(address=leader,name="Weighted leader"))
            save_draft(dict(id=key,revision=0,name="Timed allocation",address=leader,entry_usd=entry,
                            budget_usd="50.00",policy="exit_on_later_sale",
                            **(dict(rules=strategy,sizing=dict(mode="mirror")) if leader==A else {})))
            members.append((key,1))
        left,right = [row[0] for row in members]
        weights = {left:"60",right:"40"}
        condition = "0x"+"7"*64
        market = dict(condition=condition, cycle="12UTC", revision="fixed-1", start_ms=START,
                      end_ms=START+300000, status="open", basis="fixed", verified=True, known_ms=START)
        def event(ref,t, **patch):
            row = observation(ref,received=t+5,source_ms=START+t,clock="recorded",asset="8090",
                              condition=condition,outcome_index=1,market=market,shares="6")
            row["book"].update(ask_size="50",bid_size="50")
            row.update(patch)
            return row
        buy = event("buy",240000)
        sale = event("sale",301000,side="SELL",shares="25",price="0.49",before_shares="100",contiguous=True)
        tape = [event("early",239000),buy,buy,event("over",241000,leader=B),
                event("add",242000),event("third",243000),sale]
        run = reviewed(joint.create,uuid4(),members,"50",START,tape,weights=weights)
        self.assertEqual(joint.report(run)["config"]["members"][left]["allocation_usd"],"30.00")
        self.assertIn("window",joint.advance(run))
        self.assertEqual(joint.advance(run),"approved")
        self.assertEqual(reviewed(joint.create,run,members,"50",START,tape,weights=weights),run)
        result = self.complete(run)
        state = result["state"]
        self.assertEqual(state["members"][right]["available_usd"],"20.00")
        self.assertEqual(D(state["members"][left]["lots"]["8090"]["shares"]),D(9))
        self.assertEqual([(r["order"]["side"],D(r["order"]["size"])) for r in state["journal"]
                          if r["kind"]=="matched"],[("BUY",6),("BUY",6),("SELL",3)])
        self.assertIn("run entry limit reached",[row["kind"] for row in state["journal"]])
        self.assertEqual(joint.report(run),result)

        # A refused follower sale still advances the verified leader inventory.
        start = event("opening",240000,shares="12")
        exit1 = dict(sale,id="first-sale",source_ms=START+241000,received_ms=START+241005,
                     shares="10",book=event("book",241000)["book"])
        exit2 = dict(sale,id="next-sale",shares="15",before_shares="90")
        for book in (dict(bid="0.48"),dict(bid_size="0"),dict(minimum="2"),{}):
            with self.subTest(book=book):
                first = dict(exit1,book=dict(exit1["book"],**book))
                late = [dict(exit2, id=f"late-{t}", source_ms=START+t, received_ms=START+242000+i,
                             book=event("book", 242000+i)["book"])
                        for i,t in enumerate((240990,241000))]
                tape = [start,first,first,*late,exit2]
                key = reviewed(joint.create,uuid4(),members,"50",START,tape,weights=weights)
                self.assertEqual(joint.advance(key),"approved")
                self.assertEqual(joint.advance(key),"matched")
                joint.advance(key)
                snapshot = joint.report(key)["state"]
                self.assertEqual(snapshot["members"][left]["lots"]["8090"]["sales"],[["10","100"]])
                if book:
                    self.assertIsNone(snapshot["pending"])
                self.assertEqual(reviewed(joint.create,key,members,"50",START,tape,weights=weights),key)
                end = self.complete(key)["state"]
                self.assertEqual(sum("ordering" in j["kind"] for j in end["journal"]), 2)
                sales = [D(j["order"]["size"]) for j in end["journal"] if j["kind"]=="matched"
                         and j["order"]["side"]=="SELL"]
                self.assertEqual(sales,[3] if book else [D("1.20"),D("1.80")])
                self.assertEqual(D(end["members"][left]["lots"]["8090"]["shares"]),9)

        tape = [start,dict(exit1,shares="100"),event("reopen",242000),dict(sale,shares="100")]
        key = reviewed(joint.create,uuid4(),members,"50",START,tape,weights=weights)
        for expected in ("approved","matched","approved","matched","approved","matched"):
            self.assertEqual(joint.advance(key),expected)
        opened = joint.report(key)["state"]["members"][left]["lots"]["8090"]
        self.assertEqual((D(opened["shares"]),D(opened["acquired_shares"]),D(opened["cost_basis_usd"])),
                         (6,6,D("3.03")))
        self.assertNotIn("sales",opened)
        self.assertEqual(reviewed(joint.create,key,members,"50",START,tape,weights=weights),key)
        end = self.complete(key)["state"]
        self.assertEqual([D(j["order"]["size"]) for j in end["journal"] if j["kind"]=="matched"],[12,12,6,6])
        self.assertEqual(D(end["members"][left]["lots"]["8090"]["shares"]),0)

    def test_guarded_replay_reserves_the_illustrated_limit_before_filling_at_the_ask(self):
        from polysia.preview import illustrate
        from tests.test_strategy_policy import RULE
        for cents,cap,reserve in (("2","5.60",None),("2","5.78","5.777200"),("0","5.60","5.555000")):
            plan = dict(sizing=dict(mode="mirror"),entry_usd=cap,budget_usd="20.00",
                        rules=dict(RULE,adverse_cents=cents,slippage_cents=cents))
            sample = illustrate(plan)
            members = []
            for leader in (A,B):
                key = str(uuid4())
                save_selection(dict(address=leader,name="Guarded entry"))
                save_draft(dict(id=key,revision=0,name="Guard",address=leader,policy="hold_to_resolution",**plan))
                members.append((key,1))
            buy = observation(shares="11",condition="0x"+"7"*64,outcome_index=1,complete=True)
            buy["book"].update(ask_size="30",minimum="5")
            key = reviewed(joint.create,uuid4(),members,"40",START,[buy])
            decision = joint.advance(key)
            pending = joint.report(key)["state"]["pending"]
            if not reserve:
                self.assertEqual((decision,pending,sample["examples"][1]["decision"]["debit"]),
                                 ("target exceeds all-in entry ceiling",None,"0"))
                continue
            self.assertEqual((pending["order"]["limit"],pending["reserve_usd"]),(sample["limit"],reserve))
            self.assertEqual(sample["examples"][1]["decision"]["debit"],reserve)
            posted = self.complete(key)["state"]["journal"][-1]
            self.assertEqual(D(posted["gross_usd"])+D(posted["fee_usd"]),D("5.555000"))

    def test_fragment_ownership_and_account_limit_across_revisions(self):
        from tests.test_strategy_policy import RULE
        for ceiling in ("3.00","4.00","10.00"):
            members = []
            for name,leader in (("Left",A),("Right",B)):
                key = str(uuid4())
                save_selection(dict(address=leader,name=name))
                rules = dict(RULE,repeat=True)
                if leader==A:
                    rules["account_usd"] = ceiling
                save_draft(dict(id=key,revision=0,name=name,address=leader,entry_usd="4.50",
                                budget_usd="10.00",policy="hold_to_resolution",
                                sizing=dict(mode="percentage",percent="50"),rules=rules))
                members.append((key,1))
            fragment = dict(id="fill",source_ms=START+90,shares="11",price="0.50")
            def buy(identity,at,leader=A,part=fragment):
                row = observation(identity,leader,at,source_ms=part["source_ms"],shares="11",
                                  condition="0x"+"7"*64,outcome_index=1,complete=True,fragments=[part])
                row["book"].update(ask_size="2")
                return row
            first = buy("first",100)
            duplicate = buy("redelivery",200)
            separate = buy("different",300,part=dict(fragment,id="other"))
            def replay(*events):
                return reviewed(joint.create,uuid4(),members,"10",START,list(events))
            def quantities(run):
                state = self.complete(run)["state"]
                return [sum(D(f["size"]) for f in row["result"]["fills"]) for row in state["journal"]
                        if row["kind"]=="matched"]
            self.assertEqual(quantities(replay(first,first,duplicate)),[2])
            for invalid in (buy("redelivery",200,part=dict(fragment,price="0.49")),
                            dict(duplicate,fragments=[dict(fragment,shares="5"),dict(fragment,id="new",shares="6")])):
                with self.assertRaises(ValueError):
                    replay(first,invalid)
            expected = [2] if ceiling=="3.00" else [2,2]
            # A second valid IOC at the same exhausted quote has no new liquidity.
            self.assertEqual(quantities(replay(first,separate)),[2] if ceiling=="3.00" else [2,0])
            if ceiling=="10.00":
                for row in (first,duplicate,separate):
                    row["book"]["ask_size"] = "20"
                self.assertEqual(quantities(replay(first,duplicate,separate)),[D("5.50"),D("5.50")])
                first["book"]["ask_size"] = "2"
            self.assertEqual(quantities(replay(first,buy("second",300,B))),expected)
            self.assertEqual(quantities(replay(buy("another",100,B),buy("last",300))),expected)

    def test_protective_sale_persists_across_pause_and_gap(self):
        from tests.test_strategy_policy import RULE
        members = []
        for leader in (A,B):
            key = str(uuid4())
            save_selection(dict(address=leader,name="Protected leader"))
            save_draft(dict(id=key,revision=0,name="Protect",address=leader,entry_usd="5.00",
                            budget_usd="10.00",policy="hold_to_resolution",
                            sizing=dict(mode="percentage",percent="50"),
                            rules=dict(RULE,stop_loss="10",take_profit="20",sell_floor="0.35")))
            members.append((key,1))
        market = dict(condition="0x"+"4"*64,outcome_index=0)
        buy = observation(shares="11",**market)
        buy["book"].update(ask_size="10")
        def tick(ref,at,bid):
            row = observation(ref,received=at,side="TICK",**market)
            row["book"].update(bid=bid,bid_size="2" if ref=="stop" else "10")
            return row
        run = reviewed(joint.create,uuid4(),members,"10",START,[buy,tick("gap",500,"0.31"),tick("stop",600,"0.44"),
                         tick("under",700,"0.33"),tick("rebound",800,"0.49"),tick("again",900,"0.49")])
        self.assertEqual(joint.advance(run),"approved")
        self.assertEqual(joint.advance(run),"matched")
        key = members[0][0]
        joint.control(run,"pause",key,expected=joint.report(run)["version"])
        self.assertIn("guard",joint.advance(run))
        self.assertEqual(joint.advance(run),"approved")
        self.assertEqual(joint.report(run)["state"]["pending"]["order"]["side"],"SELL")
        self.assertEqual(joint.advance(run),"matched")
        residual = joint.report(run)["state"]["members"][key]["lots"]["YES01"]
        self.assertEqual(D(residual["shares"]),D("3.50"))
        self.assertEqual(residual["protection"],dict(reason="stop loss",source_id="gap",
                         triggered_ms=START+500,shares="5.50",bid="0.31",floor="0.35"))
        self.assertIn("guard",joint.advance(run))
        self.assertEqual(joint.advance(run),"approved")
        pending = joint.report(run)["state"]["pending"]
        self.assertEqual(D(pending["order"]["size"]),D("3.50"))
        done = self.complete(run)["state"]
        self.assertEqual(len([r for r in done["journal"] if r["kind"]=="matched"]),3)
        self.assertEqual(D(done["members"][key]["lots"]["YES01"]["shares"]),0)
        self.assertTrue(done["members"][key]["paused"])

        # Keep the first trigger bid, even when the absolute floor alone would allow 0.43.
        run = reviewed(joint.create,uuid4(),members,"10",START,[buy,tick("stop",600,"0.44"),
                         tick("under",700,"0.43"),tick("rebound",800,"0.49")])
        done = self.complete(run)["state"]
        sales = [r for r in done["journal"] if r["kind"]=="matched" and r["order"]["side"]=="SELL"]
        self.assertEqual([r["source_id"] for r in sales],["stop","rebound"])
        self.assertEqual(D(done["members"][key]["lots"]["YES01"]["shares"]),0)

    def test_partial_buy_depletes_depth_and_restarted_sale_reconciles(self):
        members = self.drafts(policies=("exit_on_later_sale",) * 2, entry="5.00")
        market = dict(condition="0x" + "3" * 64, outcome_index=1)
        entry = observation(price="0.39", **market)
        entry["book"].update(ask="0.39", bid="0.38")
        sale = observation("sale", received=1000, side="SELL", price="0.42", **market)
        sale["book"].update(ask="0.43", bid="0.42")
        late = observation("late", received=33000, source_ms=START + 2000, asset="YES02",
                           condition="0x" + "4" * 64, outcome_index=1)
        account = reviewed(joint.create, uuid4(), members, "10.00", START, [entry, sale, late])
        self.assertEqual(joint.advance(account), "approved")
        joint.advance(account)
        state = joint.report(account)["state"]
        buy = state["journal"][-1]
        self.assertEqual(buy["order"]["size"], "12.69")
        self.assertEqual(buy["result"]["status"], "CANCELED")
        self.assertEqual([D(fill["size"]) for fill in buy["result"]["fills"]], [5])
        self.assertEqual(D(buy["ask_after"]), 0)
        self.assertEqual(D(state["cash_usd"]), D("8.030500"))
        result = self.complete(account)
        state = result["state"]
        matches = [r for r in state["journal"] if r["financial_effect"] == "match"]
        self.assertEqual([r["order"]["side"] for r in matches], ["BUY", "SELL"])
        self.assertEqual([r["member"] for r in matches], [members[0][0]] * 2)
        self.assertEqual(D(state["cash_usd"]), D("10.109500"))
        self.assertEqual(D(state["fees_usd"]), D("0.040500"))
        reasons = [r["kind"] for r in state["journal"]]
        self.assertIn("shared ask depth exhausted", reasons)
        self.assertEqual(reasons.count("leader observation exceeded 30-second delay"), 2)
        self.assertEqual(result, self.complete(account))

    def test_partial_depth_double_delivery_fault_and_concurrent_restart(self):
        revs = self.drafts()
        run = uuid4()
        event = observation()
        parser = argparse.ArgumentParser()
        joint_cli.arguments(parser.add_subparsers())
        start = parser.parse_args(["joint", "start", str(run), "--preview", "--cash", "4.04", "--start-ms", str(START),
                                   "--draft", revs[0][0], "1", "--draft", revs[1][0], "1"])
        with patch("sys.stdin", TextIOWrapper(BytesIO(json.dumps([event, event]).encode()))):
            preview = joint_cli.execute(start)
        start.preview, start.review = False, preview["review"]
        with patch("sys.stdin", TextIOWrapper(BytesIO(json.dumps([event, event]).encode()))):
            receipt = joint_cli.execute(start)
        self.assertEqual(receipt["shared_account_id"], str(run))
        with self.subTest(stage="duplicate command"):
            self.assertEqual(receipt["starting_cash_usd"], "4.04")
        self.assertEqual(joint_cli.execute(parser.parse_args(["joint", "step", str(run), "--version",
                                                        joint.report(run)["version"]])),
                         dict(shared_account_id=str(run), decision="approved"))
        def fail(db, *_):
            db.execute("SELECT 1 / 0")
        with patch("polysia.joint_shadow._save", side_effect=fail):
            with self.assertRaises(psycopg.errors.DivisionByZero):
                joint.advance(run)
        before = joint.report(run)
        with self.subTest(stage="rollback"):
            self.assertEqual(D(before["reserved_usd"]), D("2.02"))
        self.assertEqual(D(before["shared_spendable_usd"]), D("2.02"))
        self.assertEqual(before["state"]["cursor"], 0)
        reviewed(joint.create, run, revs[::-1], "4.04", START, [event])
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(lambda _: self.complete(run), range(4)))
        end = joint.report(run)
        fills = [j for j in end["state"]["journal"] if j["kind"] == "matched"]
        with self.subTest(stage="concurrent restart"):
            self.assertEqual([x["member"] for x in fills], [key for key, _ in revs])
        self.assertEqual([(D(x["ask_before"]), D(x["ask_after"])) for x in fills], [(5, 1), (1, 0)])
        self.assertEqual([D(j["result"]["fills"][0]["size"]) for j in fills], [4, 1])
        self.assertEqual(D(end["shared_spendable_usd"]), D("1.515"))
        self.assertEqual(D(end["state"]["fees_usd"]), D("0.025"))
        self.assertEqual(joint.advance(run), "finished")
        self.assertEqual(end, joint.report(run))
        with self.assertRaisesRegex(ValueError, "different request"):
            reviewed(joint.create, run, revs, "4.05", START, [event])

    def test_receipt_priority_scarce_cash_same_timestamp_and_refresh(self):
        revs = self.drafts((B, A))
        first = observation("zzz", B)
        second = observation("aaa", A)
        run = reviewed(joint.create, uuid4(), revs, "2.02", START, [second, first])
        end = self.complete(run)["state"]
        self.assertEqual(D(end["cash_usd"]), 0)
        self.assertEqual(end["members"][revs[0][0]]["lots"]["YES01"]["acquired_shares"], "4.00")
        self.assertFalse(end["members"][revs[1][0]]["lots"])
        self.assertIn("shared cash", end["journal"][-1]["kind"])
        earlier = observation("aaa", A, received=90)
        run = reviewed(joint.create, uuid4(), revs, "2.02", START, [first, earlier])
        self.assertIn("YES01", self.complete(run)["state"]["members"][revs[1][0]]["lots"])
        fresh = observation("yyy", A, received=200)
        run = reviewed(joint.create, uuid4(), revs, "4.04", START, [fresh, first])
        st = self.complete(run)["state"]
        self.assertEqual(D(st["cash_usd"]), 0)
        self.assertEqual(len(st["remaining_asks"]), 2)
        self.assertEqual([D(v) for v in st["remaining_asks"].values()], [1, 1])

    def test_pause_fences_pending_member_preserves_other_and_settlement(self):
        revs = self.drafts()
        buy = observation()
        resolution = dict(id="resolved", leader=A, asset="YES01", side="RESOLVE",
                          source_ms=START + 200, received_ms=START + 300, payout="1")
        clock = dict(resolution, id="clock", side="TICK", received_ms=START + 60300)
        run = reviewed(joint.create, uuid4(), revs, "4.04", START, [clock, resolution, buy])
        self.assertEqual(joint.advance(run), "approved")
        joint.control(run, "pause", revs[0][0])
        self.assertEqual(D(joint.report(run)["reserved_usd"]), 0)
        self.assertEqual(joint.advance(run), "approved")
        self.assertEqual(joint.advance(run), "matched")
        joint.control(run, "pause", revs[1][0])
        self.assertEqual(joint.advance(run), "modeled resolution")
        r = joint.report(run)
        lot = r["state"]["members"][revs[1][0]]["lots"]["YES01"]
        self.assertEqual(D(lot["receivable_usd"]), 4)
        self.assertEqual(D(r["shared_spendable_usd"]), D("2.02"))
        self.assertEqual(D(self.complete(run)["shared_spendable_usd"]), D("6.02"))

    def test_paused_claim_does_not_block_non_native_settlement_during_outage(self):
        revs = self.drafts((A, B))
        resolution = dict(id="resolved", leader=A, asset="YES01", side="RESOLVE",
                          source_ms=START + 200, received_ms=START + 300, payout="1")
        skipped = observation("paused", B, 60300)
        run = reviewed(joint.create, uuid4(), revs, "4.04", START, [observation(), resolution, skipped])
        self.assertEqual(joint.advance(run), "approved")
        self.assertEqual(joint.advance(run), "matched")
        joint.control(run, "pause", revs[1][0])
        with patch.dict("os.environ", POLYSIA_MATCHING_DISABLED="1"):
            self.assertEqual(joint.advance(run), "modeled resolution")
            self.assertEqual(joint.advance(run), "paused or outside entry window")
            report = joint.report(run)
            self.assertEqual(D(report["shared_spendable_usd"]), D("6.02"))
            self.assertIsNone(report["state"]["pending"])
            self.assertEqual(sum(r["kind"] == "matched" for r in report["state"]["journal"]), 1)

    def test_due_return_commits_without_consuming_an_eligible_sale_on_outage(self):
        revs = self.drafts((A, B), policies=("exit_on_later_sale", "exit_on_later_sale"))
        first = observation(condition="0x" + "4" * 64, outcome_index=1)
        terms = dict(asset="YES02", condition="0x" + "3" * 64, outcome_index=1)
        second = observation("second", B, 150, **terms)
        resolution = dict(id="resolved", leader=A, asset="YES01", side="RESOLVE",
                          source_ms=START + 200, received_ms=START + 300, payout="1")
        resolution.update(condition=first["condition"], outcome_index=first["outcome_index"])
        sale = observation("sale", B, 60300, side="SELL", price="0.49", **terms)
        run = reviewed(joint.create, uuid4(), revs, "4.04", START, [first, second, resolution, sale])
        for decision in ("approved", "matched", "approved", "matched", "modeled resolution"):
            self.assertEqual(joint.advance(run), decision)
        joint.control(run, "pause", revs[1][0])
        before = joint.report(run)
        step = dict(intent_id=str(uuid4()), expected=before["version"])
        with patch.dict("os.environ", POLYSIA_MATCHING_DISABLED="1"):
            outcome = joint.advance(run, **step)
            self.assertEqual(outcome["decision"], "capital_return")
            self.assertEqual(joint.advance(run, **step), outcome)
            with self.assertRaisesRegex(RuntimeError, "Matching unavailable"):
                joint.advance(run)
        after = joint.report(run)
        self.assertEqual(after["state"]["cursor"], before["state"]["cursor"])
        self.assertIsNone(after["state"]["pending"])
        self.assertEqual(D(after["shared_spendable_usd"]), 4)
        self.assertEqual(joint.advance(run), "approved")
        self.assertEqual(joint.advance(run), "matched")
        history = joint.report(run)["state"]["journal"]
        self.assertEqual(sum(r["kind"] == "capital_return" for r in history), 1)
        self.assertEqual(history[-1]["order"]["side"], "SELL")

    def test_market_receipts_supersede_attached_books_before_strategy_decisions(self):
        revs = self.drafts((A, B))
        early = observation("old", A, 200, source_ms=START + 70)
        early["book"].update(source_ms=START + 90, received_ms=START + 100, ask_size="4")
        late = observation("new", B, 300, source_ms=START + 120)
        late["book"].update(source_ms=START + 150, received_ms=START + 160, ask_size="4")
        def result(first, second):
            run = reviewed(joint.create, uuid4(), revs, "4.04", START, [second, first])
            return self.complete(run)["state"]
        st = result(early, late)
        fills = [j for j in st["journal"] if j["kind"] == "matched"]
        self.assertEqual(len(fills), 1)
        self.assertEqual(fills[0]["order"]["book"]["source_ms"], START + 150)
        self.assertEqual(D(fills[0]["result"]["fills"][0]["size"]), 4)
        self.assertEqual(D(st["cash_usd"]), D("2.02"))
        higher = dict(late, book=dict(late["book"], ask="0.80"))
        self.assertEqual(D(result(early, higher)["cash_usd"]), D("4.04"))
        delayed = dict(late, book=dict(late["book"], received_ms=START + 250))
        self.assertIn("prior simulated consumption", result(early, delayed)["journal"][-1]["kind"])
        fresh = dict(late, book=dict(late["book"], source_ms=START + 220, received_ms=START + 250))
        self.assertEqual(D(result(early, fresh)["cash_usd"]), 0)

    def test_invalid_clock_cannot_return_cash_and_control_history_survives_cycles(self):
        revs = self.drafts()
        buy = observation()
        resolve = dict(id="resolved", leader=A, asset="YES01", side="RESOLVE",
                       source_ms=START + 250, received_ms=START + 300, payout="1")
        clock = dict(resolve, id="clock", side="TICK", received_ms=START + 60300, source_ms=START + 60500)
        run = reviewed(joint.create, uuid4(), revs, "4.04", START, [buy, resolve, clock])
        for _ in range(2):
            for action in ("pause", "resume"):
                joint.control(run, action, revs[0][0])
        st = self.complete(run)["state"]
        self.assertEqual([x["action"] for x in st["controls"]], ["pause", "resume"] * 2)
        self.assertEqual(st["clock_ms"], START + 300)
        self.assertEqual(D(st["cash_usd"]), D("1.515"))
        self.assertEqual(sum(D(m["lots"]["YES01"]["receivable_usd"]) for m in st["members"].values()), 5)

    def test_snapshot_identity_preserves_revision_and_fences_unknown_or_changed_inputs(self):
        revs = self.drafts()
        ev = observation()
        run = reviewed(joint.create, uuid4(), revs, "4.04", START, [ev])
        base = joint.report(run)
        other = reviewed(joint.create, uuid4(), revs[::-1], "4.04", START, [ev, ev])
        self.assertEqual(base["config"]["snapshot_sha256"], joint.report(other)["config"]["snapshot_sha256"])
        with foundation.connect() as db:
            db.execute("UPDATE shadow_shared_accounts SET config=config - 'evidence_model' WHERE id=%s", (run,))
            db.execute("UPDATE shadow_shared_accounts SET request=jsonb_set(request,'{starting_cash_usd}',"
                       "to_jsonb('40.00'::text)) WHERE id=%s", (other,))
        self.assertFalse(joint.report(run)["finished"])
        with self.assertRaisesRegex(ValueError, "Unsupported shared account evidence model"):
            joint.advance(run)
        with self.assertRaisesRegex(ValueError, "snapshot digest"):
            joint.control(other, "release")

    def test_conflicts_revision_trace_and_market_constraints(self):
        revs = self.drafts()
        e = observation()
        with self.assertRaisesRegex(ValueError, "book snapshot"):
            reviewed(joint.create, uuid4(), revs, "4.04", START, [e, dict(e, id="x", book=dict(e["book"], ask_size="10"))])
        with self.assertRaisesRegex(ValueError, "observation identity"):
            reviewed(joint.create, uuid4(), revs, "4.04", START, [e, dict(e, shares="99")])
        with self.assertRaisesRegex(ValueError, "revised"):
            reviewed(joint.create, uuid4(), [(revs[0][0], 2), revs[1]], "4.04", START, [e])
        for update, reason in (({"tick":"0.03"}, "increment"), ({"minimum":"5"}, "minimum"),
                               ({"received_ms":START + 101}, "timing")):
            with self.subTest(reason=reason):
                run = reviewed(joint.create, uuid4(), revs, "4.04", START, [dict(e, book=dict(e["book"], **update))])
                st = self.complete(run)["state"]
                self.assertEqual(D(st["cash_usd"]), D("4.04"))
                self.assertIn(reason, st["journal"][-1]["kind"])
        cheap = observation("cheap")
        later = observation("other", received=200, asset="NO02")
        capped = self.drafts(cap="2.02")
        run = reviewed(joint.create, uuid4(), capped, "100", START, [cheap, later])
        st = self.complete(run)["state"]
        self.assertTrue(all("NO02" not in m["lots"] for m in st["members"].values()))
