"""Verify the frozen public surface and real FastAPI operations without live providers."""

from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from hypothesis import given, strategies as st
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from polysia import diagnostics, discovery_workspace, web
from polysia.api import research
from polysia.api.export import document
from polysia.discovery_models import observation_identity
from tests.research_fixture import PublicObservations, WALLETS, draft

ORIGIN = "http://localhost"
EDIT = dict(family="predictions", address=WALLETS[0], revision=1, label="L" * 80, visible=True)


def assert_command_policy(case, paths):
    # Independent of the general manifest, even when a new endpoint is documented.
    for path, group in paths.items():
        if path.startswith(("/api/order", "/api/account-")):
            case.assertTrue(group, path)
    commands = {method.upper() + " " + path for path, group in paths.items()
                if path.startswith(("/api/order", "/api/account-")) for method in group}
    case.assertEqual(commands, {"GET /api/order-attention", "POST /api/orders", "POST /api/order-review",
                                "POST /api/order-approve", "POST /api/order-control", "POST /api/account-section"})


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = web.application(provider=PublicObservations)
        cls.client = cls.enterClassContext(TestClient(cls.app, base_url=ORIGIN, headers={"origin": ORIGIN}))

    def test_preview_prose_cannot_set_review_identity(self):
        from polysia.drafts import with_preview
        from polysia.strategy_models import DraftCreate
        from polysia.strategy_terms import terms_id

        value = DraftCreate.model_validate(draft()).model_dump(exclude_unset=True)
        expected = terms_id(value)
        with patch("polysia.drafts.describe", return_value="Presentation only"):
            self.assertEqual(with_preview(value), dict(value, terms_id=expected, preview="Presentation only"))
        self.assertNotEqual(terms_id(value | {"entry_usd": "1.01"}), expected)

    def test_search_admission_and_tape_boundaries(self):
        from polysia.api.models import StartSearch
        from polysia.api.shared import read_tape
        from polysia.errors import WorkspaceError
        from polysia.search_contract import check_grant

        key = "a586336b-aafc-461d-bcbe-8d15e082102b"
        base = dict(action="start", lifetime=key, reference=key, units=3, cycles=1, minutes=1)
        trial = dict(policy="hold_to_resolution", budget_usd="1", entry_usd="1", max_runs=24)
        scheduled = dict(units=10, cycles=3, minutes=5, enrich=True, settlements=True, trial=trial)
        for change in ({}, scheduled, dict(units=12960, cycles=2160, minutes=129600)):
            check_grant(StartSearch(**(base | change)))
        for change in (dict(units=2), dict(units=12961), dict(cycles=2161), dict(minutes=129601),
                       dict(trial=None), dict(enrich=None), dict(trial=trial | {"max_runs": 25})):
            with self.subTest(change=change), self.assertRaises(ValueError):
                StartSearch(**(base | change))
        for change in (dict(settlements=True), dict(units=7, cycles=2, minutes=3, enrich=True),
                       scheduled | {"minutes": 4}, scheduled | {"units": 9}, scheduled | {"units": 8},
                       scheduled | {"enrich": False}, scheduled | {"settlements": False}):
            with self.subTest(change=change), self.assertRaises(WorkspaceError):
                check_grant(StartSearch(**(base | change)))
        text = '"' + "β" * 131071 + '"'
        self.assertEqual(read_tape(text), text[1:-1])
        with self.assertRaises(WorkspaceError):
            read_tape(text + " ")

    def test_shortlist_rejects_impossible_scope_before_publication_or_provider(self):
        address = "0x" + "a" * 40
        point = dict(reference="a586336b-aafc-461d-bcbe-8d15e082102b", cycle=2, revision="a" * 64)
        body = dict(addresses=[address], budget_usd="5", entry_usd="5.00", policy="hold_to_resolution")
        later = dict(cycle=2, revision="b" * 64)
        with (patch("polysia.discovery_search.review") as review, patch("polysia.discovery_search.connect") as db,
              patch("polysia.explore.market_sample") as provider):
            for change, status in (
                (dict(source=point, addresses=[address, "0x" + "A" * 40]), 400),
                (dict(source=point, addresses=[]), 400), (dict(source=point, entry_usd="5.01"), 400),
                (dict(later=later), 400), (dict(source=point, later=later), 409),
                (dict(source=point | {"cycle": 3}, later=later), 409),
            ):
                with self.subTest(change=change):
                    response = self.client.post("/api/research-shortlist", json=body | change)
                    self.assertEqual(response.status_code, status, response.text)
            review.assert_not_called()
            db.assert_not_called()
            provider.assert_not_called()

    def test_missing_engine_metadata_keeps_the_sdk_identity(self):
        from polysia import foundation
        from importlib.metadata import MetadataNotFound, PackageNotFoundError

        for failure in (PackageNotFoundError(), MetadataNotFound(), KeyError("Version")):
            with patch.object(foundation, "version", side_effect=[failure, "sdk"]):
                release = foundation.installed_release.__wrapped__()
                self.assertEqual(release["packages"], {"nautilus-trader": None, "polymarket-client": "sdk"})

    def test_matching_disabled_refuses_release_health_with_usable_core(self):
        from polysia import foundation

        state = dict(application="polysia", environment="polysia-qa", mode="shadow", live_enabled=False,
                     ready=True, core_ready=True, release=foundation.installed_release(), database="19",
                     schema=foundation.SCHEMA_VERSION, python="3")
        with patch.object(foundation, "status", return_value=state), patch.dict("os.environ", POLYSIA_MATCHING_DISABLED="0"):
            healthy = self.client.get("/health")
            self.assertEqual(healthy.status_code, 200)
            self.assertTrue(healthy.json()["ready"])
            self.assertEqual(healthy.json()["schema"], foundation.SCHEMA_VERSION)
        with patch.object(foundation, "status", return_value=state), patch.dict("os.environ", POLYSIA_MATCHING_DISABLED="1"):
            reply = self.client.get("/health")
            self.assertEqual(reply.status_code, 503)
            self.assertTrue(reply.json()["core_ready"])
            self.assertEqual(reply.json()["matching"], "unavailable")
            self.assertEqual(reply.json()["diagnostic"]["reason"], "matching_unavailable")

    def test_readiness_requires_the_installed_schema(self):
        from unittest.mock import Mock
        from polysia.foundation import storage_status

        db = Mock()
        db.execute.return_value.fetchall.return_value = []
        for version in (16, 15, 14, 999):
            db.execute.return_value.fetchone.return_value = ([version], True, True, True, True)
            expected = dict(ready=True, schema=16) if version == 16 else dict(ready=False, schema=version, error="schema_mismatch")
            self.assertEqual(storage_status(db), expected)

    def test_baseline_surface_distinct_registration_and_finite_scopes(self):
        paths = document()["paths"]
        methods = sorted(method.upper() + " " + path for path, group in paths.items() for method in group)
        reviewed = Path(__file__).with_name("http-surface.txt").read_text().splitlines()
        self.assertCountEqual(methods, reviewed)
        assert_command_policy(self, paths)
        route = research.router.routes[0]
        with (
            patch.object(research.router, "routes", [*research.router.routes, route]),
            self.assertRaises(ValueError),
        ):
            web.application()
        with patch.object(diagnostics, "_enqueue"):
            for path, group in paths.items():
                for method, op in group.items():
                    with self.subTest(path=path):
                        self.assertTrue(op["x-effect"])
                        self.assertIn("400", op["responses"])
                        self.assertNotIn("422", op["responses"])
                        response = self.client.request(method, path, headers={"host": "untrusted.invalid"})
                        self.assertEqual(response.status_code, 403)
                        detail = response.json()["diagnostic"]
                        self.assertEqual(detail["scope"], op["operationId"])
                        self.assertEqual(detail["reference"], response.headers["X-PolySia-Reference"])
            for path in ("/docs", "/redoc", "/openapi.json", "/api/workspace/", "/api/private-marker"):
                response = self.client.get(path, follow_redirects=False)
                self.assertEqual(response.status_code, 404)
                self.assertNotIn("private-marker", response.text)
                if path.startswith("/api/"):
                    self.assertEqual(response.json()["diagnostic"]["scope"], "other")

    def test_only_draft_input_can_normalize_wallet_identity(self):
        from polysia.strategy_models import DraftCreate, PersistedDraft

        mixed = "0x" + "aB" * 20
        created = DraftCreate.model_validate(dict(draft(), address=mixed))
        self.assertEqual(created.address, mixed.lower())
        saved = dict(created.model_dump(exclude_unset=True), revision=1, edit_base="a" * 64, terms_id="b" * 64, preview="Ready")
        self.assertEqual(PersistedDraft.model_validate(saved).address, mixed.lower())
        del saved["address"]
        for invalid in ({}, {"address": mixed}, {"address": "0x1234"}):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                PersistedDraft.model_validate(saved | invalid)

    def test_asset_etag_tracks_current_bytes_at_the_same_url(self):
        url = "/assets/check-abcdef12.js"
        with TemporaryDirectory() as root, patch.object(self.app.state, "assets", Path(root)):
            asset = Path(root) / url.lstrip("/")
            asset.parent.mkdir()
            asset.write_bytes(b"A")
            first = self.client.get(url)
            tag = f'"{sha256(b"A").hexdigest()}"'
            self.assertEqual((first.status_code, first.content, first.headers["etag"]), (200, b"A", tag))

            headers = {"If-None-Match": tag}
            cached = self.client.get(url, headers=headers)
            self.assertEqual((cached.status_code, cached.content), (304, b""))

            asset.write_bytes(b"B")
            changed = self.client.get(url, headers=headers)
            self.assertEqual((changed.status_code, changed.content), (200, b"B"))
            self.assertEqual(changed.headers["etag"], f'"{sha256(b"B").hexdigest()}"')

            asset.unlink()
            self.assertEqual(self.client.get(url, headers=headers).status_code, 404)

    def test_guards_before_capability(self):
        for headers in (
            [("host", "localhost"), ("host", "localhost")],
            [("origin", ORIGIN), ("origin", ORIGIN)],
            [("transfer-encoding", "chunked")],
            [("content-type", "application/json"), ("content-type", "text/plain")],
            [("content-length", "2"), ("content-length", "2")],
        ):
            response = self.client.post("/api/preview", content=b"{}", headers=headers)
            self.assertIn(response.status_code, (400, 403))
        for payload in (b'{"x":"\xc3"}', b'{"revision":0,"preferences":{"a":1,"a":2}}', b'{"x":NaN}'):
            self.assertEqual(
                self.client.post(
                    "/api/settings", content=payload, headers={"content-type": "application/json"}
                ).status_code,
                400,
            )
        for query in ("term=a&term=b", "term=%C3", "term=%ZZ", "term=%20a%20", "term=ok&other=1"):
            self.assertEqual(self.client.get("/api/explore-search?" + query).status_code, 400)
        self.assertEqual(self.client.get("/api/explore-search?term=" + "x" * 8192).status_code, 414)
        self.assertEqual(self.client.get("/api/explore-search?term=As").status_code, 200)
        marker = "0"*64
        with patch.object(research.explore, "profile_search") as profiles, \
                patch.object(discovery_workspace, "edit_selection") as edits:
            for term in (marker, "@"+marker, "0x"+marker, "@0x"+marker, "https://polymarket.com/@"+marker):
                refused = self.client.get("/api/explore-search", params={"term":term})
                self.assertEqual(refused.status_code, 400)
                self.assertNotIn(marker, refused.text)
            for fields in (dict(label=marker), dict(note="keep 0x"+marker), dict(note="passphrase=fixture")):
                refused = self.client.post("/api/selection-edit", json=EDIT | dict(note="") | fields)
                self.assertEqual(refused.status_code, 400)
                self.assertNotIn(marker, refused.text)
            profiles.assert_not_called()
            edits.assert_not_called()
        for sort, expected in (("volume", 400), ("pnl", 200)):
            reply = self.client.get("/api/explore-board?family=combos&sort=" + sort)
            self.assertEqual(reply.status_code, expected, reply.text[:150])
        with patch.object(
            discovery_workspace,
            "update_settings",
            return_value={
                "revision": 1,
                "preferences": discovery_workspace.DEFAULT_PREFERENCES,
                "period": "week",
            },
        ) as change:
            self.assertEqual(self.client.post("/api/settings", json={"revision": 0}).status_code, 400)
            self.assertEqual(
                self.client.post("/api/settings", json={"revision": 0, "period": "week"}).status_code, 200
            )
            change.assert_called_once()
            for value in (None, False, "dense", "Compact", {"viewer": "other"}):
                body = {"revision": 0, "preferences": {"table_spacing": value}}
                self.assertEqual(self.client.post("/api/settings", json=body).status_code, 400)
            change.assert_called_once()
            for value in ("auto", "compact", "standard"):
                body = {"revision": 0, "preferences": {"table_spacing": value}}
                self.assertEqual(self.client.post("/api/settings", json=body).status_code, 200)
                change.assert_called_with(body)

            view = dict(order=["wallet","markets"], hidden=["wallet"], pinned="markets",
                        sort=None, descending=False, widths={"markets":162})
            def submit(layout):
                return self.client.post("/api/settings", json=dict(revision=0,preferences=dict(
                    discovery_layout=dict(predictions_advanced=layout))))
            self.assertEqual(submit(view).status_code,200)
            calls = change.call_count
            for bad in (dict(order=["markets"]*2),dict(pinned="wallet"),dict(hidden=["markets"]),
                        dict(widths={"markets":False}),dict(widths={"markets":481}),
                        dict(sort="score"),dict(held=False)):
                self.assertEqual(submit(view|bad).status_code,400)
            self.assertEqual(change.call_count,calls)
            from typing import get_args
            from polysia.discovery_models import DiscoveryField, stored_layout
            old = view | dict(order=["retired","wallet","markets"],sort="retired")
            saved = stored_layout(dict(predictions_advanced=old))["predictions_advanced"]
            self.assertEqual(set(saved["order"]), set(get_args(DiscoveryField)))
            self.assertEqual(saved["pinned"], "markets")
            self.assertEqual(saved["widths"], {"markets": 162})
            self.assertEqual(stored_layout({"predictions_advanced": saved})["predictions_advanced"], saved)
            self.assertIsNone(saved["sort"])
            self.assertEqual([x for x in saved["order"] if x not in saved["hidden"]],["markets"])

    @given(st.sampled_from(["G", "é", "🌔"]), st.integers(960, 1001), st.integers(79, 81))
    def test_utf8_request_limits(self, character, count, label):
        value = dict(EDIT, note=character * count, label="L" * label)
        payload = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()
        expected = 413 if len(payload) > 4096 else 400 if label > 80 or count > 1000 else 200
        receipt = dict(address=WALLETS[0], family="predictions", name="A", revision=2, visible=True)
        with (
            patch.object(diagnostics, "_enqueue"),
            patch.object(discovery_workspace, "edit_selection", return_value=receipt) as edit,
        ):
            result = self.client.post(
                "/api/selection-edit", content=payload, headers={"content-type": "application/json"}
            )
            self.assertEqual(result.status_code, expected)
            if expected == 200:
                edit.assert_called_once_with(value)
            else:
                edit.assert_not_called()

    def test_one_unsupported_trade_cannot_qualify_or_suppress_siblings(self):
        for field, raw, expected in (
            ("price", "0.4000000000000000001", "unsupported_precision"),
            ("price", "1E-82", "invalid"),
            ("price", "-0.1", "invalid"),
            ("shares", "-1", "invalid"),
            ("shares", "0", "invalid"),
            ("shares", "0.500000001", "unsupported_precision"),
            ("shares", "0.500000000", "fit"),
        ):
            class Mixed(PublicObservations):
                def list_activity(self, *, user, **query):
                    page = super().list_activity(user=user, **query)
                    if user == WALLETS[1]:
                        page.items[0] = page.items[0].model_copy(update={field: Decimal(raw)})
                    return page

                async def get_order_book(self, *, asset_id):
                    book = await super().get_order_book(asset_id=asset_id)
                    book.asks = (await super().get_order_book(asset_id="1")).asks
                    if asset_id == "3":
                        book.asks[0].size = Decimal(0)
                    return book

            with (
                self.subTest(field=field, token=raw),
                patch.object(discovery_workspace, "capture", side_effect=observation_identity) as capture,
                TestClient(web.application(provider=Mixed), base_url=ORIGIN) as client,
            ):
                response = client.post(
                    "/api/research-shortlist",
                    headers={"Origin": ORIGIN, "X-PolySia-Entry-Illustrations": "1"},
                    json=dict(addresses=WALLETS, budget_usd="50.00", entry_usd="5.00", policy="hold_to_resolution"),
                )
                self.assertEqual(response.status_code, 200)
                rows = response.json()["results"]
                self.assertEqual([r["address"] for r in rows], list(WALLETS))
                self.assertEqual([r["reason_code"] for r in rows], ["fit", expected, "depth"])
                self.assertEqual([bool(r["entry_quote"]) for r in rows], [True, expected == "fit", False])
                self.assertEqual(capture.call_count, 2 if expected == "invalid" else 3)
                if expected == "unsupported_precision":
                    self.assertEqual(rows[1]["projection"]["sample"][field], raw)

    def test_identity_excludes_wording_only(self):
        data = dict(
            address=WALLETS[0],
            decision_ms=100,
            status="no_match",
            reason_code="minimum",
            source_id="predictions_activity_clob",
            source_version=2,
            entry_usd="1",
            reason="Original",
            primary_reason="Primary",
            sample=dict(price="0.5", reason="Text"),
        )
        digest = observation_identity(data, "budget")
        changed = dict(
            data, source="Provider", reason="Translation", primary_reason="Heading",
            sample=dict(price="0.5", reason="Words", source="Provider")
        )
        self.assertEqual(digest, observation_identity(changed, "budget"))
        for edit in (
            dict(address=WALLETS[1]),
            dict(decision_ms=101),
            dict(reason_code="unavailable"),
            dict(source_id="other"),
            dict(source_version=3),
            dict(status="observed_fit"),
            dict(entry_usd="2"),
            dict(sample=dict(price="0.51")),
        ):
            self.assertNotEqual(digest, observation_identity(data | edit, "budget"))
        metric = dict(id="pnl", unit="USD", meaning="Profit")

        def standing(**edit):
            return observation_identity(dict(definitions=dict(pnl=metric | edit)), "standing")

        self.assertEqual(standing(), standing(meaning="Profit or loss"))
        self.assertNotEqual(standing(), standing(unit="percent"))
        self.assertNotEqual(standing(), standing(id="volume"))

    def test_overlapping_shortlists_keep_request_context_and_separate_provider_lifetimes(self):
        signals, metrics, spans = TracerProvider(), MeterProvider(), InMemorySpanExporter()
        self.addCleanup(signals.shutdown)
        self.addCleanup(metrics.shutdown)
        signals.add_span_processor(SimpleSpanProcessor(spans))
        closed = []
        gate = Barrier(4)

        class Provider(PublicObservations):
            async def __aenter__(self):
                gate.wait(timeout=5)
                return self

            async def __aexit__(self, *args):
                closed.append(self)

        class Other(Provider):
            environment = object()

        app = web.application()

        def issue(policy, identity):
            body = dict(addresses=WALLETS[:2], budget_usd="50", entry_usd="5", policy=policy)
            reply = client.post(
                "/api/research-shortlist", json=body, headers={"origin": ORIGIN, "x-qa": identity}
            )
            self.assertEqual(reply.status_code, 200, reply.text[:120])
            self.assertEqual(len(reply.json()["results"]), 2)
            self.assertTrue(all("entry_quote" not in row for row in reply.json()["results"]))
            return reply.headers["X-PolySia-Reference"]

        def factory(request: web.Request):
            return Provider if request.headers["x-qa"] == "one" else Other

        app.dependency_overrides[web.public_provider] = factory
        with (
            patch.object(diagnostics, "_signals", diagnostics.instruments(signals, metrics)),
            patch.object(diagnostics, "_enqueue") as events,
            patch.object(discovery_workspace, "capture", return_value="a" * 64) as captures,
            TestClient(app, base_url=ORIGIN) as client,
            ThreadPoolExecutor(2) as pool,
        ):
            refs = list(pool.map(issue, ["hold_to_resolution"] * 2, ["one", "two"]))
        self.assertEqual((len(closed), captures.call_count, len(set(refs))), (4, 4, 2))
        records = [call.args[0] for call in events.call_args_list]
        collected = spans.get_finished_spans()
        for reference in refs:
            trace = {event["trace_id"] for event in records if event["reference"] == reference}
            self.assertEqual(len(trace), 1)
            chain = [span for span in collected if format(span.context.trace_id, "032x") in trace]
            (root,) = [span for span in chain if span.parent is None]
            children = [span for span in chain if span.parent and span.parent.span_id == root.context.span_id]
            self.assertEqual([s.name for s in children], ["provider.public_read"] * 2)
        self.assertIsNone(diagnostics.reference())
