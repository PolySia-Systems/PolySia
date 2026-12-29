"""Run the production search with raw source payloads, native matching and a controlled clock."""

from copy import deepcopy
from datetime import UTC, datetime
from decimal import Decimal
from fractions import Fraction
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase, skipUnless
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient
from polymarket.models.data.activity import Trade
from psycopg.types.json import Jsonb

from polysia import discovery_capture, discovery_copy as copies, discovery_cost, discovery_data as data, discovery_recording as raw
from polysia import discovery_search as jobs, discovery_review as review, shadow_store, web
from polysia import discovery_trials as trials, shadow_cycle, shadow_match_worker
from polysia.api.models import SearchHistory, StartSearch, ChangeSearch
from polysia.errors import WorkspaceError
from polysia.foundation import connect
from polysia.initialize import initialize_schema
from polysia.discovery_models import ResearchTrial
from polysia.clock import DAY
from tests.qa_database import database_enabled
from tests.research_fixture import Page, PublicObservations

START = 1796000000000 // DAY * DAY
A, B = ("0x" + c * 40 for c in "56")


def stamp(t):
    return datetime.fromtimestamp(t / 1000, UTC)


def hexa(k):
    return f"0x{k:064x}"


def window(base=START, offset=0, size=20, *, days=15, spacing=DAY // 2):
    end = base + days * DAY
    wallets = []
    for j, address in enumerate([A, B]):
        markets = []
        for i in range(size):
            k = 1100 + offset + j * 100 + i
            when = base + DAY + i * spacing + 10000
            win = int(j == 0 and i < size - 1)
            facts = dict(
                proxy_wallet=address,
                condition_id=hexa(k),
                token_id=str(k),
                size="5",
                type="TRADE",
                outcome="Yes",
                outcome_index=0,
                title="Market",
                slug=f"m-{k}",
                event_slug=f"e-{k}",
            )
            trades = []
            for ordinal, (side, price, amount) in enumerate(
                [("BUY", "0.40", -2000000), ("SELL", "0.70" if win else "0.10", 3500000 if win else 500000)]
            ):
                t = when + 60000 * ordinal
                tx = hexa(k * 2 + ordinal)
                order = hexa(k * 4 + ordinal)
                activity = dict(
                    facts,
                    timestamp=t // 1000,
                    transaction_hash=tx,
                    price=price,
                    side=side,
                    usdc_size=str(Decimal(abs(amount - 10000)) / 1000000),
                )
                row = dict(
                    activity=activity,
                    received_ms=t + 100,
                    order=order,
                    receipt=dict(
                        transaction=tx,
                        order=order,
                        ordinal=ordinal,
                        wallet=address,
                        asset=str(k),
                        side=side,
                        role="taker",
                        quantity=5000000,
                        principal=abs(amount),
                        fee=10000,
                        rebate=0,
                        transfers=[amount, -10000],
                    ),
                )
                if side == "BUY":
                    book = dict(bid="0.39", ask="0.40", bid_size="20", ask_size="20", minimum="1", tick="0.01")
                    row.update(
                        before=dict(book, source_ms=t - 100, received_ms=t - 50),
                        execution=dict(book, source_ms=t + 105, received_ms=t + 110),
                        delayed=dict(book, source_ms=t + 1110, received_ms=t + 1120),
                    )
                trades.append(row)
            markets.append(
                dict(
                    condition=hexa(k),
                    outcomes=[str(k), str(90000 + k)],
                    opening=[0, 0],
                    closing=[0, 0],
                    event_id=str(k),
                    tags=["sport"],
                    trades=trades,
                    market=dict(
                        condition=hexa(k),
                        revision="v1",
                        cycle="regular",
                        basis="fixed",
                        status="open",
                        verified=True,
                        start_ms=when - 1000,
                        end_ms=when + 300000,
                        known_ms=when - 2000,
                    ),
                    resolution=dict(
                        source_ms=when + 310000,
                        received_ms=when + 310010,
                        payouts=[str(win), str(1 - win)],
                        status="resolved",
                        disputed=False,
                    ),
                )
            )
        wallets.append(dict(address=address, complete=True, markets=markets))
    return dict(method="predictions-recording.v1", wallets=wallets, start_ms=base, end_ms=end, known_ms=end + 1)


def trades(batch):
    return [t["activity"] for w in batch["wallets"] for m in w["markets"] for t in m["trades"]]


class Inputs(TestCase):
    def test_scheduled_costs_do_not_infer_recovery_from_a_missing_check(self):
        def period(n, passed, expired=()):
            verdicts = {
                w: dict(
                    state="confirmed"
                    if w in passed
                    else "expired"
                    if w in expired
                    else "failed"
                    if w == "B"
                    else "unknown",
                    selected_cycle=1 if w != "D" else 2,
                )
                for w in "ABCD"
            }
            group = list("ABC" if n == 1 else "ABD")
            return dict(
                cycle=n,
                created_ms=START,
                interval_ms=1000,
                planned=3,
                attempts=4 + 6 * (n - 1),
                sealed_ms=START + (n - 1) * 1000 + 100,
                slots={"research": group},
                signals=dict.fromkeys(group, "recurring"),
                qualifications=verdicts,
                audit=[],
            )

        records = [period(1, "A"), period(2, "D", "A"), period(3, "AD")]
        summary = review.schedule(records).methods[0].qualification
        self.assertEqual(
            (summary.counts, summary.first, summary.recovered, summary.lost, summary.retained),
            ([1, 1, 2], 2, 1, 1, 1),
        )
        self.assertEqual((summary.startup_per_first, summary.upkeep_per_observation), ((4, 2), (12, 4)))
        interrupted = review.schedule([records[0], records[2]]).methods[0].qualification
        self.assertEqual((interrupted.lost, interrupted.recovered, interrupted.retained), (0, 0, 0))
        self.assertEqual(review.schedule(records[:1], as_of=START + 3000).missing, 2)
        zero = review.schedule([period(1, "")]).methods[0].qualification
        self.assertIsNone(zero.upkeep_per_observation)
        self.assertIsNone(zero.startup_per_first)

    def test_audit_and_cohort_survive_absence_without_counting_expired_evidence(self):
        names = list("ABCDEFGHIJKL")
        base = dict(
            created_ms=START,
            interval_ms=10,
            slots={"research": names},
            signals=dict.fromkeys(names, "insufficient"),
        )
        grades = {
            a: dict(state="confirmed" if i < 2 else "failed" if i < 7 else "unknown", selected_cycle=1)
            for i, a in enumerate(names)
        }
        first = dict(
            base, cycle=1, sealed_ms=START + 1, attempts=4, qualifications=grades, audit=["X", "Y", "Z"]
        )
        q = review.schedule([first]).methods[0].qualification
        self.assertEqual((q.confirmed, q.possible, q.audit_unknown), (2, 7, 3))
        revised = grades | {
            "X": dict(state="confirmed", selected_cycle=1),
            "Y": dict(state="confirmed", selected_cycle=1, expires_ms=START + 12),
        }
        records = [
            first,
            *(
                dict(
                    base,
                    cycle=i,
                    sealed_ms=START + 10 * (i - 1) + 2,
                    attempts=4 * i,
                    qualifications=revised,
                    audit=[],
                )
                for i in [2, 3]
            ),
        ]
        later = review.schedule(records).methods[0].qualification
        self.assertEqual((later.audit_misses, later.audit_unknown), (1, 1))

    def test_independent_comparison_costs(self):
        reads = [(arm, [dict(source="fact", at=t, units=3, duration=3)]) for arm, t in (("x", 2), ("y", 9))]
        for order in (reads, reads[::-1]):
            pairs = discovery_cost.compare_requests(dict(order), 10, 3)
            self.assertEqual(
                pairs, {"x": dict(units=3, ready=5, timely=True), "y": dict(units=3, ready=12, timely=False)}
            )
            frame = dict(
                created_ms=START,
                interval_ms=10,
                sealed_ms=START + 9,
                cycle=1,
                attempts=3,
                costs=pairs,
                slots={n: [A, A] for n in pairs},
                signals={A: "recurring"},
                qualifications={A: dict(state="confirmed", selected_cycle=1)},
            )
            schedule = review.schedule([frame])
            self.assertEqual(schedule.attempts, 3)
            self.assertEqual(
                {
                    m.method: (m.qualification.comparable_units, m.qualification.comparable_observations)
                    for m in schedule.methods
                },
                {"x": (3, 1), "y": (3, 0)},
            )
        self.assertFalse(
            discovery_cost.compare_requests({"x": [dict(source="fact", at=2, units=0, duration=0)]}, 10, 3)[
                "x"
            ]["timely"]
        )

    def test_delivery_charges_use_each_request_and_the_published_result(self):
        for dispatch, order in ((2, ("research", "board")), (9, ("board", "research"))):
            sources = {k: dict(available_ms=0, requested_ms=dict.fromkeys(order, 0))
                       for k in discovery_cost.CORE}
            sources[A] = dict(available_ms=1, requested_ms=dict(research=2, board=9))
            timing = discovery_cost.Timing(cycle=1, sources=sources)
            work = discovery_cost.Work()
            arms = dict.fromkeys(order, [A])

            def read(units):
                nonlocal now
                work.charged += units
                if units == 3:
                    now += 3

            def compare(cycle=1):
                return discovery_cost.costs(work, arms, [], 10, 6, cycle=cycle, duration_ms=60_000)

            now = 0
            with patch.object(discovery_cost, "monotonic_ns", side_effect=lambda: now * 1000000):
                for key in discovery_cost.CORE:
                    work.read(key, read, 1)
                now = dispatch
                work.read(A, read, 3)
                work.processing()
                self.assertEqual(compare(), {})
                work.timing = timing
                self.assertEqual(compare(2), {})
                self.assertEqual(compare(), {
                    "research": dict(units=6, ready=5, timely=True),
                    "board": dict(units=6, ready=12, timely=False),
                })
                self.assertEqual(work.charged, 6)
                timing.sources[A].available_ms = 60_000
                self.assertIn("research", compare())
                timing.sources[A].available_ms += 1
                self.assertEqual(compare(), {})
                timing.sources[A].available_ms = 8
                self.assertFalse(compare()["research"]["timely"])
                timing.sources[A].available_ms = 1
                now += 6
                self.assertFalse(any(item["timely"] for item in compare().values()))
                timing.sources["week"].requested_ms.pop("research")
                self.assertNotIn("research", compare())

    def test_only_elapsed_review_deadlines_count_as_missing(self):
        interval = 14 * DAY
        deadline = START + jobs.LEASE_MS
        first = dict(created_ms=START, interval_ms=interval, sealed_ms=START + 5, review_ms=deadline,
                     planned=4, cycle=1, attempts=3, slots={"board": [A]}, signals={A: "recurring"})
        for offset, missing in ((-1, 0), (0, 0), (1, 1), (DAY, 1), (interval + 1, 2), (6 * interval, 3)):
            report = review.schedule([first], as_of=deadline + interval + offset)
            self.assertEqual((report.completed, report.missing), (1, missing))
            self.assertEqual(report.methods[0].qualification.counts, [0] * (1 + missing))
        self.assertEqual(review.schedule([first]).reviews, 1)

    def test_partial_cache_hits_never_supply_an_independent_bundle_price(self):
        keys = (*discovery_cost.CORE, A)
        timing = discovery_cost.Timing(cycle=1, sources={
            key: dict(available_ms=0, requested_ms={"research": 0, "board": 0}) for key in keys
        })
        for standing, history in ((1, 1), (0, 1), (1, 0), (0, 0)):
            work = discovery_cost.Work(timing=timing)

            def read(units):
                work.charged += units
                return {"stale": True}

            for key in discovery_cost.CORE:
                work.read(key, read, 1)
            with (
                patch.object(discovery_capture.sample, "cohort", return_value={"findings": [A]}),
                patch.object(discovery_capture, "connect"),
                patch.object(discovery_capture, "available", return_value=({}, None, {}, {})),
                patch.object(data, "pnl_standing", side_effect=lambda *_: read(standing)),
                patch.object(discovery_capture.discovery_detail, "public_detail", side_effect=lambda *_: read(history)),
            ):
                discovery_capture.capture([], {"observed_at": stamp(START).isoformat()}, None, 2, 0, work=work)
            work.processing()
            costs = discovery_cost.costs(work, {"board": [], "research": [A]}, [], 45_000, 6, cycle=1, duration_ms=60_000)
            self.assertEqual(work.charged, 3 + standing + history)
            self.assertEqual(costs["board"]["units"], 3)
            self.assertEqual(costs["research"]["units"], 5 if standing and history else None)
            self.assertEqual(costs["research"]["timely"], bool(standing and history))

    def test_comparison_requires_own_pick_selection_and_later_evidence(self):
        def period(n, *, picked, state, selected, late=()):
            at = START + (n - 1) * 100
            methods = ("board", "research")
            return dict(
                created_ms=START, interval_ms=100, sealed_ms=at + 5, review_ms=at + 10,
                cycle=n, attempts=n * 3, signals={A: "recurring"},
                slots=dict.fromkeys(methods, [A] if picked else []),
                qualifications={A: dict(state=state, selected_cycle=selected)},
                costs=discovery_cost.compare_requests({
                    name: [dict(source="fact", at=209 if name in late else 2, units=3, duration=3)]
                    for name in methods
                }, 10, 3),
            )

        def run(*records):
            report = review.schedule(list(records))
            self.assertEqual(report.attempts, 3 * len(records))
            return {m.method: m.qualification for m in report.methods}

        select = period(1, picked=True, state="waiting", selected=1, late={"board"})
        confirm = period(2, picked=False, state="confirmed", selected=1)
        checks = run(select, confirm)
        self.assertEqual([q.confirmed for q in checks.values()], [1, 1])
        self.assertEqual([q.comparable_units for q in checks.values()], [6, 6])
        self.assertEqual([q.comparable_observations for q in checks.values()], [0, 1])
        # A late original pick cannot borrow the later on-time selection.
        original = period(1, picked=True, state="unknown", selected=0, late={"research"})
        second = period(2, picked=False, state="waiting", selected=2)
        third = period(3, picked=False, state="confirmed", selected=2)
        self.assertEqual(run(original, second, third)["research"].comparable_observations, 0)
        # A late selection cannot borrow a timely earlier pick either.
        second = period(2, picked=True, state="waiting", selected=2, late={"board"})
        values = run(original, second, third)
        self.assertEqual([q.comparable_observations for q in values.values()], [0, 1])
        third["costs"].pop("research")
        self.assertIsNone(run(original, second, third)["research"].comparable_observations)

    def test_transaction_log_is_unique_across_wallets_but_distinct_ordinals_survive(self):
        packet = window(size=16)
        first, second = [w["markets"][0]["trades"][1] for w in packet["wallets"]]
        second["receipt"]["transaction"] = second["activity"]["transaction_hash"] = first["receipt"]["transaction"]
        for wallets in (packet["wallets"], packet["wallets"][::-1]):
            facts, tapes = self.normal(dict(packet, wallets=wallets))
            self.assertIsNone(facts["wallet_inventory"]["result"]["net"])
            self.assertIsNone(facts["leader_after_best"])
            self.assertEqual(facts["wallet_inventory"]["result"]["classified"], 16)
            self.assertEqual(len(trials.peers.decisions(tapes["follower"])), 16)
        second["receipt"]["ordinal"] += 1
        self.assertEqual(self.normal(packet)[0]["wallet_inventory"]["result"]["net"], "20680000")
        self.assertEqual(self.normal(dict(packet, wallets=packet["wallets"][::-1]))[0]["wallet_inventory"]["result"]["net"], "-24320000")

    def normal(self, batch):
        return raw.recording(raw.Batch.model_validate(batch), batch["wallets"][0]["address"], dict(rows=[]))

    def test_partial_fills_share_one_order_and_unrelated_panels_survive(self):
        batch = window(size=2)
        legs = batch["wallets"][0]["markets"][0]["trades"]
        buy = legs[0]
        buy["activity"].update(size="2.5", usdc_size="1.005")
        buy["receipt"].update(quantity=2500000, principal=1000000, fee=5000, transfers=[-1000000, -5000])
        follow = deepcopy(buy)
        follow["activity"]["transaction_hash"] = follow["receipt"]["transaction"] = hexa(8080)
        follow["receipt"]["ordinal"] = 2
        legs.insert(1, follow)
        self.assertEqual(self.normal(batch)[0]["wallet_inventory"]["result"]["net"], "-40000")
        other = batch["wallets"][1]["markets"][0]["trades"][0]
        other["receipt"]["order"] = other["order"] = buy["order"]
        parsed = raw.Batch.model_validate(batch)
        for address in (A, B):
            facts, _ = raw.recording(parsed, address, dict(rows=[]))
            self.assertIsNone(facts["wallet_inventory"]["result"]["net"])
        c = "0x" + "9" * 40
        page = dict(automatic={a: dict(panel="manual") for a in (B, c)} | {A: {}},
                    panels={"manual": {"members": [B, c]}}, peer_inputs={B: {}, c: {}})
        invalid = raw.Batch.model_validate(dict(batch, wallets=[dict(address=A)]))
        trial = ResearchTrial(max_runs=6, policy="hold_to_resolution",
                              entry_usd="5.00", budget_usd="50.00")
        previous = None
        for _ in range(2):
            current = dict(deepcopy(page), rows=[], recording=dict(wallets={}))
            trials.process(trial, [A], current, previous, invalid, reserve=self.fail)
            self.assertEqual(current["recording"]["wallets"][A]["status"], "invalid")
            self.assertEqual(current["panels"], page["panels"])
            self.assertEqual(current["automatic"][B]["panel"], "manual")
            previous = current

    def test_complete_recording_reuse_requires_all_original_derivatives(self):
        from polysia.errors import MatchDeadline

        batch = raw.Batch.model_validate(window(size=2))
        trial = ResearchTrial(max_runs=6, policy="hold_to_resolution", entry_usd="5.00", budget_usd="50.00")
        def attempt(previous=None, search="scope"):
            page = dict(automatic={A: {}, B: {"panel": None}}, rows=[], recording=dict(wallets={}))
            with patch.object(trials.peers, "inputs", return_value={}):
                trials.process(trial, [A, B], page, previous, batch, reserve=self.fail, search=search)
            return page

        def result():
            return dict(wallet_inventory={"source": "sealed"}, copy_result={"run": "one"}), {"interrupted": False}, "tested"

        with patch.object(trials, "execute", side_effect=[result(), result()]) as execute:
            original = attempt()
            self.assertEqual(attempt(original), original)
            self.assertEqual(execute.call_count, 2)
        for part in ("wallets", "inventory", "peers", "scope"):
            altered = deepcopy(original)
            if part == "wallets":
                del altered["recording"]["wallets"][B]
            if part == "inventory":
                altered["automatic"][A]["wallet_inventory"]["source"] = "other"
            if part == "peers":
                del altered["peer_inputs"]
            with patch.object(trials, "execute", side_effect=[result(), MatchDeadline()]) as execute:
                out = attempt(altered, "another" if part == "scope" else "scope")
                self.assertEqual(execute.call_count, 2)
                self.assertEqual(out["recording"]["status"], "incomplete")
                self.assertEqual(out["recording"]["wallets"][B]["status"], "deadline")
                self.assertEqual(out["automatic"][A], original["automatic"][A])
                self.assertNotIn("copy_result", out["automatic"][B])

    def test_interrupted_leg_cannot_supply_a_reusable_recording(self):
        for index in (0, 1, 2):
            legs = [dict(interrupted=j == index) for j in range(3)]
            runs = dict.fromkeys(("follower", "mirror", "delayed"), (None, None))
            tapes = dict.fromkeys(runs, [])
            with (patch.object(raw, "recording", return_value=({}, tapes)),
                  patch.object(trials, "leg", side_effect=legs),
                  patch.object(copies, "compare") as compare):
                compare.return_value.reference_status = "paired"
                compare.return_value.interrupted = True
                _, follower, status = trials.execute(lambda *_: runs, A, SimpleNamespace(start_ms=START), {})
                self.assertIsNone(follower)
                self.assertEqual(status, "interrupted")

    def test_receipt_identity_and_clocks(self):
        batch = window(size=4)
        one = batch["wallets"][0]["markets"][0]["trades"][0]
        facts, tapes = self.normal(batch)
        self.assertEqual(
            (facts["wallet_inventory"]["result"]["net"], facts["leader_after_best"]), ("2920000", "1440000")
        )
        self.assertEqual(set(tapes), {"mirror", "follower", "delayed"})
        for key, value in dict(
            side="SELL",
            order=hexa(8),
            quantity=5000001,
            transfers=[-2010001],
            wallet=B,
            asset="55",
            principal=1999999,
            fee=20000,
        ).items():
            with self.subTest(key=key), patch.dict(one["receipt"], {key: value}):
                altered, copies = self.normal(batch)
                self.assertIsNone(altered["wallet_inventory"]["result"]["net"])
                self.assertIn("follower", copies)
        with patch.dict(one["activity"], usdc_size="2"):
            inventory = self.normal(batch)[0]["wallet_inventory"]["result"]
            self.assertIsNone(inventory["net"])
            self.assertEqual(inventory["classified"], 4)
        wrong = dict(
            condition=hexa(1100),
            asset="1100",
            shares="5",
            price="0.41",
            event="e-1100",
            at=stamp(one["activity"]["timestamp"] * 1000).isoformat(),
            side="BUY",
            address=A,
            transaction=one["activity"]["transaction_hash"],
            outcome_index=0,
        )
        with self.assertRaises(ValueError):
            raw.recording(
                raw.Batch.model_validate(batch),
                A,
                dict(rows=[wrong]),
            )
        when = one["activity"]["timestamp"] * 1000
        with patch.dict(one["before"], received_ms=when + 1):
            self.assertNotIn("prior_book", self.normal(batch)[1]["follower"][0])
        for bid in ("0.39", "0.41"):
            with patch.dict(one, before=None, received_ms=when), patch.dict(
                one["execution"], received_ms=when, source_ms=when - 5, bid=bid
            ):
                cash, tape = self.normal(batch)
                self.assertEqual(len(trials.peers.decisions(tape["follower"])), 3)
                self.assertEqual(tape["follower"][0]["book"]["bid"], bid)
                self.assertEqual(cash["wallet_inventory"]["result"]["net"], "2920000")
        sale = batch["wallets"][0]["markets"][0]["trades"][1]
        with patch.dict(sale, order=one["order"]), patch.dict(sale["receipt"], order=one["order"]):
            self.assertIsNone(self.normal(batch)[0]["wallet_inventory"]["result"]["net"])
        for changes in (dict(bid="0.41"), dict(ask="0.401")):
            with patch.dict(one["before"], **changes):
                kept, tape = self.normal(batch)
                self.assertEqual(kept["wallet_inventory"], facts["wallet_inventory"] | {
                    "source": kept["wallet_inventory"]["source"]})
                self.assertEqual(len(trials.peers.decisions(tape["follower"])), 3)
        self.assertEqual(len(trials.peers.decisions(self.normal(batch)[1]["follower"])), 4)
        with patch.dict(one["delayed"], received_ms=when + 1109):
            self.assertNotIn("delayed", self.normal(batch)[1])
        with patch.dict(batch["wallets"][0], complete=False):
            self.assertEqual(self.normal(batch)[1], {})
        for trade in batch["wallets"][0]["markets"][0]["trades"]:
            del trade["receipt"]
        missing, arms = self.normal(batch)
        inventory = missing["wallet_inventory"]["result"]
        self.assertEqual((inventory["total"], inventory["classified"], inventory["net"]), (4, 3, None))
        self.assertIn("follower", arms)

    def test_disputed_replay_inputs_leave_closed_cash_intact(self):
        packet = window(size=16)
        market = packet["wallets"][0]["markets"][0]
        resolution = market["resolution"]
        when = stamp(resolution["source_ms"]).isoformat()
        for changes in (dict(withheld=[hexa(1100)]),
                        dict(outcomes={hexa(1100): dict(resolved=when, payouts=["0", "1"])})):
            batch = raw.Batch.model_validate(packet)
            for address, replay in ((A, False), (B, True)):
                expected, _ = raw.recording(batch, address, dict(rows=[]))
                facts, tapes = raw.recording(batch, address, dict(rows=[], settlements=changes))
                self.assertEqual(facts["wallet_inventory"], expected["wallet_inventory"])
                self.assertEqual(bool(tapes), replay)
        for record, changes in ((resolution, dict(payouts=["1", "1"])),
                                (resolution, dict(received_ms=packet["end_ms"] + 1)),
                                (market["trades"][0]["activity"], dict(event_slug="e-1101")),
                                (market["market"], dict(condition=hexa(9999)))):
            with patch.dict(record, changes):
                facts, tapes = self.normal(packet)
                self.assertEqual(facts["wallet_inventory"]["result"]["net"], "20680000")
                self.assertFalse(tapes)
        self.assertIn("follower", self.normal(packet)[1])

    def test_tape_limit_preserves_verified_cash(self):
        self.assertEqual(len(self.normal(window(size=21))[1]["follower"]), 64)
        packet = window(size=22)
        for market in packet["wallets"][0]["markets"][-2:]:
            market["trades"].pop()
        self.assertFalse(self.normal(packet)[1])
        facts, arms = self.normal(window(size=22))
        self.assertFalse(arms)
        self.assertIsNotNone(facts["wallet_inventory"]["result"]["net"])
        packet = window(size=1)
        book = packet["wallets"][0]["markets"][0]["trades"][0]["execution"]
        book["hash"] = ""
        size = len(json.dumps(self.normal(packet)[1]["follower"], separators=(",", ":")).encode())
        book["hash"] = "x" * (262144 - size)
        self.assertIn("follower", self.normal(packet)[1])
        book["hash"] += "x"
        self.assertFalse(self.normal(packet)[1])


@skipUnless(database_enabled("POLYSIA_TEST_DATABASE"), "requires disposable PostgreSQL")
class AutomaticResearch(TestCase):
    @classmethod
    def setUpClass(cls):
        initialize_schema()

    def setUp(self):
        self.search = str(uuid4())
        self.now = START + 15 * DAY + 10000
        self.batch = window(size=16)
        self.calls = []
        self.listed = False
        self.absent = False
        self.dispute = None
        with jobs.locked() as (_, state):
            self.lifetime = state["lifetime"]
        self.addCleanup(self.remove_grant, self.search)

    def remove_grant(self, search):
        with jobs.locked() as (cur, _):
            for table in ("shadow_journal", "shadow_intents", "shadow_observations"):
                cur.execute(
                    f"DELETE FROM {table} WHERE run_id IN (SELECT id FROM shadow_runs WHERE config#>>'{{research,search}}'=%s)",
                    (search,),
                )
            cur.execute("DELETE FROM shadow_runs WHERE config#>>'{research,search}'=%s", (search,))
            cur.execute("DELETE FROM discovery_requests WHERE search_id=%s", (search,))
            cur.execute("DELETE FROM discovery_searches WHERE id=%s", (search,))
            jobs.prune(cur)

    def grant(self):
        return dict(
            reference=self.search,
            lifetime=self.lifetime,
            action="start",
            units=18,
            cycles=3,
            minutes=48 * 1440,
            enrich=True,
            settlements=True,
            trial=dict(max_runs=12, policy="hold_to_resolution", entry_usd="4.04", budget_usd="100.00"),
        )

    def provider(self):
        def debit(key):
            with connect() as db:
                self.assertTrue(jobs.read_limits.research_debit.get()(db, self.lifetime, self.now, 1))
            self.calls.append(key)

        class Public(PublicObservations):
            def list_trader_leaderboard(inner, **kw):
                debit(kw["window"])
                result = super().list_trader_leaderboard(**kw)
                if self.listed:
                    result.items[0].wallet = A
                return result

            def list_trades(inner, *, taker_only, page_size):
                debit("sample")
                return Page([] if self.absent else [Trade.model_validate(row) for row in trades(self.batch)])

            async def get_resolutions(inner, *, condition_ids):
                debit("settlement")
                return [
                    SimpleNamespace(
                        condition_id=m["condition"],
                        status="resolved",
                        was_disputed=m["condition"] == self.dispute,
                        payouts=tuple(map(Decimal, m["resolution"]["payouts"])),
                        resolved_at=stamp(m["resolution"]["source_ms"]),
                        last_updated_at=stamp(m["resolution"]["received_ms"]),
                    )
                    for w in self.batch["wallets"]
                    for m in w["markets"]
                    if m["condition"] in condition_ids
                ]

            async def get_trader_leaderboard_standing(inner, *, user, category, window):
                debit("standing")
                return SimpleNamespace(
                    wallet=user,
                    user_name="Buyer",
                    pnl_rank=500,
                    pnl=Decimal("20.68"),
                    volume=Decimal("160"),
                )

            async def get_user_pnl(inner, *, user, interval, fidelity):
                debit("history")
                return SimpleNamespace(
                    wallet=user,
                    interval=interval,
                    fidelity=fidelity,
                    source_fidelity="1d",
                    points=[
                        SimpleNamespace(timestamp=stamp(self.now - i * DAY), realized_pnl=Decimal(v))
                        for i, v in ((14, "0"), (8, "15"), (1, "20.68"))
                    ],
                )

        return Public

    def test_invalid_trial_does_not_hide_another_grant(self):
        healthy = str(uuid4())
        with patch.object(jobs, "NOW", f"{self.now}::bigint"):
            jobs.submit(StartSearch.model_validate(self.grant()))
            other = dict(self.grant(), reference=healthy)
            del other["trial"]
            jobs.submit(StartSearch.model_validate(other))
            self.addCleanup(self.remove_grant, healthy)
            for change in (
                dict(max_runs=25),
                dict(entry_usd="bad"),
                dict(extra=True),
                dict(budget_usd=100),
                dict(entry_usd="01.00"),
            ):
                with self.subTest(change=change), connect() as db:
                    db.execute(
                        "UPDATE discovery_searches SET scope=jsonb_set(scope,'{trial}',%s) WHERE id=%s",
                        (Jsonb(self.grant()["trial"] | change), self.search),
                    )
                rows = {g.search: g for g in SearchHistory.model_validate(jobs.inspect(healthy)).history}
                self.assertIsNone(rows[self.search].actions)
                self.assertIsNone(rows[self.search].trial)
                self.assertIn("stop", rows[healthy].actions)
                with self.assertRaises(WorkspaceError):
                    jobs.inspect(self.search)

    def test_interrupted_match_keeps_pending_and_charges_once(self):
        from tests.test_discovery_history import page

        packet = window(size=2)
        batch = raw.Batch.model_validate(packet)

        def tapes(n):
            return raw.recording(batch, batch.wallets[n]["address"], dict(rows=[]))[1]

        source = tapes(0)
        native = shadow_match_worker.match

        def expire(*args, **kwargs):
            # A second transaction can still serve protected reads and change permission.
            with connect() as db:
                db.execute("SELECT singleton FROM read_policy WHERE singleton FOR UPDATE NOWAIT")
                db.execute("SELECT id FROM discovery_searches WHERE id=%s FOR UPDATE NOWAIT", (self.search,))
            self.now += jobs.LEASE_MS + 1
            jobs.NOW = f"{self.now}::bigint"
            return native(*args, **kwargs)

        with patch.object(jobs, "NOW", f"{self.now}::bigint"):
            request = StartSearch.model_validate(
                dict(self.grant(), trial=dict(self.grant()["trial"], max_runs=6))
            )
            search, _ = jobs.submit(request)
            generation, _ = jobs.claim(search)

            def allocate(epoch):
                return jobs.reserve_trial(search, epoch, request.trial, A, START, source)

            original = allocate(generation)
            key, permit = original["follower"]
            self.assertEqual(shadow_cycle.observe(key, source["follower"][0], permit=permit), "recorded")
            with (
                patch.object(shadow_match_worker, "match", side_effect=expire),
                self.assertRaises(WorkspaceError),
            ):
                shadow_cycle.recover(key, permit=permit)
            with connect() as db:
                state = shadow_store.read(db, key)[1]
                self.assertTrue(state["pending"])
                self.assertGreater(Decimal(state["reserved"]), 0)
                self.assertEqual(
                    db.execute(
                        "SELECT count(*) FROM shadow_intents WHERE run_id=%s AND result IS NOT NULL", (key,)
                    ).fetchone()[0],
                    0,
                )
            epoch, _ = jobs.claim(search)
            with self.assertRaises(WorkspaceError):
                shadow_cycle.recover(key, permit=permit)
            resumed = allocate(epoch)
            self.assertEqual(key, resumed["follower"][0])
            result = trials.leg(*resumed["follower"], source["follower"])
            self.assertFalse(result["interrupted"])

            def publish(epoch):
                for i in range(3):
                    with connect() as db:
                        self.assertTrue(jobs.debit(search, epoch, db, self.lifetime, self.now, 1))
                    current = page(i, self.now)
                    if i == 2:
                        trials.capture(search, request.trial, [], current, None, self.now, reserve=self.fail,
                                       permit=jobs.TrialPermit(dict(search=str(search)), epoch, request.trial))
                        self.assertEqual(current["recording"]["status"], "missing")
                    jobs.checkpoint(search, epoch, i, current)
                status = jobs.inspect(self.search)
                return review.Publication(
                    reference=self.search,
                    cycle=status["record"]["cycle"],
                    revision=status["sample"]["revision"],
                ), status["record"]["next_due_ms"]

            def usage(point):
                return jobs.review(review.Review(source=point))[0].schedule.run_count

            with patch.dict(os.environ, POLYSIA_DISCOVERY_RECORDING=""):
                first, self.now = publish(epoch)
                self.assertEqual(usage(first), 3)
                jobs.NOW = f"{self.now}::bigint"
                epoch, _ = jobs.claim(search)
                second = jobs.reserve_trial(search, epoch, request.trial, B, START, tapes(1))
                self.assertEqual(usage(first), 6)
                self.now += jobs.LEASE_MS + 1
                jobs.NOW = f"{self.now}::bigint"
                epoch, _ = jobs.claim(search)
                last, _ = publish(epoch)
                self.assertEqual((usage(first), usage(last)), (3, 6))
                grant = next(g for g in jobs.inspect(self.search)["history"] if g["search"] == self.search)
                self.assertEqual(grant["runs"], 6)
                jobs.submit(
                    ChangeSearch(
                        action="stop",
                        reference=str(uuid4()),
                        lifetime=self.lifetime,
                        search=self.search,
                        generation=grant["generation"],
                    )
                )
                with self.assertRaises(WorkspaceError):
                    shadow_cycle.recover(second["mirror"][0], permit=second["mirror"][1])

    def test_only_the_affected_attribution_window_loses_its_rate(self):
        batch = raw.Batch.model_validate(window(size=21))
        _, tapes = raw.recording(batch, A, dict(rows=[]))
        with patch.object(jobs, "NOW", f"{self.now}::bigint"):
            request = StartSearch.model_validate(self.grant())
            search, _ = jobs.submit(request)
            generation, _ = jobs.claim(search)
            arms = jobs.reserve_trial(search, generation, request.trial, A, START, tapes)
            follower = trials.leg(*arms["follower"], tapes["follower"])
            mirror = trials.leg(*arms["mirror"], tapes["mirror"])
        good = copies.compare(follower, mirror)
        self.assertEqual((good.full.gap.paired, good.recent.gap.paired), (21, 20))
        self.assertIsNotNone(good.recent.gap.rate)
        self.assertIn(None, good.daily)
        # Alter a copy of the derived attribution. The original, reconciled journal stays intact.
        partial = deepcopy(mirror)
        oldest = partial["orders"].pop(0)
        account = partial["account"]
        account["entries"] = [e for e in account["entries"] if e["decision"] != oldest["decision"]]
        changed = copies.compare(follower, partial)
        self.assertIsNone(changed.full.gap.rate)
        self.assertEqual(changed.recent, good.recent)
        self.assertEqual(changed.full.outcomes, good.full.outcomes)
        with patch.dict(account, recent_opening=False):
            self.assertIsNone(copies.compare(follower, partial).recent.gap.rate)
        account["entries"].pop()
        self.assertIsNone(copies.compare(follower, partial).recent.gap.rate)

    def clock(self):
        owner = self

        class Clock(datetime):
            @classmethod
            def now(cls, tz=None):
                return stamp(owner.now).astimezone(tz)

        return patch.object(data, "datetime", Clock)

    def test_optional_failure_preserves_the_public_checkpoint_and_spent_legs(self):
        from polysia.errors import MatchCapacity, MatchConflict, MatchInterrupted, EngineUnavailable
        self.batch = window(size=2)
        for error, reason in ((MatchCapacity, "capacity"), (MatchConflict, "reconcile"),
                              (MatchInterrupted, "interrupted"), (EngineUnavailable, "engine")):
            with self.subTest(reason=reason):
                self.remove_grant(self.search)
                self.search = str(uuid4())
                self.calls.clear()
                self.addCleanup(self.remove_grant, self.search)
                with (TemporaryDirectory() as folder, data.sdk_factory.set(self.provider()), self.clock(),
                      patch.object(jobs, "NOW", f"{self.now}::bigint"),
                      patch.dict(os.environ, POLYSIA_DISCOVERY_RECORDING=str(Path(folder) / "input.json")),
                      patch.object(shadow_match_worker, "match", side_effect=error("fixture")) as match):
                    Path(folder, "input.json").write_text(json.dumps(self.batch), encoding="utf-8")
                    search, _ = jobs.submit(StartSearch.model_validate(self.grant()))
                    jobs.execute(search)
                    jobs.execute(search)
                    self.assertGreater(match.call_count, 0)
                    self.assertEqual(len(self.calls), 6)
                    status = SearchHistory.model_validate(jobs.inspect(self.search))
                    self.assertEqual(status.record.recording.status, "incomplete")
                    self.assertEqual(status.record.recording.tested, 0)
                    with jobs.locked() as (cur, _):
                        row = jobs.load(cur, search)
                        self.assertEqual((row["cycles"], row["attempts"], row["checkpoint"]), (1, 6, []))
                        publication = jobs.pages(cur, row["published"])[2]
                        self.assertTrue(publication["rows"])
                        self.assertEqual({x["status"] for x in publication["recording"]["wallets"].values()},
                                         {reason})
                        self.assertGreater(jobs.run_count(cur, search), 0)
                        usage = jobs.resources(cur, search)["usage"]
                        self.assertEqual((usage["bytes"], usage["pending"]), (len(json.dumps(self.batch)), 0))

    def test_failed_or_unacknowledged_charge_uses_one_read_and_one_publication(self):
        import psycopg
        self.batch = window(size=2)
        execute = psycopg.Connection.execute
        for committed in (False, True):
            self.remove_grant(self.search)
            self.search = str(uuid4())
            self.addCleanup(self.remove_grant, self.search)
            self.calls.clear()
            writes = 0

            def interrupt(db, query, *args, **kwargs):
                nonlocal writes
                result = execute(db, query, *args, **kwargs)
                if "UPDATE discovery_requests SET request=request ||" in str(query):
                    writes += 1
                    if writes == (2 if committed else 1):
                        if committed:
                            db.commit()
                        raise psycopg.OperationalError("uncertain charge")
                return result

            with (TemporaryDirectory() as folder, data.sdk_factory.set(self.provider()), self.clock(),
                  patch.object(jobs, "NOW", f"{self.now}::bigint"),
                  patch.dict(os.environ, POLYSIA_DISCOVERY_RECORDING=str(Path(folder) / "input.json")),
                  patch.object(raw, "read_batch", wraps=raw.read_batch) as read,
                  patch.object(psycopg.Connection, "execute", interrupt)):
                Path(folder, "input.json").write_text(json.dumps(self.batch), encoding="utf-8")
                search, _ = jobs.submit(StartSearch.model_validate(self.grant()))
                jobs.execute(search)
                jobs.execute(search)
                read.assert_called_once()
                self.assertEqual((len(self.calls), writes), (6, 2 if committed else 3))
                with jobs.locked() as (cur, _):
                    self.assertEqual(jobs.load(cur, search)["cycles"], 1)
                    usage = jobs.resources(cur, search)["usage"]
                    self.assertEqual((usage["bytes"], usage["pending"]), (len(json.dumps(self.batch)), 0))
                    self.assertGreater(usage["compute_ms"], 0)

    def test_failed_recording_write_cannot_consume_input_or_erase_publication(self):
        import psycopg
        self.batch = window(size=2)
        execute = psycopg.Connection.execute

        def failed(db, query, *args, **kwargs):
            if "UPDATE discovery_requests SET request=request ||" in str(query):
                return execute(db, "SELECT 'invalid debit'::integer")
            return execute(db, query, *args, **kwargs)

        with (TemporaryDirectory() as folder, data.sdk_factory.set(self.provider()), self.clock(),
              patch.object(jobs, "NOW", f"{self.now}::bigint"),
              patch.dict(os.environ, POLYSIA_DISCOVERY_RECORDING=str(Path(folder) / "input.json")),
              patch.object(psycopg.Connection, "execute", failed)):
            Path(folder, "input.json").write_text(json.dumps(self.batch), encoding="utf-8")
            search, _ = jobs.submit(StartSearch.model_validate(self.grant()))
            jobs.execute(search)
            jobs.execute(search)
            self.assertEqual(len(self.calls), 6)
            with jobs.locked() as (cur, _):
                row = jobs.load(cur, search)
                self.assertEqual((row["cycles"], row["attempts"]), (1, 6))
                self.assertEqual(jobs.pages(cur, row["published"])[2]["recording"]["status"], "incomplete")
                self.assertEqual(jobs.resources(cur, search), {"runs": 0, "usage": {}})

    def test_interrupted_debit_blocks_physical_reread_and_duplicate_charge(self):
        import psycopg
        self.batch = window(size=2)
        execute = psycopg.Connection.execute
        writes = 0

        def failed(db, query, *args, **kwargs):
            nonlocal writes
            if "UPDATE discovery_requests SET request=request ||" in str(query):
                writes += 1
                if writes > 1:
                    raise psycopg.OperationalError("lost settlement")
            return execute(db, query, *args, **kwargs)

        with (TemporaryDirectory() as folder, data.sdk_factory.set(self.provider()), self.clock(),
              patch.object(jobs, "NOW", f"{self.now}::bigint"),
              patch.dict(os.environ, POLYSIA_DISCOVERY_RECORDING=str(Path(folder) / "input.json"))):
            Path(folder, "input.json").write_text(json.dumps(self.batch), encoding="utf-8")
            search, _ = jobs.submit(StartSearch.model_validate(self.grant()))
            with patch.object(psycopg.Connection, "execute", failed):
                jobs.execute(search)
            self.assertEqual((len(self.calls), writes), (6, 3))
            with jobs.locked() as (cur, _):
                row = jobs.load(cur, search)
                usage = jobs.resources(cur, search)["usage"]
                self.assertEqual((usage["bytes"], usage["pending"]), (len(json.dumps(self.batch)), 1))
                self.assertEqual(row["cycles"], 1)
                self.assertEqual(jobs.pages(cur, row["published"])[2]["recording"]["status"], "incomplete")
            trial = StartSearch.model_validate(self.grant()).trial
            permit = jobs.TrialPermit(dict(search=str(search)), row["generation"], trial)
            with (patch.object(raw, "decode", side_effect=AssertionError("second read")),
                  self.assertRaises(WorkspaceError)):
                trials.capture(search, trial, [], {}, None, self.now, reserve=self.fail, permit=permit)
            self.now = row["due_ms"]
            jobs.NOW = f"{self.now}::bigint"
            epoch, _ = jobs.claim(search)
            permit = jobs.TrialPermit(dict(search=str(search)), epoch, trial)
            page = {}
            trials.capture(search, trial, [], page, None, self.now, reserve=self.fail, permit=permit)
            self.assertEqual(page["recording"]["status"], "outside")
            with jobs.locked() as (cur, _):
                after = jobs.resources(cur, search)["usage"]
                self.assertEqual((after["bytes"], after["pending"]), (2 * usage["bytes"], 1))
                self.assertGreater(after["compute_ms"], 0)

    def test_cancel_before_file_consumption_refuses_the_debit(self):
        with (TemporaryDirectory() as folder, patch.object(jobs, "NOW", f"{self.now}::bigint"),
              patch.dict(os.environ, POLYSIA_DISCOVERY_RECORDING=str(Path(folder) / "input.json"))):
            Path(folder, "input.json").write_text(json.dumps(self.batch), encoding="utf-8")
            request = StartSearch.model_validate(self.grant())
            search, _ = jobs.submit(request)
            epoch, _ = jobs.claim(search)
            permit = jobs.TrialPermit(dict(search=str(search)), epoch, request.trial)
            jobs.submit(ChangeSearch(action="stop", reference=str(uuid4()), lifetime=self.lifetime,
                                     search=self.search, generation=epoch))
            with patch.object(raw, "decode") as decode, self.assertRaises(WorkspaceError):
                trials.capture(search, request.trial, [], {}, None, self.now, reserve=self.fail, permit=permit)
            decode.assert_not_called()
            with jobs.locked() as (cur, _):
                self.assertEqual(jobs.resources(cur, search), {"runs": 0, "usage": {}})

    def test_disputed_debit_lost_ack_and_next_authorized_cycle(self):
        import psycopg
        from polysia.errors import MatchConflict
        self.batch = window(size=2)
        execute = psycopg.Connection.execute
        writes = 0

        def lost(db, query, *args, **kwargs):
            nonlocal writes
            result = execute(db, query, *args, **kwargs)
            if "UPDATE discovery_requests SET request=request ||" in str(query):
                writes += 1
                if writes == 2:
                    db.commit()
                    raise psycopg.OperationalError("lost dispute acknowledgment")
            return result

        with (TemporaryDirectory() as folder, data.sdk_factory.set(self.provider()), self.clock(),
              patch.object(jobs, "NOW", f"{self.now}::bigint"),
              patch.dict(os.environ, POLYSIA_DISCOVERY_RECORDING=str(Path(folder) / "input.json"))):
            Path(folder, "input.json").write_text(json.dumps(self.batch), encoding="utf-8")
            request = StartSearch.model_validate(self.grant())
            search, _ = jobs.submit(request)
            with (patch.object(psycopg.Connection, "execute", lost),
                  patch.object(trials, "monotonic_ns", side_effect=[0, 17000000]),
                  patch.object(trials, "hold", side_effect=psycopg.OperationalError("interrupted")),
                  patch.object(shadow_match_worker, "match", side_effect=MatchConflict("disputed")) as match):
                jobs.execute(search)
            self.assertEqual((len(self.calls), writes, match.call_count), (6, 2, 1))
            with jobs.locked() as (cur, _):
                row = jobs.load(cur, search)
                self.assertEqual(row["cycles"], 1)
                self.assertEqual(jobs.resources(cur, search)["usage"]["compute_ms"], 17)
                key = cur.execute("SELECT id FROM shadow_runs WHERE config#>>'{research,search}'=%s "
                                  "AND state->>'pending' IS NOT NULL", (self.search,)).fetchone()["id"]
            self.now = row["due_ms"]
            jobs.NOW = f"{self.now}::bigint"
            epoch, _ = jobs.claim(search)
            permit = jobs.TrialPermit(dict(search=str(search)), epoch, request.trial)
            page = {}
            trials.capture(search, request.trial, [], page, None, self.now, reserve=self.fail, permit=permit)
            self.assertEqual(page["recording"]["status"], "outside")
            with connect() as db:
                state = shadow_store.read(db, key)[1]
                self.assertTrue(state["paused"] and state["pending"])

    def test_mismatch_at_trial_deadline_still_holds_the_leg(self):
        from polysia.errors import MatchConflict
        self.batch = window(size=2)
        batch = raw.Batch.model_validate(self.batch)
        tapes = raw.recording(batch, A, dict(rows=[]))[1]

        def mismatch(*args, **kwargs):
            shadow_match_worker.recording_deadline(0)
            raise MatchConflict("Historical fill changed")

        with patch.object(jobs, "NOW", f"{self.now}::bigint"):
            request = StartSearch.model_validate(self.grant())
            search, _ = jobs.submit(request)
            generation, _ = jobs.claim(search)
            key, permit = jobs.reserve_trial(search, generation, request.trial, A, START, tapes)["follower"]
            with (shadow_match_worker.recording_deadline(None),
                  patch.object(shadow_match_worker, "match", side_effect=mismatch) as match,
                  self.assertRaises(MatchConflict)):
                trials.leg(key, permit, tapes["follower"])
            match.assert_called_once()
            with connect() as db:
                state = shadow_store.read(db, key)[1]
                self.assertTrue(state["paused"] and state["pending"])
                self.assertGreater(Decimal(state["reserved"]), 0)
            with patch.object(shadow_match_worker, "match") as retry, self.assertRaises(MatchConflict):
                trials.leg(key, permit, tapes["follower"])
            retry.assert_not_called()

    def test_oversized_trial_keeps_one_qualified_sample(self):
        self.batch = window(size=2)
        capture = trials.capture

        def large(*args, **kwargs):
            capture(*args, **kwargs)
            page = args[3]
            self.assertEqual(page["recording"]["status"], "complete")
            page["recording"]["padding"] = "x" * jobs.PAGE_BYTES

        with (TemporaryDirectory() as folder, data.sdk_factory.set(self.provider()), self.clock(),
              patch.object(jobs, "NOW", f"{self.now}::bigint"),
              patch.dict(os.environ, POLYSIA_DISCOVERY_RECORDING=str(Path(folder) / "input.json")),
              patch.object(trials, "capture", side_effect=large)):
            Path(folder, "input.json").write_text(json.dumps(self.batch), encoding="utf-8")
            search, _ = jobs.submit(StartSearch.model_validate(self.grant()))
            jobs.execute(search)
            self.assertEqual(len(self.calls), 6)
            self.assertEqual(SearchHistory.model_validate(jobs.inspect(search)).record.recording.status, "incomplete")
            with jobs.locked() as (cur, _):
                row = jobs.load(cur, search)
                self.assertEqual(row["cycles"], 1)
                page = jobs.pages(cur, row["published"])[2]
                self.assertTrue(page["rows"])
                self.assertEqual({m["status"] for m in page["recording"]["wallets"].values()}, {"storage"})
                self.assertNotIn("stamp", page["recording"])
                self.assertGreater(jobs.run_count(cur, search), 0)

    def test_configured_input_does_not_authorize_an_ordinary_search(self):
        grant = self.grant()
        del grant["trial"]
        with (
            TemporaryDirectory() as folder,
            data.sdk_factory.set(self.provider()),
            self.clock(),
            patch.object(jobs, "NOW", f"{self.now}::bigint"),
            patch.dict(os.environ, POLYSIA_DISCOVERY_RECORDING=str(Path(folder) / "input.json")),
            patch.object(raw, "read_batch", wraps=raw.read_batch) as read,
        ):
            Path(folder, "input.json").write_text(json.dumps(self.batch), encoding="utf-8")
            search, _ = jobs.submit(StartSearch.model_validate(grant))
            jobs.execute(search)
            self.assertEqual(jobs.inspect(self.search)["record"]["cycle"], 1)
            read.assert_not_called()
            with jobs.locked() as (cur, _):
                self.assertEqual(jobs.run_count(cur, search), 0)

    def test_withheld_payout_preserves_verified_sales_and_the_other_wallet(self):
        self.dispute = hexa(1100)
        with (
            TemporaryDirectory() as folder,
            data.sdk_factory.set(self.provider()),
            self.clock(),
            patch.object(jobs, "NOW", f"{self.now}::bigint"),
            patch.dict(os.environ, POLYSIA_DISCOVERY_RECORDING=str(Path(folder) / "input.json")),
        ):
            Path(folder, "input.json").write_text(json.dumps(self.batch), encoding="utf-8")
            search, _ = jobs.submit(StartSearch.model_validate(self.grant()))
            jobs.execute(search)
            result = SearchHistory.model_validate(jobs.inspect(self.search))
            buyers = {entry.address: entry.automatic for entry in result.sample.buyers}
            wallet = buyers[A].wallet_inventory
            self.assertEqual((wallet.result.net, wallet.gross_buys, wallet.result.classified),
                             ("20680000", "32000000", 16))
            self.assertIsNone(buyers[A].copy_result)
            self.assertEqual(buyers[A].qualification.state, "unknown")
            self.assertIsNotNone(buyers[B].copy_result)
            self.assertEqual(result.record.recording.tested, 1)
            with jobs.locked() as (cur, _):
                self.assertEqual(jobs.run_count(cur, search), 3)

    def test_expired_worker_cannot_pause_the_replacement(self):
        self.batch = window(size=2)
        native = shadow_match_worker.match

        def finish_late(*args, **kwargs):
            self.now += jobs.LEASE_MS + 1
            jobs.NOW = f"{self.now}::bigint"
            return native(*args, **kwargs)

        with (
            TemporaryDirectory() as folder,
            data.sdk_factory.set(self.provider()),
            self.clock(),
            patch.object(jobs, "NOW", f"{self.now}::bigint"),
            patch.dict(os.environ, POLYSIA_DISCOVERY_RECORDING=str(Path(folder) / "input.json")),
        ):
            Path(folder, "input.json").write_text(json.dumps(self.batch), encoding="utf-8")
            request = self.grant()
            request["trial"]["max_runs"] = 3
            search, _ = jobs.submit(StartSearch.model_validate(request))
            with patch.object(shadow_match_worker, "match", side_effect=finish_late):
                jobs.execute(search)
            self.assertIsNone(jobs.inspect(self.search).get("record"))
            self.assertEqual(jobs.next_due(), search)
            self.assertEqual(jobs.supervised_cycle(), "checked")
            status = SearchHistory.model_validate(jobs.inspect(self.search))
            grant = next(g for g in status.history if g.search == self.search)
            self.assertEqual((grant.completed, grant.runs, grant.used), (1, 3, len(self.calls)))
            with jobs.locked() as (cur, _):
                usage = jobs.resources(cur, search)["usage"]
                self.assertEqual(usage["bytes"], 2 * len(json.dumps(self.batch)))
                self.assertEqual(usage["pending"], 0)
                self.assertGreater(usage["compute_ms"], 0)
            self.assertEqual(
                {e.automatic.qualification.reason for e in status.sample.buyers}, {"trading", "capacity"}
            )

    def test_empty_start_recovery_and_upkeep_from_raw_inputs(self):
        # A preparation check, then three fixed fortnightly reviews. A's first
        # validation ages out before the second review. D only enters at check 2.
        d = "0x" + "7" * 40
        control = "0x" + "4" * 40
        request = dict(self.grant(), cycles=4, minutes=56 * 1440, units=16)
        request["trial"]["max_runs"] = 24
        with (
            TemporaryDirectory() as folder,
            self.clock(),
            patch.dict(os.environ, POLYSIA_DISCOVERY_RECORDING=str(Path(folder) / "current.json")),
        ):
            for n in range(4):
                # The validation arriving eight days late is still current at
                # this check, and 22 days old at the next (21-day lifetime).
                start = self.now - (13 if n == 1 else 6) * DAY
                offset = n * 1000
                self.batch = window(start, offset, 16, days=5, spacing=DAY // 5)
                if n == 0:
                    self.batch["timing"] = dict(cycle=1, sources={
                        key: dict(available_ms=0, requested_ms={"research": 2})
                        for key in (*discovery_cost.CORE, "settle")
                    })
                # The deterministic first control is the same losing wallet for
                # both subjects. They remain two wallets with a shared control.
                a, b = self.batch["wallets"]
                b = self.batch["wallets"][1] = json.loads(json.dumps(b).replace(B, control))
                if n:
                    other = window(start, offset + 300, 16, days=5, spacing=DAY // 5)["wallets"][0]
                    self.batch["wallets"].append(json.loads(json.dumps(other).replace(A, d)))
                if n == 2:
                    self.batch["wallets"].remove(a)
                for w in self.batch["wallets"]:
                    for market in w["markets"]:
                        if w is b or n == 0 or (w["address"] == d and n == 1):
                            market["trades"][0].pop("delayed")
                Path(folder, "current.json").write_text(json.dumps(self.batch), encoding="utf-8")
                with patch.object(jobs, "NOW", f"{self.now}::bigint"), data.sdk_factory.set(self.provider()):
                    if n == 0:
                        jobs.submit(StartSearch.model_validate(request))
                    self.assertEqual(jobs.supervised_cycle(), "checked")
                    entry = SearchHistory.model_validate(jobs.inspect(self.search))
                    self.assertEqual(entry.record.cycle, n + 1)
                    point = review.Publication(reference=self.search, cycle=n+1, revision=entry.sample.revision)
                    report, _ = jobs.review(review.Review(source=point))
                    metric = next(m.qualification for m in report.schedule.methods if m.method=="research")
                    if n == 0:
                        self.assertEqual((metric.comparable_units, metric.timely_inputs), (4, 1))
                    else:
                        self.assertIsNone(metric.comparable_units)
                    self.assertEqual(metric.counts, [0, 1, 1, 2][:n+1],
                                     [(p.address, p.qualification) for p in report.profiles])
                    self.now = entry.record.next_due_ms
            self.assertEqual(report.schedule.run_count, 24)
            self.assertEqual((metric.first, metric.lost, metric.recovered, metric.retained), (2, 1, 1, 1))
            self.assertEqual((metric.startup_per_first, metric.upkeep_per_observation), ((4, 2), (12, 4)))

    def test_cold_start_native_simulations_and_forward_holdout(self):
        provider = self.provider()
        path = "/api/explore-sample"
        headers = {"origin": "http://localhost", "X-PolySia-Tab": str(uuid4())}
        with (
            TemporaryDirectory() as folder,
            data.sdk_factory.set(provider),
            self.clock(),
            patch.dict(os.environ, POLYSIA_DISCOVERY_RECORDING=str(Path(folder) / "input.json")),
            TestClient(
                web.application(provider=provider), base_url="http://localhost", headers=headers
            ) as client,
        ):

            def publish():
                Path(folder, "input.json").write_text(json.dumps(self.batch), encoding="utf-8")

            def inspect(response):
                self.assertEqual(response.status_code, 200, response.text[:350])
                result = SearchHistory.model_validate(response.json())
                grant = next(x for x in result.history if x.search == self.search)
                self.assertEqual(grant.used, len(self.calls))
                return result, grant

            publish()
            with patch.object(jobs, "NOW", f"{self.now}::bigint"):
                initial, grant = inspect(client.post(path, json=self.grant()))
                self.assertEqual((grant.runs, grant.completed, grant.phase), (6, 1, "ready"))
                self.assertEqual(initial.applied.trial, grant.trial)
                self.assertEqual((initial.applied.runs, initial.record.recording.tested), (0, 2))
                self.assertEqual(
                    client.post(
                        path, json=dict(self.grant(), trial=dict(self.grant()["trial"], max_runs=13))
                    ).status_code,
                    409,
                )
                first = dict(cycle=1, revision=initial.sample.revision, reference=self.search)
                entry = next(w for w in initial.sample.buyers if w.address == A)
                self.assertEqual(entry.automatic.qualification.state, "waiting")
                self.assert_fields(entry, initial.sample)
                self.assertEqual(inspect(client.post(path, json=self.grant()))[0].sample, initial.sample)
                self.assertEqual(len(self.calls), 6)
            self.listed = True
            self.now = initial.record.next_due_ms
            self.batch = window(START + 16 * DAY, offset=1000, size=16)
            publish()
            with patch.object(jobs, "NOW", f"{self.now}::bigint"), data.sdk_factory.set(self.provider()):
                jobs.execute(self.search)
                second, grant = inspect(client.get(path, params={"reference": self.search}))
                self.assertEqual((grant.runs, grant.completed), (12, 2))
                self.assertNotIn(A, {item.address for item in second.sample.buyers})
                later = dict(cycle=2, revision=second.sample.revision)
                response = client.post(
                    "/api/research-review", json=dict(source=first, later=later, addresses=[A, B])
                )
                self.assertEqual(response.status_code, 200, response.text[:240])
                report = review.Report.model_validate_json(response.content)
                checked = {item.address: item for item in report.checks}
                self.assertEqual(checked[A].qualification.state, "confirmed")
                self.assertEqual(checked[B].qualification.state, "failed")
                self.assertEqual(report.profiles[0].qualification.state, "waiting")
                self.assertEqual(checked[A].qualification.delayed_net, "85360000")
                cost = next(m.qualification for m in report.schedule.methods if m.method == "research")
                self.assertEqual((cost.counts, cost.first, cost.upkeep_per_observation), ([0, 1], 1, (6, 1)))
                self.assertEqual((report.schedule.run_count, report.schedule.attempts), (12, 12))
                self.assertGreater(report.schedule.recording_bytes, 0)
                self.assertGreater(report.schedule.retained_bytes, 0)
                self.check_holdout_controls(first, later)
            self.now = second.record.next_due_ms
            self.absent = True
            self.listed = False
            with patch.object(jobs, "NOW", f"{self.now}::bigint"), data.sdk_factory.set(self.provider()):
                jobs.execute(self.search)
                third, grant = inspect(client.get(path, params={"reference": self.search}))
                self.assertEqual((grant.runs, grant.completed, grant.phase), (12, 3, "complete"))
                report = review.Report.model_validate_json(
                    client.post(
                        "/api/research-review",
                        json=dict(
                            source=first, later=dict(cycle=3, revision=third.sample.revision), addresses=[A]
                        ),
                    ).content
                )
                self.assertEqual(
                    next(c for c in report.checks if c.address == A).qualification.state, "confirmed"
                )
                self.assertEqual(report.schedule.methods[0].qualification.counts, [0, 1, 1])
                with patch.object(jobs, "NOW", f"{self.now + 7 * DAY}::bigint"):
                    reopened, _ = jobs.publication(review.Publication(
                        reference=self.search, cycle=3, revision=third.sample.revision))
                    self.assertEqual(reopened[1]["schedule"].methods[0].qualification.counts, [0, 1, 1])
                self.assertEqual(
                    inspect(client.get(path, params={"reference": self.search, "cycle": 1}))[0].sample,
                    initial.sample,
                )
                with connect() as db:
                    from polysia import backup_contract

                    db.execute(backup_contract.CHECK)
                    with self.assertRaises(ValueError):
                        shadow_store.read(db, entry.automatic.copy_result.run, locked=True)

    def check_holdout_controls(self, first, later):
        past, current = jobs.publication(review.Publication(**first), review.Later(**later))
        selection, observed = past[0][2], current[0][2]

        # D09. Change only the statistical bound with no previous verdict or anchor.
        for lower, expected in (("0", ("unknown", "uncertainty")), ("1", ("waiting", "holdout"))):
            fresh = deepcopy(selection)
            item = fresh["automatic"][A]
            member = next(m for m in fresh["panels"][item["panel"]]["members"] if m["address"] == A)
            member["priority"]["lower"] = lower
            review.qualify(fresh, None, None, past[3], 1)
            verdict = item["qualification"]
            self.assertEqual((verdict["state"], verdict["reason"]), expected)

        def verify(page, expected, *, prior=selection, at=self.now):
            review.qualify(page, prior, past[3], at, 2)
            self.assertEqual(page["automatic"][A]["qualification"]["reason"], expected)
            self.assertEqual(page["automatic"][A]["copy_result"]["full"]["outcomes"]["net"], "85360000")

        # Keep the earnings and change only one prerequisite at a time.
        original = window(size=16)["wallets"][0]["markets"][0]["resolution"]
        when = stamp(original["source_ms"]).isoformat()
        for prior in (selection, observed):
            for key, reason in ((1100, "invalid"), (1200, "invalid"), (2100, "invalid"),
                                (2200, "invalid"), (3100, "matched")):
                page = deepcopy(observed)
                page["settlements"]["withheld"] = [hexa(key)]
                verify(page, reason, prior=prior)
            for payouts, at, reason in (
                (["0", "1"], when, "invalid"),
                (["1.0", "0.00"], stamp(original["source_ms"] + 1).isoformat(), "invalid"),
                (["1.0", "0.00"], when, "matched"),
            ):
                page = deepcopy(observed)
                page["settlements"]["outcomes"][hexa(1100)] = dict(payouts=payouts, resolved=at)
                verify(page, reason, prior=prior)

        absent = dict(rows=[], recording=dict(wallets={}, status="missing"),
                      settlements=dict(withheld=[hexa(1200)]))
        review.qualify(absent, selection, past[3], self.now, 2)
        self.assertNotIn(A, absent["recording"]["anchors"])
        fresh = deepcopy(observed)
        review.qualify(fresh, absent, past[3], self.now, 3)
        self.assertEqual(fresh["automatic"][A]["qualification"]["state"], "waiting")
        self.assertEqual(selection["automatic"][A]["qualification"]["state"], "waiting")
        self.assertEqual(observed["automatic"][A]["qualification"]["state"], "confirmed")

        linked = deepcopy(observed)
        linked["peer_inputs"][B]["links"].append(["event:1100"])
        verify(linked, "linked")
        for field, value, answer in [("valid", False, "execution"), ("net", "-1", "transfer")]:
            delayed = deepcopy(observed)
            delayed["recording"]["wallets"][A]["delay"][field] = value
            verify(delayed, answer)
        changed = deepcopy(observed)
        changed["automatic"][A]["panel"] = None
        verify(changed, "coverage", prior=observed)
        verify(deepcopy(observed), "age", prior=observed, at=self.batch["end_ms"] + 21 * DAY)
        for slug, reason in (("e-1100", "linked"), ("e-2100", "matched")):
            revised = deepcopy(observed)
            source = next(row for row in revised["rows"] if row["asset"] == "2100")
            revised["rows"].append(dict(source, address="0x" + "9" * 40, event=slug))
            verify(revised, reason, prior=observed)

    def assert_fields(self, entry, sample):
        def ratio(m):
            return Fraction(int(m.numerator), int(m.denominator))

        output = entry.automatic
        panel = sample.basis.panels[output.panel]
        score = next(m.priority.score for m in panel.members if m.address == A)
        cp = output.copy_result
        full = cp.full.outcomes
        wallet = output.wallet_inventory
        recent = cp.full if cp.recent == "full" else cp.recent
        fields = (
            entry.address,
            ratio(score),
            cp.daily,
            Decimal(output.public.realized),
            Decimal(output.public.change),
            full.net,
            ratio(full.win_rate),
            ratio(cp.full.gap.rate),
            ratio(full.profit_factor),
            output.window.days,
            recent.outcomes.net,
            ratio(recent.outcomes.win_rate),
            ratio(recent.gap.rate),
            output.window.markets,
            ratio(wallet.result.efficiency),
            Fraction(int(wallet.gross_buys), wallet.purchased_markets),
            ratio(wallet.result.exposure),
        )
        self.assertEqual(
            fields,
            (
                A,
                100,
                ["11920000"] * 7 + ["1920000"] + ["0"] * 6,
                Decimal("20.68"),
                Decimal("20.68"),
                "85360000",
                Fraction(375, 4),
                -100,
                Fraction(15 * 596, 404),
                8,
                "85360000",
                Fraction(375, 4),
                -100,
                16,
                Fraction(2068, 85),
                2000000,
                0,
            ),
        )
