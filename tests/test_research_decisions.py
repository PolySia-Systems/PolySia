"""Exercise source binding, preserved decisions, clock boundaries and exact quote affordability."""
from tests.research_fixture import save_draft, scoped_workspace

from concurrent.futures import ThreadPoolExecutor
from functools import partial
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from threading import Event
from types import SimpleNamespace
from tests.qa_database import database_enabled
import unittest
from unittest.mock import patch
from uuid import uuid4

from psycopg import sql

from polysia import discovery_data as data, discovery_schema, discovery_workspace as store, drafts, explore
from polysia import graphical, shadow_store
from polysia.foundation import connect
from polysia.errors import Failure, WorkspaceError


WALLET = "0x" + "4"*40
NOW = 1_798_900_000_000


def sample(**book):
    quote = dict(ask="0.5",ask_size="20",depth="20",bid="0.4",bid_size="20",minimum="5",tick="0.01",
                 received_ms=NOW-50,source_ms=NOW-60)
    quote.update(book)
    at = datetime.fromtimestamp((NOW-100)/1000, UTC).isoformat()
    return dict(trade_at=at,price="0.5",shares="10",stale=False,book=quote)


class ResearchDecisions(unittest.TestCase):
    def test_rejection_reports_measured_values_and_source_clocks(self):
        source_at = datetime.fromtimestamp((NOW-60)/1000, UTC).isoformat()
        for state, entry, status, facts in (
            (sample(ask="0.51"), "5", "no_match",
             ("0.51 USD/share", "0.5 USD/share", "0.01 USD/share", "0 USD/share",
              sample()["trade_at"], source_at)),
            (sample(), "2.52", "no_match",
             ("2.52 USD", "4.99 shares", "5 shares", source_at)),
            (sample(depth="4.99", ask_size="4.99"), "5", "no_match",
             ("4.99 shares", "5 shares", "shortlist requires visible depth", "could fill partially", source_at)),
            (sample(source_ms=NOW-30001, received_ms=NOW+1), "5", "insufficient_evidence",
             ("Quote timestamp", "Receipt timestamp", "follows the decision", "30000 ms",
              *(datetime.fromtimestamp((NOW+offset)/1000, UTC).isoformat() for offset in (-30001, -1, 1)))),
        ):
            with self.subTest(state=state, entry=entry):
                verdict, reason, quote, _, _ = explore.evaluate_sample(state, entry, "hold_to_resolution", NOW)
                self.assertEqual(verdict, status)
                self.assertIsNone(quote)
                for fact in facts:
                    self.assertIn(fact, reason)

    def test_each_policy_checks_original_clocks_at_its_own_decision(self):
        state = sample(source_ms=NOW, received_ms=NOW)
        state["trade_at"] = explore.time_at(NOW)
        for policy in ("hold_to_resolution", "exit_on_later_sale"):
            for age, expected in ((-1, "insufficient_evidence"), (30_000, "observed_fit"),
                                  (30_001, "insufficient_evidence")):
                with self.subTest(policy=policy, age=age):
                    status, _, quote, _, _ = explore.evaluate_sample(state, "5", policy, NOW + age)
                    self.assertEqual(status, expected)
                    self.assertEqual(quote is not None, age == 30_000)

    def test_expired_observation_records_its_original_decision_clock_and_measured_age(self):
        state = sample(source_ms=NOW-30001)
        first = explore.evaluate_sample(state, "5", "hold_to_resolution", NOW)
        second = explore.evaluate_sample(state, "5", "hold_to_resolution", NOW+1000)
        self.assertEqual(first[0], "insufficient_evidence")
        self.assertIn("age 30001 ms", first[1])
        self.assertIn("age 31001 ms", second[1])
        self.assertNotEqual(first[1],second[1])
        self.assertEqual(first,explore.evaluate_sample(state, "5", "hold_to_resolution", NOW))

    def test_fresh_clocks_explain_each_failed_receipt_order(self):
        for source, received, trade, expected in (
            (-15, -9, -3, ("6 ms before the leader trade",)),
            (-7, -9, -14, ("2 ms before the quote source",)),
            (-7, -9, -3, ("6 ms before the leader trade", "2 ms before the quote source")),
        ):
            with self.subTest(source=source, received=received, trade=trade):
                def at(offset):
                    return datetime.fromtimestamp((NOW+offset)/1000, UTC).isoformat()
                state = dict(sample(source_ms=NOW+source, received_ms=NOW+received), trade_at=at(trade))
                first = explore.evaluate_sample(state, "5", "hold_to_resolution", NOW)
                self.assertEqual(first[0], "insufficient_evidence")
                self.assertNotEqual(explore.evaluate_sample(state, "5", "hold_to_resolution", NOW+100)[1], first[1])
                for fact in (*expected, at(received), "at or after"):
                    self.assertIn(fact, first[1])
                if received < trade:
                    self.assertIn(at(trade), first[1])
                if received < source:
                    self.assertIn(at(source), first[1])

    def test_decision_records_spread_separately_from_adverse_price_and_fee(self):
        state = dict(sample(ask="0.9980", bid="0.9920", ask_size="2.73", depth="2.73", tick="0.0001"),
                     outcome="No",price="0.9962")
        status, reason, quote, _, _ = explore.evaluate_sample(state,"4.18","hold_to_resolution",NOW)
        self.assertEqual((status,quote),("no_match",None))
        for fact in ("Leader buy · No", "bid 0.9920", "ask 0.9980 USD/share (2.73 shares)",
                     "spread 0.0060 USD/share", "Ask minus leader 0.0018 USD/share",
                     "Allowed increase 0 USD/share", "fee unavailable"):
            self.assertIn(fact,reason)

    def test_partial_and_absent_book_retain_only_observed_levels(self):
        state = sample()
        book = state["book"]
        del book["bid"],book["bid_size"]
        for policy, expected in (("hold_to_resolution","insufficient_evidence"),("exit_on_later_sale","observed_fit")):
            status, reason, _, _, _ = explore.evaluate_sample(state,"5",policy,NOW)
            self.assertEqual(status,expected)
            for fact in ("bid unavailable","ask 0.5 USD/share (20 shares)","spread unavailable"):
                self.assertIn(fact,reason)
        for levels, known in ((dict(bid="0.39",bid_size="3.00"),"bid 0.39 USD/share (3.00 shares)"),
                              ({},"bid unavailable")):
            status,reason,quote, _, _ = explore.evaluate_sample(dict(state,book=None,observed_levels=levels),
                                                         "5","exit_on_later_sale",NOW)
            self.assertEqual((status,quote),("insufficient_evidence",None))
            for fact in (known,"ask unavailable","spread unavailable","Ask minus leader unavailable"):
                self.assertIn(fact,reason)

    def test_scoped_budget_checks(self):
        for state,entry,result in (
            (sample(),"5","observed_fit"),
            (sample(),"2.52","no_match"),
            (sample(ask="0.51"),"5","no_match"),
            (sample(depth="4.99"),"5","no_match"),
            (dict(sample(),stale=True),"5","insufficient_evidence"),
            (sample(source_ms=NOW-30100),"5","insufficient_evidence"),
            (sample(source_ms=NOW+100),"5","insufficient_evidence"),
            (dict(sample(),book=None),"5","insufficient_evidence")
        ):
            with self.subTest(state=state,entry=entry):
                self.assertEqual(explore.evaluate_sample(state,entry,"hold_to_resolution",NOW)[0],result)
        decision = explore.evaluate_sample(sample(), "5", "exit_on_later_sale", NOW)
        self.assertEqual(decision.status, "observed_fit")
        self.assertEqual(decision.quote["requested_shares"], "9.90")

    def test_quote_uses_rounded_size_and_fee_only_for_an_observed_fit(self):
        quote = sample(ask="0.3999", tick="0.0001", bid="0.39", depth="5.00", ask_size="5.00")
        status, _, entry, _, _ = explore.evaluate_sample(quote, "2.03", "exit_on_later_sale", NOW)
        self.assertEqual(status, "observed_fit")
        self.assertEqual(entry, dict(ask_usd_per_share="0.3999",
                                    source_at=datetime.fromtimestamp((NOW-60)/1000, UTC).isoformat(),
                                    requested_shares="5.02", gross_usd="2.007498", assumed_fee_usd="0.020075",
                                    reserve_usd="2.027573", minimum_shares="5", ask_depth_shares="5.00"))
        for state, allowance in ((quote, "2.01"), (dict(quote, stale=True), "2.03"),
                                 (dict(quote, book=None), "2.03")):
            with self.subTest(state=state, allowance=allowance):
                self.assertIsNone(explore.evaluate_sample(state, allowance, "exit_on_later_sale", NOW)[2])

    def test_invalid_budget_and_duplicate_scope_spend_no_reads(self):
        body = dict(addresses=[WALLET],budget_usd="50",entry_usd="5",policy="hold_to_resolution")
        for update in (dict(addresses=[WALLET,WALLET]), dict(policy="fast"),dict(entry_usd="50.01")):
            with patch.object(explore,"market_sample") as sample_read, self.assertRaises(WorkspaceError):
                explore.shortlist(body|update)
            sample_read.assert_not_called()

    def test_shortlist_starts_with_full_capacity_under_either_policy(self):
        for policy in ("hold_to_resolution", "exit_on_later_sale"):
            body = dict(addresses=[WALLET],budget_usd="500",entry_usd="5",policy=policy)
            with self.subTest(policy=policy), patch.object(explore, "market_sample", side_effect=WorkspaceError(Failure.UNAVAILABLE,"Unavailable")):
                capacity = explore.shortlist(body, illustrations=True)["entry_capacity"]
                self.assertEqual(capacity, dict(basis="initial_budget", spendable_usd="500.00",
                                                entry_usd="5.00", cash_allowances=100, hold=None,
                                                remaining_approvals=64, full_allowance_entries=64))

    def test_partial_candidates_and_capture_loss(self):
        body = dict(addresses=[WALLET,"0x"+"7"*40],budget_usd="10",entry_usd="2",policy="hold_to_resolution")
        def read(address,_):
            if address==WALLET:
                raise WorkspaceError(Failure.UNAVAILABLE,"Unavailable")
            return dict(sample_size=0,more=False,book=None,stale=False,reason="No buy in the sampled activity.")
        with patch.object(explore,"market_sample",side_effect=read), patch.object(explore,"capture_if_available",return_value=None):
            r=explore.shortlist(body, illustrations=True)
        self.assertEqual((r["considered"],r["eligible"],r["unknown"],r["budget_usd"]),(2,0,2,"10.00"))
        self.assertEqual([x["address"] for x in r["results"]],body["addresses"])
        self.assertIn("recorded",r["results"][1]["reason"])
        self.assertTrue(all(row["entry_quote"] is None for row in r["results"]))

    def test_shared_provider_read_and_foreign_cursor(self):
        key = ("test-read",uuid4().hex)
        entered,release = Event(),Event()
        calls=[]
        async def fetch(_):
            calls.append(1)
            entered.set()
            self.assertTrue(release.wait(5))
            return dict(rows=[],next_cursor="x")
        with ThreadPoolExecutor(2) as pool:
            one=pool.submit(data.public_read,(*key,None),fetch)
            self.assertTrue(entered.wait(5))
            two=pool.submit(data.public_read,(*key,None),fetch)
            release.set()
            self.assertEqual(one.result(),two.result())
        self.assertEqual(len(calls),1)
        data.continuation(key,"x")
        with self.assertRaises(WorkspaceError):
            data.continuation(("another",),"x")
        with self.assertRaises(explore.UnexpectedResponseError):
            data.page_cursor(SimpleNamespace(items=[1],next_cursor="x",limit_reached=False),"x")


@unittest.skipUnless(database_enabled("POLYSIA_TEST_DATABASE"),"requires a disposable PostgreSQL workspace")
class ResearchPersistence(unittest.TestCase):
    def setUp(self):
        schema=sql.Identifier("research_test_"+uuid4().hex)
        with connect() as db:
            db.execute(sql.SQL("CREATE SCHEMA {}").format(schema))

        scoped = partial(scoped_workspace, schema)

        def cleanup():
            with connect() as db:
                db.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(schema))
        self.addCleanup(cleanup)
        self.scoped = scoped
        self.enterContext(patch.object(store, "connect", scoped))
        self.enterContext(patch.object(drafts, "connect", scoped))
        with scoped() as db:
            discovery_schema.create_schema(db)
            shadow_store.create_schema(db)

    def test_locked_preferences_do_not_hold_the_entry_page(self):
        from fastapi.testclient import TestClient
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from time import monotonic
        from polysia import web
        store.update_settings(dict(revision=0, preferences=dict(appearance="dark")))
        with self.scoped() as writer:
            writer.execute("LOCK TABLE discovery_settings IN ACCESS EXCLUSIVE MODE")
            with TemporaryDirectory() as root:
                Path(root, "index.html").write_bytes(b"entry")
                client = TestClient(web.application(assets_root=Path(root)), base_url="http://localhost")
                start = monotonic()
                with patch.object(store, "connect", side_effect=AssertionError("Entry must not read storage")):
                    self.assertEqual(client.get("/").content, b"entry")
                self.assertLess(monotonic() - start, 2)
        with self.subTest(stage="persist preferences"):
            self.assertEqual(store.read_settings()["preferences"]["appearance"], "dark")

    def test_projection_metadata_rejects_duplicate_missing_and_extra_names(self):
        from polysia.projections import projected
        from polysia.discovery_models import SelectionReceipt
        columns = "'predictions' AS family, 'x' AS address, 1 AS revision, true AS visible"
        with self.scoped() as db:
            for extra in ("", ", 'a' AS name, 'b' AS name", ", 'a' AS name, 'b' AS extra"):
                with self.subTest(extra=extra), self.assertRaises(ValueError):
                    projected(db, SelectionReceipt, "SELECT "+columns+extra)
            row = projected(db, SelectionReceipt, "SELECT 'label' AS name, "+columns).fetchone()
            self.assertEqual(row["name"], "label")

    def test_capture_admission_under_pressure_and_ties(self):
        now = datetime.now(UTC)
        earlier = now - timedelta(seconds=2)
        newer = earlier + timedelta(seconds=1)
        with self.scoped() as db:
            db.execute("""
                INSERT INTO discovery_observations
                SELECT lpad(to_hex(i),64,'0'), 'predictions', %s, 'standing', 'month', %s, '{}'::jsonb
                FROM generate_series(1,512) AS i
            """, (WALLET,newer))
        evidence = dict(address=WALLET, family="predictions", observed_at=earlier.isoformat(),
                        name="Sample", period="week", rank=2)
        for kind in ("standing", "budget"):
            self.assertIsNone(store.capture(evidence, kind))
        state = sample()
        state.update(observed_at=earlier.isoformat(), source=explore.SAMPLE)
        instant = int(earlier.timestamp()*1000)
        state["trade_at"] = earlier.isoformat()
        state["book"].update(received_ms=instant, source_ms=instant)
        with patch.object(explore, "market_sample", return_value=state):
            result = explore.shortlist(dict(addresses=[WALLET],budget_usd="50",entry_usd="5",
                                             policy="hold_to_resolution"),illustrations=True)["results"][0]
        self.assertEqual(result["reason_code"], "not_retained")
        self.assertEqual(result["sample"],state)
        for key in ("entry_quote","observation_id","projection"):
            self.assertIsNone(result[key])
        tied = dict(evidence, observed_at=now.isoformat())
        with ThreadPoolExecutor(4) as pool:
            receipts = list(pool.map(lambda rank: store.capture(dict(tied,rank=rank),"standing"), [2,3,4,2]))
        self.assertEqual(receipts[0],receipts[-1])
        self.assertEqual(len(set(receipts)),3)
        with self.scoped() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM discovery_observations").fetchone()[0],512)
            self.assertEqual(db.execute("SELECT count(*) FROM discovery_observations WHERE id=ANY(%s)",
                                        (receipts,)).fetchone()[0],3)
        request = dict(family="predictions",address=WALLET,period="week",observation_id=max(receipts))
        saved = store.save_observation(request)
        with self.scoped() as db:
            db.execute("DELETE FROM discovery_observations")
        self.assertEqual(store.save_observation(request), saved)
        with self.assertRaises(WorkspaceError):
            store.save_observation(dict(request, observation_id=min(receipts)))

    def test_bind_save_replay_edit_hide_and_preferences(self):
        scoped = self.scoped
        now=datetime.now(UTC)
        evidence=dict(address=WALLET,family="predictions",name="Same display",period="week",rank=7,
                      source=data.SOURCE,pnl="10",volume="0",observed_at=(now-timedelta(seconds=4)).isoformat(),stale=False)
        old=store.capture(evidence,"standing")
        with self.subTest(stage="observation replay"):
            self.assertEqual(old,store.capture(evidence,"standing"))
        arg=dict(address=WALLET,family="predictions",period="week",observation_id=old)
        for change in (dict(family="perps"),dict(address="0x"+"3"*40),dict(period="all"),dict(rank=2)):
            with self.assertRaises(WorkspaceError):
                store.save_observation(arg|change)
        newer=store.capture(dict(evidence,rank=8,observed_at=(now-timedelta(seconds=2)).isoformat()),"standing")
        with self.assertRaises(WorkspaceError):
            store.save_observation(arg)
        arg["observation_id"]=newer
        receipt=store.save_observation(arg)
        with self.subTest(stage="save replay"):
            self.assertEqual(store.save_observation(arg),receipt)
        budget=dict(family="predictions",address=WALLET,policy="hold_to_resolution",budget_usd="50.00",
                    entry_usd="2.50",status="insufficient_evidence",reason="No fresh book.",source="fixture",
                    observed_at=now.isoformat(),book=None)
        first_budget=store.capture(budget,"budget")
        attach=dict(address=WALLET,revision=1,observation_id=first_budget)
        with self.assertRaises(WorkspaceError):
            store.save_budget_review(dict(attach,observation_id=newer))
        attachment=store.save_budget_review(attach)
        self.assertEqual(store.save_budget_review(attach),attachment)
        second_budget=store.capture(dict(budget,entry_usd="5.00"),"budget")
        with self.assertRaises(WorkspaceError):
            store.save_budget_review(dict(attach,observation_id=second_budget))
        attachment=store.save_budget_review(dict(attach,revision=attachment["revision"],observation_id=second_budget))
        with scoped() as db:
            db.execute("DELETE FROM discovery_observations WHERE kind='budget'")
        latest=store.capture(dict(evidence,rank=10,observed_at=now.isoformat()),"standing")
        self.assertEqual(store.save_observation(arg),attachment)
        store.save_observation(dict(arg,observation_id=latest))
        draft=save_draft(dict(id=str(uuid4()),revision=0,name="My simulation",
                                address=WALLET,budget_usd="25",entry_usd="5",policy="hold_to_resolution"))
        with scoped() as db:
            linked=shadow_store.create(db,leader=WALLET,budget=Decimal("25"),entry=Decimal("5"),policy="hold_to_resolution",
                                       source="public",start_ms=NOW,draft=dict(id=draft["id"],revision=1,name=draft["name"]))
        links=store.workspace()["linked_runs"]
        with self.subTest(stage="saved links"):
            self.assertEqual(links,[dict(run_id=str(linked),draft_id=draft["id"],draft_revision=1,address=WALLET,
                                         name=draft["name"],source="public",start_ms=NOW)])
        edit=dict(address=WALLET,family="predictions",revision=attachment["revision"],label="My label",note="Observe for one week.",visible=False)
        store.edit_selection(edit)
        with self.subTest(stage="stale edit"), self.assertRaises(WorkspaceError):
            store.edit_selection(dict(edit,visible=True))
        same_address=store.capture(dict(evidence,family="combos"),"standing")
        store.save_observation(dict(arg,family="combos",observation_id=same_address))
        expired=store.capture(dict(evidence,period="day",observed_at=(now-timedelta(hours=1)).isoformat()),"standing")
        with self.assertRaises(WorkspaceError):
            store.save_observation(dict(arg,period="day",observation_id=expired))
        self.assertEqual(store.read_settings()["preferences"]["appearance"], "system")
        settings=store.update_settings(dict(revision=0,preferences=dict(time_zone="Asia/Tehran",appearance="dark")))
        self.assertEqual(store.read_settings()["preferences"]["appearance"], "dark")
        if (graphical.ROOT / "index.html").is_file():
            from tests.test_owner_backup import readiness_server, request
            with readiness_server() as port:
                code, html = request(port, "/")
                self.assertEqual(code, 200)
                self.assertEqual(html, (graphical.ROOT / "index.html").read_bytes())
                with patch.object(store, "connect", side_effect=OSError):
                    code, html = request(port, "/")
                    self.assertEqual(code, 200)
                    self.assertEqual(html, (graphical.ROOT / "index.html").read_bytes())
        store.update_settings(dict(revision=settings["revision"],preferences=dict(budget_usd="100")))
        with self.assertRaises(WorkspaceError):
            store.update_settings(dict(revision=settings["revision"],preferences=dict(time_zone="UTC")))
        state=store.workspace()
        saved=next(row for row in state["selections"] if row["family"]=="predictions")
        self.assertEqual((saved["evidence"]["rank"],saved["label"],saved["visible"]),(8,"My label",False))
        self.assertEqual(saved["first_budget_review"]["entry_usd"],"2.50")
        self.assertEqual(saved["budget_review"]["entry_usd"],"5.00")
        combo=next(row for row in state["selections"] if row["family"]=="combos")
        self.assertNotIn("budget_review",combo)
        hidden=store.edit_selection(dict(edit,revision=combo["revision"],family="combos"))
        store.edit_selection(dict(edit,revision=hidden["revision"],family="combos",visible=True))
        with self.subTest(stage="hidden selection"):
            self.assertFalse(next(x for x in store.workspace()["selections"] if x["family"]=="predictions")["visible"])
        self.assertTrue(next(x for x in store.workspace()["selections"] if x["family"]=="combos")["visible"])
        self.assertEqual(len(state["selections"]),2)
        self.assertEqual(state["preferences"]|{},dict(store.DEFAULT_PREFERENCES,time_zone="Asia/Tehran",appearance="dark",budget_usd="100.00"))
        self.assertEqual(state["drafts"],[draft])
