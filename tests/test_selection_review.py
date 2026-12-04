"""Source-bound, ordinal-only selection review through the protected repository API."""

from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from email.message import Message
import json
import os
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

from polysia import workspace_api, discovery_data as data, discovery_schema as store, selection_review as review
from polysia.workspace_http import WorkspaceError


ADDR = "0x" + "5" * 40
T = datetime(2026, 3, 1, tzinfo=UTC)
def saved(**edits):
    return dict({"address":ADDR, "name":"Public fixture", "source":data.SOURCE, "period":"week",
                 "standing_scope":dict(data.PNL_RANK_SCOPE), "standing_observed_at":(T-timedelta(seconds=2)).isoformat(),
                 "standing_available":True, "standing_stale":False, "rank":12}, **edits)


def observed(rank=12, **edits):
    return dict({"rank":rank, "source":data.SOURCE, "observed_at":(T+timedelta(days=1)).isoformat(),
                 "available":True, "stale":False}, **edits)


def request(address, *, fields=""):
    handler = Mock(path="/api/selection-review?address="+address+fields)
    handler.headers = Message()
    handler.headers["Host"] = "127.0.0.1:19879"
    workspace_api.handle(handler, "GET", "/api/selection-review")
    status, _, body = handler.reply.call_args.args
    return status, json.loads(body)


class SelectionReview(unittest.TestCase):
    def test_strict_scope_legacy_and_dedicated_timestamp(self):
        for evidence, reason in [
            (saved(source="Polymarket Gamma public profile"),"baseline_scope"),
            (saved(standing_scope={**data.PNL_RANK_SCOPE,"category":"combos"}),"baseline_scope"),
            (saved(standing_scope={**data.PNL_RANK_SCOPE,"metric":"volume_rank"}),"baseline_scope"),
            (saved(address="0x"+"7"*40),"baseline_scope"), (saved(period="year"),"baseline_scope"),
            (saved(standing_observed_at=None, observed_at=T.isoformat()),"baseline_clock"),
            (saved(standing_observed_at=(T+timedelta(seconds=1)).isoformat()),"baseline_clock"),
            (saved(standing_stale=True),"baseline_rank"), (saved(rank=True),"baseline_rank"),
            (saved(rank=0),"baseline_rank"), (saved(rank=None),"baseline_rank"),
        ]:
            with self.subTest(reason=reason, evidence=evidence):
                baseline = review.saved_comparison(ADDR, T, evidence)
                self.assertEqual((baseline["status"],baseline["reason"]),("missing_evidence",reason))
                self.assertIsNone(baseline["rank_change"])
        legacy = saved(stats={}, stats_observed_at=(T-timedelta(days=5)).isoformat(), volume_rank=2, stale=False)
        for key in ("standing_scope","standing_stale","standing_available"):
            del legacy[key]
        old = review.saved_comparison(ADDR,T,legacy)
        self.assertEqual(old["context"]["provenance"], "legacy_trader_contract")
        self.assertEqual(old["baseline"]["observed_at"],legacy["standing_observed_at"])
        self.assertEqual(review.saved_comparison(ADDR,T,dict(legacy,stale=True))["reason"],"baseline_rank")

    def test_later_means_later_than_save_and_standing_clock(self):
        baseline = review.saved_comparison(ADDR,T,saved(stale=True)) # Only the profile is stale.
        cases = [
            (observed(3), "changed", "rank_changed", {"places":9,"direction":"toward_first"}),
            (observed(15), "changed", "rank_changed", {"places":3,"direction":"away_from_first"}),
            (observed(12), "unchanged", "rank_unchanged", None),
            (observed(12, observed_at=baseline["baseline"]["observed_at"]), "waiting", "awaiting_observation", None),
            (observed(11, observed_at=baseline["baseline"]["observed_at"]), "missing_evidence", "current_contract", None),
            (observed(11, observed_at=T.isoformat()), "waiting", "awaiting_observation", None),
            (observed(5, observed_at=(T-timedelta(days=4)).isoformat()), "missing_evidence", "current_contract", None),
            (observed(7, stale=True), "missing_evidence", "current_stale", None),
            (observed(None, available=False), "missing_evidence", "no_standing", None),
            (observed(None), "missing_evidence", "unranked", None),
            (observed(0), "missing_evidence", "current_contract", None),
            (observed(True), "missing_evidence", "current_contract", None),
            (observed(4,source="other"), "missing_evidence", "current_contract", None),
        ]
        for obs,state,reason,change in cases:
            with self.subTest(observation=obs):
                result = review.compare(baseline,obs)
                self.assertEqual((result["status"],result["reason"],result["rank_change"]), (state,reason,change))
                self.assertEqual(result["context"]["unit"],"ordinal")
                self.assertEqual(result["version"],1)

    def test_api_does_not_accept_scope_overrides_or_read_without_baseline(self):
        @contextmanager
        def db():
            obj = Mock()
            obj.execute.return_value.fetchone.return_value = None
            yield obj
        with patch.object(review,"connect",db), patch.object(data,"pnl_standing") as sdk:
            self.assertEqual(request(ADDR,fields="&period=month")[0],400)
            self.assertEqual(request(ADDR)[0],404)
            self.assertEqual(request("invalid")[0],400)
            sdk.assert_not_called()

    @unittest.skipUnless(os.getenv("POLYSIA_TEST_DATABASE")=="1","requires isolated PostgreSQL")
    def test_immutable_selection_draft_and_run_survive_reread_and_retry(self):
        from polysia.shadow import report
        from polysia.shadow_store import activate_draft
        address = "0x" + uuid4().hex + "00abcdef"
        store.save_selection(saved(address=address))
        store.save_selection(saved(address=address, period="all", rank=99))
        draft = store.save_draft(store.draft_definition(dict(id=str(uuid4()), revision=0, address=address,
                               name="Selection qualification", budget_usd="50", entry_usd="5", policy_version=1)))
        run = activate_draft(draft["id"], 1)
        before = store.workspace()
        account = report(run, export=True)
        for obs,expected in [(observed(rank=10,observed_at=(datetime.now(UTC)+timedelta(seconds=1)).isoformat()),"rank_changed"),
                             (WorkspaceError(503,"timeout"),"current_unavailable"),
                             (WorkspaceError(502,"wallet mismatch"),"current_contract")]:
            with patch.object(data, "pnl_standing",side_effect=[obs]) as sdk:
                status, result = request(address)
                self.assertEqual(status,200)
                self.assertEqual(result["reason"],expected)
                self.assertEqual(result["baseline"]["rank"],12)
                sdk.assert_called_once_with(address,"week")
        self.assertEqual(before,store.workspace())
        self.assertEqual(account,report(run,export=True))
