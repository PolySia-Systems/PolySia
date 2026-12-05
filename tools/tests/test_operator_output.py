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


class Terminal(StringIO):
    encoding = "ascii"

    def isatty(self):
        return True


class OperatorContract(unittest.TestCase):
    def test_real_loopback_status_and_json(self):
        state = dict(application="polysia", environment="polysia-qa", live_enabled=False,
                     mode="shadow", ready=True, database="18.7 (fixture)", schema=4)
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
        self.assertEqual(human.stdout.strip(), "OK  Ready | Shadow | PostgreSQL 18.7 | schema 4")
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
        self.assertEqual(requests, ["/health"] * 4)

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
                    patch.object(ops, "setup") as operation, patch.object(sys, "argv", ["ops", "setup"]):
                self.assertEqual(ops.main(), 0)
                operation.assert_called_once_with("polysia-dev")
                self.assertEqual(stream.getvalue().strip(), "OK  Storage initialized. Run python3 tools/ops.py start.")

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

    def test_invalid_configuration_precedes_side_effects(self):
        with patch.dict(os.environ, {"POLYSIA_LIVE_ENABLED":"true"}), redirect_stderr(StringIO()), \
                patch.object(sys, "argv", ["ops","start"]), patch.object(ops,"compose") as command, \
                self.assertRaises(SystemExit) as result:
            ops.main()
        self.assertEqual(result.exception.code, 2)
        command.assert_not_called()

