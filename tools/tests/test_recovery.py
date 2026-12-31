"""Synthetic refusal and recovery controls. Never contact Docker or an installation."""

from contextlib import nullcontext, redirect_stderr, redirect_stdout
from copy import deepcopy
import errno
import hashlib
from io import BytesIO, StringIO
import os
import subprocess
import unittest
from unittest.mock import patch

from tools.tests import recovery as drill

PROJECT = "polysia-recovery-qa-deadbeef0001"
CLONE = "polysia-r-" + "7" * 30
IMAGE = "sha256:" + "a" * 64
REVISION = "b" * 40
DB = "c" * 64
ENV = dict(POLYSIA_PROJECT=PROJECT, POLYSIA_TEST_PROJECT=PROJECT, POLYSIA_PORT="19236",
           POLYSIA_TEST_IMAGE=IMAGE, POLYSIA_TEST_REVISION=REVISION, POLYSIA_TEST_DB_ID=DB,
           POLYSIA_RECOVERY_TEST_DB="1")


class ArchiveCapacity(unittest.TestCase):
    def setUp(self):
        import tempfile
        from pathlib import Path

        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.path = self.folder / "snapshot.sql"
        self.enterContext(patch("maintenance.preflight", return_value=IMAGE))
        self.enterContext(patch("maintenance.one_off", return_value=nullcontext(["synthetic"])))
        self.command = self.enterContext(patch("maintenance.subprocess.run"))
        self.restore = self.enterContext(patch("maintenance.restore_project"))
        self.maintenance = drill.maintenance

    def test_operator_bounds_cover_the_process_export_and_restore(self):
        import resource

        op = self.maintenance
        limit = 320 * 1024**2
        for hard in (resource.RLIM_INFINITY, limit * 2, limit - 1):
            with patch("resource.getrlimit", return_value=(0, hard)), patch("resource.setrlimit") as apply:
                op.limit_dump_size()
                apply.assert_called_once_with(resource.RLIMIT_FSIZE, (limit if hard == -1 else min(limit, hard), hard))

        for size in (limit - 1, limit, limit + 1):
            def write(command, *, stdout, stderr, preexec_fn, **kwargs):
                self.assertIs(preexec_fn, op.limit_dump_size)
                stdout.write(op.HEADER)
                stdout.flush()
                stdout.truncate(size)
                stderr.write(f"PolySia-Backup {size} {'a'*64} {'b'*32} 1798430000\n".encode())

            self.command.side_effect = write
            warnings = StringIO()
            with self.subTest(size=size), patch("maintenance.digest", return_value="a"*64), redirect_stderr(warnings):
                if size < limit:
                    receipt = op.backup(PROJECT, self.path)
                    self.assertEqual(receipt["bytes"], size)
                    self.assertIn("320 MiB", warnings.getvalue())
                    op.restore(self.path, receipt["sha256"])
                    self.restore.assert_called_once()
                    self.restore.reset_mock()
                else:
                    with self.assertRaisesRegex(ValueError, "320 MiB"):
                        op.backup(PROJECT, self.path)
                    self.assertFalse(self.path.exists())
                    with self.path.open("xb") as file:
                        os.fchmod(file.fileno(), 0o600)
                        file.write(op.HEADER)
                        file.flush()
                        file.truncate(size)
                    with self.assertRaisesRegex(ValueError, "320 MiB"):
                        op.restore(self.path, "a"*64)
                    self.restore.assert_not_called()
                self.path.unlink()

    def test_short_write_interruption_timeout_and_corruption_preserve_last_good_copy(self):
        op = self.maintenance
        content = op.HEADER + b"SELECT 1;\n"
        stamp = f"PolySia-Backup {len(content)} {hashlib.sha256(content).hexdigest()} {'b'*32} 1798430000\n".encode()

        def produce(*args, stdout, stderr, **kwargs):
            os.write(stdout.fileno(), payload)
            stderr.write(diagnostics)

        self.command.side_effect = produce
        for payload, diagnostics in ((content[:-1], stamp), (content[:-2] + b"2\n", stamp),
                                     (content, b""), (content, stamp * 2), (content, stamp + b"x"*16385)):
            with self.subTest(size=len(payload), log=len(diagnostics)), self.assertRaisesRegex(ValueError, "receipt"):
                op.backup(PROJECT, self.path)
            self.assertEqual(list(self.folder.iterdir()), [])
        payload, diagnostics = content, b"Container created\n" + stamp
        receipt = op.backup(PROJECT, self.path)
        with self.assertRaisesRegex(ValueError, "exists"):
            op.backup(PROJECT, self.path)
        target = self.folder / "next.sql"
        for error in (OSError(errno.ENOSPC, "full"), KeyboardInterrupt(), subprocess.TimeoutExpired("dump", 90)):
            def interrupted(command, *, stdout, **kwargs):
                stdout.write(content)
                raise error

            self.command.side_effect = interrupted
            with self.subTest(error=type(error).__name__), self.assertRaises(type(error)):
                op.backup(PROJECT, target)
            self.assertEqual(list(self.folder.iterdir()), [self.path])
        self.command.side_effect = lambda *args, stdout, **kwargs: os.write(stdout.fileno(), b"!" + content)
        with self.assertRaisesRegex(ValueError, "header"):
            op.backup(PROJECT, target)
        self.assertEqual(list(self.folder.iterdir()), [self.path])
        target.write_bytes(content[:-2] + b"2\n")
        target.chmod(0o600)
        with self.assertRaisesRegex(ValueError, "integrity"):
            op.restore(target, receipt["sha256"])
        self.restore.assert_not_called()
        self.assertEqual(self.path.read_bytes(), content)
        op.restore(self.path, receipt["sha256"])
        self.restore.assert_called_once()


class RecoveryTarget(unittest.TestCase):
    def setUp(self):
        def replace(name, **options):
            return self.enterContext(patch(name, **options))
        self.enterContext(patch.dict(os.environ, ENV, clear=True))
        replace("pathlib.Path.read_text", return_value=REVISION)
        self.claim = replace("workspace.claim")
        self.preflight = replace("workspace.preflight", return_value=IMAGE)
        self.docker = replace("workspace.docker", return_value="0")
        self.run = replace("subprocess.run")
        self.backup = replace("maintenance.backup")
        self.ids = {DB, "app", "shadow-worker"}
        self.volumes = {PROJECT + "_" + n: ("created", n) for n in drill.ws.VOLUMES}
        self.network = dict(Id="net", Containers={})
        self.inventory = replace("workspace.inventory", return_value=(self.volumes, self.ids, self.network))
        self.services = {key: dict(State=dict(Running=key == DB), Image=IMAGE,
                                   Config=dict(Labels={drill.ws.PREFIX + "service": "db" if key == DB else key},
                                               Env=[] if key == DB else ["POLYSIA_FIXTURE=true"])) for key in self.ids}
        replace("workspace.inspect", side_effect=lambda kind, key: (
            {"Config": {"Env": []}} if kind == "image" else self.services[key]))
        self.services["restored"] = deepcopy(self.services[DB])
        self.acquired = ("restored", {CLONE + "_" + n: ("fresh", "/clone/" + n)
                                      for n in ("database", "socket")}, None)

    def test_explicit_target_before_any_access(self):
        for key, value in (("POLYSIA_RECOVERY_TEST_DB", ""), ("POLYSIA_PROJECT", "polysia-dev"),
                           ("POLYSIA_TEST_REVISION", "a" * 40), ("POLYSIA_TEST_IMAGE", "latest"),
                           ("POLYSIA_TEST_DB_ID", "short"), ("POLYSIA_LIVE_ENABLED", "true"),
                           ("POLYSIA_LIVE_BINDING", "unexpected")):
            with self.subTest(key=key), patch.dict(os.environ, {key: value}), self.assertRaises(drill.InstallError):
                drill.main()
        with patch.dict(os.environ, dict(POLYSIA_TEST_PROJECT=CLONE, POLYSIA_PROJECT=CLONE)), \
                self.assertRaises(drill.InstallError):
            drill.main()
        self.claim.assert_not_called()
        self.inventory.assert_not_called()
        self.run.assert_not_called()

    def test_only_real_contention_counts_as_an_exclusive_claim(self):
        def refused(code):
            error = drill.InstallError("Claim refused.")
            error.__cause__ = OSError(code, "Synthetic refusal")
            return error
        with patch.object(drill, "drill") as exercise:
            self.claim.side_effect = [nullcontext(), refused(errno.EACCES)]
            with self.assertRaises(drill.InstallError):
                drill.main()
            exercise.assert_not_called()
            self.claim.side_effect = [nullcontext(), refused(errno.EADDRINUSE)]
            drill.main()
            exercise.assert_called_once_with()

    def test_competing_writers_peer_credentials_and_db_client_block_seed(self):
        def refused():
            with self.assertRaises(drill.InstallError):
                drill.drill()
            self.run.assert_not_called()
            self.backup.assert_not_called()
            self.assertTrue(all(call.args[0] == "exec" for call in self.docker.call_args_list))
        with patch.dict(self.services["app"]["State"], {"Running": True}):
            refused()
        with patch.dict(self.network, {"Containers": {"other": {}}}):
            refused()
        with patch.dict(self.services["shadow-worker"]["Config"], {"Env": ["POLYSIA_FIXTURE=true", "SIGNER=fixture"]}):
            refused()
        for service in ("app", "shadow-worker"):
            fixture = ["POLYSIA_FIXTURE=true", "POLYSIA_LIVE_BINDING="]
            with patch.dict(self.services[service]["Config"], {"Env": fixture}):
                self.assertEqual(drill.source()[0], self.ids)
            for unsafe in (["POLYSIA_LIVE_BINDING="], ["POLYSIA_FIXTURE=false"],
                           ["POLYSIA_FIXTURE=true", "POLYSIA_LIVE_BINDING=unexpected"]):
                with patch.dict(self.services[service]["Config"], {"Env": unsafe}):
                    refused()
        with patch.dict(os.environ, {"POLYSIA_TEST_DB_ID": "f" * 64}):
            refused()
        self.docker.return_value = "1"
        refused()

    def test_schedule_before_one_strict_idle_check(self):
        from datetime import UTC, datetime, timedelta

        clock = datetime.now(UTC)
        def sample(elapsed):
            end = (clock - timedelta(seconds=elapsed)).isoformat()
            return {"State": {"Health": {"Log": [{"End": end}]}}}

        for ages in ((0.4,), (1.2, 1.8, 2.4, 0.1)):
            for clients in ("0", "1"):
                with self.subTest(ages=ages, clients=clients), patch.object(drill, "sleep") as delay, \
                        patch.object(drill.ws, "inspect", side_effect=map(sample, ages)), \
                        patch.object(drill, "datetime", wraps=datetime) as now:
                    now.now.return_value = clock
                    self.docker.reset_mock()
                    self.docker.return_value = clients
                    if clients == "0":
                        drill.idle(DB)
                    else:
                        with self.assertRaisesRegex(drill.InstallError, "Another database client"):
                            drill.idle(DB)
                    self.assertEqual(delay.call_count, len(ages) - 1)
                    self.docker.assert_called_once()

        self.docker.reset_mock()
        with patch.object(drill.ws, "inspect", return_value=sample(10)), \
                patch.object(drill, "monotonic", side_effect=[0, 6]), \
                self.assertRaisesRegex(drill.InstallError, "database health probe"):
            drill.idle(DB)
        self.docker.assert_not_called()

    def test_failed_private_command_does_not_export_a_snapshot(self):
        output = StringIO()
        self.run.return_value = subprocess.CompletedProcess([], 1, b"private", b"private")
        with redirect_stdout(output), redirect_stderr(output), self.assertRaises(drill.InstallError) as failure:
            drill.drill()
        self.assertNotIn("private", output.getvalue() + str(failure.exception))
        command = self.run.call_args.args[0]
        self.assertEqual(command[command.index("--network") + 1], "none")
        self.assertEqual(command[command.index("--log-driver") + 1], "none")
        self.assertIn(IMAGE, command)
        self.assertTrue(self.run.call_args.kwargs["capture_output"])
        self.backup.assert_not_called()

    def test_acquired_identity_and_source_separation_before_clone_read(self):
        original = (self.ids, self.volumes, "net")
        self.preflight.return_value = self.acquired
        with patch("maintenance.compose"), patch("maintenance.import_archive"), \
                patch("maintenance.preflight", side_effect=[None, self.acquired, self.acquired]), \
                patch("maintenance.claim"), redirect_stderr(StringIO()):
            self.assertEqual(drill.maintenance.restore_project(CLONE, BytesIO(), ""), self.acquired)
        drill.clone_identity(CLONE, self.acquired, original)
        self.docker.reset_mock()
        shared = deepcopy(self.acquired)
        shared[1][CLONE + "_socket"] = self.volumes[PROJECT + "_socket"]
        for acquired in (None, shared, (DB, self.acquired[1], None), ("replaced", self.acquired[1], None)):
            self.preflight.return_value = shared if acquired is shared else self.acquired
            with self.subTest(acquired=acquired), self.assertRaises(drill.InstallError):
                drill.clone_identity(CLONE, acquired, original)
        self.docker.assert_not_called()

    def test_partial_cleanup_rechecks_identity_and_is_repeatable(self):
        self.docker.return_value = ""
        key = CLONE + "_database"
        created, mount = self.acquired[1][key]
        network = dict(Id="recovery", Containers={})
        acquired = (*self.acquired[:2], network["Id"])
        mismatches = (({}, {"other"}, None), ({key: ("changed", mount)}, set(), network),
                      ({key: (created, "/replacement")}, set(), network),
                      ({}, set(), dict(Id="new", Containers={})))
        for remaining in mismatches:
            self.inventory.return_value = remaining
            with self.subTest(remaining=remaining), self.assertRaises(drill.InstallError):
                drill.cleanup(CLONE, acquired)
        self.assertFalse(any("rm" in call.args for call in self.docker.call_args_list))
        self.inventory.return_value = ({key: self.acquired[1][key]}, set(), None)
        drill.cleanup(CLONE, self.acquired)
        self.inventory.return_value = ({}, set(), None)
        drill.cleanup(CLONE, self.acquired)
        self.assertEqual([call.args for call in self.docker.call_args_list if "rm" in call.args],
                         [("volume", "rm", key)])
        self.assertEqual(self.preflight.call_count, 2)
        self.assertEqual(self.claim.call_count, len(mismatches) + 2)

    def test_only_the_expected_fences_may_change_the_snapshot(self):
        before = dict(workspace=dict(period="month", drafts=[dict(revision=1, edit_base="a"*64)]),
                      receipts=[["draft", 1, "a"*64, "b"*64, "2026-12-15 00:00:00+00"]],
                      watched=["fixture"], runs=[],
                      joint=dict(version="a"*64, state=dict(pending="ioc", restore_hold=False), reserved_usd="2.02"))
        restored = deepcopy(before)
        restored["workspace"]["drafts"][0]["edit_base"] = "b"*64
        restored["joint"]["state"].update(restore_hold=True)
        restored["joint"]["version"] = "b"*64
        for public in (True, False):
            pending = None if public else "intent"
            old = dict(control_version="a"*64, config=dict(source="public" if public else "replay"), journal=[dict(kind="activated")],
                       state=dict(supervised=public, generation=1, pending=pending, reserved="10.00",
                                  lots={"YES01": {"size": "5"}}), pending_settlement_usd="4",
                       entry_capacity=dict(full_allowance_entries=1, hold=None))
            before["runs"].append(old)
            audit = dict(kind="restored_paused", occurred_ms=100, evidence=dict(pending=pending, generation=2))
            new = deepcopy(old)
            new.update(control_version="b"*64, latest_decision=audit, entry_capacity=dict(full_allowance_entries=0,
                                                                  hold="gap" if public else "pending"))
            new["journal"].append(dict(audit, seq=2))
            new["state"].update(generation=2, supervised=False, paused=True, gap=True,
                                poll_token=None, last_attempt_ms=None)
            restored["runs"].append(new)
        drill.compare(before, restored)
        for obj, change in ((restored["joint"], dict(version="a"*64)),
                            (restored["joint"]["state"], dict(restore_hold=False)),
                            (restored["runs"][0]["state"], dict(generation=1)),
                            (restored["runs"][0], dict(control_version="a"*64)),
                            (restored["runs"][1]["state"], dict(reserved="0")),
                            (restored["runs"][1], dict(pending_settlement_usd="0")),
                            (restored["runs"][0]["journal"][0], dict(kind="modified")),
                            (restored["workspace"]["drafts"][0], dict(edit_base="a"*64)),
                            (restored, dict(receipts=[])),
                            (restored, dict(watched=[]))):
            with self.subTest(change=change), patch.dict(obj, change), self.assertRaises(drill.InstallError):
                drill.compare(before, restored)
