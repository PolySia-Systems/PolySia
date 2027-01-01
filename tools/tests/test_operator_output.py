"""Exercise the host entry point separately from the locked application interpreter."""

from contextlib import contextmanager, nullcontext, redirect_stdout, redirect_stderr
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import StringIO
import json
import os
import re
from pathlib import Path, PurePosixPath
import subprocess
import sys
from tempfile import TemporaryDirectory, TemporaryFile
from threading import Thread
import unittest
from unittest.mock import ANY, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import ops
from polysia.storage_schema import SCHEMA_VERSION


READY = dict(ready=True, database="19.0", schema=SCHEMA_VERSION)


class Terminal(StringIO):
    encoding = "ascii"

    def isatty(self):
        return True


class Console(Terminal):
    encoding = "utf-8"


@contextmanager
def child_output():
    # redirect_stderr alone misses file descriptors inherited by a subprocess.
    with TemporaryFile() as output:
        saved = [os.dup(fd) for fd in (1, 2)]
        try:
            for fd in (1, 2):
                os.dup2(output.fileno(), fd)
            yield output
        finally:
            for fd, original in enumerate(saved, 1):
                os.dup2(original, fd)
                os.close(original)


class OperatorContract(unittest.TestCase):
    def test_cpu_uses_interval_without_guest_duplicate_idle_or_virtual_wait(self):
        class Kernel:
            def __init__(self, last):
                self.lines = iter(("cpu 100 1 4 1000 3 2 3 4 5 0", last))

            def open(self):
                return StringIO(next(self.lines))

        with patch("time.sleep"), patch.object(ops, "monotonic", side_effect=[100, 100.25] * 5):
            self.assertEqual(ops.cpu_sample(Kernel("cpu 110 2 6 1010 4 3 4 5 12 1")),
                             dict(busy=15, total=27, elapsed_ms=250))
            for last in ("cpu 110 2 6 1000 2 3 4 5", "cpu 100 1 4 1000 3 2 3 4",
                         "cpu short", "cpu0 110 2 6 1010 4 3 4 5"):
                self.assertIsNone(ops.cpu_sample(Kernel(last)))


    def test_missing_docker_requires_install_not_companion_repair(self):
        with (patch.object(sys, "platform", "linux"), patch("ops.platform.machine", return_value="x86_64"),
              patch("ops.shutil.which", return_value=None), self.assertRaisesRegex(ops.InstallError, "repeat Quick Install")):
            ops.check_install("example", 9100)

    def test_ownership_timeouts_identify_the_operation_without_disclosing_inputs(self):
        import workspace

        secret = "PRIVATE-OWNERSHIP-MARKER"
        project = "polysia-timeout-qa"
        revision = "a" * 40
        with (patch.dict(os.environ, {"DOCKER_HOST": "unix://" + secret}),
              patch.object(sys, "platform", "linux"), patch("ops.platform.machine", return_value="x86_64"),
              patch("ops.shutil.which", return_value=secret), patch("ops.status", return_value={}),
              patch("pathlib.Path.read_text", return_value=revision), patch("ops.subprocess.run") as host,
              patch("workspace.subprocess.check_output") as docker, patch("workspace.compose", return_value="{}"),
              patch("workspace.resources", return_value=("image", {}, None, {})),
              patch("ops.compose") as initialize, redirect_stdout(StringIO()) as stdout,
              redirect_stderr(StringIO()) as stderr):
            daemon = subprocess.TimeoutExpired(["docker", "info", secret], 15, output=secret, stderr=secret)
            host.side_effect = [None, daemon]
            with self.assertRaises(ops.InstallError) as first:
                ops.setup(project)
            self.assertIs(first.exception.__cause__, daemon)
            self.assertIn("Docker daemon check", str(first.exception))
            docker.assert_not_called()

            host.side_effect = None
            marker = subprocess.TimeoutExpired(["docker", "cp", secret], 10, output=secret, stderr=secret)
            cleanup = subprocess.CalledProcessError(1, ["docker", "rm", secret], stderr=secret)
            docker.side_effect = ["unix://local", "probe", marker, cleanup]
            with self.assertRaises(ops.InstallError) as second:
                ops.setup(project)
            self.assertIs(second.exception.__cause__, marker)
            self.assertIn("installation marker read", str(second.exception))
            self.assertIn("Cleanup failed", stderr.getvalue())
            initialize.assert_not_called()
            for error, seconds in ((first.exception, 15), (second.exception, 10)):
                self.assertIn(f"ownership check timed out after {seconds} s", str(error))
                self.assertIn("Check local Docker", str(error))
                self.assertNotIn(secret, str(error))
            self.assertEqual(stdout.getvalue(), "")
            self.assertNotIn(secret, stderr.getvalue())

            docker.side_effect = ["unix://local", "probe", ""]
            with patch.object(workspace, "small_file", return_value=revision):
                self.assertEqual(workspace.preflight(project, "setup"), "image")
            docker.assert_called_with(["docker", "rm", "--volumes", "probe"], text=True,
                                      timeout=15, stderr=subprocess.DEVNULL)

    def test_ready_details_use_the_workspace_port_independently_of_monitoring(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        (root/"tools").mkdir()
        (root/"tools/connect.ps1").write_bytes(b"fixture launcher")
        for port, override, expected in (("18765", "", 18766), ("65534", "", 65535), ("65535", "18800", 18800)):
            with (self.subTest(port=port), patch.object(sys, "argv", ["ops", "install"]),
                  patch.dict(os.environ, {"POLYSIA_PORT": port, "POLYSIA_MONITOR_PORT": override}, clear=True),
                  patch("workspace.claim"), patch("ops.setup", return_value=("a"*40, "image", True)),
                  patch("ops.verify_install", return_value=READY),
                  patch("monitor.running_companions"), patch("monitor.credential") as credential,
                  patch("monitor.render_configuration", return_value=("dashboards", "alerting")),
                  patch("monitor.reusable_grafana", return_value=True), patch("monitor.subprocess.run") as up,
                  patch("monitor.HTTPConnection") as http, patch("monitor.set_marker"),
                  patch("ops.ROOT", root), patch("ops.launcher_identity", return_value="9"*32), redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as err):
                credential.return_value.read_bytes.return_value = b"private"
                response = http.return_value.getresponse.return_value
                response.status = 200
                response.read.return_value = b'{"status":"success","data":{"result":[{"value":[0,"1"]}]}}'
                self.assertEqual(ops.main(), 0, err.getvalue())
                self.assertEqual(up.call_args.kwargs["env"]["POLYSIA_MONITOR_PORT"], str(expected))
                http.assert_called_once_with("127.0.0.1", expected, timeout=6)
                self.assertIn("Ready", out.getvalue())
                self.assertIn(f"Workspace 99999999 / port {port}", out.getvalue())
                self.assertIn("tools/connect.ps1 SHA-256", out.getvalue())

    def test_laptop_handoff_requires_exact_running_release_and_full_identity(self):
        directory = Path(self.enterContext(TemporaryDirectory()))
        (directory/"tools").mkdir()
        (directory/"tools/connect.ps1").write_bytes(b"launcher")
        (directory/"polysia").mkdir()
        (directory/"polysia/release.txt").write_text("a"*40)
        good = dict(ready=True, core_ready=True, application="polysia", environment="example",
                    mode="shadow", live_enabled=False, release={"source_revision": "a"*40})
        with patch("ops.HTTPConnection") as http:
            response = http.return_value.getresponse.return_value
            response.status = 200
            response.read.return_value = json.dumps(good).encode()
            response.getheader.return_value = "9"*32
            with redirect_stdout(StringIO()) as out:
                self.assertEqual(ops.install_ready("example", "18765", directory=directory), 0)
            self.assertIn("Workspace 99999999", out.getvalue())
            self.assertNotIn("9"*32, out.getvalue())
            response.getheader.assert_called_with("X-PolySia-Installation")
            for changes, header in (({}, None), ({}, "9"*64), ({"release": {"source_revision": "b"*40}}, "9"*32),
                                    ({"core_ready": False}, "9"*32), ({"environment": "other"}, "9"*32)):
                response.read.return_value = json.dumps(good | changes).encode()
                response.getheader.return_value = header
                with redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as err:
                    self.assertEqual(ops.install_ready("example", "18765", directory=directory), 1)
                self.assertEqual(out.getvalue(), "")
                self.assertIn("Partial", err.getvalue())
                self.assertNotIn("scp.exe", err.getvalue())

    def test_ready_details_do_not_issue_a_code_or_start_services(self):
        with (patch("ops.launcher_identity", return_value="9"*32), patch("ops.compose") as compose,
              patch("ops.start") as start, redirect_stdout(StringIO()) as out):
            self.assertEqual(ops.install_ready("example", "19000", directory=ops.ROOT), 0)
            compose.assert_not_called()
            start.assert_not_called()
            self.assertIn("Choose Open", out.getvalue())
            self.assertNotIn("scp.exe", out.getvalue())

    def test_missing_or_invalid_monitor_port_blocks_install_only_before_any_selection(self):
        with (patch.dict(os.environ, {"POLYSIA_PORT": "65535"}, clear=True), patch("workspace.claim") as claim,
              patch("release_supply.install_published") as published, patch("ops.dispatch") as dispatch):
            for override in ("", "65535", "65536", "0", "invalid"):
                with (self.subTest(override=override), patch.dict(os.environ, POLYSIA_MONITOR_PORT=override),
                      patch.object(sys, "argv", ["ops", "install", "--published", "v1.0.0", "source.tar"]),
                      self.assertRaisesRegex(ops.InstallError, "POLYSIA_MONITOR_PORT")):
                    ops.main()
            with patch.object(sys, "argv", ["ops", "install"]), self.assertRaisesRegex(ops.InstallError, "POLYSIA_MONITOR_PORT"):
                ops.main()
            published.assert_not_called()
            claim.assert_not_called()
            dispatch.assert_not_called()
            for command in (["status", "--json"], ["start"], ["monitoring", "stop"]):
                with patch.object(sys, "argv", ["ops", *command]):
                    ops.main()
                    self.assertEqual(dispatch.call_args.args[0].action, command[0])

    def test_failed_companion_has_a_separate_repair_after_http_readiness(self):
        for stream in (StringIO, Console):
            with (self.subTest(stream=stream), redirect_stdout(stream()) as out, redirect_stderr(stream()) as err,
                  patch.dict(os.environ, {"TERM": "xterm"}, clear=True),
                  patch("ops.check_install", return_value="a"*40), patch("workspace.preflight", return_value="image"),
                  patch("ops.compose", return_value="nobody"), patch("ops.application"),
                  patch("monitor.provision", side_effect=ops.InstallError("Check monitoring logs.")),
                  patch("ops.start") as start, patch("ops.verify_install", return_value=READY)):
                self.assertEqual(ops.install_entry("example", 9100), 1)
                start.assert_called_once()
                output = out.getvalue() + err.getvalue()
                self.assertEqual(output.count("Partial"), 1)
                self.assertIn("Workspace reachable", output)
                self.assertIn("4/5 verified", output)
                self.assertIn("monitoring start", output)
                self.assertIn("Collection is unverified", output)
                for text in ("Quick Install", "HTTP ready", "Ready", "Failed  Install", "connect.ps1", "5/5"):
                    self.assertNotIn(text, output)
                self.assertEqual(out.getvalue(), "")

    def test_invalid_grafana_replies_leave_reachable_workspace_partial(self):
        from http.client import BadStatusLine

        with (patch.dict(os.environ, {}, clear=True), patch("ops.check_install", return_value="a"*40),
              patch("workspace.preflight", return_value="image"), patch("ops.compose", return_value="nobody"),
              patch("ops.application"), patch("ops.start") as start, patch("ops.verify_install", return_value=READY) as verify,
              patch("monitor.running_companions"), patch("monitor.credential") as credential,
              patch("monitor.render_configuration", return_value=("dashboards", "alerting")),
              patch("monitor.reusable_grafana", return_value=True), patch("monitor.subprocess.run"),
              patch("monitor.HTTPConnection") as http, patch("monitor.set_marker") as marker):
            credential.return_value.read_bytes.return_value = b"private"
            response = http.return_value.getresponse.return_value
            response.status = 200
            for attempt, reply in enumerate((b'{"status":"success","data":{"result":[]}}',
                                              b'{"status":"success","data":null}', BadStatusLine("private")), 1):
                http.return_value.getresponse.side_effect = [reply if isinstance(reply, Exception) else response]
                response.read.return_value = reply
                with redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as err:
                    self.assertEqual(ops.install_entry("example", 9100), 1)
                    self.assertEqual(out.getvalue(), "")
                    self.assertEqual(err.getvalue().count("Partial"), 1)
                    self.assertIn("4/5 verified", err.getvalue())
                    self.assertNotIn("private", err.getvalue())
                    self.assertEqual((start.call_count, verify.call_count), (attempt, attempt))
            marker.assert_not_called()

    def test_workspace_progress_counts_checks_and_leaves_final_action_to_caller(self):
        for width in (40, 80, 120):
            def monitoring(*args, **kwargs):
                self.assertIn("2/5 verified", err.getvalue())
                self.assertNotIn("3/5", err.getvalue())
                self.assertEqual((kwargs["stdout"], kwargs["stderr"]), (subprocess.DEVNULL, subprocess.DEVNULL))

            with (self.subTest(width=width), redirect_stdout(Console()) as out, redirect_stderr(Console()) as err,
                  patch.dict(os.environ, {"TERM": "xterm"}, clear=True),
                  patch("ops.shutil.get_terminal_size", return_value=os.terminal_size((width, 25))),
                  patch("ops.check_install", return_value="a"*40),
                  patch("workspace.preflight", return_value="sha256:" + "b"*64),
                  patch("ops.compose", return_value="nobody"), patch("ops.application"),
                  patch("monitor.running_companions", side_effect=lambda *_: print("Before", file=err)),
                  patch("monitor.credential") as credential,
                  patch("monitor.render_configuration", return_value=("dashboards", "alerting")),
                  patch("monitor.reusable_grafana", return_value=True),
                  patch("monitor.subprocess.run", side_effect=monitoring) as child,
                  patch("monitor.HTTPConnection") as http,
                  patch("monitor.set_marker", side_effect=lambda *_: print("After", file=err)),
                  patch("ops.start"), patch("ops.verify_install", return_value=READY)):
                credential.return_value.read_bytes.return_value = b"private"
                response = http.return_value.getresponse.return_value
                response.status = 200
                response.read.return_value = b'{"status":"success","data":{"result":[{"value":[0,"1"]}]}}'
                self.assertEqual(ops.install_entry("example", 9100, image_id="sha256:" + "b"*64), 0)
                child.assert_called_once()
                self.assertEqual(out.getvalue(), "")
                self.assertNotIn("Ready", err.getvalue())
                self.assertEqual(err.getvalue().count("5/5 verified"), 1)
                before, during = err.getvalue().split("Before\n")
                during, after = during.split("After\n")
                self.assertIn("\r\x1b[K", during)
                self.assertTrue(before.endswith("\n"))
                self.assertNotIn("\x1b[K", after)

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

        target = "a" * 32
        token = "b" * 64

        def reply(data, status=200):
            response = BytesIO(json.dumps(data).encode())
            response.status = status
            response.getheader = lambda name: target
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
                      patch.object(import_watch, "getpass", return_value="1" * 16),
                      patch.object(sys.stdin, "isatty", return_value=True),
                      patch.object(import_watch, "uuid4", return_value=command["id"]),
                      patch.object(import_watch, "HTTPConnection") as factory, redirect_stdout(StringIO()) as out):
                    client = factory.return_value
                    client.getresponse.side_effect = [reply(health), reply(dict(installation=target, bearer=token)), *responses]
                    if message:
                        import_watch.main()
                        self.assertIn(message, out.getvalue())
                    else:
                        with self.assertRaises(ValueError):
                            import_watch.main()
                        self.assertEqual(out.getvalue(), "")
                    writes = [(url, json.loads(body)) for method, url, body, _ in
                              (call.args for call in client.request.call_args_list[2:]) if method == "POST"]
                    self.assertEqual(client.request.call_args_list[1].args[1], "/api/sign-in")
                    for call in client.request.call_args_list[2:]:
                        self.assertEqual(call.args[3]["Authorization"], "Bearer " + token)
                        self.assertEqual(call.args[3]["X-PolySia-Installation"], target)
                    self.assertNotIn(token, out.getvalue())
                    self.assertEqual(writes, [] if name == "existing" else [("/api/watch", command)])
                    self.assertEqual(client.request.call_count, 2 + len(responses))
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
        self.assertEqual(" ".join(human.stdout.split()), f"OK HTTP ready | Shadow | PostgreSQL 19.0 | schema {SCHEMA_VERSION}")
        state.update(schema=14)  # Deliberately render a different server generation.
        alternate = run("status")
        self.assertEqual(alternate.returncode, 0)
        self.assertIn("schema 14", " ".join(alternate.stdout.split()))
        state.update(ready=False, schema=999, error="schema_mismatch")
        mismatch = run("status", "--json")
        self.assertEqual(mismatch.returncode, 1)
        self.assertEqual(json.loads(mismatch.stdout), state)
        state.update(schema=SCHEMA_VERSION)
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
        self.assertEqual(requests, ["/health"] * 6)

    def test_missing_or_different_preloaded_image_cannot_trigger_a_build(self):
        for image in (None, "sha256:" + "b" * 64):
            with self.subTest(image=image), patch.object(ops, "check_install"), \
                    patch("workspace.preflight", return_value=image), patch.object(ops, "compose") as compose, \
                    patch.dict(os.environ, POLYSIA_TEST_PRELOADED_IMAGE="sha256:" + "a" * 64):
                with self.assertRaisesRegex(ops.InstallError, "preloaded"):
                    ops.setup("polysia-qa")
                compose.assert_not_called()

    def test_ascii_setup_runs_once_with_plain_output(self):
        stream = Terminal()
        with redirect_stdout(stream), redirect_stderr(Terminal()), \
                patch.object(os, "geteuid", create=True, return_value=1000), \
                patch.dict(os.environ, {"TERM": "xterm"}, clear=True), \
                patch("workspace.claim"), patch.object(ops, "setup") as operation, patch.object(sys, "argv", ["ops", "setup"]):
            self.assertEqual(ops.main(), 0)
            operation.assert_called_once_with("polysia-dev", None)
            self.assertTrue(stream.getvalue().startswith("OK "))
            self.assertNotIn("\x1b", stream.getvalue())
            self.assertEqual(stream.getvalue().splitlines()[-1], "python3 tools/ops.py start")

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

    def test_root_install_shows_checked_phases_and_preserves_plain_output(self):
        for mode, settings in (("color", {}), ("plain", {"NO_COLOR": ""}), ("redirect", {}),
                               ("dumb", {"TERM": "dumb"}), ("CI", {"CI": "1"}), ("ascii", {})):
            out = StringIO() if mode == "redirect" else Terminal() if mode == "ascii" else Console()
            with (self.subTest(mode=mode), redirect_stdout(out), redirect_stderr(Console()) as err,
                  patch.dict(os.environ, dict({"TERM": "xterm"}, **settings), clear=True),
                  patch.object(os, "geteuid", create=True, return_value=0),
                  patch("ops.check_install", return_value="a"*40), patch("workspace.preflight", return_value="image"),
                  patch("ops.compose", return_value="nobody") as compose, patch("ops.application") as init,
                  patch("monitor.provision", return_value=(9101, "private\x1b[2J\u202e")),
                  patch("ops.start"), patch("ops.verify_install", return_value=READY),
                  patch("ops.launcher_identity", return_value="9"*32)):
                self.assertEqual(ops.install_entry("example", 9100), 0)
                text = out.getvalue() + err.getvalue()
                self.assertNotIn("\x1b[2J", text)
                self.assertNotIn("\u202e", text)
                self.assertIn("Ready", out.getvalue())
                self.assertEqual("\x1b[" in text, mode == "color")
                self.assertTrue(compose.call_args_list[0].kwargs["quiet"])
                self.assertEqual("\x1b[K" in text, mode == "color")
                if mode != "redirect":
                    init.assert_called_once_with("example", "image", quiet=True, stderr=ANY)
                    self.assertIn("elapsed", err.getvalue())
                    self.assertEqual(err.getvalue().count("✓" if mode == "color" else "Done"), 5)
                    self.assertNotIn("Running", out.getvalue())

    def test_root_install_interruption_does_not_report_completion_or_retry(self):
        with (redirect_stdout(Console()) as out, redirect_stderr(Console()) as err,
              patch.dict(os.environ, {"TERM": "xterm"}, clear=True),
              patch.object(os, "geteuid", create=True, return_value=0),
              patch("ops.check_install", side_effect=KeyboardInterrupt) as check, patch("ops.compose") as compose):
            self.assertEqual(ops.install_entry("example", 9100), 130)
            check.assert_called_once()
            compose.assert_not_called()
            self.assertEqual(out.getvalue(), "")
            self.assertIn("Unfinished", err.getvalue())
            self.assertIn("Interrupted", err.getvalue())
            self.assertNotIn("✓", err.getvalue())

    def test_interactive_install_shares_safe_initializer_diagnostics_across_roles(self):
        cases = (
            ("Database operation failed (57014). Check service status and retry.", "SQLSTATE 57014"),
            ("Database operation failed (connection). Check service status and retry.", "Database connection failed"),
            ("Unsupported or incomplete workspace. Check the matching release and recovery tools.",
             "Preserve the existing workspace"),
            ("Workspace update in progress. Retry after Operations verifies the release.",
             "Check Software update in Operations"),
            ("Unknown provider error", "without a recognized diagnostic"),
            ("Initialized", None),
        )
        child = ("import sys; print('PRIVATE-MARKER'); print(sys.argv[1], file=sys.stderr); "
                 "print('PRIVATE-MARKER', file=sys.stderr); sys.exit(int(sys.argv[2]))")
        for uid, stream in ((0, Console), (1000, Console), (0, StringIO), (1000, StringIO)):
            for diagnostic, guidance in cases:
                code = 1 if guidance else 0
                command = [sys.executable, "-c", child, diagnostic, str(code)]
                with (self.subTest(uid=uid, diagnostic=diagnostic, stream=stream),
                      redirect_stdout(stream()) as out, redirect_stderr(stream()) as err, child_output() as raw,
                      patch.dict(os.environ, {"TERM": "xterm", "NO_COLOR": "1", "COLUMNS": "40"}, clear=True),
                      patch.object(os, "geteuid", create=True, return_value=uid),
                      patch("ops.check_install", return_value="a"*40), patch("workspace.preflight", return_value="image"),
                      patch("ops.compose", return_value="nobody"), patch("workspace.one_off", return_value=nullcontext(command)) as init,
                      patch("monitor.provision", return_value=(9101, "fixture")) as provision,
                      patch("ops.start") as start, patch("ops.verify_install", return_value=READY) as verify,
                      patch("ops.launcher_identity", return_value="9"*32) as handoff):
                    self.assertEqual(ops.install_entry("example", 9100), code)
                    self.assertEqual(handoff.call_count, int(not code))
                    raw.seek(0)
                    self.assertEqual(raw.read(), b"")
                    init.assert_called_once_with("example", "image", "initialize")
                    self.assertNotIn("PRIVATE-MARKER", out.getvalue() + err.getvalue())
                    if guidance:
                        self.assertIn(guidance, " ".join(err.getvalue().split()))
                        if "57014" in guidance:
                            command = ops.initializer_failure("example", diagnostic.encode()).splitlines()[1]
                            self.assertIn(command, err.getvalue().splitlines())
                        elif diagnostic.startswith(("Database", "Unknown")):
                            self.assertIn("docker compose --project-name example logs --tail 60 db", err.getvalue().splitlines())
                        self.assertEqual(out.getvalue(), "")
                        provision.assert_not_called()
                        start.assert_not_called()
                        verify.assert_not_called()
                    else:
                        self.assertIn("Ready", out.getvalue())
                        start.assert_called_once()
                        verify.assert_called_once()

    def test_interactive_view_wraps_literal_output_and_keeps_interrupted_phase(self):
        for width in (38, 96):
            stream = StringIO()
            with patch("ops.shutil.get_terminal_size", return_value=os.terminal_size((width, 25))), \
                    redirect_stderr(stream):
                view = ops.Terminal("polysia-qa")
                with view.phase("Verify images"):
                    pass
                with self.assertRaises(KeyboardInterrupt), view.phase("Wait for readiness"):
                    raise KeyboardInterrupt
                self.assertEqual(view.completed, ["Verify images"])
                self.assertEqual(view.current, "Wait for readiness")
                view.report("Interrupted", "Inspect the matching installation before retrying.", [
                    ("Revision", "a" * 40), ("Status", "\x1b[2Jreadback\u202e")], stream=stream)
            text = stream.getvalue()
            self.assertTrue(all(len(line) <= width for line in text.splitlines()))
            self.assertIn("Elapsed", text)
            self.assertIn("a" * 40, "".join(text.split()))
            self.assertNotIn("\x1b", text)
            self.assertNotIn("\u202e", text)

    def test_width_does_not_hide_elapsed_time_or_split_diagnostic_commands(self):
        command = "docker compose --project-name example logs --no-color --no-log-prefix --tail 250 app | grep -F " + "a" * 32
        tag_command = "export POLYSIA_RELEASE_TAG=" + "v" * 48
        for width in (40, 80, 120):
            stream = Console()
            with (self.subTest(width=width), redirect_stdout(stream), redirect_stderr(stream),
                  patch.dict(os.environ, {"TERM": "xterm", "COLUMNS": str(width)}, clear=True)):
                ops.line(stream, "Verify and select candidate", label="Done", right="10.5s")
                ops.line(stream, "Workspace storage", label="Done", right="17.8s")
                timing = re.sub(r"\x1b\[[0-9;]*m", "", stream.getvalue()).splitlines()
                self.assertTrue(all(len(row) <= width for row in timing))
                self.assertEqual(len([row for row in timing if row.endswith(("10.5s", "17.8s"))]), 2)
                self.assertEqual(len(next(row for row in timing if row.endswith("10.5s"))),
                                 len(next(row for row in timing if row.endswith("17.8s"))))
                ops.Terminal("example").report("Read status", "Check service status.", [("Find event", command)], stream=stream)
                ops.present("Retry", "Set the tag below.\n" + tag_command, stream=stream)
                self.assertIn(command, stream.getvalue().splitlines())
                self.assertIn(tag_command, stream.getvalue().splitlines())

    def test_phase_that_may_emit_diagnostics_never_erases_them(self):
        stream = Console()
        warning = "Cleanup failed  Inspect the temporary verification container in Docker."
        with (redirect_stdout(stream), redirect_stderr(stream),
              patch.dict(os.environ, {"TERM": "xterm", "COLUMNS": "40"}, clear=True)):
            view = ops.Terminal("example", install=True)
            view.workspace = True
            with self.assertRaises(ops.InstallError), view.phase("Host and image"):
                print(warning, file=sys.stderr)
                raise ops.InstallError("Verification failed.")
        self.assertIn(warning, stream.getvalue().splitlines())
        self.assertNotIn("\x1b[K", stream.getvalue())
        self.assertIn("Incomplete", stream.getvalue())
        self.assertNotIn("✓", stream.getvalue())
        self.assertEqual(view.completed, [])
        # Acquisition failures have no workspace meter yet, but still identify
        # which phase failed before the caller reports the overall error.
        stream = Console()
        with redirect_stdout(stream), redirect_stderr(stream):
            view = ops.Terminal(None, install=True)
            with self.assertRaises(ops.InstallError), view.phase("Verify release"):
                raise ops.InstallError("Verification failed.")
        self.assertIn("Incomplete", stream.getvalue())
        self.assertIn("Verify release", stream.getvalue())

    def test_help_keeps_independent_examples_on_separate_lines(self):
        for width in (40, 80, 120):
            with (self.subTest(width=width), redirect_stdout(StringIO()) as out,
                  patch.dict(os.environ, {"COLUMNS": str(width)}, clear=True),
                  patch.object(sys, "argv", ["ops", "--help"]), self.assertRaises(SystemExit) as result):
                ops.main()
            self.assertEqual(result.exception.code, 0)
            for example in ("python3 tools/ops.py setup", "python3 tools/ops.py status --json"):
                self.assertIn(example, out.getvalue().splitlines())

    def test_install_status_command_targets_the_selected_release_from_any_directory(self):
        project, port = "polysia-demo", "19400"
        for root in ("/opt/polysia-demo/releases/" + "a"*40, "/srv/qa/selected", "/tmp/bad;path"):
            with (self.subTest(root=root), patch("ops.ROOT", PurePosixPath(root)),
                  patch.dict(os.environ, {"TERM": "xterm", "COLUMNS": "40"}, clear=True),
                  redirect_stdout(Console()) as out, redirect_stderr(Console()) as err,
                  patch("ops.check_install", return_value="a"*40),
                  patch("workspace.preflight", return_value="sha256:" + "b"*64),
                  patch("ops.compose", return_value="nobody"), patch("ops.application"),
                  patch("monitor.provision", return_value=(19401, "fixture")),
                  patch("ops.start"), patch("ops.status", return_value={"ready": False})):
                self.assertEqual(ops.install_entry(project, port, image_id="sha256:" + "b"*64), 1)
                self.assertEqual(out.getvalue(), "")
                text = err.getvalue()
                self.assertIn("4/5 verified", text)
                if ";" in root:
                    self.assertNotIn(root, text)
                    self.assertNotIn("python3", text)
                    self.assertIn("release directory", " ".join(text.split()))
                else:
                    command = f"POLYSIA_PROJECT={project} POLYSIA_PORT={port} python3 -B {root}/tools/ops.py status --json"
                    self.assertEqual(text.splitlines().count(command), 1)

    def test_status_recovery_command_is_one_literal_line_at_every_width(self):
        command = "docker compose --project-name polysia-dev ps --all"
        with (patch("ops.status", return_value={"ready": False, "error": "app_unavailable"}),
              patch.object(sys, "argv", ["ops", "status"])):
            for uid in (0, 1000):
                for width in range(40, 121):
                    with (self.subTest(uid=uid, width=width), redirect_stdout(Console()) as out,
                          redirect_stderr(Console()) as err, patch.object(os, "geteuid", create=True, return_value=uid),
                          patch.dict(os.environ, {"TERM": "xterm", "COLUMNS": str(width)}, clear=True)):
                        self.assertEqual(ops.main(), 1)
                        self.assertEqual(out.getvalue(), "")
                        self.assertEqual(err.getvalue().splitlines().count(command), 1)

    def test_only_status_markers_use_the_native_palette(self):
        stream = Console()
        for hint in ("15;0", "0;15", ""):
            with (redirect_stdout(stream), redirect_stderr(stream),
                  patch.dict(os.environ, {"TERM": "xterm", "COLORTERM": "truecolor", "COLORFGBG": hint}, clear=True)):
                for label in ("Running", "Done", "Partial", "Failed"):
                    row, = ops.operator_rows(stream, "Private monitoring", label=label)
                    self.assertRegex(row, r"^\x1b\[3[1236]m.\x1b\[0m ")
                    plain = re.sub(r"\x1b\[(0|1)m", "", row.split(" ", 1)[1])
                    self.assertNotIn("\x1b", plain)
                    self.assertIn("Private monitoring", plain)
                    self.assertIn(label, plain)

    def test_slow_steps_report_immediately_and_keep_a_five_second_heartbeat(self):
        for title in ("Download and load app image", "App + Shadow worker"):
            stream = Console()
            with (self.subTest(title=title), redirect_stdout(stream), redirect_stderr(stream),
                  patch.dict(os.environ, {"TERM": "xterm", "COLUMNS": "80"}, clear=True),
                  patch("ops.monotonic", return_value=0) as clock,
                  patch("ops.Thread") as timer, patch("ops.Event") as stop):
                view = ops.Terminal("example", install=True)
                view.workspace = title.startswith("App")
                if view.workspace:
                    view.completed = ["Host and image", "Workspace storage", "Private monitoring"]

                def tick(seconds):
                    clock.return_value += seconds
                    return clock.return_value > 10

                stop.return_value.wait.side_effect = tick
                with view.phase(title):
                    self.assertIn(title, stream.getvalue())
                    timer.call_args.kwargs["target"]()
                    active = stream.getvalue()
                    self.assertEqual(re.findall(r" (\d+)s$", active, re.MULTILINE), ["0", "5", "10"])
                    self.assertEqual(active.count("[###--] 3/5 verified"), 3 if view.workspace else 0)
                self.assertEqual(stream.getvalue().count("Done"), 1)

    def test_live_progress_reserves_space_once_and_repaints_without_clearing(self):
        stream = Console()
        with (redirect_stdout(stream), redirect_stderr(stream),
              patch.dict(os.environ, {"TERM": "xterm", "COLUMNS": "40", "LINES": "3"}, clear=True),
              patch("ops.Thread") as timer, patch("ops.Event") as stop):
            view = ops.Terminal("example", install=True)
            view.workspace = True
            with self.assertRaises(KeyboardInterrupt), view.phase("Private monitoring", quiet=True):
                # Exercise two timer ticks without sleeping or depending on scheduling.
                stop.return_value.wait.side_effect = [False, False, True]
                timer.call_args.kwargs["target"]()
                active = stream.getvalue()
                self.assertTrue(active.startswith("\n\x1b[A"))
                self.assertEqual(active.count("\n"), 1)
                self.assertEqual(active.count("0/5 verified"), 3)
                self.assertNotIn("\x1b[K", active)
                raise KeyboardInterrupt
        self.assertEqual(stream.getvalue().count("\x1b[K"), 1)
        self.assertIn("Incomplete", stream.getvalue())
        self.assertEqual(view.completed, [])

    def test_live_progress_uses_actual_window_and_requires_room_below(self):
        for width, height in ((40, 3), (40, 1), (26, 3), (0, 0)):
            stream = Console()
            with (self.subTest(width=width, height=height), redirect_stdout(stream), redirect_stderr(stream),
                  patch.dict(os.environ, {"TERM": "xterm", "COLUMNS": "120", "LINES": "24"}, clear=True),
                  patch.object(stream, "fileno", return_value=2),
                  patch("ops.os.get_terminal_size", return_value=os.terminal_size((width, height)))):
                view = ops.Terminal("example", install=True)
                view.workspace = True
                with view.phase("Private monitoring") as quiet_output, quiet_output():
                    active = stream.getvalue()
                    self.assertIn("0/5 verified", active)
                    self.assertEqual("\x1b[A" in active, (width, height) == (40, 3))
                    if width:
                        plain = re.sub(r"\x1b\[[0-9;]*[mA]", "", active)
                        self.assertTrue(all(len(row) < width for row in plain.splitlines()))

    def test_resizing_a_live_phase_relinquishes_the_row(self):
        for width, height in ((40, 24), (120, 24), (80, 8), (80, 1)):
            stream = Console()
            with (self.subTest(width=width, height=height), redirect_stdout(stream), redirect_stderr(stream),
                  patch.dict(os.environ, {"TERM": "xterm", "COLUMNS": "80", "LINES": "24"}, clear=True)):
                with ops.Terminal("example", install=True).phase("Private monitoring") as quiet_output:
                    with quiet_output():
                        os.environ.update(COLUMNS=str(width), LINES=str(height))
                        offset = stream.tell()
                    self.assertEqual(stream.getvalue()[offset:], "\n")
                self.assertNotIn("\x1b[K", stream.getvalue()[offset:])

    def test_shutdown_review_keeps_its_own_line_on_a_shared_terminal(self):
        stream = Console()
        with (redirect_stdout(stream), redirect_stderr(stream), patch.dict(os.environ, {"TERM": "xterm"}, clear=True),
              patch.object(os, "geteuid", create=True, return_value=1000)):
            with ops.phase(ops.terminal("example"), "Check shutdown and retained hold"):
                ops.present("Review", "Target example")
        self.assertIn("Review  Target example", stream.getvalue().splitlines())
        self.assertNotIn("\r", stream.getvalue())

    def test_returning_start_reports_observed_identity_and_failure_without_retry(self):
        ready = dict(READY, release={"source_revision": "a" * 40})
        refused = dict(ready=False, error="unexpected_service")
        for state, expected in ((ready, 0), (refused, 1)):
            with self.subTest(state=state), patch.dict(os.environ, {"POLYSIA_PROJECT": "polysia-operator-qa"}), \
                    patch.object(os, "geteuid", create=True, return_value=1000), \
                    patch("workspace.claim"), patch("workspace.preflight", return_value="sha256:" + "b" * 64), \
                    patch("ops.check_install", return_value="a" * 40), \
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

    def test_diagnostic_reader_stops_on_timeout_or_interrupt_with_an_inherited_writer(self):
        # Keep a duplicate open until after cleanup. Isolate a possible hang from the suite.
        subprocess.run([sys.executable, "-B", "-c", """
import os, ops, subprocess
for error in (subprocess.TimeoutExpired("initialize", 1), KeyboardInterrupt()):
    try:
        with ops.diagnostic_tail() as (writer, tail):
            inherited = os.dup(writer.fileno())
            writer.write(b"last diagnostic")
            raise error
    except type(error) as caught:
        assert caught is error and tail == b"last diagnostic"
    else:
        raise AssertionError("lost initializer failure")
    finally:
        os.close(inherited)
"""], cwd=ops.ROOT/"tools", timeout=5, check=True)

    def test_one_off_diagnostic_is_bounded_and_excludes_arbitrary_output(self):
        with ops.diagnostic_tail() as (stderr, tail):
            child = subprocess.run([sys.executable, "-c",
                "import sys; sys.stderr.write('X'*50000+'\\nDatabase operation failed (57014). "
                "Check service status and retry.\\nprivate-provider-detail\\n'); sys.exit(1)"], stderr=stderr)
        self.assertEqual(child.returncode, 1)
        self.assertLessEqual(len(tail), 8192)
        message = ops.initializer_failure("polysia-qa", tail)
        self.assertIn("SQLSTATE 57014", message)
        self.assertIn("--project-name polysia-qa", message)
        self.assertNotIn("private-provider-detail", message)
        self.assertNotIn("private-provider-detail", ops.initializer_failure("polysia-qa", b"private-provider-detail"))

    def test_invalid_configuration_precedes_side_effects(self):
        with patch.dict(os.environ, {"POLYSIA_LIVE_ENABLED":"true"}), redirect_stderr(StringIO()), \
                patch.object(sys, "argv", ["ops","start"]), patch.object(ops,"compose") as command, \
                self.assertRaises(SystemExit) as result:
            ops.main()
        self.assertEqual(result.exception.code, 2)
        command.assert_not_called()
