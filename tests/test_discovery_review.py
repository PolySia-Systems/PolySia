"""Known outcomes, membership and costs from raw, offline observations."""
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest import TestCase, skipUnless
from unittest.mock import patch
from uuid import uuid4

from polysia import discovery_data as data, discovery_peers as peers, discovery_review as review
from polysia import discovery_sample as sample, discovery_search as jobs
from polysia.foundation import connect
from tests.qa_database import database_enabled
from tests.research_fixture import Page, PublicObservations, WALLETS

A,B,C = WALLETS
DAY = 86400000
BASE = 1796000000000


def iso(stamp):
    return datetime.fromtimestamp(stamp/1000, UTC).isoformat()


def buy(who, i, when=BASE, price="0.40", outcome=0, group=None):
    return dict(address=who, name="Same name", asset=str(2*i+outcome), condition=f"0x{i:064x}",
                at=iso(when), side="BUY", event=group or f"topic-{i}", price=price,
                shares="10", transaction=f"0x{i+1000:064x}", outcome_index=outcome)


def frame(rows, wins, cutoff, used):
    boards = [dict(rows=[dict(address=B,rank=1)], period=p, stale=False, observed_at=iso(cutoff),
                   next_cursor=None) for p in sample.PERIODS]
    receipts = {r["condition"]:dict(payouts=["1","0"] if r["condition"] in wins else ["0","1"],
                resolved=iso(cutoff-1000),updated=iso(cutoff-500)) for r in rows}
    page = dict(rows=rows,more=True,rejected=0,observed_at=iso(cutoff),stale=False,
                settlements=dict(status="checked",outcomes=receipts,observed_at=iso(cutoff),queue=[],omitted=0))
    return [*boards,page],sample.cohort(boards,page),used,cutoff


class FixedDecisions(TestCase):
    def test_ordered_by_observation_not_uuid_or_later_payout(self):
        basis = dict(side="BUY",event_id="44",source_ms=BASE,asset="12",condition=f"0x{6:064x}",
                     outcome_index=0,complete=True,tags=["sport"],tags_complete=True,price="0.40",
                     market=dict(verified=True,status="open",basis="fixed",condition=f"0x{6:064x}",
                                 start_ms=BASE-2000,end_ms=BASE+9000,known_ms=BASE-100),
                     book=dict(ask_size="20",source_ms=BASE-1))
        for ids in [("a","z"),("z","a")]:
            first = dict(basis,id=ids[0])
            different = dict(basis,id=ids[1],price="0.95")
            self.assertFalse(peers.decisions([first,different]))
            self.assertFalse(peers.decisions([dict(first,source_until_ms=BASE+1),
                                             dict(different,source_ms=BASE+1)]))
            self.assertEqual(peers.decisions([first,dict(different,source_ms=BASE+1)]),
                             peers.decisions([first]))

    def test_holdout_reversal_linkage_missing_cases_and_equal_slots(self):
        old = [buy(A,1), buy(A,2), buy(A,3), buy(C,1,outcome=1), buy(B,2)]
        base = review.Frame(frame(old,{r["condition"] for r in old},BASE+10000,4))
        source = review.Publication(reference=str(uuid4()),cycle=1,revision=base.revision)
        call = review.Review(source=source, addresses=[A,C,B])
        original = review.report(call,base)
        self.assertEqual(original.picks[0],A)
        self.assertEqual((original.overlap[0].opposing,original.overlap[1].parallel),(1,1))
        self.assertEqual(original.controls[1].picks,[B])
        self.assertEqual(original.controls[3].eligible,0)
        self.assertEqual(original.profiles[0].direction.without_best,"1.20")
        self.assertEqual((original.population,original.outside), (3,2))
        later = [buy(A,4,BASE+DAY,group="topic-1"),buy(A,5,BASE+DAY),buy(A,6,BASE+DAY),
                 buy(A,7,BASE-1),buy(B,8,BASE+DAY)]
        for wins, verdict in [({r["condition"] for r in later},"repeated"),(set(),"contradicted")]:
            next_frame = frame(later,wins,BASE+DAY+10000,8)
            call.later=review.Later(cycle=2,revision=next_frame[1]["revision"])
            result = review.report(call,base,next_frame)
            self.assertEqual((result.prior_decision,result.profiles,result.picks),
                             (original.prior_decision,original.profiles,original.picks))
            check = next(t for t in result.checks if t.address==A)
            self.assertEqual((check.result,check.excluded,check.later.observed),(verdict,2,2))
            self.assertEqual(result.additional_attempts,4)
            self.assertEqual(next(t.result for t in result.checks if t.address==C),"unknown")
            for arm in result.controls:
                self.assertEqual(arm.unknown+arm.contradicted+arm.repeated+arm.unused,3)

    def test_scale_and_luck_do_not_create_skill(self):
        rows=[buy(A,i,price="0.95") for i in range(1,11)]
        good={r["condition"] for r in rows[:-1]}
        snapshots=[review.Frame(frame(records,good,BASE+2000,4)).profile(A)
                   for records in (rows,[dict(r,shares="1000") for r in rows])]
        self.assertEqual(snapshots[0].direction,snapshots[1].direction)
        track=snapshots[0].direction
        self.assertEqual((track.positive,track.gross,track.conclusion),(9,"-0.50","negative"))
        linked=[dict(r,event="one") for r in rows]
        same=review.Frame(frame(linked,good,BASE+2000,4)).profile(A).direction
        self.assertEqual((same.observed,same.ambiguous,same.gross),(1,1,None))
        self.assertEqual(review.Frame(frame([rows[0]],good,BASE+2000,4)).profile(A).direction.conclusion,
                         "insufficient")

    def test_resolution_rotation_dispute_and_unavailable_receipt(self):
        rows=[buy(A,i) for i in range(1,24)]
        page = dict(rows=rows)
        observed=[]
        class Source(PublicObservations):
            async def get_resolutions(self, *, condition_ids):
                observed.append(condition_ids)
                def claim(index, payout):
                    return SimpleNamespace(condition_id=condition_ids[index],status="resolved",was_disputed=False,
                        payouts=tuple(map(Decimal,payout)),resolved_at=datetime.fromisoformat(iso(BASE+10)),
                        last_updated_at=datetime.fromisoformat(iso(BASE+20)))
                return [claim(0,("1","0")),claim(0,("0","1")),claim(1,("0.25","0.75"))]
        with data.sdk_factory.set(Source):
            first=sample.settle(page,None,True)
            self.assertEqual(len(observed[0]),20)
            self.assertEqual(list(first["outcomes"]),[rows[1]["condition"]])
            self.assertIn(rows[0]["condition"],first["queue"])
            deferred=sample.settle(dict(rows=[]),dict(settlements=first),False)
            self.assertEqual((deferred["asked"],deferred["queue"]),(0,first["queue"]))
            sample.settle(dict(rows=[]),dict(settlements=deferred),True)
            self.assertEqual(observed[1][:3],[r["condition"] for r in rows[20:]])
            with patch.object(data,"public_read",side_effect=jobs.conflict()):
                self.assertEqual(sample.settle(page,None,True)["status"],"unavailable")

@skipUnless(database_enabled("POLYSIA_TEST_DATABASE"), "requires disposable PostgreSQL")
class ResearchJourney(TestCase):
    def test_from_sdk_to_saved_terms_and_explicit_shadow(self):
        from fastapi.testclient import TestClient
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
                self.assertTrue(jobs.read_limits.research_debit.get()(
                    db, lifetime, int(datetime.now(UTC).timestamp()*1000), 1))
            requests.append(part)

        class Source(PublicObservations):
            def list_trader_leaderboard(self, **kw):
                debit(kw["window"])
                return Page([SimpleNamespace(wallet=b, user_name="Board", pnl=Decimal(80),
                                             volume=Decimal(100), rank=1)])

            def list_trades(self, **kw):
                debit("buyers")
                return Page([SimpleNamespace(
                    wallet=w, name="Sample", timestamp=at-timedelta(days=i-10), size=Decimal(10),
                    price=Decimal("0.4"), side="BUY", event_slug=f"event-{i}", condition_id=f"0x{i:064x}",
                    asset_id=str(i), transaction_hash=f"0x{i+1000:064x}", outcome_index=0,
                ) for i, w in enumerate((a, a, a, b, c), 11)])

            async def get_resolutions(self, *, condition_ids):
                debit("outcomes")
                return [SimpleNamespace(condition_id=condition, status="resolved", was_disputed=False,
                        payouts=(Decimal(1), Decimal(0)), resolved_at=at-timedelta(minutes=2),
                        last_updated_at=at-timedelta(minutes=1)) for condition in condition_ids]

            async def get_trader_leaderboard_standing(self, **kw):
                requests.append("standing")
                return None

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

        headers = {"origin":"http://localhost", "X-PolySia-Tab":str(uuid4())}
        with data.sdk_factory.set(Source), TestClient(
            web.application(provider=Source), base_url="http://localhost", headers=headers
        ) as client:
            start = dict(reference=tag, lifetime=lifetime, action="start", cycles=3, minutes=8, units=12,
                         settlements=True)
            result = query("explore-sample", start)
            self.assertEqual(result["record"]["used"], 4)
            self.assertTrue(result["applied"]["settlements"])
            self.assertEqual(client.post("/api/explore-sample", json=dict(start, settlements=False)).status_code, 409)
            point = dict(reference=tag, cycle=1, revision=result["sample"]["revision"])
            report = query("research-review", dict(source=point, addresses=wallets))
            self.assertEqual((report["population"], report["outside"], report["picks"][0]), (3, 2, a))
            self.assertEqual(report["profiles"][0]["direction"]["conclusion"], "recurring")
            self.assertEqual(len(requests), 4)
            terms = dict(budget_usd="100.00", entry_usd="4.04", policy="hold_to_resolution")
            invalid = dict(terms, addresses=wallets, source=dict(point, revision="0"*64))
            self.assertEqual(client.post("/api/research-shortlist", json=invalid).status_code, 409)
            self.assertEqual(len(requests), 4)
            scope = dict(family="predictions", period="all", category="overall", address=a)
            row = query("explore-wallet", dict(scope, discovery=point["revision"]), get=True)
            saved = query("selection", dict(scope, observation_id=row["observation_id"]))
            budget = query("research-shortlist", dict(terms, addresses=wallets, source=point))
            self.assertEqual([r["reason_code"] for r in budget["results"]], ["fit","missing_book","adverse"])
            suggestions = [r["projection"]["suggestion"] for r in budget["results"]]
            self.assertEqual([s["action"] for s in suggestions], ["review_fixed","need_evidence","no_fit"])
            self.assertFalse(any(s["proposal"] for s in suggestions[1:]))
            token = budget["results"][0]["observation_id"]
            query("selection-budget", dict(address=a, revision=saved["revision"], observation_id=token))
            reads = requests.copy()
            draft = dict(suggestions[0]["proposal"], id=draft_id, revision=0, name="Observed fit")
            preview = query("preview", draft)
            self.assertEqual(preview["decision"]["observation_id"], token)
            edited = dict(draft, entry_usd="4.03")
            self.assertEqual(query("preview", edited)["decision"]["differences"], ["entry_usd"])
            self.assertIn(client.post("/api/draft", json=dict(edited, review=preview["review"])).status_code,
                          (400,409,422))
            created = query("draft", dict(draft, review=preview["review"]))
            key = dict(draft=draft_id, revision=1)
            receipt = query("draft-receipt", key, get=True)["receipt"]
            self.assertEqual(created["terms_id"], receipt["terms_id"])
            self.assertEqual(receipt["reference"], preview["save_reference"])
            reopened = next(d for d in query("workspace", get=True)["drafts"] if d["id"] == draft_id)
            checked = query("preview", {k:v for k,v in reopened.items() if k not in ("preview","terms_id")})
            self.assertEqual(checked["decision"]["differences"], [])
            with connect() as db:
                self.assertFalse(db.execute("SELECT id FROM shadow_runs WHERE config->>'leader'=%s", (a,)).fetchall())
            action = dict(key, review=checked["activation_review"])
            run = query("activate", action)
            activated.append(run["run"])
            self.assertEqual(run, query("activate", action))
            self.assertEqual(report, query("research-review", dict(source=point, addresses=wallets)))
            self.assertEqual(requests, reads)
            with jobs.locked() as (cur, _):
                cur.execute("""UPDATE discovery_searches SET scope=jsonb_set(scope,'{settlements}','false')
                               WHERE id=%s""", (tag,))
            self.assertEqual(client.post("/api/research-review", json=dict(source=point)).status_code, 409)
