"""Two independent consumers on the actual PostgreSQL admission boundary."""
import asyncio
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
import tempfile
from unittest import TestCase, skipUnless
from unittest.mock import patch
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from polysia import discovery_data, public_http, read_limits as limits, read_operator, web
from polysia.foundation import connect
from polysia.public_transport import Metered
from tests.qa_database import database_enabled


class EvidenceAge(TestCase):
    def test_server_restriction_lifetime_is_independent_of_wallet_tuning(self):
        async def venue(_):
            return dict(country="FI", region=None, blocked=False)
        with (patch.object(discovery_data, "FRESH_SECONDS", 1), patch.object(discovery_data, "_cache", OrderedDict()),
              patch.object(public_http, "restriction", side_effect=venue) as upstream,
              patch.object(discovery_data, "monotonic", side_effect=[0, 0, 0, 2, 2, 2])):
            async def fetch(_):
                return await upstream(None)
            with patch.object(public_http, "restriction", fetch):
                first = web.restriction()
                second = web.restriction()
        self.assertEqual(first["observed_at"], second["observed_at"])
        self.assertEqual(first["valid_seconds"], 60)
        self.assertEqual(upstream.await_count, 1)


@skipUnless(database_enabled("POLYSIA_TEST_DATABASE"), "requires isolated read policy")
class Limits(TestCase):
    def setUp(self):
        self.marker = tempfile.TemporaryDirectory()
        self.addCleanup(self.marker.cleanup)
        self.enterContext(patch.object(read_operator, "MARKER", Path(self.marker.name)/"operator"))
        self.tab = str(uuid4())
        self.headers = {"X-PolySia-Tab": self.tab}
        self.client = TestClient(web.application(), base_url="http://localhost", headers={"origin":"http://localhost"})
        self.addCleanup(self.client.close)
        self.initial = self.state()
        self.assertFalse(self.initial["permitted"])
        self.assertFalse(self.initial["held"])
        with connect() as db:
            self.saved = db.execute("SELECT caps,traffic,revision FROM read_policy").fetchone()
            db.execute("UPDATE read_policy SET traffic='{}',caps=%s", (Jsonb(dict(concurrency=None,budget=None)),))
        self.addCleanup(self.restore)
        self.references = []
        self.authorize()

    def authorize(self):
        read_operator.authorize(sha256(self.tab.encode()).hexdigest(), self.initial["lifetime"])

    def restore(self):
        with connect() as db:
            db.execute("DELETE FROM read_changes WHERE reference=ANY(%s::uuid[])", (self.references,))
            db.execute("UPDATE read_policy SET caps=%s,traffic=%s,revision=%s,held=false",
                       (Jsonb(self.saved[0]),Jsonb(self.saved[1]),self.saved[2]))

    def state(self):
        return self.client.get("/api/read-limits", headers=self.headers).json()

    def request(self, **patch):
        state = self.state()
        self.references.append(str(uuid4()))
        return dict(reference=self.references[-1], revision=state["revision"], lifetime=state["lifetime"], change=patch)

    def send(self, data, status=200, action="apply"):
        result = self.client.post("/api/read-"+action, headers=self.headers, json=data)
        self.assertEqual(result.status_code, status, result.text)
        return result.json()

    def test_preview_expiry_replay_stale_target_and_reset(self):
        body = self.request(concurrency=4)
        self.assertFalse(self.send(body, action="preview")["committed"])
        self.assertEqual(self.state()["revision"],body["revision"])
        with patch.object(read_operator, "monotonic", return_value=10**14):
            self.send(body,403)
        self.assertEqual(self.client.post("/api/read-apply",json=body).status_code,403)
        for value in (0,-1,5,True,"1",1.3):
            self.send(self.request(concurrency=value),400)
        self.send(self.request(signer="unsafe"),400)
        receipt = self.send(body)
        self.assertEqual(self.send(body),receipt)
        self.send(dict(body,change={"budget":4}),409)
        self.send(dict(body,reference=str(uuid4())),409)
        self.assertEqual(self.state()["requested"],dict(concurrency=4,budget=None))
        self.assertNotEqual(self.state()["revision"], self.state()["applied"])
        self.send(self.request(concurrency=None))
        self.assertEqual(self.state()["revision"],body["revision"]+2)

    def test_draining_restart_urgent_reserve_and_next_admission(self):
        self.send(self.request(concurrency=1,budget=8))
        with ThreadPoolExecutor(2) as workers:
            delays = list(workers.map(lambda token:limits.admit(token,"data",False), ("a","b")))
        self.assertEqual(delays.count(0),1)
        for token in ("a","b"):
            limits.finish(token,200)
        self.assertEqual(limits.admit("c","book",False,cost=4),0)
        self.send(self.request(budget=3))
        limits.finish("c",200)
        self.assertGreater(limits.admit("retry","data",False,retry=True),0)
        self.assertEqual(limits.admit("urgent","data",True),0)
        limits.finish("urgent",200)
        self.send(self.request(budget=8))
        self.assertEqual(self.state()["spent"],5)
        self.assertEqual(limits.admit("last","gamma",False,cost=3),0)
        limits.finish("last",200)
        self.assertGreater(limits.admit("excess","gamma",False),0)
        self.assertEqual(self.state()["revision"], self.state()["applied"])
        self.assertEqual(self.state()["spent"],8)
        with connect() as db:
            db.execute("UPDATE read_policy SET held=true")
        self.assertIsNone(limits.admit("after-restore","data",False))
        self.send(self.request(budget=None),409)

    def test_physical_retries_pressure_and_sustained_recovery(self):
        calls = []
        async def send(request):
            calls.append(request)
            if len(calls)==1:
                return httpx.Response(429,headers={"retry-after":"0"},content=b"limited")
            return httpx.Response(200,content=b"{}")
        async def exercise():
            transport = Metered(httpx.MockTransport(send), "gamma", public_http.retry_delay)
            async with httpx.AsyncClient(transport=transport) as client:
                for _ in range(4):
                    self.assertEqual((await client.get("https://isolated.invalid/")).json(),{})
        asyncio.run(exercise())
        status = self.state()
        self.assertEqual((len(calls),status["spent"]), (5,5))
        route = status["routes"][0]
        self.assertEqual((route["retries"],route["limited"],route["cap"]),(1,1,3))
        self.assertEqual(limits.admit("bad","book",False),0)
        limits.finish("bad",503,60000)
        self.assertGreater(limits.admit("blocked","book",False),50000)
        self.assertEqual(limits.admit("healthy","data",False),0)
        limits.finish("healthy",200)
