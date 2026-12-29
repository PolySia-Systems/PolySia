"""PostgreSQL and the real pinned Nautilus matching engine. Use an isolated test namespace."""

import asyncio
from contextlib import contextmanager, redirect_stdout
from io import StringIO
import json
from multiprocessing import get_context
from tests.qa_database import database_enabled
from importlib.metadata import version
from threading import Event
from time import monotonic, sleep
import unittest
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from unittest.mock import patch
from uuid import uuid4

import psycopg

from polysia import foundation, shadow_worker
from polysia.shadow_cycle import replay
from polysia.shadow_report import report
from polysia.shadow_cycle import control, observe, recover
from polysia.clock import now_ms
from polysia.shadow_store import activate_draft, create, read, subscribe


START = 1_800_000_000_000
LEADER = "0x" + "1" * 40


class ProtectedWorker(unittest.TestCase):
    def test_discretionary_failure_cannot_end_polling(self):
        from concurrent.futures import Future
        # Complete each task before the next scan, including an unexpected dependency failure.
        def finish(operation, *args):
            result = Future()
            try:
                result.set_result(operation(*args))
            except Exception as error:
                result.set_exception(error)
            return result
        with (patch.object(shadow_worker,"subscriptions",return_value=[("protected",1,False)]),
              patch.object(shadow_worker,"scheduled_poll",return_value={}) as poll,
              patch.object(shadow_worker,"sleep"), patch.object(shadow_worker,"ThreadPoolExecutor") as executor,
              redirect_stdout(StringIO()) as output):
            executor.return_value.__enter__.return_value.submit.side_effect = finish
            sequence=iter(["checked","deferred",RuntimeError("provider detail"),"checked"])
            def cycle():
                outcome=next(sequence)
                if isinstance(outcome,Exception):
                    raise outcome
                return outcome
            shadow_worker.run(4,discretionary=cycle)
        self.assertEqual(poll.call_count,4)
        self.assertNotIn("provider detail",output.getvalue())
        self.assertEqual([entry["research"] for entry in map(json.loads,output.getvalue().splitlines())
                          if "research" in entry],["deferred","interrupted"])


def event(name, side="BUY", asset="YES01", offset=1000, **changes):
    when = START + offset
    result = dict(id=name, leader=LEADER, asset=asset, side=side, source_ms=when - 100,
                  received_ms=when, price="0.40" if side == "BUY" else "0.39",
                  shares="100", condition="0x" + "2" * 64, outcome_index=int(asset == "NO02"),
                  book=dict(bid="0.39", ask="0.40", bid_size="2", ask_size="10",
                            tick="0.01", minimum="1", source_ms=when - 50, received_ms=when))
    return dict(result, **changes)


def competing_research(channel):
    """Use a separate foreground process, with only the external SDK delayed."""
    from fastapi.testclient import TestClient
    from polysia.web import application
    from tests.research_fixture import PublicObservations
    from threading import Barrier
    import httpx
    from polysia.public_transport import Metered

    batch, release, calls = Barrier(5, timeout=6), Event(), []

    class Blocked(PublicObservations):
        def list_trader_leaderboard(self, **kwargs):
            async def send(request):
                calls.append(kwargs["window"])
                if len(calls) <= 4:
                    batch.wait()
                    assert release.wait(8)
                return httpx.Response(200, json=[])

            transport = Metered(httpx.MockTransport(send), "data", None)
            page = super().list_trader_leaderboard(**kwargs)

            class Query:
                async def first_page(self):
                    await transport.handle_async_request(httpx.Request("GET", "https://fixture.invalid/"))
                    return await page.first_page()

            return Query()

    with TestClient(application(provider=Blocked), base_url="http://localhost") as client, ThreadPoolExecutor(5) as pool:
        def board(period, category="overall"):
            return client.get("/api/explore-board", params=dict(family="predictions", period=period, category=category))

        reads = [pool.submit(board, window) for window in ("day", "week", "month", "all")]
        try:
            batch.wait()
            fifth = pool.submit(board, "week", "sports")
            deadline = monotonic() + 2
            while monotonic() < deadline:
                with foundation.connect() as db:
                    traffic, = db.execute("SELECT traffic FROM read_policy").fetchone()
                if traffic.get("waiting"):
                    break
                sleep(.02)
            channel.send((len(traffic["active"]), len(traffic.get("waiting", {})), len(calls), fifth.done()))
            assert channel.poll(8) and channel.recv() == "resume"
        finally:
            release.set()
        pages = [read.result(timeout=3) for read in reads]
        assert all(page.status_code == 200 and not page.json()["stale"] for page in pages)
        assert board("week").json() == pages[1].json()
        assert fifth.result(timeout=3).status_code == 200
        assert board("week", "sports").status_code == 200
        channel.send(sorted(calls))


@contextmanager
def saturated_research():
    ctx = get_context("spawn")
    parent, child = ctx.Pipe()
    browser = ctx.Process(target=competing_research, args=(child,))
    browser.start()
    child.close()
    try:
        assert parent.poll(15) and parent.recv() == (4, 1, 4, False)
        yield
        parent.send("resume")
        assert parent.poll(6) and parent.recv() == ["all", "day", "month", "week", "week"]
    finally:
        parent.close()
        browser.join(10)
        if browser.is_alive():
            browser.terminate()
            browser.join(3)
    assert browser.exitcode == 0


@unittest.skipUnless(database_enabled("POLYSIA_SHADOW_TEST_DB"), "requires explicitly isolated PostgreSQL")
class ShadowCycle(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from polysia.initialize import initialize_schema
        initialize_schema()

    def run_id(self, policy="hold_to_resolution"):
        with foundation.connect() as db:
            return create(db, leader=LEADER, budget=Decimal("20"), entry=Decimal("10"),
                          policy=policy, source="replay", start_ms=START)

    def test_timing_preview_reads_one_tape_without_replaying(self):
        from polysia.discovery_timing import retained
        from polysia.api.models import HistoricalTiming
        leader = "0x" + uuid4().hex + "abcdef12"
        def new_run(db):
            return create(db, leader=leader, budget=Decimal("20"), entry=Decimal("10"),
                          policy="hold_to_resolution", source="replay", start_ms=START)
        draft = dict(address=leader, rules=dict(version=1, scope="all", clock="recorded",
                                              windows=[dict(lower="80", upper="100")]))
        with foundation.connect() as db:
            run = new_run(db)
            self.assertIsNone(retained(db, draft, "a"*64))
        buy = event("one", asset="77", leader=leader, offset=300000, source_ms=START+250000,
                    complete=True, clock="recorded")
        buy["market"] = dict(condition=buy["condition"], cycle="five", revision="r1",
                             start_ms=START, end_ms=START+300000, status="open", basis="fixed",
                             verified=True, known_ms=START)
        observe(run, buy)
        with foundation.connect() as db:
            first = retained(db, draft, "a"*64)
            receipt = HistoricalTiming.model_validate(first)
            self.assertEqual((receipt.run, receipt.inside, receipt.total, receipt.expired_on_arrival),
                             (str(run), 1, 1, 1))
            self.assertEqual(retained(db, draft, "a"*64), first)
            new_run(db)
            self.assertIsNone(retained(db, draft, "a"*64))
            db.rollback()  # Remove only the competing run.
        control(run, "gap", START+301000)
        control(run, "resume", START+302000)
        second = event("after", asset="77", leader=leader, offset=305000, source_ms=START+304000,
                       complete=True, clock="recorded", market=dict(buy["market"], end_ms=START+360000))
        observe(run, second)
        with foundation.connect() as db:
            self.assertFalse(read(db,run)[1]["gap"])
            self.assertIsNone(retained(db,draft,"a"*64))

    def test_ignored_input_is_validated_before_any_replay_or_public_posting(self):
        run = self.run_id()
        with foundation.connect() as db:
            public = create(db, leader=LEADER, budget=Decimal("20"), entry=Decimal("10"),
                            policy="hold_to_resolution", source="public", start_ms=START)
        before = [report(key, export=True) for key in (public, run)]
        book = event("bad")["book"]
        broken = [dict(book={k: v for k, v in book.items() if k != missing})
                  for missing in ("ask", "ask_size", "bid", "bid_size")]
        for change in (dict(price="-0.1"), dict(price=0.5), dict(shares=False), dict(extra=0), dict(leader="0x" + "b" * 40), *broken):
            bad = event("bad", "SELL", **change)
            with self.assertRaises(ValueError):
                observe(public, bad, source="public")
            with self.assertRaises(ValueError):
                replay(run, [event("valid"), bad])
            self.assertEqual(before, [report(key, export=True) for key in (public, run)])

    def test_replay_snapshots_nested_values_before_the_first_commit(self):
        from polysia import shadow_cycle as cycle

        run = self.run_id()
        later = event("later", "SELL", offset=2000, tags=["original"])
        later["fragments"] = [dict(id="part", shares="100", source_ms=later["source_ms"], price="0.39")]
        expected = json.loads(json.dumps(later))
        write = cycle.record_observation

        def edit(db, key, row):
            write(db, key, row)
            if row["id"] == "first":
                later["book"]["bid"] = "0.37"
                later["fragments"][0]["shares"] = "90"
                later["tags"][0] = "edited"

        with patch.object(cycle, "record_observation", side_effect=edit):
            replay(run, [event("first", "TICK"), later])
        with foundation.connect() as db:
            stored, = db.execute("SELECT event FROM shadow_observations WHERE run_id=%s AND source_id='later'",
                                 (run,)).fetchone()
        self.assertEqual(stored, expected)
        self.assertNotEqual(stored, later)

    def test_replay_obeys_the_locked_exit_policy_after_admission(self):
        from polysia import shadow_cycle as cycle

        run = self.run_id()
        notice = event("frozen", "SELL", sale_policy="hold_to_resolution")
        original = cycle.read

        def changed(db, key, **options):
            cfg, state = original(db, key, **options)
            if options.get("locked"):
                cfg["policy"] = "exit_on_later_sale"
            return cfg, state

        with patch.object(cycle, "read", side_effect=changed), self.assertRaisesRegex(ValueError, "Invalid source"):
            replay(run, [notice])
        self.assertEqual(report(run, export=True)["observations"], [])

    def test_tick_recovers_prior_approval_but_idle_and_failed_commits_never_match(self):
        from polysia import shadow_cycle as cycle

        run = self.run_id()
        transaction = cycle.observation_transaction

        @contextmanager
        def rollback(permit):
            with transaction(permit) as db:
                yield db
                raise RuntimeError("commit failed")

        with patch.object(cycle, "recover", wraps=recover) as matches:
            self.assertEqual(replay(run, [event("empty", "TICK")])["decisions"], ["recorded"])
            matches.assert_not_called()
            buy = event("pending", offset=2000)
            with patch.object(cycle, "observation_transaction", rollback), self.assertRaisesRegex(RuntimeError, "commit"):
                replay(run, [buy])
            matches.assert_not_called()
            self.assertFalse(report(run, export=True)["intents"])
            self.assertEqual(observe(run, buy), "recorded")
            self.assertEqual(replay(run, [event("later", "TICK", offset=3000)])["decisions"], ["recorded"])
            matches.assert_called_once()
            self.assertEqual(replay(run, [buy])["decisions"], ["duplicate"])
            matches.assert_called_once()
        saved = report(run, export=True)
        self.assertEqual((len(saved["intents"]), Decimal(saved["state"]["cash"])), (1, Decimal("15.96")))
        self.assertEqual(saved["state"]["reserved"], "0")
        self.assertIsNone(saved["state"]["pending"])

    def test_new_approval_after_idle_commit_has_its_own_durable_recovery(self):
        from polysia import shadow_cycle as cycle

        run = self.run_id()
        transaction = cycle.observation_transaction
        interrupt = True

        @contextmanager
        def interleaved(permit):
            nonlocal interrupt
            with transaction(permit) as db:
                yield db
            if interrupt:
                interrupt = False
                # A separate writer commits, then crashes before its match.
                self.assertEqual(observe(run, event("new", offset=2000)), "recorded")

        with patch.object(cycle, "observation_transaction", interleaved):
            self.assertEqual(replay(run, [event("idle", "TICK")])["decisions"], ["recorded"])
        saved = report(run, export=True)
        self.assertTrue(saved["state"]["pending"])
        self.assertGreater(Decimal(saved["state"]["reserved"]), 0)
        self.assertEqual(recover(run)["fills"][0]["size"], "10.00")
        self.assertEqual(recover(run), "idle")
        self.assertEqual(Decimal(report(run)["state"]["cash"]), Decimal("15.96"))

    def test_repeated_control_retains_a_new_receipt_without_rewriting_identical_state(self):
        run = self.run_id()
        def row():
            with foundation.connect() as db:
                return db.execute("SELECT ctid,state FROM shadow_runs WHERE id=%s", (run,)).fetchone()
        first = control(run, "pause", receipt=True)
        paused = row()
        self.assertTrue(paused[1]["paused"])
        again = control(run, "pause", expected=first, receipt=True)
        self.assertNotEqual(first, again)
        self.assertEqual(row(), paused)
        control(run, "pause", replay_ms=START + 1, expected=again)
        self.assertEqual(row()[1]["cursor_ms"], START + 1)

    def test_workspace_controls_check_source_under_lock_before_reporting(self):
        from fastapi.testclient import TestClient
        from polysia.web import application

        replay_id = self.run_id()
        with foundation.connect() as db:
            public = create(db, leader=LEADER, budget=Decimal("20"), entry=Decimal("10"),
                            policy="hold_to_resolution", source="public", start_ms=START)
        origin = "http://localhost"
        with TestClient(application(), base_url=origin, headers={"origin":origin}) as client:
            def command(action, uid, version):
                return client.post("/api/"+action, json={"run":str(uid), "control_version":version})
            def view():
                return client.get("/api/run", params={"run":str(public)}).json()
            for action, paused in (("pause", True), ("resume", False)):
                self.assertEqual(command(action, uuid4(), "0"*64).status_code, 404)
                self.assertEqual(command(action, replay_id, report(replay_id)["control_version"]).status_code, 409)
                version = view()["control_version"]
                result = command(action, public, version)
                self.assertEqual(result.status_code, 200, result.text)
                self.assertIs(result.json()["current"]["state"]["paused"], paused)
                self.assertEqual(result.json()["current"]["latest_decision"]["kind"], action)
                before = report(public)
                self.assertEqual(command(action, public, version).status_code, 409)
                self.assertEqual(report(public), before)
            self.assertEqual(command("pause", public, view()["control_version"]).status_code, 200)
            self.assertEqual(command("resume", public, version).status_code, 409)
            self.assertTrue(view()["state"]["paused"])
        self.assertFalse(report(replay_id)["state"]["paused"])
        self.assertTrue(control(replay_id, "pause", START + 1)["paused"])

    def test_capacity_follows_durable_reservation_then_recovered_cash(self):
        for policy in ("hold_to_resolution", "exit_on_later_sale"):
            with self.subTest(policy=policy):
                with foundation.connect() as db:
                    run = create(db, leader=LEADER, budget=Decimal("3.00"), entry=Decimal("2.02"),
                                 policy=policy, source="replay", start_ms=START)
                initial = report(run)["entry_capacity"]
                self.assertEqual((initial["basis"], initial["spendable_usd"], initial["full_allowance_entries"]),
                                 ("run_spendable", "3.00", 1))
                self.assertEqual(observe(run, event("approve")), "recorded")
                held = report(run, export=True)
                self.assertEqual(held["entry_approvals"], len(held["intents"]))
                self.assertEqual(held["entry_capacity"]["hold"], "pending")
                self.assertEqual(held["entry_capacity"]["remaining_approvals"], initial["remaining_approvals"] - 1)
                self.assertEqual(Decimal(held["state"]["reserved"]), Decimal("2.02"))
                self.assertEqual(Decimal(held["entry_capacity"]["spendable_usd"]), Decimal("0.98"))
                self.assertEqual(held["entry_capacity"]["full_allowance_entries"], 0)
                recover(run)
                after = report(run)
                self.assertIsNone(after["entry_capacity"]["hold"])
                self.assertEqual(after["state"]["reserved"], "0")
                self.assertEqual(after["entry_capacity"]["spendable_usd"], after["spendable_usd"])
                self.assertEqual(after["entry_capacity"]["full_allowance_entries"], 0)
                skipped = event("next", asset="NO02", offset=2000)
                reason = "fixed entry exceeds remaining spendable cash"
                self.assertEqual(observe(run, skipped), reason)
                at_skip = report(run)["latest_decision"]
                self.assertEqual(at_skip, dict(kind="skipped", occurred_ms=skipped["received_ms"],
                                              evidence=dict(source_id="next", reason=reason,
                                                            spendable_usd=after["spendable_usd"], required_entry_usd="2.02")))
                replay(run, [event("resolution", "RESOLVE", offset=3000, payout="1"),
                             event("return", "TICK", offset=64000)])
                settled = report(run, export=True)
                self.assertGreater(Decimal(settled["spendable_usd"]), Decimal(after["spendable_usd"]))
                saved_skip = next(row for row in settled["journal"] if row["kind"] == "skipped")
                self.assertEqual(saved_skip["evidence"], at_skip["evidence"])
                self.assertEqual(saved_skip["occurred_ms"], at_skip["occurred_ms"])

    def test_variable_entry_shortage_preserves_actual_cost_and_prefix(self):
        with foundation.connect() as db:
            run = create(db, leader=LEADER, budget=Decimal("5.04"), entry=Decimal("5.00"),
                         policy="hold_to_resolution", source="replay", start_ms=START, sizing={"mode":"minimum"})
        for i, asset in enumerate(("YES01", "NO02"), 1):
            buy = event("buy"+str(i), asset=asset, offset=i*1000, price="0.50")
            buy["book"].update(bid="0.49", ask="0.50", minimum="5")
            replay(run, [buy])
        ledger = report(run, export=True)
        self.assertIsNone(ledger["resume_blocker"])
        self.assertEqual(len(ledger["intents"]), 1)
        self.assertEqual(ledger["state"]["reserved"], "0")
        skip = ledger["latest_decision"]["evidence"]
        self.assertEqual(Decimal(skip["spendable_usd"]), Decimal("2.515000"))
        self.assertEqual(Decimal(skip["required_entry_usd"]), Decimal("2.525000"))
        from datetime import UTC, datetime
        date = datetime.fromtimestamp(START/1000, UTC).date().isoformat()
        period = report(run, export=True, dates=(date,date))
        self.assertEqual(period["journal"][-1]["evidence"], skip)

    def test_payout_example_reconciles_filled_quantity_fee_and_deferred_return(self):
        for policy in ("hold_to_resolution", "exit_on_later_sale"):
            for payout, depth in (("1", "25"), ("0", "7.37")):
                with self.subTest(policy=policy, payout=payout):
                    run = self.run_id(policy)
                    buy = event("buy")
                    buy["book"]["ask_size"] = depth
                    replay(run, [buy])
                    before = report(run, export=True)
                    example = before["settlement_scenarios"]["YES01"]
                    fill = before["intents"][0]["result"]["fills"][0]
                    self.assertEqual(example["status"], "illustrated")
                    self.assertEqual(example["shares"], fill["size"])
                    matched = next(row["evidence"] for row in before["journal"] if row["kind"] == "matched")
                    purchase = Decimal(matched["gross_usd"]) + Decimal(matched["fee_usd"])
                    self.assertEqual(Decimal(example["purchase_cost_usd"]), purchase)
                    self.assertEqual(Decimal(example["shares"]), Decimal("24.75" if payout == "1" else "7.37"))
                    self.assertEqual(observe(run, event("resolve", "RESOLVE", offset=2000, payout=payout)), "recorded")
                    resolved = report(run, export=True)
                    posting = resolved["latest_decision"]["evidence"]
                    outcome = "win" if payout == "1" else "loss"
                    self.assertEqual(Decimal(example[outcome + "_gross_usd"]), Decimal(posting["value"]))
                    self.assertEqual(resolved["pending_settlement_usd"], posting["value"])
                    self.assertEqual(resolved["spendable_usd"], before["spendable_usd"])
                    self.assertNotIn("YES01", resolved["settlement_scenarios"])
                    replay(run, [event("tick", "TICK", offset=63000)])
                    settled = report(run)
                    self.assertEqual(Decimal(example[outcome + "_net_usd"]), Decimal(settled["spendable_usd"]) - Decimal("20"))
                    self.assertEqual(Decimal(settled["pending_settlement_usd"]), 0)

    def test_previous_sale_excludes_unallocated_purchase_cost(self):
        run = self.run_id("exit_on_later_sale")
        replay(run, [event("buy"), event("sell", "SELL", offset=2000)])
        readback = report(run)
        self.assertGreater(Decimal(readback["state"]["lots"]["YES01"]["size"]), 0)
        self.assertEqual(readback["settlement_scenarios"]["YES01"], {"status": "previous_sale"})

    def test_creation_records_installed_packages_and_preserves_earlier_receipt(self):
        earlier_versions = {"nautilus-trader": "fixture-engine", "polymarket-client": "fixture-sdk"}
        with patch("polysia.foundation.installed_release", return_value={"packages": earlier_versions}):
            with self.assertRaisesRegex(RuntimeError, "Matching terms changed"):
                self.run_id()
        earlier = self.run_id()
        receipt = report(earlier, export=True)
        with patch("polysia.foundation.installed_release", return_value={"packages": earlier_versions}):
            self.assertEqual(report(earlier, export=True), receipt)
            with self.assertRaisesRegex(RuntimeError, "Matching unavailable"):
                observe(earlier, event("denied"))

        current = report(self.run_id(), export=True)
        self.assertEqual(current["config"]["engine_version"], version("nautilus-trader"))
        self.assertEqual(current["config"]["sdk_version"], version("polymarket-client"))
        self.assertEqual(current["journal"][0]["evidence"], current["config"])
        self.assertEqual(report(earlier, export=True), receipt)

        missing = {**earlier_versions, "polymarket-client": None}
        with patch("polysia.foundation.installed_release", return_value={"packages": missing}):
            with self.assertRaisesRegex(RuntimeError, "Missing installed package identity for polymarket-client"):
                self.run_id()

    def test_directory_keeps_timestamp_ties_across_newer_insert(self):
        from polysia.errors import WorkspaceError
        from polysia.shadow_directory import run_page

        with foundation.connect() as db:
            db.execute("CREATE TEMP TABLE shadow_runs (LIKE public.shadow_runs INCLUDING ALL)")
            db.execute("CREATE TEMP TABLE shadow_journal (LIKE public.shadow_journal INCLUDING ALL)")
            with db.transaction():
                keys = [create(db, leader=LEADER, budget=Decimal("20"), entry=Decimal("10"),
                               policy='hold_to_resolution', source="replay", start_ms=START) for _ in range(55)]
            db.commit()

            @contextmanager
            def session():
                with db.transaction():
                    yield db

            with patch("polysia.shadow_directory.connect", session):
                first = run_page({})
                expected = sorted(map(str, keys))
                self.assertEqual([row["id"] for row in first["runs"]], expected[:50])
                self.assertEqual(first["next_cursor"], f"{START}:{expected[49]}")
                with db.transaction():
                    create(db, leader=LEADER, budget=Decimal("20"), entry=Decimal("10"),
                           policy='hold_to_resolution', source="replay", start_ms=START + 1)
                second = run_page({"cursor":first["next_cursor"]})
                self.assertEqual([row["id"] for row in second["runs"]], expected[50:])
                self.assertIsNone(second["next_cursor"])
                for cursor in ("", "bad", f"{2**63}:{expected[0]}", f"{START}:not-an-id"):
                    with self.subTest(cursor=cursor), self.assertRaises(WorkspaceError):
                        run_page({"cursor":cursor})

    def test_concurrent_activation_keeps_one_run_and_respects_removed_subscription(self):
        from tests.research_fixture import save_selection
        from tests.research_fixture import save_draft, review
        save_selection(dict(address=LEADER, name="Shadow qualification"))
        draft = dict(id=str(uuid4()), revision=0, address=LEADER, name="Activation race",
                     budget_usd="20.00", entry_usd="10.00", policy='hold_to_resolution')
        saved = save_draft(draft)
        with ThreadPoolExecutor(4) as pool:
            runs = list(pool.map(lambda _: activate_draft(draft["id"], 1, review=review(saved, "activate")), range(4)))
        self.assertEqual(len(set(runs)), 1)
        self.assertFalse(report(runs[0])["state"]["supervised"])
        subscribe(runs[0], True)
        subscribe(runs[0], False)
        self.assertEqual(activate_draft(draft["id"], 1, review=review(saved, "activate_supervised"), supervised=True), runs[0])
        self.assertFalse(report(runs[0])["state"]["supervised"])
        updated = save_draft(dict(draft, revision=1, edit_base=saved["edit_base"], entry_usd="5.00"))
        with self.assertRaisesRegex(ValueError, "revised"):
            activate_draft(draft["id"], 1, review=review(saved, "activate"))
        newer = activate_draft(draft["id"], 2, review=review(updated, "activate"))
        self.assertNotEqual(newer, runs[0])
        self.assertEqual(Decimal(report(runs[0])["config"]["entry"]), 10)

    def test_bounded_worker_independent_progress_and_removal_fence(self):
        self.assertEqual(shadow_worker.subscriptions(), [])
        runs = []
        for digit in "234":
            with foundation.connect() as db:
                runs.append(create(db, leader="0x" + digit * 40, budget=Decimal("20"), entry=Decimal("10"),
                                   policy='hold_to_resolution', source="public", start_ms=now_ms()))
        slow, fast = sorted(runs[:2])
        slow_leader = report(slow)["config"]["leader"]
        slow_started, release = Event(), Event()
        async def bounded_fetch(cfg, floor, lots):
            if cfg["leader"] == slow_leader:
                slow_started.set()
                await asyncio.to_thread(release.wait, 6)
            return [], False, now_ms(), {}
        try:
            subscribe(slow, True)
            subscribe(fast, True)
            with self.assertRaisesRegex(ValueError, "Two supervised"):
                subscribe(runs[2], True)
            with (saturated_research(), patch("polysia.shadow_public.fetch", side_effect=bounded_fetch) as upstream,
                  redirect_stdout(StringIO()) as output, ThreadPoolExecutor(1) as pool):
                invocation = pool.submit(shadow_worker.run, 1)
                self.assertTrue(slow_started.wait(3))
                deadline = monotonic() + 2
                while report(fast)["state"]["last_poll_ms"] is None and monotonic() < deadline:
                    sleep(.02)
                self.assertIsNotNone(report(fast)["state"]["last_poll_ms"])
                self.assertFalse(invocation.done())
                # Check admission before the scheduler can retry at the next deadline.
                competing = [shadow_worker.poll_one(row) for row in shadow_worker.subscriptions()]
                self.assertEqual([row["run"] for row in competing], [str(slow), str(fast)])
                self.assertEqual(competing[0]["deferred"], "another poll is already running")
                self.assertIn("deferred", competing[1])
                self.assertEqual(report(fast)["observation_coverage"]["public_polls"]["completed"], 1)
                self.assertEqual(report(slow)["observation_coverage"]["public_polls"]["completed"], 0)
                self.assertEqual(upstream.await_count, 2)
                started = monotonic()
                stopped = subscribe(slow, False)
                self.assertLess(monotonic() - started, 2)
                self.assertFalse(invocation.done())
                self.assertTrue(stopped["paused"])
                rejoined = subscribe(slow, True)
                self.assertTrue(rejoined["paused"])
                release.set()
                invocation.result(timeout=3)
                scan, completed = map(json.loads, output.getvalue().splitlines())
                self.assertEqual(scan["subscriptions"], 2)
                polls = {row["run"]: row for row in completed["polls"]}
                self.assertEqual(polls[str(slow)]["deferred"], "subscription or worker ownership changed")
                self.assertEqual(polls[str(fast)]["observed"], 0)
                self.assertIsNone(report(slow)["state"]["last_poll_ms"])
                subscribe(fast, False)
                cutoff = control(slow, "resume")["floor_ms"]
                shadow_worker.run(1)
                self.assertGreaterEqual(report(slow)["state"]["last_poll_ms"], cutoff)
                self.assertEqual(upstream.await_count, 3)
        finally:
            release.set()
            for run in runs[:2]:
                subscribe(run, False)
        self.assertEqual(shadow_worker.subscriptions(), [])

    def test_public_recovery_expires_each_source_before_matching_and_releases_once(self):
        for origin, lag, wait in (("quote", 29000, 30000), ("signal", 29000, 5000)):
            with foundation.connect() as db:
                run = create(db, leader=LEADER, budget=Decimal(50), entry=Decimal(5),
                             policy="hold_to_resolution", source="public", start_ms=START)
            buy = event("old", offset=40000, price="0.50")
            buy["book"].update(ask="0.50")
            evidence = buy if origin == "signal" else buy["book"]
            evidence["source_ms"] = buy["received_ms"] - lag
            with patch("polysia.shadow_cycle.now_ms", return_value=buy["received_ms"]):
                self.assertEqual(observe(run, buy, source="public"), "recorded")
            self.assertEqual(Decimal(report(run)["state"]["reserved"]), Decimal("4.999500"))
            with patch("polysia.shadow_cycle.now_ms", return_value=buy["received_ms"] + wait), \
                    patch("polysia.shadow_match_worker.match") as matcher:
                self.assertEqual(recover(run), "expired")
                self.assertEqual(recover(run), "idle")
                matcher.assert_not_called()
            snapshot = report(run, export=True)
            state = snapshot["state"]
            self.assertEqual((Decimal(state["cash"]), Decimal(state["reserved"]), state["lots"]), (50, 0, {}))
            self.assertEqual([j["kind"] for j in snapshot["journal"]].count("unsent_entry_suppressed"), 1)
            self.assertIn("suppressed", snapshot["intents"][0]["result"])
            fresh = event("fresh", offset=80000, price="0.50")
            fresh["book"].update(ask="0.50")
            with patch("polysia.shadow_cycle.now_ms", return_value=fresh["received_ms"]):
                self.assertEqual(observe(run, fresh, source="public"), "recorded")
                self.assertEqual(recover(run)["status"], "FILLED")
                self.assertEqual(recover(run), "idle")
            self.assertEqual(Decimal(report(run)["state"]["cash"]), Decimal("45.000500"))

    def test_timeout_recovers_without_replaying_missed_buys_or_clearing_a_pause(self):
        from polysia.shadow_public import poll
        start = now_ms()
        with foundation.connect() as db:
            run = create(db,leader=LEADER,budget=Decimal("25"),entry=Decimal("4.04"),
                         policy="hold_to_resolution",source="public",start_ms=start)
        def attempt(delta, rows=(), *, error=None, clipped=False):
            when = start+delta
            with patch("polysia.shadow_cycle.now_ms",return_value=when), patch(
                    "polysia.shadow_public.now_ms",return_value=when), patch(
                    "polysia.shadow_public.fetch",side_effect=error,return_value=(rows,clipped,when,{})):
                if error:
                    with self.assertRaises(RuntimeError):
                        poll(run)
                else:
                    return poll(run)
        from polysia.shadow_directory import run_page
        from tests.research_fixture import listed_run
        def listed():
            return listed_run(run_page, "runs", run)
        attempt(1)
        prior = report(run)["control_version"]
        self.assertNotIn("interrupted_ms", listed())
        attempt(10000,error=TimeoutError())
        paused = report(run)["state"]
        self.assertFalse(paused["gap"] or paused["paused"])
        self.assertEqual(paused["interrupted_ms"],start+10000)
        self.assertEqual(listed()["interrupted_ms"], start+10000)
        held = report(run)["control_version"]
        self.assertNotEqual(prior, held)
        capacity = report(run)["entry_capacity"]
        self.assertEqual((capacity["hold"], capacity["full_allowance_entries"]), ("interrupted", 0))
        def buy(ref,delta):
            return event(ref,offset=start+delta-START,transaction="0x"+"1"*63+ref,asset="12")
        attempt(20000,[buy("1",20000)])
        self.assertFalse(report(run,export=True)["intents"])
        self.assertNotIn("interrupted_ms",report(run)["state"])
        self.assertNotIn("interrupted_ms", listed())
        self.assertNotIn(report(run)["control_version"], (prior, held))
        future = buy("3", 25000)
        future["source_ms"] = future["received_ms"] + 33
        self.assertIn("outside", attempt(25000, [future])["decisions"][0])
        self.assertFalse(report(run, export=True)["intents"])
        attempt(30000, [buy("2", 30000)])
        recovered = report(run, export=True)
        self.assertEqual(len(recovered["intents"]), 1)
        self.assertEqual(recovered["state"]["recovered_ms"], start+20000)
        self.assertEqual([r["evidence"]["status"] for r in recovered["journal"]
                          if r["kind"] == "public_continuity"], ["interrupted", "recovered"])
        self.assertEqual(recovered["observation_coverage"]["public_polls"]["completed"], 4)
        attempt(40000,error=ConnectionError())
        with patch("polysia.shadow_cycle.now_ms",return_value=start+41000):
            control(run,"pause")
        attempt(50000)
        self.assertTrue(report(run)["state"]["paused"])
        self.assertFalse(report(run)["state"]["gap"])
        attempt(60000,error=TimeoutError())
        attempt(70000,clipped=True)
        attempt(80000)
        held = report(run, export=True)
        self.assertTrue(held["state"]["gap"])
        self.assertNotIn("interrupted_ms", held["state"])
        self.assertEqual(held["observation_coverage"]["gap_declarations"], 1)

    def test_stale_manual_poll_cannot_release_another_attempt(self):
        from polysia.operating import ObsoletePoll
        from polysia.shadow_public import poll

        with foundation.connect() as db:
            run = create(db, leader=LEADER, budget=Decimal("25"), entry=Decimal("4.04"),
                         policy="hold_to_resolution", source="public", start_ms=now_ms())
        replacement = str(uuid4())

        def replace(*args, **kwargs):
            with foundation.connect() as db:
                db.execute("SET LOCAL lock_timeout='1s'")
                row = db.execute("UPDATE shadow_runs SET state=state || jsonb_build_object('poll_token',%s::text) "
                                 "WHERE id=%s AND state->>'poll_token' IS NOT NULL RETURNING state",
                                 (replacement, run)).fetchone()
                self.assertIsNone(row[0].get("last_attempt_ms"))
            return [], False, now_ms(), {}

        with patch("polysia.shadow_public.fetch", side_effect=replace), self.assertRaises(ObsoletePoll):
            poll(run)
        self.assertEqual(report(run)["state"]["poll_token"], replacement)

    def test_public_poll_releases_ownership_after_success_and_provider_failure(self):
        from polysia.shadow_public import poll
        with foundation.connect() as db:
            run = create(db, leader=LEADER, budget=Decimal("25"), entry=Decimal("4.04"),
                         policy='hold_to_resolution', source="public", start_ms=now_ms())
        with patch("polysia.shadow_public.fetch", return_value=([], False, now_ms(), {})):
            self.assertEqual(poll(run)["observed"], 0)
        self.assertIsNone(report(run)["state"]["poll_token"])
        with patch("polysia.shadow_public.fetch", side_effect=RuntimeError("test outage")):
            with self.assertRaisesRegex(RuntimeError, "Public read failed"):
                poll(run)
        state = report(run)["state"]
        self.assertIsNone(state["poll_token"])
        self.assertTrue(state["gap"])

    def test_independent_native_matches_survive_replaced_poll_threads(self):
        from threading import Barrier
        for batch in range(3):
            run_ids = []
            for slot in range(2):
                with foundation.connect() as db:
                    run = create(db, leader=LEADER, budget=Decimal("25"), entry=Decimal("4.04"),
                                 policy='hold_to_resolution', source="replay", start_ms=START)
                self.assertEqual(observe(run, event(f"entry-{slot}"), source="replay"), "recorded")
                run_ids.append(run)
            ready = Barrier(2)
            def match_run(run):
                ready.wait(timeout=10)
                return recover(run)
            with ThreadPoolExecutor(2) as pool:
                results = list(pool.map(match_run, run_ids))
            for run, result in zip(run_ids, results):
                self.assertEqual(len(result["fills"]), 1)
                state = report(run)["state"]
                self.assertEqual(Decimal(state["cash"]), Decimal("20.96"))
                self.assertIsNone(state["pending"])
                self.assertEqual(recover(run), "idle")

    def test_partial_match_exit_and_fee_reconciliation(self):
        run = self.run_id(policy="exit_on_later_sale")
        buy = event("buy")
        self.assertEqual(observe(run, buy), "recorded")
        self.assertEqual(Decimal(report(run)["state"]["reserved"]), Decimal("9.999"))
        self.assertEqual(len(recover(run)["fills"]), 1)
        self.assertEqual(observe(run, buy), "duplicate")
        self.assertEqual(observe(run, event("repeat", offset=1200)), "first entry already attempted for outcome")
        sell = event("reduce", "SELL", offset=2000, shares="30")
        replay(run, [sell])
        self.assertEqual(Decimal(report(run)["state"]["lots"]["YES01"]["size"]), 8)
        close = event("exit", "SELL", offset=3000, shares="70")
        close["book"]["bid_size"] = "20"
        replay(run, [close])
        export = report(run, export=True)
        self.assertEqual(Decimal(export["state"]["cash"]), Decimal("19.821"))
        self.assertEqual(Decimal(export["state"]["fees"]), Decimal(".079"))
        self.assertEqual(Decimal(export["state"]["lots"]["YES01"]["size"]), 0)
        self.assertEqual([o["result"]["status"] for o in export["intents"]], ["CANCELED", "CANCELED", "FILLED"])
        self.assertEqual(recover(run), "idle")

    def test_resolution_before_entry_fences_later_fills_and_payout(self):
        run = self.run_id(policy='hold_to_resolution')
        terminal = event("terminal", "RESOLVE", offset=2000, payout="1")
        self.assertIn("no unresolved", observe(run, terminal))
        self.assertIn("terminal", observe(run, event("late-buy", offset=3000)))
        self.assertEqual(observe(run, terminal), "duplicate")
        snap = report(run, export=True)
        self.assertEqual(snap["state"]["lots"], {})
        self.assertEqual(snap["intents"], [])
        self.assertEqual(Decimal(snap["spendable_usd"]), 20)
        self.assertEqual(Decimal(snap["pending_settlement_usd"]), 0)

    def test_gap_between_terminal_evidence_and_application(self):
        run = self.run_id(policy='hold_to_resolution')
        replay(run, [event("buy")])
        control(run, "gap", START + 3000)
        terminal = event("terminal", "RESOLVE", offset=2000, payout="1")
        self.assertEqual(observe(run, terminal), "recorded")
        self.assertEqual(observe(run, terminal), "duplicate")
        replay(run, [event("timer", "TICK", offset=63001)])
        snapshot = report(run, export=True)
        self.assertTrue(snapshot["state"]["gap"])
        self.assertTrue(snapshot["state"]["lots"]["YES01"]["resolved"])
        self.assertEqual(sum(r["kind"] == "modeled_capital_return" for r in snapshot["journal"]), 1)

    def test_terminal_gaps_record_the_trigger_even_when_the_decision_is_skipped(self):
        for entered in (False, True):
            with self.subTest(entered=entered):
                run = self.run_id()
                if entered:
                    replay(run, [event("buy")])
                else:
                    observe(run, event("first", "RESOLVE", offset=500, payout="0"))
                terminal = event("terminal", "RESOLVE", offset=2000, source_ms=START + 800, payout="1")
                observe(run, terminal)
                snapshot = report(run, export=True)
                self.assertTrue(snapshot["state"]["gap"])
                self.assertEqual(snapshot["latest_decision"]["kind"], "skipped")
                self.assertEqual(snapshot["last_gap"]["evidence"]["source_id"], terminal["id"])
                self.assertEqual(snapshot["observation_coverage"]["gap_declarations"], 1)

    def test_due_replay_return_survives_rejected_order_without_consuming_it(self):
        from polysia.errors import EngineUnavailable

        for policy in ("hold_to_resolution", "exit_on_later_sale"):
            with self.subTest(policy=policy):
                run = self.run_id(policy)
                replay(run, [event("buy"), event("resolve", "RESOLVE", offset=2000, payout="1")])
                before = report(run, export=True)
                buy = event("other", asset="YES02", condition="0x"+"3"*64, offset=62000)
                early = event("early", asset="YES02", condition="0x"+"3"*64, offset=61999)
                with patch.dict("os.environ", POLYSIA_MATCHING_DISABLED="1"):
                    with self.assertRaises(EngineUnavailable):
                        replay(run, [early])
                    self.assertEqual(report(run, export=True)["state"], before["state"])
                    for _ in range(2):
                        with self.assertRaises(EngineUnavailable):
                            replay(run, [buy])
                        after = report(run, export=True)
                        self.assertEqual(after["intents"], before["intents"])
                        self.assertEqual(after["observations"], before["observations"])
                        self.assertEqual(after["journal"][:-1], before["journal"])
                        self.assertEqual(after["journal"][-1]["kind"], "modeled_capital_return")
                        self.assertEqual(Decimal(after["state"]["cash"]), Decimal("25.96"))
                        self.assertEqual(after["state"]["cursor_ms"], START+62000)
                        for field in ("admission", "paused", "pending", "reserved"):
                            self.assertEqual(after["state"].get(field), before["state"].get(field))
                self.assertIn("outside", observe(run, early))
                self.assertEqual(replay(run, [buy])["decisions"], ["recorded"])
                self.assertEqual(replay(run, [buy])["decisions"], ["duplicate"])
                replay(run, [event("later", "TICK", offset=64000)])
                final = report(run, export=True)
                self.assertEqual(len(final["intents"]), 2)
                self.assertEqual(sum(r["kind"] == "modeled_capital_return" for r in final["journal"]), 1)

    def test_replay_return_obeys_disputes_and_final_authority_under_lock(self):
        from polysia import shadow_cycle as cycle
        from polysia.errors import EngineUnavailable
        from polysia.shadow_store import save

        run = self.run_id()
        replay(run, [event("buy"), event("resolve", "RESOLVE", offset=2000, payout="1")])
        buy = event("new", asset="YES02", condition="0x"+"3"*64, offset=63000)
        with foundation.connect() as db:
            _, state = read(db, run, locked=True)
            state["disputes"] = {"YES01": {"asset": "YES01"}}
            save(db, run, state)
        with patch.dict("os.environ", POLYSIA_MATCHING_DISABLED="1"), self.assertRaises(EngineUnavailable):
            replay(run, [buy])
        with foundation.connect() as db:
            self.assertEqual(read(db, run)[1], state)

        # A recorded trial can lose its permit while admission is in flight.
        from unittest.mock import Mock
        permit = Mock(identity={"search": str(uuid4()), "role": "mirror"})
        with foundation.connect() as db:
            run = create(db, leader=LEADER, budget=Decimal("20"), entry=Decimal("10"),
                         policy="hold_to_resolution", source="replay", start_ms=START, permit=permit)
        replay(run, [event("buy"), event("resolve", "RESOLVE", offset=2000, payout="1")], permit=permit)
        with foundation.connect() as db:
            original = read(db, run)[1]

        def check(db, *, final=False):
            if final:
                with foundation.connect() as observer, self.assertRaises(psycopg.errors.LockNotAvailable):
                    observer.execute("SELECT id FROM shadow_runs WHERE id=%s FOR UPDATE NOWAIT", (run,))
                raise ValueError("permit revoked")

        permit.check.side_effect = check
        with (patch.object(cycle.shadow_match_worker, "prepare", side_effect=EngineUnavailable("lost")),
              self.assertRaisesRegex(ValueError, "permit revoked")):
            replay(run, [buy], permit=permit)
        with foundation.connect() as db:
            self.assertEqual(read(db, run)[1], original)
            self.assertIsNone(db.execute("SELECT 1 FROM shadow_journal WHERE run_id=%s "
                                         "AND kind='modeled_capital_return'", (run,)).fetchone())

    def test_resolution_hold_zero_and_deferred_cash(self):
        run = self.run_id(policy='hold_to_resolution')
        replay(run, [event("buy1"), event("buy2", asset="NO02", offset=1500)])
        self.assertIn("holds", observe(run, event("sale", "SELL", offset=1800)))
        replay(run, [event("resolution1", "RESOLVE", offset=2000, payout="1"),
                     event("resolution2", "RESOLVE", asset="NO02", offset=2100, payout="0")])
        snap = report(run)
        self.assertEqual(Decimal(snap["spendable_usd"]), Decimal("11.92"))
        self.assertEqual(Decimal(snap["pending_settlement_usd"]), 10)
        replay(run, [event("clock", "TICK", offset=63000)])
        snap = report(run, export=True)
        self.assertEqual(Decimal(snap["spendable_usd"]), Decimal("21.92"))
        self.assertEqual(Decimal(snap["pending_settlement_usd"]), 0)
        self.assertEqual(sum(r["kind"] == "modeled_capital_return" for r in snap["journal"]), 2)

    def test_split_source_entries_keep_one_fixed_budget(self):
        full, fragments = (self.run_id(policy="exit_on_later_sale") for _ in range(2))
        replay(full, [event("whole"), event("sell30", "SELL", offset=2000, shares="30")])
        replay(fragments, [event("first-fragment", shares="20"), event("rest", offset=1500, shares="80"),
                           event("sell30", "SELL", offset=2000, shares="30")])
        self.assertEqual(report(full)["state"]["lots"], report(fragments)["state"]["lots"])
        self.assertEqual(report(full)["state"]["cash"], report(fragments)["state"]["cash"])
        self.assertEqual(len(report(fragments, export=True)["intents"]), 2)

    def test_export_utc_window_reconciles_cash_across_midnight(self):
        from datetime import UTC, datetime, timedelta
        run = self.run_id()
        replay(run, [event("buy")])
        day = datetime.fromtimestamp(START / 1000, UTC).date()
        tomorrow = day + timedelta(days=1)
        res = event("terminal", "RESOLVE", offset=86_401_000, payout="1")
        clock = event("settle", "TICK", offset=86_470_000)
        replay(run, [res, clock])
        purchase = report(run, export=True, dates=(day.isoformat(),day.isoformat()))
        settlement = report(run, export=True, dates=(tomorrow.isoformat(),tomorrow.isoformat()))
        self.assertEqual(purchase["period"]["decision_summary"]["filled_orders"],1)
        self.assertIsNone(purchase["period"]["decision_summary"]["follower_result_usd"])
        self.assertIsNone(settlement["period"]["decision_summary"]["follower_result_usd"])
        complete=report(run,export=True,dates=(day.isoformat(),tomorrow.isoformat()))["period"]
        self.assertEqual(Decimal(complete["decision_summary"]["follower_result_usd"]),Decimal("5.96"))
        from polysia.shadow_period import interval_decisions
        with foundation.connect() as db:
            start,end = complete["start_ms"],complete["end_exclusive_ms"]
            opening = dict(complete["opening"],cash_usd="100",allocated_usd="100")
            closing = dict(complete["closing"],cash_usd="112",allocated_usd="110")
            flows = dict(complete["activity"],cash_usd="12",allocated_usd="10")
            def result(first,last,movements):
                return interval_decisions(db,run,start,end,first,last,movements,
                                          complete["cash_receipts"],START)["follower_result_usd"]
            self.assertEqual(result(opening,closing,flows),"2")
            self.assertIsNone(result(None,closing,flows))
            self.assertIsNone(result(opening,closing,dict(flows,allocated_usd="9")))
            self.assertEqual(flows["cash_usd"],"12")
        self.assertEqual(len(purchase["intents"]), 1)
        self.assertFalse(settlement["intents"])
        self.assertEqual(Decimal(purchase["period"]["closing_cash_usd"]), Decimal("15.96"))
        self.assertEqual(purchase["period"]["closing_cash_usd"], settlement["period"]["opening_cash_usd"])
        self.assertEqual(Decimal(settlement["period"]["cash_change_usd"]), 10)
        self.assertEqual(Decimal(settlement["period"]["closing_cash_usd"]), Decimal(report(run)["state"]["cash"]))
        self.assertEqual(Decimal(purchase["period"]["modeled_fees_usd"]), Decimal(".04"))
        with self.assertRaises(ValueError):
            report(run, export=True, dates=(tomorrow.isoformat(),day.isoformat()))

    def test_daily_boundaries_reuse_the_existing_journal_and_preserve_missing_marks(self):
        from polysia.clock import DAY, bounds
        from polysia import shadow_match
        start = bounds("2026-12-16","2026-12-16")[0]
        with foundation.connect() as db:
            run = create(db,leader=LEADER,budget=Decimal("50.00"),entry=Decimal("5.00"),
                         policy="hold_to_resolution",source="replay",start_ms=start-1000)
        first = event("first",offset=start+1000-START,price="0.50",shares="11")
        first["book"].update(ask="0.50",ask_size="5",minimum="5")
        replay(run,[first])
        def dates():
            with (patch.object(shadow_match,"match_history",side_effect=AssertionError),
                  patch("polysia.shadow_public.fetch",side_effect=AssertionError)):
                return report(run,export=True,dates=("2026-12-16","2026-12-18"))["period"]
        before = dates()
        points = before["equity"]["boundaries"]
        self.assertEqual(points[0],dict(at_ms=start,allocation_usd="50.00",equity_usd="50.00",status="verified flat"))
        self.assertEqual(points[1]["at_ms"],start+DAY)
        self.assertEqual((points[1]["equity_usd"],points[1]["status"]),(None,"unmarked"))
        self.assertEqual(Decimal(before["closing_cash_usd"]),Decimal("47.475"))
        self.assertEqual(dates()["equity"],before["equity"])
        replay(run,[event("resolution","RESOLVE",offset=start+DAY+1000-START,payout="1"),
                    event("post","TICK",offset=start+DAY+62000-START),
                    event("proof","SELL",asset="NO02",offset=start+3*DAY+1000-START)])
        after = dates()
        self.assertEqual(after["equity"]["boundaries"][:2],points[:2])
        self.assertEqual([Decimal(p["equity_usd"]) for p in after["equity"]["boundaries"][2:]],
                         [Decimal("52.475"),Decimal("52.475")])
        self.assertGreater(after["journal_through_seq"],before["journal_through_seq"])
        self.assertEqual(after["decision_summary"]["filled_orders"],1)

    def test_period_restatements_reservations_and_suppression(self):
        day = "2027-01-15"
        next_day = "2027-01-16"
        def window(run, date):
            return report(run, export=True, dates=(date, date))
        pending = self.run_id()
        observe(pending, event("approve"))
        first = window(pending, day)
        self.assertEqual(Decimal(first["period"]["closing"]["reserved_usd"]), Decimal("9.999"))
        self.assertEqual(first["period"]["closing"]["assets"], {})
        self.assertEqual(first["period"]["closing"]["pending_intents"], 1)
        self.assertIsNone(first["intents"][0]["result"])
        control(pending, "pause", START + 86_400_000)
        previous = window(pending, day)
        self.assertEqual(previous["period"]["closing"], first["period"]["closing"])
        self.assertIn("suppressed", previous["intents"][0]["result"])
        self.assertIn("at export", previous["raw_intent_result_basis"])
        cancelled = window(pending, next_day)["period"]
        self.assertEqual(cancelled["opening"], previous["period"]["closing"])
        self.assertEqual(Decimal(cancelled["closing"]["spendable_usd"]), 20)
        self.assertEqual(cancelled["closing"]["pending_intents"], 0)

        delayed = self.run_id()
        observe(delayed, event("buy"))
        then = window(delayed, day)["period"]
        recover(delayed)
        restated = window(delayed, day)["period"]
        self.assertGreater(restated["journal_through_seq"], then["journal_through_seq"])
        self.assertEqual(Decimal(restated["closing"]["assets"]["YES01"]["open_units"]), 10)
        self.assertEqual(Decimal(restated["cash_change_usd"]), Decimal("15.96"))
        self.assertIn("restate", restated["basis"])

    def test_period_costs_sales_pending_zero_payout_and_eventual_return(self):
        run = self.run_id(policy="exit_on_later_sale")
        replay(run, [event("buy"), event("buy-no", asset="NO02", offset=1200)])
        replay(run, [event("sale", "SELL", offset=86_401_000, shares="30")])
        replay(run, [event("yes-resolves", "RESOLVE", offset=2 * 86_400_000 + 1000, payout="1"),
                     event("no-resolves", "RESOLVE", asset="NO02", offset=2 * 86_400_000 + 1100, payout="0")])
        def on(date):
            return report(run, export=True, dates=(date, date))["period"]
        before, purchase, sale, resolved, quiet = map(on, ("2027-01-14", "2027-01-15", "2027-01-16",
                                                          "2027-01-17", "2027-01-18"))
        self.assertEqual(before["closing"], purchase["opening"])
        self.assertEqual(purchase["closing"], sale["opening"])
        self.assertEqual(sale["closing"], resolved["opening"])
        self.assertEqual(resolved["closing"], quiet["opening"])
        self.assertEqual(quiet["opening"], quiet["closing"])
        sold = sale["closing"]["assets"]["YES01"]
        self.assertEqual(Decimal(sold["open_units"]), 8)
        self.assertEqual(Decimal(sold["purchase_cost_usd"]), Decimal("4.04"))
        self.assertEqual(Decimal(sold["fees_usd"]), Decimal(".0478"))
        self.assertEqual(Decimal(sale["activity"]["sale_gross_usd"]), Decimal(".78"))
        self.assertEqual(Decimal(sale["cash_change_usd"]), Decimal(".7722"))
        self.assertEqual(quiet["closing"]["assets"]["NO02"]["settlement"], "awaiting_return")
        self.assertEqual(Decimal(quiet["closing"]["assets"]["NO02"]["receivable_usd"]), 0)
        self.assertEqual(Decimal(quiet["closing"]["receivable_usd"]), 8)
        replay(run, [event("clock", "TICK", offset=4 * 86_400_000 + 1000)])
        settled = on("2027-01-19")
        self.assertEqual(quiet["closing"], settled["opening"])
        self.assertEqual(Decimal(settled["activity"]["returned_usd"]), 8)
        for asset, expected in (("YES01", 8), ("NO02", 0)):
            holding = settled["closing"]["assets"][asset]
            self.assertEqual(holding["settlement"], "returned")
            self.assertEqual(Decimal(holding["returned_usd"]), expected)
            self.assertEqual(Decimal(holding["open_units"]), 0)
        self.assertEqual(Decimal(settled["closing_cash_usd"]), Decimal(report(run)["state"]["cash"]))

    def test_period_fractional_return_preserves_exact_fixed_point_text(self):
        run = self.run_id()
        buy = event("buy")
        buy["book"].update(ask_size="0.01", minimum="0.01")
        replay(run, [buy, event("resolution","RESOLVE",offset=2000,payout="0.000001")])
        day = ("2027-01-15","2027-01-15")
        pending = report(run, export=True, dates=day)["period"]
        self.assertEqual(pending["closing"]["receivable_usd"],"0.00000001")
        replay(run, [event("clock","TICK",offset=86400000+1000)])
        next_day = ("2027-01-16","2027-01-16")
        period = report(run, export=True, dates=next_day)["period"]
        self.assertEqual(period["opening"],pending["closing"])
        self.assertEqual(period["cash_change_usd"],"0.00000001")
        self.assertEqual(period["activity"]["returned_usd"],"0.00000001")
        self.assertEqual(period["closing"]["assets"]["YES01"]["returned_usd"],"0.00000001")

    def test_period_missing_evidence_unknown_posting_and_unusable_fill(self):
        from psycopg.types.json import Jsonb
        from polysia.shadow_store import append
        run = self.run_id()
        replay(run, [event("buy")])
        with foundation.connect() as db:
            db.execute("UPDATE shadow_journal SET evidence=evidence-'condition'-'source_entry_ms'-'outcome_index' "
                       "WHERE run_id=%s AND kind='approved'", (run,))
            append(db, run, "restored_paused", START + 1001, {})
            append(db, run, "future_cash_correction", START + 86_400_000, {"amount":"3"})
        day = ("2027-01-15",) * 2
        incomplete = report(run, export=True, dates=day)["period"]
        self.assertEqual(Decimal(incomplete["closing"]["assets"]["YES01"]["open_units"]), 10)
        failed = report(run, export=True, dates=("2027-01-16",) * 2)["period"]
        self.assertEqual(failed["opening"], incomplete["closing"])
        self.assertEqual(failed["evidence_issue"]["kind"], "future_cash_correction")
        with self.subTest(stage="unknown posting"):
            self.assertIsNone(failed["closing_cash_usd"])
        self.assertIsNone(failed["activity"])
        with foundation.connect() as db:
            db.execute("UPDATE shadow_journal SET evidence=jsonb_set(evidence,'{result}',%s) "
                       "WHERE run_id=%s AND kind='matched'", (Jsonb({}), run))
        missing = report(run, export=True, dates=day)["period"]
        self.assertEqual(missing["evidence_issue"]["kind"], "matched")
        with self.subTest(stage="damaged fill"):
            self.assertIsNone(missing["closing"])
        self.assertIsNone(missing["closing_cash_usd"])

    def test_period_zero_fills_and_missing_activation(self):
        run = self.run_id()
        replay(run, [event("buy")])
        with foundation.connect() as db:
            db.execute("UPDATE shadow_journal SET evidence=evidence || "
                       """'{"result":{"fills":[]},"gross_usd":"0","fee_usd":"0","settled_cash_usd":"20"}'::jsonb """
                       "WHERE run_id=%s AND kind='matched'", (run,))
        day = ("2027-01-15",) * 2
        zero = report(run, export=True, dates=day)["period"]
        self.assertEqual(zero["decision_summary"]["unfilled_orders"],1)
        self.assertEqual(Decimal(zero["decision_summary"]["follower_result_usd"]),0)
        self.assertEqual(Decimal(zero["closing_cash_usd"]), 20)
        self.assertEqual(Decimal(zero["closing"]["assets"]["YES01"]["open_units"]), 0)
        self.assertEqual(zero["closing"]["pending_intents"], 0)
        with foundation.connect() as db:
            db.execute("DELETE FROM shadow_journal WHERE run_id=%s AND kind='activated'", (run,))
        unknown = report(run, export=True, dates=day)["period"]
        self.assertEqual(unknown["evidence_issue"]["kind"], "activated")
        self.assertIsNone(unknown["closing_cash_usd"])
        self.assertIsNone(unknown["decision_summary"]["follower_result_usd"])

    def test_period_separates_posting_prefix_economic_boundaries_and_cash_at_export(self):
        from polysia.clock import bounds
        from polysia.shadow_period import period_evidence
        from psycopg.types.json import Jsonb

        first = "2027-01-15"
        start, stop = bounds(first, first)
        run = uuid4()
        with foundation.connect() as db:
            # Local relation keeps sparse sequence numbers independent of other runs.
            db.execute("CREATE TEMP TABLE shadow_journal (run_id uuid, seq bigint PRIMARY KEY, "
                       "kind text, occurred_ms bigint, evidence jsonb) ON COMMIT DROP")

            def post(seq, when, kind, **data):
                db.execute("INSERT INTO shadow_journal VALUES (%s,%s,%s,%s,%s)",
                           (run, seq, kind, when, Jsonb(data)))

            def buy(seq, asset, when, qty, price, gross, fee, after):
                post({16: 14, 18: 17, 21: 19}[seq], when, "approved", id=asset, asset=asset, side="BUY", size=qty,
                     reserve=str(Decimal(gross)+Decimal(fee)))
                post(seq, when, "matched", intent_id=asset, result=dict(fills=[dict(size=qty, price=price)]),
                     gross_usd=gross, fee_usd=fee, settled_cash_usd=after)

            def verify(seq, opening, closing, fees, posted):
                period = period_evidence(db, run, first, first, activated_ms=start-100)
                self.assertIsNone(period["evidence_issue"])
                self.assertEqual(period["journal_through_seq"], seq)
                amounts = [period["opening_cash_usd"], period["cash_change_usd"],
                           period["closing_cash_usd"], period["closing"]["fees_usd"]]
                self.assertEqual([Decimal(n)*100 for n in amounts], [opening, -202, closing, fees])
                # Independent sum in posting order, including exclusive-end returns.
                total, = db.execute("""
                    SELECT sum(coalesce((evidence->>'budget')::numeric,0)
                              -coalesce((evidence->>'gross_usd')::numeric,0)
                              -coalesce((evidence->>'fee_usd')::numeric,0)
                              +coalesce((evidence->>'amount')::numeric,0))
                    FROM shadow_journal WHERE run_id=%s AND seq<=%s""", (run, seq)).fetchone()
                self.assertEqual(total*100, posted)

            post(10, start-100, "activated", budget="10")
            buy(16, "a", start, "4", "0.50", "2", "0.02", "7.98")
            verify(16, 1000, 798, 2, 798)
            # Two winning lots book the late debit of 101 cents and return 210.
            buy(18, "b", start-50, "1", "0.45", "0.45", "0.0045", "7.5255")
            buy(21, "c", start-30, "1.1", "0.50", "0.55", "0.0055", "6.97")
            verify(21, 899, 697, 3, 697)
            for i, (asset, amount) in enumerate((("b", "1"), ("c", "1.10"))):
                post(22+i, stop-1, "modeled_resolution", asset=asset, payout="1", value=amount)
                post(27+i, stop, "modeled_capital_return", asset=asset, amount=amount)
            verify(28, 899, 697, 3, 907)
            db.execute("""UPDATE shadow_journal SET evidence=jsonb_set(evidence,'{settled_cash_usd}',
                          '"9.07"') WHERE seq=21""")
            wrong = period_evidence(db, run, first, first, activated_ms=start-100)
            self.assertEqual(wrong["evidence_issue"]["seq"], 21)
            self.assertIsNone(wrong["closing"])

    def test_period_validates_booked_cash_even_when_match_recovery_is_backdated(self):
        run = self.run_id()
        replay(run, [event("buy-a"), event("resolve-a", "RESOLVE", offset=2000, payout="1")])
        observe(run, event("approve-b", asset="NO02", offset=3000))
        observe(run, event("near-clock", "TICK", offset=86_401_000))
        recover(run)
        first = ("2027-01-15",) * 2
        second = ("2027-01-16",) * 2
        details = report(run, export=True, dates=first)
        period = details["period"]
        # The day-two payout was booked before the day-one match completed.
        self.assertEqual(Decimal(details["journal"][-1]["evidence"]["settled_cash_usd"]), Decimal("21.92"))
        self.assertEqual(Decimal(period["closing_cash_usd"]), Decimal("11.92"))
        self.assertEqual(period["cash_receipts"], {"compared":2, "missing":0})
        self.assertEqual(period["closing"], report(run, export=True, dates=second)["period"]["opening"])
        with foundation.connect() as db:
            db.execute("UPDATE shadow_journal SET evidence=jsonb_set(evidence,'{settled_cash_usd}','99') "
                       "WHERE run_id=%s AND kind='matched'", (run,))
        broken = report(run, export=True, dates=first)["period"]
        self.assertIn("receipt disagrees", broken["evidence_issue"]["message"])
        self.assertIsNone(broken["closing_cash_usd"])
        with foundation.connect() as db:
            db.execute("UPDATE shadow_journal SET evidence=evidence-'settled_cash_usd' "
                       "WHERE run_id=%s AND kind='matched'", (run,))
        historical = report(run, export=True, dates=first)["period"]
        self.assertEqual(historical["cash_receipts"], {"compared":0, "missing":2})
        self.assertEqual(historical["closing"], period["closing"])

    def test_period_rejects_a_match_above_its_approved_quantity(self):
        run = self.run_id()
        replay(run, [event("buy")])
        dates = ("2027-01-15",) * 2
        self.assertIsNone(report(run, export=True, dates=dates)["period"]["evidence_issue"])
        with foundation.connect() as db:
            db.execute("UPDATE shadow_journal SET evidence=jsonb_set(evidence,'{size}',to_jsonb('1'::text)) "
                       "WHERE run_id=%s AND kind='approved'", (run,))
        period = report(run, export=True, dates=dates)["period"]
        self.assertEqual(period["evidence_issue"]["kind"], "matched")
        self.assertIsNone(period["closing"])

    def test_persistence_fault_rollback_and_concurrent_redelivery(self):
        run = self.run_id()
        buy = event("buy")
        with ThreadPoolExecutor(4) as pool:
            outcomes = list(pool.map(lambda _: observe(run, buy), range(4)))
        self.assertEqual(outcomes.count("recorded"), 1)
        self.assertEqual(outcomes.count("duplicate"), 3)
        def fail_storage(db, *_):
            db.execute("SELECT 1 / 0")
        with patch("polysia.shadow_cycle.save", side_effect=fail_storage):
            with self.assertRaises(psycopg.errors.DivisionByZero):
                recover(run)
        pending = report(run, export=True)
        self.assertIsNone(pending["intents"][0]["result"])
        self.assertIsNotNone(pending["state"]["pending"])
        self.assertGreater(Decimal(pending["state"]["reserved"]), 0)
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda _: recover(run), range(2)))
        self.assertEqual(results.count("idle"), 1)
        self.assertEqual(Decimal(report(run)["state"]["cash"]), Decimal("15.96"))

    def test_matching_rules_change_holds_committed_reservation_until_reconciliation(self):
        run = self.run_id()
        observe(run, event("approved"))
        before = report(run, export=True)
        with (patch("polysia.strategy_terms.RULE_VERSION", "different"),
              patch("polysia.shadow_match_worker.match") as submit):
            with self.assertRaisesRegex(RuntimeError, "Matching terms changed"):
                recover(run)
            submit.assert_not_called()
            self.assertEqual(report(run, export=True), before)
        recover(run)
        posted = report(run, export=True)
        self.assertIsNone(posted["state"]["pending"])
        self.assertEqual(recover(run), "idle")
        self.assertEqual(report(run, export=True), posted)

    def test_missing_book_model_preserves_unmatched_reservation(self):
        run = self.run_id()
        self.assertEqual(observe(run, event("approve")), "recorded")
        with foundation.connect() as db:
            db.execute("UPDATE shadow_intents SET intent=intent-'book_model' WHERE run_id=%s", (run,))
        with self.assertRaisesRegex(ValueError, "Incompatible matching model"):
            recover(run)
        snapshot = report(run, export=True)
        self.assertEqual(Decimal(snapshot["state"]["cash"]), 20)
        self.assertEqual(Decimal(snapshot["state"]["reserved"]), Decimal("9.999"))
        self.assertIsNone(snapshot["intents"][0]["result"])
        self.assertFalse(snapshot["state"]["lots"])

    def test_cutoffs_pause_gaps_and_unsent_supersession(self):
        run = self.run_id(policy="exit_on_later_sale")
        self.assertIn("outside", observe(run, event("old", offset=-100)))
        observe(run, event("buy"))
        control(run, "pause", START + 1100)
        self.assertEqual(recover(run), "idle")
        self.assertEqual(Decimal(report(run)["state"]["reserved"]), 0)
        self.assertIn("paused", observe(run, event("during", offset=1200)))
        control(run, "resume", START + 2000)
        self.assertIn("outside", observe(run, event("missed", offset=1500, received_ms=START + 2200)))
        observe(run, event("approved", offset=3000))
        sale = event("sale", "SELL", offset=3200)
        self.assertIn("no copied", observe(run, sale))
        self.assertEqual(recover(run), "idle")
        control(run, "gap", START + 3300)
        self.assertIn("gap", observe(run, event("new", offset=3400)))
        control(run, "resume", START + 4000)
        replay(run, [event("superseded", offset=5000), event("already-sold", "SELL", offset=5000)])
        self.assertEqual(Decimal(report(run)["spendable_usd"]), 20)

    def test_minimum_timing_zero_tolerance_and_conflict(self):
        run = self.run_id()
        book = event("x")["book"]
        self.assertIn("minimum", observe(run, event("big", book=dict(book, minimum="30"))))
        self.assertIn("timing", observe(run, event("unknown", book=None)))
        self.assertIn("deviation", observe(run, event("mismatch", price="0.39")))
        self.assertIn("conflicting", observe(run, event("big", price="0.50")))
        self.assertTrue(report(run)["state"]["gap"])


if __name__ == "__main__":
    unittest.main()
