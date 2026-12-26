"""Known outcomes, membership and costs from raw, offline observations."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest import TestCase, skipUnless
from unittest.mock import patch
from uuid import uuid4

from polysia import discovery_data as data
from polysia.discovery_models import conflict
from polysia import discovery_peers as peers
from polysia import discovery_review as review
from polysia import discovery_sample as sample
from polysia import discovery_search as jobs
from polysia.foundation import connect
from tests.qa_database import database_enabled
from tests.research_fixture import WALLETS, Page, PublicObservations

A, B, C = WALLETS
DAY = 86400000
BASE = 1796000000000


def iso(stamp):
    return datetime.fromtimestamp(stamp / 1000, UTC).isoformat()


def buy(who, i, when=BASE, price="0.40", outcome=0, group=None):
    return dict(
        address=who,
        name="Same name",
        asset=str(2 * i + outcome),
        condition=f"0x{i:064x}",
        at=iso(when),
        side="BUY",
        event=group or f"topic-{i}",
        price=price,
        shares="10",
        transaction=f"0x{i + 1000:064x}",
        outcome_index=outcome,
    )


def frame(rows, wins, cutoff, used):
    boards = [
        dict(rows=[dict(address=B, rank=1)], period=p, stale=False, observed_at=iso(cutoff), next_cursor=None)
        for p in sample.PERIODS
    ]
    receipts = {
        r["condition"]: dict(
            payouts=["1", "0"] if r["condition"] in wins else ["0", "1"],
            resolved=iso(cutoff - 1000),
            updated=iso(cutoff - 500),
        )
        for r in rows
    }
    page = dict(
        rows=rows,
        more=True,
        rejected=0,
        observed_at=iso(cutoff),
        stale=False,
        settlements=dict(status="checked", outcomes=receipts, observed_at=iso(cutoff), queue=[], omitted=0),
    )
    return [*boards, page], sample.cohort(boards, page), used, cutoff


class FixedDecisions(TestCase):
    def test_ordered_by_observation_not_uuid_or_later_payout(self):
        basis = dict(
            side="BUY",
            event_id="44",
            source_ms=BASE,
            asset="12",
            condition=f"0x{6:064x}",
            outcome_index=0,
            complete=True,
            tags=["sport"],
            tags_complete=True,
            price="0.40",
            market=dict(
                verified=True,
                status="open",
                basis="fixed",
                condition=f"0x{6:064x}",
                start_ms=BASE - 2000,
                end_ms=BASE + 9000,
                known_ms=BASE - 100,
            ),
            prior_book=dict(ask="0.40", ask_size="20", tick="0.01", minimum="1",
                            source_ms=BASE - 1, received_ms=BASE),
        )
        for ids in [("a", "z"), ("z", "a")]:
            first = dict(basis, id=ids[0])
            different = dict(basis, id=ids[1], price="0.95")
            self.assertFalse(peers.decisions([first, different]))
            self.assertFalse(
                peers.decisions([dict(first, source_until_ms=BASE + 1), dict(different, source_ms=BASE + 1)])
            )
            self.assertEqual(
                peers.decisions([first, dict(different, source_ms=BASE + 1)]), peers.decisions([first])
            )

    def test_holdout_reversal_linkage_missing_cases_and_equal_slots(self):
        old = [buy(A, 1), buy(A, 2), buy(A, 3), buy(C, 1, outcome=1), buy(B, 2)]
        base = review.Frame(frame(old, {r["condition"] for r in old}, BASE + 10000, 4))
        source = review.Publication(reference=str(uuid4()), cycle=1, revision=base.revision)
        call = review.Review(source=source, addresses=[A, C, B])
        original = review.report(call, base)
        self.assertEqual(original.picks[0], A)
        self.assertEqual((original.overlap[0].opposing, original.overlap[1].parallel), (1, 1))
        self.assertEqual(original.controls[1].picks, [B])
        self.assertEqual(original.controls[3].eligible, 0)
        self.assertEqual(original.profiles[0].direction.without_best, "1.20")
        self.assertEqual((original.population, original.outside), (3, 2))
        later = [
            buy(A, 4, BASE + DAY, group="topic-1"),
            buy(A, 5, BASE + DAY),
            buy(A, 6, BASE + DAY),
            buy(A, 7, BASE - 1),
            buy(B, 8, BASE + DAY),
        ]
        for wins, verdict in [({r["condition"] for r in later}, "repeated"), (set(), "contradicted")]:
            next_frame = frame(later, wins, BASE + DAY + 10000, 8)
            call.later = review.Later(cycle=2, revision=next_frame[1]["revision"])
            result = review.report(call, base, next_frame)
            self.assertEqual(
                (result.prior_decision, result.profiles, result.picks),
                (original.prior_decision, original.profiles, original.picks),
            )
            check = next(t for t in result.checks if t.address == A)
            self.assertEqual((check.result, check.excluded, check.later.observed), (verdict, 2, 2))
            terms = dict(address=A, status="observed_fit", budget_usd="50", entry_usd="5",
                         policy="hold_to_resolution", age_limit_ms=30000,
                         sample=dict(trade_at=iso(BASE), book=dict(source_ms=BASE, received_ms=BASE)))
            advice = review.suggestion(source, base, terms, result)
            self.assertEqual(advice["comparison"]["result"], verdict)
            self.assertEqual(advice["action"], "review_fixed" if wins else "counterevidence")
            self.assertEqual(bool(advice["proposal"]), bool(wins))
            self.assertEqual(review.suggestion(source, base, terms)["action"], "review_fixed")
            self.assertEqual(result.additional_attempts, 4)
            self.assertEqual(next(t.result for t in result.checks if t.address == C), "unknown")
            for arm in result.controls:
                self.assertEqual(arm.unknown + arm.contradicted + arm.repeated + arm.unused, 3)

    def test_disputes_change_only_the_updated_reading_and_its_dependents(self):
        buys = [buy(A, 1), buy(A, 2)]
        snapshot = frame(buys, {r["condition"] for r in buys}, BASE + 10000, 4)
        first = review.Frame(snapshot)
        point = review.Publication(reference=str(uuid4()), revision=first.revision)
        unscheduled = review.Review(source=point)
        progress = review.Frame((*snapshot[:2], 5, None))
        original = review.report(unscheduled, first)
        current = review.report(unscheduled, progress)
        self.assertEqual((original.attempts, current.attempts), (4, 5))
        self.assertEqual(original.prior_decision, current.prior_decision)
        source = point.model_copy(update={"cycle": 1})
        fresh = [buy(A, i, BASE + DAY) for i in (3, 4)]
        terms = dict(address=A, status="observed_fit", budget_usd="50", entry_usd="5",
                     policy="hold_to_resolution", age_limit_ms=30000,
                     sample=dict(trade_at=iso(BASE), book=dict(source_ms=BASE, received_ms=BASE)))
        other = dict(buy(B, 1, BASE + 100), transaction=buy(B, 7)["transaction"])
        for repeated, valid in (
            (dict(buys[0], price="0.4", shares="10.0"), True),
            (other, True),
            (dict(other, outcome_index=1), False),
            (dict(other, asset="88"), False),
            (dict(buys[0], price="1"), False),
            (dict(buys[0], shares="1000"), False),
            (dict(buys[0], event="renamed"), False),
        ):
            later = frame([repeated, *fresh], {r["condition"] for r in fresh}, BASE + DAY + 10000, 8)
            later[0][2]["settlements"]["outcomes"].update(first.outcomes)
            later[1].update(sample.cohort(later[0][:2], later[0][2]))
            call = review.Review(source=source, addresses=[A], later=review.Later(cycle=2, revision=later[1]["revision"]))
            report = review.report(call, first, later)
            checked = next(c for c in report.checks if c.address == A)
            self.assertEqual((checked.prior.settled, checked.later.settled), (2, 2))
            self.assertEqual(checked.updated_prior.settled, 2 if valid else 1)
            self.assertEqual(checked.result, "repeated" if valid else "unknown")
            self.assertEqual(review.suggestion(source, first, terms, report)["action"],
                             "review_fixed" if valid else "need_evidence")
        self.assertEqual(review.report(unscheduled, first), original)

    def test_scale_and_luck_do_not_create_skill(self):
        rows = [buy(A, i, price="0.95") for i in range(1, 11)]
        good = {r["condition"] for r in rows[:-1]}
        snapshots = [
            review.Frame(frame(records, good, BASE + 2000, 4)).profile(A)
            for records in (rows, [dict(r, shares="1000") for r in rows])
        ]
        self.assertEqual(snapshots[0].direction, snapshots[1].direction)
        track = snapshots[0].direction
        self.assertEqual((track.positive, track.gross, track.conclusion), (9, "-0.50", "negative"))
        linked = [dict(r, event="one") for r in rows]
        same = review.Frame(frame(linked, good, BASE + 2000, 4)).profile(A).direction
        self.assertEqual((same.observed, same.ambiguous, same.gross), (1, 1, None))
        self.assertEqual(
            review.Frame(frame([rows[0]], good, BASE + 2000, 4)).profile(A).direction.conclusion, "insufficient"
        )

    def test_before_seal_links_are_closed_before_scoring_either_side(self):
        old = [buy(A, 1), buy(A, 2)]
        base = review.Frame(frame(old, {r["condition"] for r in old}, BASE + 10000, 4))
        for related in (True, False):
            rows = [buy(A, i if related else i + 100, BASE + 5000, outcome=1) for i in (3, 4)]
            rows.extend([buy(A, 3, BASE + DAY), buy(A, 4, BASE + DAY)])
            for order in [rows, list(reversed(rows))]:
                future = review.Frame(
                    frame(order, {r["condition"] for r in rows}, BASE + DAY + 10000, 8), previous=base
                )
                check = review.check(base, future, A, {})
                self.assertEqual((check.excluded, check.result), (4, "unknown") if related else (2, "repeated"))
        # A late row may bridge one identifier to an earlier one via its transaction.
        bridge = [
            buy(A, 5, BASE + DAY, group="topic-1"),
            dict(buy(A, 6, BASE + DAY), transaction=buy(A, 5)["transaction"]),
            buy(A, 7, BASE + DAY, group="topic-6"),
            buy(A, 8, BASE + DAY),
        ]
        future = review.Frame(frame(bridge, set(), BASE + DAY + 10000, 8), previous=base)
        self.assertEqual((future.excluded[A], future.profile(A).buys), (3, 1))

    def test_public_qualification_has_one_owner_for_freeze_picks_and_suggestion(self):
        rows = [buy(A, 1), buy(A, 2)]
        evidence = frame(rows, {r["condition"] for r in rows}, BASE + 10000, 4)
        evidence[1]["basis"]["rejected"] = 1
        snapshot = review.Frame(evidence)
        point = review.Publication(reference=str(uuid4()), cycle=1, revision=snapshot.revision)
        self.assertEqual(review.freeze(evidence, point.reference, 1, BASE, 10000)["signals"][A], "insufficient")
        self.assertEqual(snapshot.profile(A).direction.conclusion, "insufficient")
        terms = dict(
            address=A,
            status="observed_fit",
            budget_usd="50",
            entry_usd="5",
            policy="hold_to_resolution",
            sample=dict(trade_at=iso(BASE), book=dict(source_ms=BASE, received_ms=BASE)),
            age_limit_ms=30000,
        )
        self.assertEqual(review.suggestion(point, snapshot, terms)["action"], "need_evidence")
        evidence[0][2]["automatic"] = {A: dict(panel="match")}
        evidence[1]["basis"]["panels"] = {
            "match": dict(
                members=[dict(address=A, priority=dict(events=3, lower="-1", without_best="1000000"))]
            )
        }
        self.assertEqual(review.suggestion(point, review.Frame(evidence), terms)["action"], "review_fixed")

    def test_follow_up_resolves_economic_identity_before_matching_either_wallet(self):
        def episode(when, offset, reuse=()):
            peers_by_address = {}
            for wallet, root in ((A, 1000), (B, 2000)):
                events = []
                for i in range(3):
                    original = root + i
                    current = original + offset

                    def number(key):
                        return original if i == 0 and key in reuse else current

                    group = str(number("event"))
                    asset = str(number("token"))
                    condition = "0x" + f"{number('condition'):064X}"
                    at = when + i * DAY
                    source = dict(leader=wallet, condition=condition, asset=asset, outcome_index=0)
                    events.extend(
                        [
                            dict(
                                source,
                                side="BUY",
                                id=f"buy-{current}",
                                transaction=f"0x{number('transaction'):064X}",
                                event_id=group,
                                source_ms=at,
                                price="0.40",
                                shares="10",
                                complete=True,
                                tags=["sport"],
                                tags_complete=True,
                                market=dict(
                                    verified=True,
                                    status="open",
                                    basis="fixed",
                                    condition=condition.lower(),
                                    known_ms=at - 1,
                                    start_ms=at - 1000,
                                    end_ms=at + 300000,
                                ),
                                prior_book=dict(ask="0.40", ask_size="20", tick="0.01", minimum="1",
                                                source_ms=at - 1, received_ms=at),
                            ),
                            dict(
                                source,
                                side="RESOLVE",
                                source_ms=at + 310000,
                                payout="1" if wallet == B else "0",
                            ),
                        ]
                    )
                peers_by_address[wallet] = dict(
                    events=events, account=dict(basis=dict(start_ms=when, end_ms=when + 3 * DAY))
                )
            return peers.inputs(peers_by_address)

        training = episode(BASE, 0)
        for link in ((), ("condition", "token"), ("condition",), ("token",), ("transaction",), ("event",)):
            with self.subTest(link=link):
                follow = episode(BASE + 5 * DAY, 10, link)
                result = peers.follow_up(training, follow, BASE + 4 * DAY)
                n = 2 if link else 3
                self.assertEqual((result[A]["events"], result[B]["events"]), (n, n))
                self.assertEqual(result[A]["without_best"], str((1 - n) * 1000000))
        late = episode(BASE + 5 * DAY, 10)
        # One copied token via a differently named event also contaminates the
        # linked control, but both independent pairs still have clean evidence.
        late[B]["links"][0].append("token:1000")
        self.assertEqual(peers.follow_up(training, late, BASE + 4 * DAY)[A]["events"], 2)
        self.assertEqual(peers.follow_up(training, episode(BASE + 5 * DAY, 10), BASE + 4 * DAY)[A]["events"], 3)

    def test_follow_up_only_pairs_new_evidence_and_keeps_all_cash(self):
        def episode(start, groups, net, settings="terms", previous=None):
            evidence = frame([buy(A, n, start) for n, _ in groups], set(), start + 10000, 4)
            page = evidence[0][2]
            # A sibling occupies a different liquidity band at the later date.
            # Excluding it after building the panel would lose both usable peers.
            page["peer_inputs"] = {}
            for wallet, offset in [(A, 0), (B, 100)]:
                rows = {
                    str(i + offset): [
                        "other" if i == 2 and wallet == A else str(i),
                        str(Decimal(excess if wallet == A else 0) / 1000000),
                    ]
                    for i, excess in groups
                }
                page["peer_inputs"][wallet] = dict(
                    start=start,
                    end=start + 9001,
                    rows=rows,
                    links=[["event:" + event] for event in rows],
                    complete=True,
                )
            page["automatic"] = {
                A: dict(
                    panel="pair",
                    copy_result=dict(
                        leader=A,
                        run=str(uuid4()),
                        start_ms=start,
                        through_ms=start + 9000,
                        sequence=8,
                        interrupted=False,
                        fees="0",
                        full=dict(outcomes=dict(net=str(net))),
                        proof=dict(
                            fixed=True,
                            settings=settings,
                            without_best=str(net - 1),
                            participation=dict(complete=len(groups), partial=0, unfilled=0, skipped=0, unknown=0),
                        ),
                    ),
                )
            }
            return review.Frame(evidence, previous=previous)

        early = episode(BASE, [(1, 100), (2, 200)], 100)
        fresh = episode(BASE + DAY, [(2, 500), (5, -1), (6, -1)], 30, previous=early)
        self.assertEqual(review.compare_copy(early, fresh, A), "linked")
        self.assertEqual(len(peers.matched(fresh.inputs)[0]), 2)
        decision = review.check(early, fresh, A, {})
        self.assertEqual((decision.later_net_micro, decision.later_matched_after_best_micro), ("30", "-1"))
        self.assertEqual(review.compare_copy(early, episode(BASE, [(4, 9)], 1), A), "linked")
        other = episode(BASE + DAY, [(7, 8)], -10, settings="different")
        self.assertEqual(review.compare_copy(early, other, A), "incompatible")
        fresh.auto[A]["copy_result"]["interrupted"] = True
        self.assertEqual(review.compare_copy(early, fresh, A), "incomplete")

    def test_changing_evidence_does_not_change_the_original_signal(self):
        rows = [buy(A, 1), buy(A, 2), buy(A, 3)]
        old = review.Frame(frame(rows, {r["condition"] for r in rows}, BASE + 10000, 4))
        later = review.Frame(frame([buy(A, 5, BASE + DAY)], set(), BASE + DAY + 10000, 8), previous=old)
        verdict = review.check(old, later, A, {rows[0]["condition"]: None})
        self.assertEqual((verdict.prior.settled, verdict.updated_prior.settled, verdict.revisions), (3, 2, 1))
        self.assertEqual(verdict.result, "unknown")
        self.assertEqual(old.profile(A).direction, verdict.prior)
        # One late slot cannot retroactively fill the missed review.
        plan = dict(created_ms=BASE, interval_ms=1000, slots=dict(research=[A]), signals={A: "recurring"})
        history = review.schedule(
            [dict(plan, sealed_ms=BASE, attempts=4), dict(plan, sealed_ms=BASE + 2000, attempts=9)]
        )
        self.assertEqual((history.missing, history.reviews, history.methods[0].recovered, history.methods[0].lost),
                         (1, 3, 0, 0))

    def test_reconciled_incentives_cannot_turn_a_loss_into_a_positive_suggestion(self):
        rows = [buy(A, 1), buy(A, 2)]
        evidence = frame(rows, {r["condition"] for r in rows}, BASE + 10000, 4)
        evidence[0][2]["automatic"] = {
            A: dict(
                wallet_inventory=dict(
                    start_ms=BASE - 1000,
                    end_ms=BASE,
                    rebates="12000000",
                    result=dict(net="5000000", turnover="25000000"),
                )
            )
        }
        observed = review.Frame(evidence)
        source = review.Publication(reference=str(uuid4()), cycle=1, revision=observed.revision)
        candidate = review.suggestion(source, observed, dict(address=A, status="observed_fit"))
        self.assertEqual(candidate["profile"]["leader_before_rebates_micro"], "-7000000")
        self.assertEqual((candidate["action"], candidate["proposal"]), ("counterevidence", None))
        self.assertEqual(observed.ordering()["turnover"], [A])
        self.assertEqual(observed.ordering()["pnl"], [A])

    def test_resolution_rotation_dispute_and_unavailable_receipt(self):
        rows = [buy(A, i) for i in range(1, 24)]
        page = dict(rows=rows)
        observed = []

        class Source(PublicObservations):
            async def get_resolutions(self, *, condition_ids):
                observed.append(condition_ids)

                def claim(index, payout):
                    return SimpleNamespace(
                        condition_id=condition_ids[index],
                        status="resolved",
                        was_disputed=False,
                        payouts=tuple(map(Decimal, payout)),
                        resolved_at=datetime.fromisoformat(iso(BASE + 10)),
                        last_updated_at=datetime.fromisoformat(iso(BASE + 20)),
                    )

                return [claim(0, ("1", "0")), claim(0, ("0", "1")), claim(1, ("0.25", "0.75"))]

        with data.sdk_factory.set(Source):
            first = sample.settle(page, None, True)
            self.assertEqual(len(observed[0]), 20)
            self.assertEqual(list(first["outcomes"]), [rows[1]["condition"]])
            self.assertIn(rows[0]["condition"], first["queue"])
            deferred = sample.settle(dict(rows=[]), dict(settlements=first), False)
            self.assertEqual((deferred["asked"], deferred["queue"]), (0, first["queue"]))
            sample.settle(dict(rows=[]), dict(settlements=deferred), True)
            self.assertEqual(observed[1][:3], [r["condition"] for r in rows[20:]])
            frozen = dict(rows=[rows[1]], observed_at=first["observed_at"])
            with patch.object(data, "public_read", side_effect=AssertionError("unnecessary read")):
                cache = sample.settle(frozen, dict(settlements=dict(first, queue=[])), True)
                self.assertEqual(
                    (cache["asked"], cache["status"], cache["reused"]), (0, "reused", first["outcomes"])
                )
            with patch.object(data, "public_read", side_effect=conflict()):
                self.assertEqual(sample.settle(page, None, True)["status"], "unavailable")


@skipUnless(database_enabled("POLYSIA_TEST_DATABASE"), "requires disposable PostgreSQL")
class ResearchJourney(TestCase):
    def test_from_sdk_to_saved_terms_and_explicit_shadow(self):
        from fastapi.testclient import TestClient
        from polymarket.models.data.activity import Trade
        from polymarket.models.data.resolutions import Resolution

        from polysia import web
        from polysia.initialize import initialize_schema

        initialize_schema()
        tag, draft_id = str(uuid4()), str(uuid4())
        wallets = ["0x" + uuid4().hex + "11223344" for _ in WALLETS]
        a, b, c = wallets
        at = datetime.now(UTC)
        requests = []
        activated = []
        with jobs.locked() as (_, state):
            lifetime = state["lifetime"]

        def clean():
            with jobs.locked() as (cur, _):
                for run in activated:
                    cur.execute("DELETE FROM shadow_journal WHERE run_id=%s", (run,))
                    cur.execute("DELETE FROM shadow_runs WHERE id=%s", (run,))
                cur.execute("DELETE FROM draft_receipts WHERE draft_id=%s", (draft_id,))
                cur.execute("DELETE FROM discovery_drafts WHERE id=%s", (draft_id,))
                cur.execute("DELETE FROM discovery_selections WHERE address=%s", (a,))
                cur.execute("DELETE FROM discovery_observations WHERE address=ANY(%s)", (wallets,))
                cur.execute("DELETE FROM discovery_requests WHERE search_id=%s", (tag,))
                cur.execute("DELETE FROM discovery_searches WHERE id=%s", (tag,))
                jobs.prune(cur)

        self.addCleanup(clean)

        def debit(part):
            # The SDK fixture has no physical transport. Exercise the real grant
            # counter once per acquisition at the boundary it would call.
            with connect() as db:
                self.assertTrue(
                    jobs.read_limits.research_debit.get()(
                        db, lifetime, int(datetime.now(UTC).timestamp() * 1000), 1
                    )
                )
            requests.append(part)

        class Source(PublicObservations):
            def list_trader_leaderboard(self, **kw):
                debit(kw["window"])
                return Page(
                    [SimpleNamespace(wallet=b, user_name="Board", pnl=Decimal(80), volume=Decimal(100), rank=1)]
                )

            def list_trades(self, **kw):
                debit("buyers")
                return Page(
                    [
                        Trade.model_validate(
                            dict(
                                proxy_wallet=w,
                                name="Sample",
                                timestamp=int((at - timedelta(days=i - 10)).timestamp()),
                                size="10",
                                price="0.4",
                                side="BUY",
                                event_slug=f"event-{i}",
                                condition_id=f"0x{i:064x}",
                                token_id=str(i),
                                transaction_hash=f"0x{i + 1000:064x}",
                                outcome_index=0,
                            )
                        )
                        for i, w in enumerate((a, a, a, b, c), 11)
                    ]
                )

            async def get_resolutions(self, *, condition_ids):
                debit("outcomes")
                return [
                    Resolution.model_validate(
                        dict(
                            condition_id=condition,
                            status="resolved",
                            was_disputed=False,
                            extended_review=False,
                            new_version_q=False,
                            payouts=["1", "0"],
                            resolved_at=int(at.timestamp()) - 120,
                            last_update_timestamp=int(at.timestamp()) - 60,
                        )
                    )
                    for condition in condition_ids
                ]

            async def get_trader_leaderboard_standing(self, **kw):
                requests.append("standing")

            def list_activity(self, *, user, **kw):
                requests.append(user)
                page = super().list_activity(user=WALLETS[wallets.index(user)], **kw)
                page.items[0] = page.items[0].model_copy(update={"wallet": user})
                return page

        def query(route, body=None, *, get=False):
            path = "/api/" + route
            response = client.get(path, params=body) if get else client.post(path, json=body)
            self.assertEqual(response.status_code, 200, (route, response.text[:300]))
            return response.json()

        headers = {"origin": "http://localhost", "X-PolySia-Tab": str(uuid4())}
        with (
            data.sdk_factory.set(Source),
            TestClient(
                web.application(provider=Source), base_url="http://localhost", headers=headers
            ) as client,
        ):
            start = dict(
                reference=tag,
                lifetime=lifetime,
                action="start",
                cycles=3,
                minutes=8,
                units=12,
                settlements=True,
            )
            result = query("explore-sample", start)
            with self.subTest(stage="SDK accounting"):
                self.assertEqual(result["record"]["used"], 4)
            self.assertTrue(result["applied"]["settlements"])
            self.assertEqual(
                client.post("/api/explore-sample", json=dict(start, settlements=False)).status_code, 409
            )
            point = dict(reference=tag, cycle=1, revision=result["sample"]["revision"])
            report = query("research-review", dict(source=point, addresses=wallets))
            self.assertEqual((report["population"], report["outside"], report["picks"][0]), (3, 2, a))
            self.assertEqual(report["profiles"][0]["direction"]["conclusion"], "recurring")
            self.assertEqual(len(requests), 4)
            terms = dict(budget_usd="100.00", entry_usd="4.04", policy="hold_to_resolution")
            invalid = dict(terms, addresses=wallets, source=dict(point, revision="0" * 64))
            orphan = dict(terms, addresses=wallets, later=dict(cycle=2,revision=point["revision"]))
            self.assertEqual(client.post("/api/research-shortlist", json=orphan).status_code, 400)
            self.assertEqual(client.post("/api/research-shortlist", json=invalid).status_code, 409)
            self.assertEqual(len(requests), 4)
            scope = dict(family="predictions", period="all", category="overall", address=a)
            row = query("explore-wallet", dict(scope, discovery=point["revision"]), get=True)
            saved = query("selection", dict(scope, observation_id=row["observation_id"]))
            budget = query("research-shortlist", dict(terms, addresses=wallets, source=point))
            self.assertEqual([r["reason_code"] for r in budget["results"]], ["fit", "missing_book", "adverse"])
            suggestions = [r["projection"]["suggestion"] for r in budget["results"]]
            self.assertEqual([s["action"] for s in suggestions], ["review_fixed", "need_evidence", "no_fit"])
            self.assertFalse(any(s["proposal"] for s in suggestions[1:]))
            token = budget["results"][0]["observation_id"]
            query("selection-budget", dict(address=a, revision=saved["revision"], observation_id=token))
            reads = requests.copy()
            draft = dict(suggestions[0]["proposal"], id=draft_id, revision=0, name="Observed fit")
            preview = query("preview", draft)
            with self.subTest(stage="reviewed terms"):
                self.assertEqual(preview["decision"]["observation_id"], token)
            edited = dict(draft, entry_usd="4.03")
            self.assertEqual(query("preview", edited)["decision"]["differences"], ["entry_usd"])
            self.assertIn(
                client.post("/api/draft", json=dict(edited, review=preview["review"])).status_code,
                (400, 409, 422),
            )
            created = query("draft", dict(draft, review=preview["review"]))
            key = dict(draft=draft_id, revision=1)
            receipt = query("draft-receipt", key, get=True)["receipt"]
            self.assertEqual(created["terms_id"], receipt["terms_id"])
            self.assertEqual(receipt["reference"], preview["save_reference"])
            reopened = next(d for d in query("workspace", get=True)["drafts"] if d["id"] == draft_id)
            checked = query("preview", {k: v for k, v in reopened.items() if k not in ("preview", "terms_id")})
            self.assertEqual(checked["decision"]["differences"], [])
            with connect() as db:
                with self.subTest(stage="no implicit activation"):
                    self.assertFalse(
                        db.execute("SELECT id FROM shadow_runs WHERE config->>'leader'=%s", (a,)).fetchall()
                    )
            action = dict(key, review=checked["activation_review"])
            run = query("activate", action)
            activated.append(run["run"])
            with self.subTest(stage="explicit start"):
                self.assertEqual(run, query("activate", action))
            self.assertEqual(report, query("research-review", dict(source=point, addresses=wallets)))
            self.assertEqual(requests, reads)
            with jobs.locked() as (cur, _):
                cur.execute(
                    """UPDATE discovery_searches SET scope=jsonb_set(scope,'{settlements}','false')
                               WHERE id=%s""",
                    (tag,),
                )
            self.assertEqual(client.post("/api/research-review", json=dict(source=point)).status_code, 409)
