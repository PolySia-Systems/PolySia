"""An explicitly isolated search uses the same worker, fencing and storage as the app."""

from datetime import UTC, datetime
from unittest import TestCase, skipUnless
from unittest.mock import Mock, patch
from uuid import uuid4

from polysia import backup_contract, discovery_data
from polysia import discovery_search as jobs
from polysia.api.models import ChangeSearch, LimitSearch, SearchHistory, StartSearch
from polysia.errors import Failure, WorkspaceError
from polysia.foundation import connect
from polysia.initialize import initialize_schema
from tests.qa_database import database_enabled


def page(index, now, wallet=3):
    stamp = datetime.fromtimestamp(now / 1000, UTC).isoformat()
    common = dict(observed_at=stamp, source=discovery_data.SOURCE, stale=False)
    if index < 2:
        leader = dict(address=f"0x{index + 1:040x}", name="Leader", rank=1, volume="20", pnl="-1.12")
        return dict(**common, rows=[leader], period=("all", "week")[index], next_cursor=None)
    row = dict(
        address=f"0x{wallet:040x}",
        name="Outside",
        asset="1",
        condition=f"0x{wallet:064x}",
        at=datetime.fromtimestamp(min(START, now) / 1000, UTC).isoformat(),
        side="BUY",
        event="Independent",
        price="0.4",
        shares="10",
        transaction=f"0x{wallet + 100:064x}",
    )
    return dict(**common, rows=[row], more=True, rejected=0)


START = 1796000000000


class DailyHistory(TestCase):
    def test_completed_prefix_requires_unbroken_coverage_and_marked_balances(self):
        from polysia.discovery_copy import DAY, Ledger, daily, daily_receipt

        base = Ledger().snapshot()
        points = {DAY: dict(base, cash_usd="11.000001", allocated_usd="10.00")}
        def history(hole=None):
            covered = {d * DAY for d in range(90) if d != hole}
            return daily_receipt(daily(points, 0, 90 * DAY, covered, 90))

        self.assertEqual(history(), dict(prior_daily=["1000001"] + ["0"] * 75, daily=["0"] * 14))
        self.assertEqual(history(59), dict(prior_daily=["0"] * 16, daily=["0"] * 14))
        self.assertEqual(history(60), dict(daily=["0"] * 14))
        self.assertEqual(history(89), dict(daily=["0"] * 13 + [None]))
        points[89 * DAY] = dict(base, disputed=True)
        self.assertEqual(history(), dict(daily=["0"] * 12 + [None, None]))


class EventIdentity(TestCase):
    def test_matched_event_rejects_noncanonical_links(self):
        from polysia.discovery_capture import MatchedEvent

        # Both ends of every link use the original event identity, without coercion.
        match = dict(event="111", wallet="0x" + "1" * 40, control="9" * 31)
        self.assertEqual(MatchedEvent(**match).model_dump(), match)
        for invalid in ("0", "0111", "1.0", "1e2", " 5", "5\n", "9" * 32, 5, None):
            for side in ("event", "control"):
                with self.subTest(side=side, invalid=invalid), self.assertRaises(ValueError):
                    MatchedEvent(**{**match, side: invalid})


@skipUnless(database_enabled("POLYSIA_TEST_DATABASE"), "requires disposable PostgreSQL")
class Scheduled(TestCase):
    @classmethod
    def setUpClass(cls):
        initialize_schema()

    def setUp(self):
        self.now = START
        self.tag = str(uuid4())
        with jobs.locked() as (_, state):
            self.lifetime = state["lifetime"]
        self.addCleanup(self.clean)

    def test_exact_jsonb_checkpoint_limit(self):
        from psycopg.types.json import Jsonb
        self.start()
        with self.clock():
            generation, _ = jobs.claim(self.search)
            item = dict(page(0, self.now), padding="")
            with connect() as db:
                size, = db.execute("SELECT octet_length(%s::jsonb::text)", (Jsonb(item),)).fetchone()
            for index, delta in ((0, 1), (0, 0), (1, -1)):
                item["padding"] = "x" * (jobs.PAGE_BYTES - size + delta)
                if delta > 0:
                    with self.assertRaisesRegex(WorkspaceError, "storage limit"):
                        jobs.checkpoint(self.search, generation, index, item)
                else:
                    self.assertTrue(jobs.checkpoint(self.search, generation, index, item))
            with jobs.locked() as (cur, _):
                self.assertEqual(len(jobs.load(cur, self.search)["checkpoint"]), 2)

    def test_bulk_trial_counts_preserve_interrupted_runs_and_empty_reads(self):
        keys = [str(uuid4()) for _ in range(16)]
        with jobs.locked() as (cur, _):
            cur.execute("CREATE TEMP TABLE shadow_runs (config jsonb) ON COMMIT DROP")
            cur.execute("""INSERT INTO shadow_runs
                SELECT jsonb_build_object('research',jsonb_build_object('search',key))
                FROM unnest(%s::text[]) AS ids(key)""", ([keys[0], keys[0], keys[2]],))
            observed = Mock(wraps=cur)
            self.assertEqual(jobs.pages(observed, []), [])
            observed.execute.assert_not_called()
            for size in (0, 1, 4, 16):
                requested = keys[:size]
                observed.reset_mock()
                counts = jobs.run_counts(observed, requested + requested)
                self.assertEqual(counts, {key: (2 if key == keys[0] else int(key == keys[2]))
                                          for key in requested})
                self.assertEqual(observed.execute.call_count, int(size > 0))

    def clock(self):
        return patch.object(jobs, "NOW", str(self.now) + "::bigint")

    def start(self, cycles=4):
        with self.clock():
            self.request = StartSearch(
                reference=self.tag,
                lifetime=self.lifetime,
                action="start",
                units=3 * cycles,
                minutes=3 * cycles,
                cycles=cycles,
            )
            self.search, dispatch = jobs.submit(self.request)
            self.assertTrue(dispatch)

    def clean(self):
        with jobs.locked() as (cur, _):
            cur.execute("DELETE FROM discovery_requests WHERE search_id=%s", (self.tag,))
            cur.execute("DELETE FROM discovery_searches WHERE id=%s", (self.tag,))
            jobs.prune(cur)

    def collect(self, wallet):
        with self.clock():

            def current(i):
                with connect() as db:
                    self.assertTrue(jobs.read_limits.research_debit.get()(db, self.lifetime, self.now, 1))
                return page(i, self.now, wallet)

            with patch.object(jobs.sample, "read_page", current):
                self.assertEqual(jobs.supervised_cycle(), "checked")
            return SearchHistory.model_validate(jobs.inspect(self.tag))

    def test_calendar_recovery_late_payout_and_reopening_the_same_choice(self):
        import asyncio
        from decimal import Decimal
        from types import SimpleNamespace
        from polysia import discovery_review as review
        from tests.test_discovery_review import buy, iso, A, B, C

        def debit():
            with connect() as db:
                self.assertTrue(jobs.read_limits.research_debit.get()(db,self.lifetime,self.now,1))

        class Batch:
            async def get_resolutions(inner, *, condition_ids):
                debit()
                asked.append(condition_ids)
                return [SimpleNamespace(condition_id=condition, status="resolved", was_disputed=False,
                         payouts=(Decimal(1), Decimal(0)), resolved_at=datetime.fromisoformat(iso(self.now-2000)),
                         last_updated_at=datetime.fromisoformat(iso(self.now-1000)))
                        for condition in condition_ids if self.now>START or int(condition,16)<3]

        def public_read(key, lookup):
            self.assertEqual(key[0], "settlements")
            return dict(asyncio.run(lookup(Batch())), stale=False, observed_at=iso(self.now))

        def pages(index):
            debit()
            base = page(index,self.now)
            if index==2:
                base["rows"] = [buy(w, i, self.now-3000) for i,w in enumerate(group,offset)]
            return base

        with self.clock():
            command = StartSearch(reference=self.tag, lifetime=self.lifetime, action="start",
                                  units=12, minutes=9, cycles=3, settlements=True)
            self.search, _ = jobs.submit(command)
        asked = []
        points = []
        for offset, group in [(1,[A,A,C,C]),(5,[B,B]),(7,[A,A,B,B])]:
            with self.clock(), patch.object(jobs.sample,"read_page",pages), patch.object(
                    discovery_data,"public_read",public_read):
                self.assertEqual(jobs.supervised_cycle(),"checked")
                saved = jobs.inspect(self.tag)
                points.append(dict(cycle=saved["record"]["cycle"],revision=saved["sample"]["revision"]))
                if len(points)==1:
                    start = review.Publication(reference=self.tag,**points[0])
                    first, _ = jobs.publication(start)
                    original = review.report(review.Review(source=start,addresses=[A,C]),review.Frame(first))
                    self.assertTrue(original.frozen)
                    self.assertEqual(original.profiles[1].direction.settled,0)
                self.now = saved["record"]["next_due_ms"] or self.now
        self.assertEqual([len(batch) for batch in asked],[4,4,4])
        with self.clock():
            finish = review.Later(**points[2])
            first, final = jobs.publication(start,finish)
            report = review.report(review.Review(source=start,later=finish,addresses=[A,C]),review.Frame(first),final)
            self.assertEqual((report.profiles,report.prior_decision),(original.profiles,original.prior_decision))
            checks = {t.address:t for t in report.checks}
            self.assertEqual(checks[A].result,"repeated")
            self.assertEqual((checks[C].revisions,checks[C].updated_prior.settled,checks[C].result),(2,2,"unknown"))
            history = report.schedule
            self.assertEqual((history.reviews,history.completed,history.attempts),(3,3,12))
            method = next(m for m in history.methods if m.method=="research")
            self.assertEqual((method.observed,method.first,method.recovered,method.lost,method.retained),
                             (4,2,1,1,1))
            self.assertEqual(method.attempts_per_observation,(12,4))
            self.assertIsNone(next(m for m in history.methods if m.method=="pnl").attempts_per_observation)
            with self.assertRaises(WorkspaceError):
                jobs.publication(start, review.Later(**points[0]))
            with jobs.locked() as (cur,_):
                cur.execute("""UPDATE discovery_history SET record=jsonb_set(record,'{review,sealed_ms}','0')
                               WHERE search_id=%s AND cycle=2""", (self.tag,))
            with self.assertRaises(WorkspaceError):
                jobs.publication(start,finish)
            self.assertEqual(jobs.publication(start)[0][1]["revision"],start.revision)

    def test_displaced_page_cleanup_keeps_every_live_reference_and_unknown_history(self):
        self.start()
        self.collect(3)
        with jobs.locked() as (cur, _), cur.connection.transaction(force_rollback=True):
            keys = [uuid4().hex * 2 for _ in range(5)]
            cur.execute("INSERT INTO discovery_pages SELECT key,'{}'::jsonb FROM unnest(%s::text[]) k(key)", (keys,))
            cur.execute("UPDATE discovery_searches SET checkpoint=%s, published=%s WHERE id=%s",
                        (jobs.Jsonb(keys[:1]), jobs.Jsonb([keys[1]] * 3), self.search))
            cur.execute("UPDATE discovery_history SET parts=%s WHERE search_id=%s",
                        ([keys[2], keys[2], None], self.search))
            self.assertEqual(jobs.retained_bytes(cur, self.search, keys), 0)
            jobs.prune(cur, keys[:-1])
            self.assertEqual(cur.rowcount, 0)
            cur.execute("UPDATE discovery_history SET parts=%s WHERE search_id=%s", ([keys[2]] * 3, self.search))
            self.assertEqual(jobs.retained_bytes(cur, self.search, keys + keys), 8)
            jobs.prune(cur, keys[:-1])
            survivors = cur.execute("SELECT id FROM discovery_pages WHERE id=ANY(%s)", (keys,)).fetchall()
            self.assertEqual({row["id"] for row in survivors}, set(keys) - {keys[3]})
            jobs.prune(cur)
            self.assertIsNone(cur.execute("SELECT FROM discovery_pages WHERE id=%s", (keys[4],)).fetchone())

    def test_scheduled_reentry_reuses_unchanged_sources_and_preserves_history(self):
        self.start()
        first = self.collect(3)
        self.assertEqual((first.record.cycle, first.record.total_buyers), (1, 1))
        self.now = first.record.next_due_ms
        quiet = self.collect(3)
        self.assertEqual((quiet.record.changed, quiet.record.new_buyers, quiet.record.overlap), (0, 0, "shared"))
        self.now = quiet.record.next_due_ms
        with self.clock():
            epoch, _ = jobs.claim(self.search)
            jobs.checkpoint(self.search, epoch, 0, page(0, self.now))
            self.assertIsNone(jobs.claim(self.search))
            self.assertEqual(jobs.inspect(self.tag)["record"]["cycle"], 2)
        self.now += jobs.LEASE_MS + 1
        newcomer = self.collect(4)
        self.assertEqual((newcomer.record.total_buyers, newcomer.record.new_buyers), (2, 1))
        self.assertEqual(newcomer.record.overlap, "disjoint")
        with self.clock(), self.assertRaises(WorkspaceError):
            jobs.checkpoint(self.search, epoch, 1, page(1, self.now))
        self.now = newcomer.record.next_due_ms
        last = self.collect(3)
        self.assertEqual((last.record.cycle, last.record.new_buyers), (4, 0))
        self.assertIsNone(last.record.next_due_ms)
        with self.clock():
            self.assertEqual(
                jobs.inspect(self.tag, cycle=1)["sample"], first.sample.model_dump(exclude_unset=True)
            )
            self.assertEqual(jobs.submit(self.request), (self.search, False))
            self.assertIsNone(jobs.next_due())
            with self.assertRaises(WorkspaceError):
                jobs.inspect(self.tag, cycle=5)
        with connect() as db:
            db.execute(backup_contract.CHECK)
            count = db.execute(
                "SELECT count(DISTINCT p) FROM discovery_history h, unnest(parts) p WHERE search_id=%s",
                (self.tag,),
            ).fetchone()[0]
            self.assertEqual(count, 5)
        grant = next(r for r in last.history if r.search == self.tag)
        self.assertEqual((grant.phase, grant.used), ("complete", 11))
        with self.clock():
            jobs.submit(
                ChangeSearch(
                    action="stop",
                    reference=str(uuid4()),
                    lifetime=self.lifetime,
                    search=self.tag,
                    generation=grant.generation,
                )
            )
            with self.assertRaises(WorkspaceError):
                jobs.inspect(self.tag, cycle=1)

            self.assertNotIn(self.tag, {row["search"] for row in jobs.inspect()["history"]})

    def test_resume_respects_slot_and_outage_backoff(self):
        self.start()
        first = self.collect(3)

        def resume(cap, due):
            with self.clock():

                def change(model, action, **kwargs):
                    generation = next(
                        r["generation"] for r in jobs.inspect()["history"] if r["search"] == self.tag
                    )
                    jobs.submit(
                        model(
                            action=action,
                            search=self.tag,
                            reference=str(uuid4()),
                            lifetime=self.lifetime,
                            generation=generation,
                            **kwargs,
                        )
                    )

                change(LimitSearch, "limit", ceiling=cap)
                change(ChangeSearch, "resume")
                self.assertIsNone(jobs.claim(self.search))
                grant = next(r for r in jobs.inspect()["history"] if r["search"] == self.tag)
                self.assertEqual((grant["due_ms"], grant["used"], grant["completed"]), (due, 3, 1))
            self.now = due

        resume(11, first.record.next_due_ms)
        outage = WorkspaceError(Failure.UNAVAILABLE, "synthetic outage", "rate_limited")
        with self.clock(), patch.object(jobs.sample, "read_page", side_effect=outage):
            jobs.execute(self.search)
        resume(12, self.now + jobs.INTERVAL_MS)
        self.now += 1
        self.assertEqual(self.collect(4).record.cycle, 2)

    def test_restored_schedule_is_discoverable_without_renewing_ownership(self):
        from contextlib import nullcontext
        from polysia.discovery_review import Review, Publication

        self.start()
        earlier = self.collect(3)
        request = Review(source=Publication(reference=self.tag, cycle=1, revision=earlier.sample.revision))
        with self.clock():
            before, _ = jobs.review(request, for_assessment=True)
        with self.clock(), jobs.locked() as (cur, state):
            # Apply the search part of the restore fence to this fixture alone.
            cur.execute(
                """UPDATE discovery_searches SET phase='stopped', reason='restored',
                         generation=generation+1, lease_ms=0,checkpoint='[]' WHERE id=%s""",
                (self.tag,),
            )
            restored = dict(state, lifetime=str(uuid4()), held=True)
            with patch.object(jobs, "locked", side_effect=lambda: nullcontext((cur, restored))):
                directory = SearchHistory.model_validate(jobs.inspect())
                old = next(g for g in directory.history if g.search == self.tag)
                self.assertEqual((old.current, old.closed, old.available, old.actions), (False, True, True, []))
                self.assertEqual(
                    SearchHistory.model_validate(jobs.inspect(old.search, cycle=1)).sample, earlier.sample
                )
                with self.assertRaises(WorkspaceError):
                    jobs.origin(earlier.sample.revision)
                restored.update(held=False)
                self.assertIsNone(jobs.claim(self.search))
                restored.update(now=old.retain_until_ms)
                self.assertNotIn(self.tag, {g["search"] for g in jobs.inspect()["history"]})
        with self.clock():
            self.assertEqual(jobs.review(request)[0], before)
            with self.assertRaises(WorkspaceError):
                jobs.review(request, for_assessment=True)
        self.now = old.retain_until_ms
        with self.clock(), self.assertRaises(WorkspaceError):
            jobs.review(request)

    def test_intervening_dispute_is_visible_only_in_the_later_read(self):
        from polysia.discovery_review import Review, Publication, Later
        from tests.test_discovery_review import A, buy

        self.start()
        original = page
        def replay(index, now, wallet):
            result = original(index, now, wallet)
            if index == 2:
                result["rows"] = [buy(A, 1, START, price="0.4" if wallet == 1 else "0.5")
                                  if wallet <= 2 else buy(A, 2, now)]
            return result
        points = []
        with patch(__name__ + ".page", replay):
            for step in (1, 2, 3):
                recorded = self.collect(step)
                points.append(dict(cycle=step, revision=recorded.sample.revision))
                self.now = recorded.record.next_due_ms
        with self.clock():
            source = Publication(reference=self.tag, **points[0])
            request = Review(source=source, addresses=[A], later=Later(**points[2]))
            report, _ = jobs.review(request)
            checked = next(c for c in report.checks if c.address == A)
            self.assertEqual((checked.prior.ambiguous, checked.updated_prior.ambiguous), (0, 1))
            self.assertEqual(checked.later.observed, 1)
            self.assertEqual(jobs.review(Review(source=source, addresses=[A]))[0].profiles, report.profiles)

    def test_http_dated_read_is_strict_and_does_not_dispatch(self):
        from fastapi.testclient import TestClient

        from polysia import web

        self.start()
        first = self.collect(3)
        self.now = first.record.next_due_ms
        second = self.collect(4)
        endpoint = "/api/explore-sample"
        with (
            self.clock(),
            patch.object(jobs.sample, "read_page", side_effect=AssertionError),
            TestClient(
                web.application(), base_url="http://localhost", headers={"origin": "http://localhost"}
            ) as client,
        ):

            def get(cycle):
                return client.get(endpoint, params={"reference": self.tag, "cycle": cycle})

            earlier = get(1)
            self.assertEqual(earlier.status_code, 200)
            result = SearchHistory.model_validate(earlier.json())
            self.assertEqual((result.sample, result.applied), (first.sample, first.applied))
            self.assertEqual(result.history, second.history)
            self.assertEqual(get(3).status_code, 404)
            for invalid in ("0", "01", "1.0", "1e0", "-1", "2161"):
                self.assertEqual(get(invalid).status_code, 400)

    def test_maximum_page_and_spare_capacity_do_not_imply_more_reads(self):
        self.now = START
        request = StartSearch(
            reference=self.tag, lifetime=self.lifetime, action="start", units=15, minutes=9, cycles=3
        )

        def many(i):
            body = page(i, self.now)
            if i == 2:
                body["rows"] = [page(i, self.now, n)["rows"][0] for n in range(3, 503)]
            return body

        with (
            self.clock(),
            patch.object(jobs.sample, "read_page", many),
            patch.object(discovery_data, "pnl_standing", side_effect=AssertionError("not authorized")),
        ):
            key, _ = jobs.submit(request)
            jobs.execute(key)
            receipt = SearchHistory.model_validate(jobs.inspect(self.tag))
            self.assertFalse(receipt.applied.enrich)
            self.assertEqual(receipt.record.total_buyers, 500)
            self.assertEqual(receipt.sample.buyers[0].automatic.public.status, "pending")
            with jobs.locked() as (cur, _):
                cur.execute(
                    "UPDATE discovery_searches SET scope=jsonb_set(scope,'{enrich}','true') WHERE id=%s", (key,)
                )
            with self.assertRaises(WorkspaceError):
                jobs.inspect(self.tag)
            self.assertIsNone(jobs.next_due())

    def test_outage_and_dispute_keep_charges_and_the_earlier_observation(self):
        self.start()
        first = self.collect(3)
        self.now = first.record.next_due_ms

        def unavailable(i):
            with connect() as db:
                self.assertTrue(jobs.read_limits.research_debit.get()(db, self.lifetime, self.now, 1))
            raise WorkspaceError(Failure.UNAVAILABLE, "synthetic outage", "rate_limited")

        with self.clock(), patch.object(jobs.sample, "read_page", unavailable):
            self.assertEqual(jobs.supervised_cycle(), "checked")
            delayed = SearchHistory.model_validate(jobs.inspect(self.tag))
            grant = next(r for r in delayed.history if r.search == self.tag)
            self.assertEqual((grant.reason, grant.used, grant.completed), ("rate_limited", 4, 1))
            self.assertIsNone(jobs.next_due())
            self.assertEqual(delayed.sample, first.sample)
        self.now = grant.due_ms
        second = self.collect(3)
        window = second.sample.buyers[0].automatic.window
        self.assertEqual((window.purchases, window.bought_usdc), (1, "4"))
        self.assertEqual(second.record.used, 7)
        self.now = second.record.next_due_ms

        def disputed(i):
            with connect() as db:
                self.assertTrue(jobs.read_limits.research_debit.get()(db, self.lifetime, self.now, 1))
            result = page(i, self.now)
            if i == 2:
                result["rows"][0]["price"] = "0.4000001"
            return result

        with self.clock(), patch.object(jobs.sample, "read_page", disputed):
            jobs.execute(self.search)
            history = SearchHistory.model_validate(jobs.inspect(self.tag))
            new = history.sample.buyers[0].automatic.window
            self.assertEqual((new.ambiguous, new.days, new.bought_usdc), (1, 1, None))
            self.assertEqual(
                jobs.inspect(self.tag, cycle=1)["sample"], first.sample.model_dump(exclude_unset=True)
            )
        self.now = history.record.next_due_ms

        def remaining(i):
            with connect() as db:
                if not jobs.read_limits.research_debit.get()(db, self.lifetime, self.now, 1):
                    raise WorkspaceError(Failure.UNAVAILABLE, "budget exhausted", "read_wait_expired")
            return page(i, self.now)

        with self.clock(), patch.object(jobs.sample, "read_page", remaining):
            jobs.execute(self.search)
            final = SearchHistory.model_validate(jobs.inspect(self.tag))
            grant = next(r for r in final.history if r.search == self.tag)
            self.assertEqual((grant.phase, grant.used, grant.completed), ("paused", 12, 3))
            self.assertNotIn("resume", grant.actions)
            self.assertEqual(final.sample, history.sample)
            self.assertIsNone(jobs.next_due())

    def test_storage_and_expiry_prevent_acquisition_and_partial_publication(self):
        self.start()
        with (
            self.clock(),
            patch.object(jobs, "has_capacity", return_value=False),
            patch.object(jobs.sample, "read_page") as read,
        ):
            jobs.execute(self.search)
            read.assert_not_called()
            grant = next(r for r in jobs.inspect(self.tag)["history"] if r["search"] == self.tag)
            self.assertEqual((grant["reason"], grant["used"]), ("storage", 0))
        self.now = grant["expires_ms"]
        with self.clock(), self.assertRaises(WorkspaceError):
            jobs.submit(
                ChangeSearch(
                    action="resume",
                    reference=str(uuid4()),
                    lifetime=self.lifetime,
                    search=self.tag,
                    generation=grant["generation"],
                )
            )

    def test_source_and_lease_limits_are_atomic(self):
        self.start()
        with (
            self.clock(),
            patch.object(jobs.sample, "read_page", lambda i: page(i, self.now)),
            patch.object(jobs, "PAGE_BYTES", 32),
        ):
            jobs.execute(self.search)
            result = SearchHistory.model_validate(jobs.inspect(self.tag))
            grant = next(r for r in result.history if r.search == self.tag)
            self.assertIsNone(result.sample)
            self.assertEqual((grant.phase, grant.reason, grant.pages), ("paused", "storage", 0))
            with connect() as db:
                db.execute(backup_contract.CHECK)

    def test_retained_provenance_and_cadence_after_slow_checks(self):
        # Keep the whole retention exercise earlier than the installed research receipts.
        self.now -= 100 * 86400000
        with self.clock():
            self.search, _ = jobs.submit(
                StartSearch(
                    reference=self.tag, lifetime=self.lifetime, action="start", units=24, minutes=15, cycles=8
                )
            )
        for index in range(8):
            self.now += 22501
            result = self.collect(3 + index)
            if not index:
                revision = result.sample.revision
            self.assertEqual(result.record.cycle, index + 1)
            if index < 7:
                self.assertGreaterEqual(result.record.next_due_ms - self.now, 90000)
                self.now = result.record.next_due_ms
        self.now += 2 * 86400000
        with self.clock():
            jobs.supervised_cycle()
            self.assertEqual(jobs.origin(revision)["revision"], revision)
            self.assertEqual(jobs.inspect(self.tag, cycle=1)["sample"]["revision"], revision)
            self.assertIsNone(jobs.next_due())
        self.now += 90 * 86400000
        with self.clock():
            jobs.supervised_cycle()
            with self.assertRaises(WorkspaceError):
                jobs.origin(revision)

    def test_from_public_samples_and_real_independent_journals(self):
        from datetime import timedelta
        from decimal import Decimal
        from types import SimpleNamespace

        from polysia import discovery_copy, discovery_peers, shadow, shadow_cycle
        from polysia.shadow_evidence import validate_replay
        from polysia.clock import DAY
        from tests.research_fixture import Page, PublicObservations

        leaders = ["0x" + uuid4().hex + "00112233" for _ in range(2)]
        from hashlib import sha256

        leaders.sort(key=lambda a: sha256(("576455e" + ":" + a).encode()).digest())
        base = int(datetime.now(UTC).timestamp() * 1000) // DAY * DAY - 16 * DAY
        self.now = int(datetime.now(UTC).timestamp() * 1000)

        def tape(j, mirror):
            rows = []
            for i in range(3):
                when = base + i * DAY + 1000
                k = 100 + j * 10 + i
                terms = dict(leader=leaders[j], condition=f"0x{k:064x}", asset=str(k), outcome_index=0)
                volume = "10" if mirror or i == 2 else ("0" if i == 0 else "5")
                buy = dict(
                    **terms,
                    id=f"transaction:{k}",
                    side="BUY",
                    source_ms=when,
                    clock="recorded",
                    received_ms=when + 100,
                    event_id=str(k),
                    transaction=f"0x{k + 500:064x}",
                    shares="10",
                    price="0.40",
                    complete=True,
                    tags=["sport"],
                    tags_complete=True,
                    market=dict(
                        condition=terms["condition"],
                        revision="v1",
                        cycle="regular",
                        basis="fixed",
                        status="open",
                        start_ms=when - 500,
                        end_ms=when + 300000,
                        known_ms=when - 900,
                        verified=True,
                    ),
                    book=dict(
                        bid="0.39",
                        ask="0.40",
                        bid_size="20",
                        ask_size=volume,
                        tick="0.01",
                        minimum="1",
                        source_ms=when - 50,
                        received_ms=when + 100,
                    ),
                )
                buy["prior_book"] = dict(buy["book"], ask_size="10", received_ms=when - 10)
                rows.extend(
                    [
                        buy,
                        dict(
                            **terms,
                            id=f"resolution:{k}",
                            side="RESOLVE",
                            payout=str(int(i < 2 - j)),
                            source_ms=when + 310000,
                            received_ms=when + 310020,
                        ),
                        dict(
                            id=f"tick:{k}",
                            asset=str(k),
                            leader=leaders[j],
                            side="TICK",
                            source_ms=when + 380000,
                            received_ms=when + 380010,
                        ),
                    ]
                )
            for day in range(1, 16):
                rows.append(
                    dict(
                        id=f"close:{day}",
                        asset=str(k),
                        leader=leaders[j],
                        side="TICK",
                        source_ms=base + day * DAY,
                        covered_from_ms=base + (day - 1) * DAY,
                        received_ms=base + day * DAY,
                    )
                )
            rows.sort(key=lambda event: event["received_ms"])
            validate_replay(rows)
            return rows

        class Source(PublicObservations):
            def list_trades(self, **kwargs):
                return Page(
                    [
                        SimpleNamespace(
                            wallet=b["leader"],
                            name="Namesake",
                            timestamp=datetime.fromtimestamp(b["source_ms"] / 1000, UTC),
                            size=Decimal(b["shares"]),
                            price=Decimal(b["price"]),
                            side=b["side"],
                            event_slug="sport-" + b["event_id"],
                            condition_id=b["condition"],
                            asset_id=b["asset"],
                            transaction_hash=b["transaction"],
                        )
                        for j in range(2)
                        for b in tape(j, False)
                        if b["side"] == "BUY"
                    ]
                )

            async def get_trader_leaderboard_standing(self, *, user, category, window):
                return SimpleNamespace(
                    wallet=user,
                    user_name="Namesake",
                    pnl_rank=500,
                    pnl=Decimal("-1.12"),
                    volume=Decimal("70"),
                )

            async def get_user_pnl(self, *, user, interval, fidelity):
                return SimpleNamespace(
                    wallet=user,
                    interval=interval,
                    fidelity=fidelity,
                    source_fidelity="1d",
                    points=[
                        SimpleNamespace(
                            timestamp=datetime.now(UTC) - timedelta(days=days), realized_pnl=Decimal(pnl)
                        )
                        for days, pnl in ((5, "5"), (4, "8"), (2, "7"))
                    ],
                )

        runs = []

        def remove_runs():
            with connect() as db:
                for run in runs:
                    for command in (
                        "DELETE FROM shadow_intents WHERE run_id=%s",
                        "DELETE FROM shadow_observations WHERE run_id=%s",
                        "DELETE FROM shadow_journal WHERE run_id=%s",
                        "DELETE FROM shadow_runs WHERE id=%s",
                    ):
                        db.execute(command, (run,))

        self.addCleanup(remove_runs)

        def create(j, mirror):
            from contextlib import redirect_stdout
            from io import StringIO
            import json

            args = [
                "start-replay",
                "--leader",
                leaders[j],
                "--budget",
                "100",
                "--entry",
                "4.04",
                "--policy",
                "hold_to_resolution",
                "--start-ms",
                str(base),
            ]
            if mirror:
                args.append("--mirror")
            elif j == 0:
                args.extend(["--reference-run", runs[0]])
            with redirect_stdout(StringIO()) as output:
                shadow.main(args)
            run = json.loads(output.getvalue())["run"]
            runs.append(run)
            shadow_cycle.replay(run, tape(j, mirror))

        create(0, True)
        create(0, False)
        create(1, False)
        # Feed raw token, transfer and custody receipts through the existing
        # local source. Neither copy outcomes nor peer scores are supplied.
        import json
        import os
        from pathlib import Path
        from tempfile import TemporaryDirectory

        from tests.test_discovery_measures import START as OPEN
        from tests.test_discovery_measures import example

        markets = example()["subjects"][0]["markets"]
        receipts = dict(
            method="predictions-fills.v1",
            start_ms=OPEN,
            end_ms=OPEN + DAY,
            known_ms=OPEN + DAY,
            wallets=[dict(address=leaders[0], markets=markets)],
        )
        from fastapi.testclient import TestClient

        from polysia import web

        def remove_saved():
            with connect() as db:
                db.execute("DELETE FROM discovery_selections WHERE address=%s", (leaders[0],))
                db.execute("DELETE FROM discovery_observations WHERE address=%s", (leaders[0],))

        self.addCleanup(remove_saved)
        endpoint = "/api/explore-sample"
        headers = {"origin": "http://localhost", "X-PolySia-Tab": str(uuid4())}
        with (
            TemporaryDirectory() as folder,
            discovery_data.sdk_factory.set(Source),
            patch.dict(os.environ, POLYSIA_DISCOVERY_STUDY=str(Path(folder) / "fills.json")),
            TestClient(web.application(provider=Source), base_url="http://localhost", headers=headers) as client,
        ):
            Path(folder, "fills.json").write_text(json.dumps(receipts), encoding="utf-8")
            self.request = StartSearch(
                reference=self.tag,
                lifetime=self.lifetime,
                action="start",
                units=15,
                minutes=15,
                cycles=3,
                enrich=True,
            )
            response = client.post(endpoint, json=self.request.model_dump())
            self.assertEqual(response.status_code, 200, response.text[:240])
            result = SearchHistory.model_validate(response.json())
            self.now = result.record.next_due_ms

            def delayed(index):
                with connect() as db:
                    self.assertTrue(jobs.read_limits.research_debit.get()(db, self.lifetime, self.now, 1))
                if index == 1:
                    raise WorkspaceError(Failure.UNAVAILABLE, "synthetic outage", "rate_limited")
                return page(index, self.now)

            with self.clock(), patch.object(jobs.sample, "read_page", delayed):
                jobs.execute(self.tag)
                paused = next(g for g in jobs.inspect(self.tag)["history"] if g["search"] == self.tag)
            self.assertEqual((paused["completed"], paused["used"]), (1, result.record.used + 2))
            self.now = paused["due_ms"]

            def resumed(index):
                with connect() as db:
                    self.assertTrue(jobs.read_limits.research_debit.get()(db, self.lifetime, self.now, 1))
                receipt = page(index, self.now)
                if index == 2:
                    receipt["rows"][0]["at"] = receipt["observed_at"]
                return receipt

            with self.clock(), patch.object(jobs.sample, "read_page", resumed):
                jobs.execute(self.tag)
                latest = SearchHistory.model_validate(jobs.inspect(self.tag))
            self.assertEqual(
                (latest.record.cycle, latest.record.new_buyers, latest.record.total_buyers), (2, 1, 3)
            )
            with self.clock(), patch.object(jobs.sample, "read_page", side_effect=AssertionError):
                earlier = client.get(endpoint, params={"reference": self.tag, "cycle": 1})
                self.assertEqual(SearchHistory.model_validate(earlier.json()).sample, result.sample)
                scope = dict(family="predictions", period="all", category="overall", address=leaders[0])
                standing = client.get("/api/explore-wallet", params=dict(scope, discovery=result.sample.revision))
                self.assertEqual(standing.status_code, 200, standing.text[:240])
                selection = dict(scope, observation_id=standing.json()["observation_id"])
                saved = client.post("/api/selection", json=selection)
                self.assertEqual(saved.status_code, 200, saved.text[:240])
                # The selected research pair has one follower and one mirror.
                # The source-time question must reference only the follower.
                proposal = dict(id=str(uuid4()), revision=0, address=leaders[0], name="Source times",
                    budget_usd="100", entry_usd="4.04", policy="hold_to_resolution",
                    rules=dict(version=1, scope="all", clock="recorded", windows=[dict(lower="0", upper="20")]))
                preview = client.post("/api/preview", json=proposal).json()
                timing = preview["timing"]
                self.assertEqual((timing["run"], timing["total"], timing["inside"]), (runs[1],3,3))
                self.assertEqual(timing["terms_id"],preview["terms_id"])
                with connect() as db:
                    db.execute("""UPDATE shadow_observations SET event=jsonb_set(event,'{price}','"0.41"')
                        WHERE run_id=%s AND event->>'side'='BUY'""", (runs[1],))
                    from polysia.discovery_timing import retained
                    selected = db.execute("SELECT evidence FROM discovery_selections WHERE address=%s",
                                          (leaders[0],)).fetchone()
                    self.assertIsNone(retained(db,proposal,preview["terms_id"],selection=selected))
                    db.rollback()
                library = client.get("/api/workspace")
                original = next(
                    row["evidence"]["discovery"]
                    for row in library.json()["selections"]
                    if row["address"] == leaders[0]
                )
                self.assertEqual(original["revision"], result.sample.revision)
                self.assertEqual(
                    original["buyer"]["automatic"],
                    next(
                        b["automatic"] for b in response.json()["sample"]["buyers"] if b["address"] == leaders[0]
                    ),
                )
                self.assertEqual(SearchHistory.model_validate(jobs.inspect(self.tag)).history, latest.history,
                                 msg="Publish the resumed journal")
        buyers = result.sample.buyers
        self.assertEqual({b.address for b in buyers}, set(leaders))
        first = next(b for b in buyers if b.address == leaders[0])
        self.assertEqual(
            (first.activity.purchases, first.activity.purchased_markets, first.activity.bought_usdc), (3, 3, "12")
        )
        self.assertTrue(result.applied.enrich)
        self.assertEqual((first.automatic.window.days, first.automatic.window.markets), (3, 3))
        self.assertEqual(first.automatic.window.bought_usdc, "12")
        public = first.automatic.public
        self.assertEqual((public.realized, public.change), ("-1.12", "2"))
        self.assertEqual(public.address, first.address)
        for stamp in (public.standing_at, public.series_at):
            self.assertLessEqual(datetime.fromisoformat(stamp), datetime.fromisoformat(public.captured_at))
        self.assertEqual(first.automatic.wallet_inventory.address, first.address)
        wallet = first.automatic.wallet_inventory.result
        self.assertEqual((wallet.turnover, wallet.net, wallet.duration_ms), ("130000000", "10000000", 1000),
                         msg="Normalize raw inventory receipts and duration")
        self.assertEqual((wallet.exposure.numerator, wallet.efficiency.numerator), ("100", "1000000000"))
        self.assertEqual(len(result.sample.basis.panels), 1)
        panel_id = first.automatic.panel
        self.assertEqual({b.automatic.panel for b in buyers}, {panel_id})
        group = result.sample.basis.panels[panel_id]
        scores = {m.address: m.priority for m in group.members}
        self.assertEqual(set(scores), set(leaders), msg="Compare the original peer cohort")
        for member in group.members:
            self.assertEqual(len(member.pairs), member.priority.events)
            self.assertEqual({p.wallet for p in member.pairs}, set(leaders) - {member.address})
            events = {event for p in member.pairs for event in (p.event, p.control)}
            self.assertEqual(len(events), 2 * len(member.pairs))
        self.assertEqual(scores[first.address].below, 1)
        self.assertEqual(first.automatic.revision, result.sample.revision)
        # Disjoint price contexts cannot change the denominator, even when
        # both added wallets would qualify for their own comparison.
        panel = {}
        for j in range(2):
            events = tape(j, False)
            basis = dict(start_ms=base, end_ms=base + 15 * DAY + 1)
            panel[leaders[j]] = dict(events=events, account=dict(basis=basis))
            other = "0x" + uuid4().hex + "ccddee00"
            panel[other] = dict(
                events=[dict(e, price="0.70") if e["side"] == "BUY" else e for e in events],
                account=dict(basis=basis),
            )
        extended, panels = discovery_peers.matched(discovery_peers.inputs(panel))
        self.assertEqual(len(extended), 4)
        self.assertEqual(len(panels), 2)
        self.assertEqual(extended[leaders[0]], panel_id)
        self.assertEqual(panels[panel_id], group.model_dump())
        # A damaged optional panel cannot discard the buyer or other panels.
        sample = result.sample.model_dump(exclude_unset=True)
        panels = sample["basis"]["panels"]
        panels["d" * 64] = group.model_dump()
        panels[panel_id]["members"][1]["pairs"][1]["event"] = "0111"
        restored = type(result.sample).model_validate(sample)
        self.assertIsNone(restored.basis.panels[panel_id])
        self.assertEqual(restored.basis.panels["d" * 64], group)
        self.assertEqual(restored.buyers, result.sample.buyers)
        events = tape(0, False)
        self.assertTrue(discovery_peers.decisions(events))
        self.assertFalse(discovery_peers.decisions([*events, dict(side="BUY", event_id="0111")]))
        copy = first.automatic.copy_result
        outcomes = copy.full.outcomes
        self.assertEqual((outcomes.net, outcomes.wins, outcomes.losses, outcomes.skipped), ("-1060000", 1, 1, 1))
        self.assertEqual(outcomes.win_rate.numerator, "100")
        self.assertEqual(outcomes.profit_factor.denominator, "4040000")
        self.assertEqual((outcomes.gross_wins, outcomes.gross_losses), ("2980000", "4040000"))
        self.assertEqual(
            (copy.full.gap.reference, copy.full.gap.difference, copy.full.gap.execution),
            ("7880000", "8940000", "0"),
        )
        self.assertEqual((copy.leader, copy.run, copy.reference_run), (first.address, runs[1], runs[0]))
        self.assertEqual(copy.reference_status, "paired")
        self.assertEqual(copy.proof.participation.model_dump(),
                         dict(complete=1, partial=1, skipped=1, unfilled=0, unknown=0))
        self.assertEqual((copy.proof.contexts[0].tags, copy.proof.contexts[0].events), (["sport"],3))
        self.assertEqual((copy.proof.arrival_max_ms, copy.proof.expires_with_extra_second), (100,0))
        self.assertEqual((copy.proof.strongest,copy.proof.without_best),("2980000","-4040000"))
        self.assertEqual(copy.full.gap.missed, "15000000")
        self.assertEqual(copy.recent, "full")
        with self.assertRaisesRegex(ValueError, "unexpected recent replay window"):
            discovery_copy.CopyResult.model_validate({**copy.model_dump(), "recent": copy.full})
        self.assertEqual(copy.daily, ["2980000", "-4040000"] + ["0"] * 12)
        self.assertNotIn("prior_daily", copy.model_dump())
        for size in (30, 90):
            receipt = dict(copy.model_dump(), prior_daily=["0"] * (size - 14),
                           start_ms=(copy.through_ms // discovery_copy.DAY - size) * discovery_copy.DAY)
            self.assertEqual(discovery_copy.CopyResult.model_validate(receipt).model_dump(), receipt)
            for invalid in (dict(interrupted=True), dict(prior_daily=["0"] * 17),
                          dict(daily=[None] + copy.daily[1:]), dict(start_ms=receipt["start_ms"] + 1)):
                with self.assertRaisesRegex(ValueError, "unverified daily history"):
                    discovery_copy.CopyResult.model_validate({**receipt, **invalid})
        self.assertEqual(copy.fees, "60000", msg="Attribute fees once to the paired replay")
        self.assertEqual(
            (copy.return_percent.numerator, copy.return_percent.denominator), ("-106000000", "100000000")
        )
        self.assertEqual(
            next(b for b in buyers if b.address == leaders[1]).automatic.copy_result.reference_status,
            "missing_reference",
        )
        with connect() as db:
            db.execute(backup_contract.CHECK)
            db.execute("UPDATE shadow_runs SET state=jsonb_set(state,'{gap}','true') WHERE id=%s", (runs[0],))
            actual, _, _, _ = discovery_copy.available(db, leaders, self.now)
            self.assertEqual(actual[leaders[0]]["copy_result"]["full"]["outcomes"]["net"], "-1060000")
            self.assertIsNone(actual[leaders[0]]["copy_result"]["full"]["gap"])
        self.assertEqual(SearchHistory.model_validate(jobs.inspect(self.tag, cycle=1)).sample, result.sample)
