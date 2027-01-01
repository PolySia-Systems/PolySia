"""Exercise the installed request gate including stale clients and interrupted responses."""
from concurrent.futures import ThreadPoolExecutor
import json
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from time import monotonic as clock
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient

from polysia import diagnostics, web
from polysia.api import owner, read_handoff, research
from polysia.storage_schema import DEFAULT_PREFERENCES

SETTINGS = dict(period="week", revision=0, selections=[], drafts=[], linked_runs=[], preferences=DEFAULT_PREFERENCES)

ORIGIN = "http://127.0.0.1:19090"


class OwnerAccess(TestCase):
    def setUp(self):
        self.enterContext(patch.object(diagnostics, "_enqueue"))
        self.app = web.application()
        self.app.state.installed = True
        self.directory = Path(self.enterContext(TemporaryDirectory())) / "owner"
        self.app.state.owner = owner.Owner("a" * 32, self.directory)
        self.client = self.enterContext(TestClient(self.app, base_url=ORIGIN, headers={"origin": ORIGIN}))
        self.app.dependency_overrides[research.snapshot] = lambda: lambda: SETTINGS

    def test_read_input_is_scoped_private_single_use_and_revocable(self):
        access = self.app.state.owner
        secret = "2" * 64
        replies = []
        def reply(message, **kwargs):
            replies.append(message)
        def deliver(target=access.installation, value=secret):
            read_handoff.deliver(self.directory, target, "f" * 8, BytesIO((value+"\r\n").encode()), reply)
        def receive(active):
            deadline = clock() + 3
            return read_handoff.receive(access, "f" * 8, lambda: active() and clock() < deadline)

        with self.assertRaises(ValueError):
            deliver(target="e" * 32)
        with self.assertRaises(ValueError):
            receive(lambda: False)
        with access.read_slot, self.assertRaises(ValueError):
            receive(lambda: True)
        with ThreadPoolExecutor(1) as pool:
            future = pool.submit(receive, lambda: True)
            deliver()
            self.assertEqual(future.result(2), secret)
            self.assertEqual(replies, ["ready", "review"])
            self.assertFalse((self.directory / "read-ffffffff").exists())
            replies.clear()
            future = pool.submit(receive, lambda: not replies)
            with self.assertRaises((ValueError, OSError)):
                deliver()
            with self.assertRaises(ValueError):
                future.result(2)
            self.assertEqual(replies, ["ready"])
        for path in self.directory.iterdir():
            self.assertNotIn(secret.encode(), path.read_bytes())

    def test_launch_prompt_rechecks_identity_revocation_expiry_and_single_use(self):
        access = self.app.state.owner
        target, revision = access.installation, "b" * 40
        row = dict(lifetime=target, release=revision, expires_ms=10**14)
        def pending():
            with owner.locked(self.directory) as state:
                state["connection"] = dict(request=row, claimed=False, until=clock()+90)
            ticket = owner.pickup(target, revision, self.directory)
            return owner.digest(json.dumps(ticket) + "\n")

        def confirm(value):
            return owner.pickup(target, revision, self.directory, confirm=value)

        first = pending()
        owner.issue(self.directory, reset=True)
        with self.assertRaises(ValueError):
            confirm(first)
        row["operation"] = "replacement"
        second = pending()
        with self.assertRaises(ValueError):
            confirm(first)
        self.assertEqual(confirm(second), row)
        with self.assertRaises(ValueError):
            confirm(second)
        pending()
        with patch.object(owner,"monotonic",return_value=clock()+91), self.assertRaises(ValueError):
            confirm(second)

    def sign_in(self):
        target, code = owner.issue(self.directory)
        data = dict(installation=target, code=code)
        response = self.client.post("/api/sign-in", json=data)
        self.assertEqual(response.status_code, 200)
        self.assertNotIn(code, response.text)
        self.assertEqual(self.client.post("/api/sign-in", json=data).status_code, 403)
        self.client.headers["Authorization"] = "Bearer " + response.json()["bearer"]
        self.client.headers["X-PolySia-Installation"] = target

    def test_wrong_target_same_version_old_tab_and_fresh_entry(self):
        self.assertEqual(self.client.get("/api/workspace").status_code, 403)
        self.assertEqual(self.client.post("/operations/backup", content=b"").status_code, 403)
        self.sign_in()
        self.assertEqual(self.client.get("/api/workspace").status_code, 200)
        original = self.app.state.owner
        self.app.state.owner = owner.Owner("b" * 32, self.directory.parent / "other")
        self.assertEqual(self.client.get("/api/workspace").status_code, 403)
        self.assertEqual(self.client.post("/api/settings", json={}).status_code, 403)
        self.app.state.owner = original
        owner.issue(self.directory, reset=True)
        self.assertEqual(self.client.get("/api/workspace").status_code, 403)
        self.sign_in()
        self.assertEqual(self.client.get("/api/workspace").status_code, 200)
        self.assertEqual(self.client.post("/api/sign-out", content=b"").status_code, 200)
        self.assertEqual(self.client.get("/api/workspace").status_code, 403)

    def test_private_settings_commit_and_host_observation_are_installation_bound(self):
        self.sign_in()
        committed = []
        def change(fields, *, authorize):
            owner.issue(self.directory, reset=True)
            with authorize():
                committed.append(fields)
        with patch.object(research.store, "update_settings", side_effect=change):
            denial = self.client.post("/api/settings", json=dict(period="day", revision=0))
            self.assertEqual(denial.status_code,403)
            self.assertEqual(denial.headers["X-PolySia-Installation"],self.app.state.owner.installation)
        self.assertEqual(committed, [])
        self.assertEqual(self.client.get("/api/host").status_code, 403)
        sample = self.directory / "host"
        sample.write_text(json.dumps(dict(installation="a"*32, observed=int(owner.time()), ipv4="192.0.2.1",
            ipv6=None, worker_revision=None, uptime_seconds=45, disk_free=98, memory_available=87)))
        self.assertIsNone(owner.host_observation("b"*32,sample).observed)
        self.assertEqual(owner.host_observation("a"*32,sample).ipv4, "192.0.2.1")
        self.assertIsNone(owner.host_observation("a"*32,sample).ipv6)
        with patch.object(owner, "time", return_value=owner.time()+121):
            self.assertIsNone(owner.host_observation("a"*32,sample).ipv4)

    def test_invalid_or_expired_host_observation_hides_all_private_details(self):
        sample = self.directory / "host"
        installation = "a"*32
        facts = dict(installation=installation, observed=1000, ipv4="192.0.2.1",
                     ipv6=None, worker_revision=None, uptime_seconds=45, disk_free=98,
                     disk_total=100, memory_available=87, memory_total=88,
                     cpu=dict(busy=25, total=100, elapsed_ms=250))
        with patch.object(owner, "time", return_value=1000):
            sample.write_text(json.dumps(facts))
            self.assertEqual(owner.host_observation(installation, sample).cpu.busy, 25)
            for bad in (dict(observed=880), dict(observed=1001), dict(disk_total=90),
                        dict(memory_available=-1), dict(memory_total=80),
                        dict(cpu=dict(busy=3, total=2, elapsed_ms=250))):
                sample.write_text(json.dumps(facts | bad))
                hidden = owner.host_observation(installation, sample)
                self.assertIsNone(hidden.observed)
                self.assertIsNone(hidden.cpu)
                self.assertIsNone(hidden.ipv4)

    def test_selected_exit_requires_correct_caller_scope_and_leaves_other_tabs_intact(self):
        path = "/api/owner-sessions"
        end = "/api/end-session"
        self.assertEqual(self.client.get(path).status_code, 403)
        self.sign_in()
        previous = self.client.headers["authorization"]
        self.sign_in()
        me = self.client.headers["authorization"]
        response = self.client.get(path)
        self.assertEqual(response.status_code, 200)
        for auth in (previous, me):
            self.assertNotIn(auth[7:], response.text)
            self.assertNotIn(owner.digest(auth[7:]), response.text)
        rows = response.json()["sessions"]
        self.assertEqual([row["current"] for row in rows], [False, True])
        other = dict(reference=rows[0]["reference"], current=False)
        current = dict(reference=rows[1]["reference"], current=True)
        for wrong in (other | dict(current=True), current | dict(current=False)):
            self.assertEqual(self.client.post(end, json=wrong).status_code, 409)
        self.assertEqual(self.client.post(end, headers={"origin": "http://example.invalid"}, json=other).status_code, 403)
        self.assertEqual(self.client.post(end, json=other).status_code, 200)
        self.assertEqual(self.client.post(end, json=other).status_code, 409)
        self.assertEqual(self.client.get(path, headers={"authorization": previous}).status_code, 403)
        self.assertEqual(self.client.get(path).status_code, 200)
        self.sign_in()
        self.assertEqual(self.client.post(end, json=current, headers={"authorization": me}).status_code, 200)
        self.assertEqual(self.client.get(path, headers={"authorization": me}).status_code, 403)
        self.assertEqual(len(self.client.get(path).json()["sessions"]), 1)
        self.assertEqual(self.client.post("/api/sign-out", content=b"").status_code, 200)
        self.assertEqual(self.client.get(path).status_code, 403)

    def test_ending_one_session_rechecks_its_pending_read_before_delivery(self):
        entered, release = Event(), Event()

        def read():
            entered.set()
            release.wait(5)
            return SETTINGS

        self.app.dependency_overrides[research.snapshot] = lambda: read
        self.sign_in()
        previous = self.client.headers["authorization"]
        self.sign_in()
        row = self.client.get("/api/owner-sessions").json()["sessions"][0]
        with ThreadPoolExecutor(1) as pool:
            result = pool.submit(self.client.get, "/api/workspace", headers={"authorization": previous})
            self.assertTrue(entered.wait(4))
            try:
                target = dict(reference=row["reference"], current=False)
                self.assertEqual(self.client.post("/api/end-session", json=target).status_code, 200)
            finally:
                release.set()
            response = result.result(4)
        self.assertEqual(response.status_code, 403)
        self.assertNotIn("preferences", response.text)
        self.assertEqual(self.client.get("/api/workspace").status_code, 200)

    def test_revoke_with_response_in_flight(self):
        entered, release = Event(), Event()

        def read():
            entered.set()
            release.wait(5)
            return SETTINGS

        self.app.dependency_overrides[research.snapshot] = lambda: read
        self.sign_in()
        with ThreadPoolExecutor(1) as pool:
            result = pool.submit(self.client.get, "/api/workspace")
            self.assertTrue(entered.wait(4))
            owner.issue(self.directory, reset=True)
            release.set()
            response = result.result(4)
        self.assertEqual(response.status_code, 403)
        self.assertNotIn("preferences", response.text)
        self.assertEqual(response.json()["outcome"], "unknown")

    def test_stable_check_only_queues_discovery_after_owner_authorization(self):
        from time import time
        root=self.directory.parent
        (root/"state").mkdir()
        inbox=root/"inbox"
        inbox.mkdir()
        self.enterContext(patch.object(web.release_request, "ROOT", root))
        channel=root/"state/channel.json"
        channel.write_text(json.dumps(dict(checked=int(time())-120,status="current")))
        def check():
            return self.client.post("/api/check-stable")
        self.sign_in()
        def revoked():
            owner.issue(self.directory,reset=True)
            return dict(phase="unconfigured")
        with patch.object(web.release_request,"notice",revoked):
            self.assertEqual(check().status_code,403)
        self.assertEqual(list(inbox.iterdir()),[])
        self.sign_in()
        for _ in range(2):
            self.assertEqual(check().json(),"requested")
        self.assertEqual(list(inbox.iterdir()),[inbox/"check-stable"])
        (inbox/"check-stable").rmdir()
        channel.write_text(json.dumps(dict(checked=int(time()),status="current")))
        self.assertEqual(check().json(),"recent")
        self.assertFalse(any(inbox.iterdir()))

    def test_release_commits_only_under_current_fresh_authority(self):
        root = self.directory.parent
        (root / "state").mkdir()
        (root / "state" / "offer.lock").touch()
        inbox = root / "inbox"
        inbox.mkdir()
        body = {"id": "c" * 32}
        (root / "state" / "notice.json").write_text(json.dumps(
            dict(body, target="b" * 40, phase="staged", detail="")))
        self.enterContext(patch.object(web.release_request, "ROOT", root))

        def request():
            return self.client.post("/api/release-request", json=body)

        def revoke():
            owner.issue(self.directory, reset=True)
            return []

        self.sign_in()
        with patch.object(web, "maintenance_holds", revoke):
            self.assertEqual(request().status_code, 403)
        self.assertEqual(list(inbox.iterdir()), [])
        self.sign_in()
        with patch.object(web, "maintenance_holds", return_value=[]):
            self.assertEqual(request().json()["phase"], "requested")
        revoke()
        self.assertEqual(request().status_code, 403)
        self.sign_in()
        self.assertEqual(request().json()["phase"], "requested")
        self.assertEqual(list(inbox.iterdir()), [inbox / body["id"]])

    def test_incident_summary_excludes_delivery_secrets_and_wrong_installations(self):
        from time import time
        self.sign_in()
        with patch.object(web.release_request, "ROOT", self.directory):
            path = self.directory/"state"/"alerts.json"
            path.parent.mkdir()
            def read():
                response = self.client.get("/api/diagnostics")
                self.assertEqual(response.status_code,200)
                return response.json()["notifications"]
            self.assertEqual(read()["mode"],"off")
            status = dict(installation="a"*32,mode="enabled",destination="234",events=[],
                          observed=int(time()))
            path.write_text(json.dumps(status))
            self.assertEqual(read()["destination"],"234")
            with patch("time.time", return_value=status["observed"]+179.25):
                self.assertEqual(self.client.get("/api/diagnostics").json()["notification_valid_ms"],750)
            for changes in (dict(installation="b"*32),dict(observed=1),dict(token="never-export")):
                path.write_text(json.dumps(status|changes))
                self.assertEqual(read()["mode"],"unverified")
            owner.issue(self.directory, reset=True)
            self.assertEqual(self.client.get("/api/diagnostics").status_code,403)

    def test_expiry_duplicate_headers_and_restart(self):
        self.sign_in()
        self.assertEqual(self.client.get("/api/workspace", headers=[
            ("Authorization", self.client.headers["Authorization"]), ("Authorization", "Bearer other")
        ]).status_code, 403)
        with patch.object(owner, "monotonic", return_value=owner.monotonic() + 301):
            self.assertEqual(self.client.post("/operations/backup", content=b"").status_code, 403)
            self.assertEqual(self.client.get("/api/workspace").status_code, 200)
        with patch.object(owner, "monotonic", return_value=owner.monotonic() + 3601):
            self.assertEqual(self.client.get("/api/workspace").status_code, 403)
        self.app.state.owner = owner.Owner("a" * 32, self.directory)
        self.assertEqual(self.client.get("/api/workspace").status_code, 403)
