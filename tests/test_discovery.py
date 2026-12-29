"""M1 public data boundary, faithful preview, and workspace persistence checks."""
from tests.research_fixture import draft, save_draft, save_selection, scoped_workspace

from concurrent.futures import ThreadPoolExecutor
from functools import partial
from fastapi.testclient import TestClient
import json
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch
from uuid import uuid4

from psycopg import sql
from polymarket.errors import TransportError
from polymarket.models.data.leaderboard import TraderLeaderboardEntry

from polysia import web, discovery_data as data, discovery_schema, discovery_workspace as store, drafts
from polysia.foundation import connect
from polysia.strategy_models import DraftInput
from polysia.errors import Failure, WorkspaceError
from tests.qa_database import database_enabled


ADDRESS = "0x" + "1" * 40


class DiscoveryTests(unittest.TestCase):
    def request(self, method, path, body=b"", host="127.0.0.1:8000", origin="http://127.0.0.1:8000"):
        headers = {"Host": host, "Content-Type": "application/json"}
        if origin is not None:
            headers["Origin"] = origin
        response = TestClient(web.application(), base_url="http://127.0.0.1:8000").request(
            method, path, headers=headers, content=body)
        return response.status_code, response.json()

    def test_browser_history_and_api_query_limits_are_distinct(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        with TemporaryDirectory() as root:
            Path(root, "index.html").write_text("installed")
            client = TestClient(web.application(assets_root=Path(root)), base_url="http://localhost")
            params = "?family=predictions&period=week&sort=pnl&category=overall&cursor=next&tool=builder"
            with patch.object(store, "initial_appearance", return_value="system"):
                self.assertEqual(client.get("/" + params).text, "installed")
            self.assertEqual(client.get("/api/explore-board" + params).status_code, 400)

    def test_exact_budget_and_preview(self):
        body = draft()
        status, answer = self.request("POST", "/api/preview", json.dumps(body).encode())
        self.assertEqual(status, 200)
        from polysia.strategy_terms import terms_id
        expected_base = dict(body, budget_usd="75.00")
        for key in ("budget_usd", "entry_usd", "policy", "address"):
            self.assertEqual(answer["base"][key], expected_base[key], key)
        self.assertEqual(answer["terms_id"], terms_id(expected_base))
        self.assertEqual(answer["rules"]["policy"], "hold_to_resolution")
        self.assertIsNone(answer["rules"].get("sale_limits"))
        for expected in (ADDRESS, "First strategy", "$75.00", "$5.25"):
            self.assertIn(expected, answer["preview"])
        changed = dict(body, budget_usd="70", review=answer["review"])
        code, refusal = self.request("POST","/api/draft",json.dumps(changed).encode())
        self.assertEqual((code,refusal["diagnostic"]["reason"]),(400,"preview_changed"))
        for entry in ("75.01", "1.001", "-0.01", 1.01, "NaN", "1e2", "0"):
            with self.subTest(entry=entry):
                body["entry_usd"] = entry
                self.assertEqual(self.request("POST", "/api/preview", json.dumps(body).encode())[0], 400)

        for revision in (-1, True, "1", 1.0, 1.1, 2147483647, 0, 1, 2147483646):
            body = dict(draft(), revision=revision)
            expected = 200 if type(revision) is int and revision == 0 else 400
            self.assertEqual(self.request("POST", "/api/preview", json.dumps(body).encode())[0], expected)
            expected = 409 if type(revision) is int and 0 < revision < 2147483647 else 400
            self.assertEqual(self.request("POST", "/api/preview", json.dumps(dict(body, edit_base="a"*64)).encode())[0], expected)

    def test_semantic_exit_policy_changes_preview_and_rejects_unknown_rules(self):
        missing_policy = draft()
        del missing_policy["policy"]
        for path in ("/api/preview", "/api/draft"):
            self.assertEqual(self.request("POST", path, json.dumps(missing_policy).encode())[0], 400)
        for version in (2, 4, "3", True, 3.0):
            body = dict(draft(), policy=version)
            with self.subTest(version=version):
                self.assertEqual(self.request("POST", "/api/preview", json.dumps(body).encode())[0], 400)
        from polysia.strategy_terms import terms_id
        from polysia.shadow_capacity import sale_capacity
        body = dict(draft(), policy="exit_on_later_sale")
        status, response = self.request("POST", "/api/preview", json.dumps(body).encode())
        self.assertEqual(status, 200)
        self.assertEqual(response["base"]["policy"], body["policy"])
        self.assertEqual(response["rules"]["policy"], body["policy"])
        self.assertEqual(response["rules"]["sale_limits"], sale_capacity())
        self.assertEqual(response["terms_id"], terms_id(dict(body, budget_usd="75.00")))
        self.assertNotEqual(response["terms_id"], terms_id(dict(body, budget_usd="75.00", policy="hold_to_resolution")))

    def test_mutation_requires_http_loopback_origin_and_host(self):
        for origin, host in [(None, "localhost"), ("https://localhost", "localhost"),
                             ("http://example.test", "localhost"), ("http://example.test", "example.test"),
                             ("http://localhost:8001", "localhost:8000")]:
            with self.subTest(origin=origin, host=host):
                self.assertEqual(self.request("POST", "/api/settings", b"{}", host, origin)[0], 403)
        self.assertEqual(self.request("GET", "/api/workspace", host="example.test")[0], 403)

    def test_reject_ambiguous_size_and_fields(self):
        self.assertEqual(self.request("POST", "/api/settings", b'{"revision":0,"revision":0,"period":"day"}')[0], 400)
        self.assertEqual(self.request("POST", "/api/settings", b"x" * 4097)[0], 413)
        for url in ("/api/explore-board?family=predictions&period=week&period=all&sort=pnl",
                    "/api/explore-wallet?family=predictions&period=week&address=x",
                    "/api/explore-detail?family=predictions&panel=statistics&address=x"):
            with self.subTest(url=url):
                self.assertEqual(self.request("GET", url)[0], 400)

    def test_cache_on_outage_retains_provenance_and_expires(self):
        async def fetch(client):
            return {"rows": []}

        async def unavailable(client):
            raise TransportError("test outage")

        key = ("test", str(uuid4()))
        with patch.object(data, "monotonic", return_value=100):
            initial = data.public_read(key, fetch)
        with patch.object(data, "monotonic", return_value=190):
            fallback = data.public_read(key, unavailable)
        self.assertEqual(fallback, dict(initial, stale=True))
        with patch.object(data, "monotonic", return_value=4000), self.assertRaises(WorkspaceError):
            data.public_read(key, unavailable)

    def test_scoped_board_reuses_the_default_category_and_refuses_foreign_cursors(self):
        entry = TraderLeaderboardEntry.model_validate(dict(
            wallet=ADDRESS, rank=7, pnl="0", volume="5.10", verified=False))
        page = SimpleNamespace(items=[entry], next_cursor="next page", limit_reached=False)
        with patch.dict(data._cache, clear=True), patch.object(data, "public_client") as session:
            client = session.return_value.__aenter__.return_value
            client.list_trader_leaderboard = Mock()
            client.list_trader_leaderboard.return_value.first_page = AsyncMock(return_value=page)
            board = "/api/explore-board?family=predictions&sort=pnl"
            for query in ("&period=week", "&period=week&category=overall"):
                with self.subTest(query=query):
                    status, page = self.request("GET", board + query)
                    self.assertEqual(status, 200)
                    self.assertEqual((page["category"], page["stale"], page["next_cursor"]),
                                     ("overall", False, "next page"))
                    self.assertEqual((page["rows"][0]["address"], page["rows"][0]["rank"]), (ADDRESS, 7))
            self.assertEqual(self.request("GET", board + "&period=week&cursor=next%0Apage")[0], 400)
            self.assertEqual(self.request("GET", board + "&period=day&cursor=next+page")[0], 409)
            client.list_trader_leaderboard.assert_called_once_with(
                category="overall", window="week", sort_by="PNL", page_size=data.PAGE_SIZE)

    def test_current_views_distinguish_missing_from_failed_and_zero(self):
        wallet = "/api/explore-wallet?family=predictions&period=week&address=" + ADDRESS
        panel = "/api/explore-detail?family=predictions&panel=statistics&address=" + ADDRESS
        page = dict(source=data.SOURCE, observed_at="2026-01-01T12:00:00Z", stale=False)
        outage = WorkspaceError(Failure.UNAVAILABLE, "outage")
        stats = dict(page, available=True, markets_traded=0, trade_count=0, biggest_win=None)
        with patch("polysia.explore.standing", side_effect=outage), patch.object(data, "profile_stats", return_value=stats):
            code, failed = self.request("GET", wallet)
            self.assertEqual(code, 503)
            self.assertNotIn("rows", failed)
            code, values = self.request("GET", panel)
            self.assertEqual(code, 200)
            self.assertEqual([row["value"] for row in values["rows"]], ["0", "0", None])
        with patch.object(data, "profile_stats", side_effect=outage), \
                patch("polysia.explore.standing", return_value=dict(page, rows=[])), \
                patch("polysia.explore.capture_if_available", return_value=None):
            code, failed = self.request("GET", panel)
            self.assertEqual(code, 503)
            self.assertNotIn("rows", failed)
            code, empty = self.request("GET", wallet)
            self.assertEqual((code, empty["rows"], empty["projection"]), (200, [], None))
        with patch.object(data, "profile_stats", return_value=dict(page, available=False)):
            code, absent = self.request("GET", panel)
            self.assertEqual((code, absent["rows"]), (200, []))
            self.assertTrue(absent["reason"])


@unittest.skipUnless(database_enabled("POLYSIA_TEST_DATABASE"), "Requires PostgreSQL test workspace")
class PostgresTests(unittest.TestCase):
    """Create and drop only this test's newly generated disposable schema."""

    def test_revision_and_first_observation_across_connections(self):
        schema = sql.Identifier("discovery_test_" + uuid4().hex)

        scoped = partial(scoped_workspace, schema)

        with connect() as db:
            db.execute(sql.SQL("CREATE SCHEMA {}").format(schema))
        self.addCleanup(self.drop, schema)
        with patch.object(store, "connect", scoped), patch.object(drafts, "connect", scoped):
            with scoped() as db:
                discovery_schema.create_schema(db)
                from polysia import shadow_store
                shadow_store.create_schema(db)
            body = DraftInput.model_validate(draft()).model_dump(exclude_unset=True)
            with self.assertRaises(WorkspaceError):
                save_draft(body)
            first = {"name": "Public observation", "address": ADDRESS, "period": "week", "rank": 4}
            save_selection(first)
            save_selection(dict(first, rank=7))
            saved = save_draft(body)
            with self.assertRaises(WorkspaceError):
                save_draft(body)
            edit = dict(body, revision=saved["revision"], edit_base=saved["edit_base"], budget_usd="50.00")

            def save_once():
                try:
                    return save_draft(edit)["revision"]
                except WorkspaceError as error:
                    return error.kind

            with ThreadPoolExecutor(max_workers=2) as pool:
                self.assertCountEqual([task.result() for task in [pool.submit(save_once), pool.submit(save_once)]],
                                      [2, Failure.CONFLICT])
            self.assertEqual(store.update_settings({"period":"day", "revision":0}), {"period": "day", "revision": 1, "preferences":store.DEFAULT_PREFERENCES})
            with self.assertRaises(WorkspaceError):
                store.update_settings({"period":"all","revision":0})
            with patch.object(store, "saved_drafts", side_effect=ValueError("broken draft")):
                with self.assertRaises(ValueError):
                    store.workspace()
                current = store.read_settings()
                self.assertEqual(current["change"]["previous"]["period"], "week")
                self.assertEqual(store.update_settings(dict(revision=1,period="day"))["revision"], 1)
                command = str(uuid4())
                patch_values = dict(revision=1,preferences={"operations_refresh":"reduced"})
                store.update_settings(dict(patch_values,command=command))
                for identity in (command,str(uuid4())):
                    with self.assertRaises(WorkspaceError):
                        store.update_settings(dict(patch_values,command=identity))
                self.assertEqual(store.read_settings()["command"],command)
                change = store.read_settings()["change"]
                self.assertEqual(change["keys"], ["operations_refresh"])
                self.assertEqual(change["earlier"]["period"],
                                 dict(revision=1,changed_at=current["change"]["changed_at"]))
                self.assertEqual(change["earlier"]["time_zone"],dict(revision=0,changed_at=None))
                self.assertNotIn("operations_refresh",change["earlier"])
                store.update_settings(dict(revision=2,preferences=change["previous"]["preferences"]))
                recovered = store.read_settings()
                self.assertEqual(recovered["preferences"]["operations_refresh"],"normal")
                self.assertEqual(recovered["change"]["previous"]["command"],command)
                self.assertEqual(recovered["change"]["previous"]["revision"],2)
                self.assertNotIn("change", recovered["change"]["previous"])
                self.assertEqual(recovered["change"]["earlier"],change["earlier"])
            workspace = store.workspace()
            self.assertEqual({k:workspace[k] for k in recovered}, recovered)
            self.assertEqual(workspace["period"], "day")
            self.assertEqual([{k:s["evidence"][k] for k in first} for s in workspace["selections"]], [first])
            self.assertEqual(len(workspace["drafts"]), 1)
            self.assertIn("$50.00", workspace["drafts"][0]["preview"])
            self.assertEqual(workspace["drafts"][0]["revision"], 2)

            current = dict(body, revision=2, edit_base=workspace["drafts"][0]["edit_base"])
            exit_draft = save_draft(dict(current, policy='exit_on_later_sale'))
            self.assertEqual(exit_draft["policy"], 'exit_on_later_sale')
            with self.assertRaises(WorkspaceError) as stale_revision:
                save_draft(current)
            self.assertEqual(stale_revision.exception.kind, Failure.CONFLICT)
            self.assertEqual(store.workspace()["drafts"][0]["policy"], 'exit_on_later_sale')
            duplicate = save_draft(dict(body, id=str(uuid4()), revision=0, policy='exit_on_later_sale'))
            self.assertNotEqual(duplicate["id"], exit_draft["id"])
            self.assertEqual(duplicate["revision"], 1)

    @staticmethod
    def drop(schema):
        with connect() as db:
            db.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(schema))
