"""Exercise the host entry point separately from the locked application interpreter."""

from contextlib import redirect_stdout, redirect_stderr
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import StringIO
import json
import os
from pathlib import Path
import subprocess
import sys
from threading import Thread
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import ops


READY = dict(ready=True, database="19.0", schema=14)


class Terminal(StringIO):
    encoding = "ascii"

    def isatty(self):
        return True


class OperatorContract(unittest.TestCase):
    def test_missing_docker_requires_install_not_companion_repair(self):
        with (patch.object(sys, "platform", "linux"), patch("ops.platform.machine", return_value="x86_64"),
              patch("ops.shutil.which", return_value=None), self.assertRaisesRegex(ops.InstallError, "repeat Quick Install")):
            ops.check_install("example", 9100)

    def test_failed_companion_has_a_separate_repair_after_http_readiness(self):
        with (patch("ops.terminal") as terminal, patch("ops.setup", return_value=("a"*40, "image", False)),
              patch("monitor.provision", side_effect=ops.InstallError("Check monitoring logs.")),
              patch("ops.start") as start, patch("ops.verify_install", return_value=READY)):
            self.assertEqual(ops.install_entry("example", 9100), 1)
            start.assert_called_once()
            output = str(terminal.return_value.report.call_args_list)
            self.assertIn("Workspace HTTP ready", output)
            self.assertIn("monitoring start", output)
            self.assertIn("Collection is unverified", output)
            self.assertNotIn("Quick Install", output)

    def test_wallet_import_reconciles_identity_without_reposting(self):
        from http.client import RemoteDisconnected
        from io import BytesIO
        from tempfile import TemporaryDirectory
        import import_watch

        address = "0x" + "1" * 40
        command = dict(id="00000000-0000-4000-8000-000000000001", address=address, label="Trial")
        saved = dict(command, revision=1)
        other = dict(saved, id="00000000-0000-4000-8000-000000000002")
        health = dict(application="polysia", environment="polysia-qa", ready=True,
                      mode="shadow", live_enabled=False)

        def reply(data, status=200):
            response = BytesIO(json.dumps(data).encode())
            response.status = status
            return response

        def directory(*rows):
            return reply({"wallets": rows})

        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "account.json"
            path.write_text(json.dumps(dict(trading_wallet=address, label=" Trial ")), encoding="utf-8")
            argv = ["import_watch", "--file", str(path), "--project", "polysia-qa"]
            for name, responses, message in (
                ("existing", [directory(other)], "already exists"),
                ("created", [directory(), reply(saved)], "created"),
                ("lost", [directory(), RemoteDisconnected(), directory(saved)], "Readback confirmed"),
                ("other", [directory(), reply({}, 409), directory(other)], None),
                ("absent", [directory(), RemoteDisconnected(), directory()], None),
                ("newer", [directory(), RemoteDisconnected(), directory(dict(saved, revision=3))], None),
                ("wrong receipt", [directory(), reply(other), directory(other)], None),
                ("bad revision", [directory(), reply(dict(saved, revision=True)), directory()], None),
            ):
                with (self.subTest(name=name), patch.object(sys, "argv", argv),
                      patch.object(import_watch, "uuid4", return_value=command["id"]),
                      patch.object(import_watch, "HTTPConnection") as factory, redirect_stdout(StringIO()) as out):
                    client = factory.return_value
                    client.getresponse.side_effect = [reply(health), *responses]
                    if message:
                        import_watch.main()
                        self.assertIn(message, out.getvalue())
                    else:
                        with self.assertRaises(ValueError):
                            import_watch.main()
                        self.assertEqual(out.getvalue(), "")
                    writes = [(url, json.loads(body)) for method, url, body, _ in
                              (call.args for call in client.request.call_args_list) if method == "POST"]
                    self.assertEqual(writes, [] if name == "existing" else [("/api/watch", command)])
                    self.assertEqual(client.request.call_count, 1 + len(responses))
                    self.assertNotIn(address, out.getvalue())

    def test_real_loopback_status_and_json(self):
        state = dict(READY, application="polysia", environment="polysia-qa", live_enabled=False,
                     mode="shadow", database="19.0 (fixture)")
        requests = []
        class Health(BaseHTTPRequestHandler):
            def do_GET(handler):
                requests.append(handler.path)
                handler.send_response(200 if state["ready"] else 503)
                handler.end_headers()
                handler.wfile.write(json.dumps(state).encode())
            def log_request(handler, *args):
                pass
        server = HTTPServer(("127.0.0.1", 0), Health)
        thread = Thread(target=server.serve_forever)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        env = dict(os.environ, POLYSIA_PROJECT="polysia-qa", POLYSIA_PORT=str(server.server_port),
                   FORCE_COLOR="1", NO_COLOR="")
        def run(*args):
            return subprocess.run([sys.executable, "-S", ops.__file__, *args], env=env,
                                  capture_output=True, text=True, timeout=5)
        human = run("status")
        self.assertEqual(human.returncode, 0)
        self.assertEqual(" ".join(human.stdout.split()), "OK HTTP ready | Shadow | PostgreSQL 19.0 | schema 14")
        state.update(ready=False, schema=12, error="schema_mismatch")
        mismatch = run("status", "--json")
        self.assertEqual(mismatch.returncode, 1)
        self.assertEqual(json.loads(mismatch.stdout), state)
        state.update(schema=14)
        state.update(ready=False, error="database_unavailable", components=["private-fixture"])
        machine = run("status", "--json")
        self.assertEqual(machine.returncode, 1)
        self.assertEqual(json.loads(machine.stdout), state)
        self.assertEqual(machine.stderr, "")
        failed = run("status")
        self.assertIn("database_unavailable", failed.stdout)
        self.assertNotIn("private-fixture", failed.stdout)
        self.assertNotIn("\x1b", failed.stdout + machine.stdout)
        state.update(live_enabled=True)
        self.assertEqual(json.loads(run("status", "--json").stdout)["error"], "unexpected_service")
        self.assertEqual(requests, ["/health"] * 5)

    def test_missing_or_different_preloaded_image_cannot_trigger_a_build(self):
        for image in (None, "sha256:" + "b" * 64):
            with self.subTest(image=image), patch.object(ops, "check_install"), \
                    patch("workspace.preflight", return_value=image), patch.object(ops, "compose") as compose, \
                    patch.dict(os.environ, POLYSIA_TEST_PRELOADED_IMAGE="sha256:" + "a" * 64):
                with self.assertRaisesRegex(ops.InstallError, "preloaded"):
                    ops.setup("polysia-qa")
                compose.assert_not_called()

    def test_setup_fallback_and_renderer_failure_do_not_repeat_command(self):
        for defect in ("missing", "broken"):
            stream = Terminal()
            original = __import__
            def imports(name, *args, **kwargs):
                if name.startswith("rich"):
                    if defect == "missing":
                        raise ImportError("optional renderer absent")
                    raise RuntimeError("renderer configuration rejected")
                return original(name, *args, **kwargs)
            with self.subTest(defect=defect), redirect_stdout(stream), redirect_stderr(Terminal()), \
                    patch("builtins.__import__", side_effect=imports), \
                    patch.object(os, "geteuid", create=True, return_value=1000), \
                    patch.dict(os.environ, {"TERM": "xterm"}, clear=True), \
                    patch("workspace.claim"), patch.object(ops, "setup") as operation, patch.object(sys, "argv", ["ops", "setup"]):
                self.assertEqual(ops.main(), 0)
                operation.assert_called_once_with("polysia-dev", None)
                self.assertRegex(stream.getvalue().strip(), r"^OK\s+.*\bpython3 tools/ops\.py start\b")

    def test_plain_terminal_is_literal_and_privileged_import_isolated(self):
        for setting in ({"TERM":"dumb"}, {"NO_COLOR":""}):
            stream = Terminal()
            with patch.dict(os.environ, dict(setting, FORCE_COLOR="1"), clear=True), \
                    patch.object(os, "geteuid", create=True, return_value=1000):
                ops.present("Warning", "[red]review\x1b[2J\u202e", stream=stream)
            self.assertEqual(stream.getvalue(), "Warning  [red]review[2J\n")
        with patch.object(os, "geteuid", create=True, return_value=0), \
                patch("builtins.__import__", side_effect=AssertionError("privileged optional import")):
            ops.present("OK", "Readback", stream=Terminal())

    def test_installer_display_manifest_matches_release_lock(self):
        # The host supports Python 3.10; keep the rendered wheel manifest in sync with uv.
        import tomllib
        root = Path(ops.__file__).resolve().parents[1]
        packages = tomllib.loads((root / "uv.lock").read_text(encoding="utf-8"))["package"]
        manifest = json.loads((root / "tools/operator-wheels.json").read_text(encoding="utf-8"))
        self.assertCountEqual([name.split("-")[0] for name in manifest], ["rich", "markdown_it_py", "mdurl", "pygments"])
        for name, wheel in manifest.items():
            package, version, _ = name.split("-", 2)
            with self.subTest(wheel=name):
                self.assertTrue(wheel["url"].endswith("/" + name))
                self.assertRegex(wheel["sha256"], r"^[0-9a-f]{64}$")
                matches = [(w["url"], w["hash"], w["size"]) for p in packages
                           if (p["name"], p["version"]) == (package.replace("_", "-"), version)
                           for w in p.get("wheels", []) if w["url"] == wheel["url"]]
                self.assertEqual(matches, [(wheel["url"], "sha256:" + wheel["sha256"], wheel["bytes"])])

    def test_broken_renderer_cannot_repeat_or_fail_a_healthy_read(self):
        import operator_view
        state = dict(READY, release={"source_revision": "a" * 40})
        for renderer in (None, lambda **kwargs: (_ for _ in ()).throw(RuntimeError("renderer failure"))):
            with self.subTest(renderer=renderer), patch.object(operator_view, "load_renderer", return_value=renderer), \
                    patch.object(ops, "interactive", return_value=True), patch.object(ops, "status", return_value=state) as read, \
                    patch.object(sys, "argv", ["ops", "status"]), redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()):
                self.assertEqual(ops.main(), 0)
                self.assertIn("Workspace HTTP ready", out.getvalue())
                self.assertIn("a" * 40, out.getvalue())
                read.assert_called_once()

    def test_returning_start_reports_observed_identity_and_failure_without_retry(self):
        import operator_view
        ready = dict(READY, release={"source_revision": "a" * 40})
        refused = dict(ready=False, error="unexpected_service")
        for state, expected in ((ready, 0), (refused, 1)):
            with self.subTest(state=state), patch.dict(os.environ, {"POLYSIA_PROJECT": "polysia-operator-qa"}), \
                    patch.object(operator_view, "load_renderer", return_value=None), \
                    patch("workspace.claim"), patch("workspace.preflight"), patch("ops.check_install", return_value="a" * 40), \
                    patch.object(ops, "interactive", return_value=True), patch.object(ops, "compose") as command, \
                    patch.object(ops, "status", return_value=state) as read, patch.object(sys, "argv", ["ops", "start"]), \
                    redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as err:
                self.assertEqual(ops.main(), expected)
                command.assert_called_once()
                read.assert_called_once()
                if expected:
                    self.assertIn("unexpected_service", err.getvalue())
                    self.assertIn("--project-name polysia-operator-qa", err.getvalue())
                    self.assertNotIn("Workspace HTTP ready", out.getvalue())
                else:
                    self.assertIn("a" * 40, out.getvalue())
                    self.assertIn("Shadow / Live disabled", out.getvalue())

    def test_incident_reference_is_bound_to_matching_safe_observation(self):
        diagnostic = dict(scope="health", reason="database_unavailable", reference="8" * 32,
                          next_action="Check the database service and read back durable state.")
        state = dict(error="database_unavailable", diagnostic=diagnostic)
        action, facts = ops.incident(state, "polysia-qa")
        self.assertEqual(action, diagnostic["next_action"])
        self.assertIn(diagnostic["reference"], facts[-1][1])
        for defect in (dict(reference="private/path"), dict(reason="ok"), dict(scope="workspace"),
                       dict(next_action="Display private provider reply")):
            self.assertIsNone(ops.incident(dict(state, diagnostic=dict(diagnostic, **defect)), "polysia-qa"))

    def test_one_off_diagnostic_is_bounded_and_excludes_arbitrary_output(self):
        from operator_diagnostics import diagnostic_tail, initializer_failure
        with diagnostic_tail() as (stderr, tail):
            child = subprocess.run([sys.executable, "-c",
                "import sys; sys.stderr.write('X'*50000+'\\nDatabase operation failed (57014). "
                "Check service status and retry.\\nprivate-provider-detail\\n'); sys.exit(1)"], stderr=stderr)
        self.assertEqual(child.returncode, 1)
        self.assertLessEqual(len(tail), 8192)
        message = initializer_failure("polysia-qa", tail)
        self.assertIn("SQLSTATE 57014", message)
        self.assertIn("--project-name polysia-qa", message)
        self.assertNotIn("private-provider-detail", message)
        self.assertNotIn("private-provider-detail", initializer_failure("polysia-qa", b"private-provider-detail"))

    def test_invalid_configuration_precedes_side_effects(self):
        with patch.dict(os.environ, {"POLYSIA_LIVE_ENABLED":"true"}), redirect_stderr(StringIO()), \
                patch.object(sys, "argv", ["ops","start"]), patch.object(ops,"compose") as command, \
                self.assertRaises(SystemExit) as result:
            ops.main()
        self.assertEqual(result.exception.code, 2)
        command.assert_not_called()
