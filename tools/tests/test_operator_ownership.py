"""Operator lifecycle, before any Docker effect or private SQL is allowed."""

from contextlib import redirect_stderr, redirect_stdout
import hashlib
from io import BytesIO, StringIO
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import maintenance
import ops
import workspace


PROJECT = "polysia-operator-qa"
REVISION = "a" * 40
IMAGE = "sha256:" + "b" * 64
DB_IMAGE = "sha256:" + "c" * 64
MAJOR = workspace.POSTGRES_MAJOR
DB_REF = f"postgres:{MAJOR}.0-trixie@{DB_IMAGE}"
PGDATA = f"/var/lib/postgresql/{MAJOR}/docker"


def service(name):
    db = name == "db"
    labels = {"project": PROJECT, "project.working_dir": str(ops.ROOT), "service": name, "oneoff": "False"}
    mounts = []
    def volume(key, target, writable):
        mounts.append(dict(Destination=target, Type="volume", Name=PROJECT + "_" + key, RW=writable))
    volume("socket", "/var/run/postgresql", db)
    host = {}
    if db:
        host["NetworkMode"] = "none"
        volume("database", "/var/lib/postgresql", True)
        mounts.append(dict(Destination="/docker-entrypoint-initdb.d/001-owner.sql", Type="bind",
                           Source=str(ops.ROOT / "deploy/001-owner.sql"), RW=False))
        env = ["PGDATA=" + PGDATA]
    else:
        host["NetworkMode"] = PROJECT + "_default"
        volume("update-state", "/run/polysia-update/state", False)
        if name == "app":
            volume("update-inbox", "/run/polysia-update/inbox", True)
            host["PortBindings"] = {"8000/tcp": [dict(HostIp="127.0.0.1", HostPort="18765")]}
        env = ["PGHOST=/var/run/postgresql", "PGDATABASE=polysia", "PGUSER=nobody",
               "POLYSIA_ENVIRONMENT_NAME=" + PROJECT, "POLYSIA_EXECUTION_MODE=shadow", "POLYSIA_LIVE_ENABLED=false"]
    return dict(Name=f"/{PROJECT}-{name}-1", Id=name, Image=DB_IMAGE if db else IMAGE, State={"Running": True},
                Config=dict(Labels={workspace.PREFIX + k: v for k, v in labels.items()}, Env=env,
                            Image=DB_REF if db else PROJECT + "-app", Cmd=["postgres", "-c", "listen_addresses="]),
                HostConfig=host, Mounts=mounts)


class OperatorOwnership(unittest.TestCase):
    def setUp(self):
        def replace(target, **kwargs):
            manager = patch(target, **kwargs)
            self.addCleanup(manager.stop)
            return manager.start()
        self.services = {name: service(name) for name in ("db", "app", "shadow-worker")}
        self.volumes = {PROJECT + "_" + key: ("created", key) for key in workspace.VOLUMES}
        self.network = dict(Id="net", Containers={})
        self.image = IMAGE
        self.version = str(MAJOR)
        self.server = f"{MAJOR}|{PGDATA}"
        replace("workspace.inventory", side_effect=lambda project: (self.volumes, set(self.services), self.network))
        replace("workspace.inspect", side_effect=lambda kind, key: (
            {"Id": DB_IMAGE} if kind == "image" else self.services[key]))
        replace("workspace.small_file", side_effect=lambda cid, path: self.version if path.endswith("PG_VERSION") else REVISION)
        self.read = replace("workspace.docker", side_effect=self.docker)
        replace("workspace.compose", return_value=json.dumps({"services": {
            name: {"image": DB_REF if name == "db" else PROJECT + "-app"} for name in self.services}}))
        replace("workspace.claim")
        replace("pathlib.Path.read_text", return_value=REVISION)
        replace("ops.check_install", return_value=REVISION)
        self.effects = replace("ops.compose")
        self.launch = replace("subprocess.run")
        self.monitor = replace("monitor.provision", return_value=(18766, "fixture"))

    def docker(self, *args):
        if args[:2] == ("context", "inspect"):
            return "unix:///var/run/docker.sock"
        if args[:2] == ("image", "ls"):
            return self.image
        if args[0] == "exec":
            return self.server
        raise AssertionError(args)

    def rejected(self, *actions):
        for action in actions:
            with self.subTest(action=action), patch.dict(os.environ, {"POLYSIA_PROJECT": PROJECT}, clear=True), \
                    patch.object(sys, "argv", ["ops", action]), redirect_stderr(StringIO()), \
                    self.assertRaises(ops.InstallError):
                ops.main()
            self.effects.assert_not_called()
            self.launch.assert_not_called()
            self.monitor.assert_not_called()

    def test_partial_or_unowned_storage_precedes_build_and_start(self):
        self.services.clear()
        self.image = ""
        self.network = None
        for key in ("database", "socket", "update-state"):
            self.volumes = {PROJECT + "_" + key: ("created", key)}
            self.rejected("install", "setup", "start")
        self.volumes.clear()
        self.assertEqual(workspace.preflight(PROJECT, "setup"), "")

    def test_cross_major_and_stopped_service_marker(self):
        self.services["db"]["Config"]["Image"] = DB_REF.replace(f":{MAJOR}.", ":18.")
        self.rejected("install", "setup", "start")
        self.services["db"] = service("db")
        self.server = "18|" + PGDATA
        self.rejected("setup", "start", "shadow")
        self.services["db"]["State"]["Running"] = False
        self.version = "18"
        self.rejected("setup", "start")
        self.version = str(MAJOR)
        self.assertEqual(workspace.preflight(PROJECT, "start", "18765"), IMAGE)

    def test_competing_writer_mount_or_wrong_checkout(self):
        self.services["writer"] = service("job")
        self.rejected("setup", "shadow")
        del self.services["writer"]
        self.services["db"]["Mounts"][0]["Name"] = "other_socket"
        self.rejected("install", "start")
        self.services["db"] = service("db")
        self.services["app"]["Config"]["Labels"][workspace.PREFIX + "project.working_dir"] = str(ops.ROOT.parent)
        self.rejected("start")

    def test_tag_drift_blocks_temporary_containers_even_with_matching_services(self):
        self.image = "sha256:" + "d" * 64
        self.rejected("setup", "shadow")
        with patch("maintenance.private_path", side_effect=lambda path: path), \
                patch("maintenance.tempfile.NamedTemporaryFile") as staging, self.assertRaises(ops.InstallError):
            maintenance.backup(PROJECT, Path("missing-backup"))
        staging.assert_not_called()
        self.image = IMAGE
        self.assertEqual(workspace.preflight(PROJECT, "backup", "18765"), IMAGE)

    def test_only_a_fresh_project_can_receive_a_clone(self):
        with self.assertRaises(ops.InstallError):
            workspace.preflight(PROJECT, "new-clone")
        self.services = {"db": service("db")}
        self.image = ""
        original = workspace.preflight(PROJECT, "clone")
        self.assertEqual(workspace.preflight(PROJECT, "setup"), "")
        self.services["db"]["Id"] = "changed"
        self.assertNotEqual(workspace.preflight(PROJECT, "clone"), original)


class OperatorRecovery(unittest.TestCase):
    def test_backup_and_restore_commands_require_the_receipt_and_keep_identity_private(self):
        path, digest = Path("archive.sql"), "b" * 64
        receipt = dict(sha256=digest, bytes=123, backup=str(path), source=PROJECT)
        restored = dict(project="polysia-r-" + "c" * 30, entries_paused=True, supervised_runs=0)

        def invoke(*args):
            with patch.object(sys, "argv", ["maintenance.py", *args]), redirect_stdout(StringIO()) as out:
                maintenance.main()
            return json.loads(out.getvalue())

        with (patch.object(sys, "platform", "linux"),
              patch.dict(os.environ, POLYSIA_EXECUTION_MODE="shadow", POLYSIA_LIVE_ENABLED="false"),
              patch.object(maintenance, "terminal", return_value=None),
              patch.object(maintenance, "claim") as claim,
              patch.object(maintenance, "backup", return_value=receipt) as backup,
              patch.object(maintenance, "restore_with_identity", return_value=(restored, "private")) as restore):
            self.assertEqual(invoke("backup", str(path), "--project", PROJECT), receipt)
            claim.assert_called_once_with(PROJECT)
            backup.assert_called_once_with(PROJECT, path, None)
            with redirect_stderr(StringIO()), self.assertRaises(SystemExit) as missing:
                invoke("restore", str(path))
            self.assertEqual(missing.exception.code, 2)
            restore.assert_not_called()
            self.assertEqual(invoke("restore", str(path), "--sha256", digest), restored)
            restore.assert_called_once_with(path, digest, None)

    def test_no_sql_before_the_restore_session_confirms_its_version(self):
        with patch("maintenance.subprocess.Popen") as launch:
            client = launch.return_value.__enter__.return_value
            client.stdout = BytesIO()
            stream = BytesIO(b"private archive")
            with self.assertRaises(ValueError):
                maintenance.import_archive("exact-db", stream, "wrong")
            self.assertEqual(stream.tell(), 0)
            client.stdin.write.assert_not_called()
            command = launch.call_args.args[0]
            self.assertLess(command.index(maintenance.CHECK_SERVER), command.index("-f"))
            self.assertIn("exact-db", command)
            self.assertIn("nobody", command)

    def test_atomic_postcheck_and_fence_follow_complete_input(self):
        with patch("maintenance.subprocess.Popen") as launch:
            client = launch.return_value.__enter__.return_value
            client.stdout = BytesIO(b"verified\nrestored\n")
            client.wait.return_value = 0
            maintenance.import_archive("db", BytesIO(b"archive"), hashlib.sha256(b"archive").hexdigest())
            payload = b"".join(c.args[0] for c in client.stdin.write.call_args_list)
            self.assertTrue(payload.startswith(b"archive"))
            self.assertLess(payload.index(maintenance.CHECK.encode()), payload.index(maintenance.FENCE.encode()))
            self.assertLess(payload.index(maintenance.FENCE.encode()), payload.index(b"COMMIT;"))

    def test_restore_failure_cleans_only_the_acquired_identity(self):
        for changed in (False, True):
            identity = ("db", {"socket": "owned"}, "network")
            after = ("changed", {}, None) if changed else identity
            with self.subTest(changed=changed), patch("maintenance.claim"), redirect_stderr(StringIO()), \
                    patch("maintenance.preflight", side_effect=[None, identity, identity, after]), \
                    patch("maintenance.compose") as execute, \
                    patch("maintenance.import_archive", side_effect=KeyboardInterrupt), \
                    self.assertRaises(KeyboardInterrupt):
                maintenance.restore_project(PROJECT, BytesIO(), "")
            self.assertEqual([call.args[1] for call in execute.call_args_list],
                             ["create", "up"] + ([] if changed else ["down"]))

    def test_failed_acquisition_cannot_remove_an_unverified_project(self):
        with patch("maintenance.claim"), patch("maintenance.preflight", side_effect=[None, ops.InstallError()]), \
                patch("maintenance.compose") as execute, redirect_stderr(StringIO()), \
                self.assertRaises(ops.InstallError):
            maintenance.restore_project(PROJECT, BytesIO(), "")
        self.assertEqual([call.args[1] for call in execute.call_args_list], ["create"])

    def test_changed_stream_cannot_send_commit(self):
        with patch("maintenance.subprocess.Popen") as launch:
            client = launch.return_value.__enter__.return_value
            client.stdout = BytesIO(b"verified\n")
            client.poll.return_value = None
            with self.assertRaises(ValueError):
                maintenance.import_archive("db", BytesIO(b"changed"), "wrong")
            self.assertEqual([c.args[0] for c in client.stdin.write.call_args_list], [b"changed"])
            client.kill.assert_called_once()

    def test_temporary_operations_pin_exact_image_and_keep_stdin(self):
        for module in ("shadow", "backup", "foundation"):
            with workspace.one_off(PROJECT, IMAGE, module) as command:
                override = Path(command[command.index("--project-name") - 1])
                self.assertIn("image: " + IMAGE, override.read_text())
                self.assertIn("build: !reset null", override.read_text())
                self.assertIn("--no-deps", command)
                self.assertEqual(command[-1], "polysia." + module)
            self.assertFalse(override.exists())

    def test_copied_updater_needs_only_its_two_host_files(self):
        with tempfile.TemporaryDirectory() as directory:
            for name in ("ops.py", "release_update.py"):
                (Path(directory) / name).write_bytes((ops.ROOT / "tools" / name).read_bytes())
            # Linux-only fcntl is imported by the updater, not by status.
            subprocess.run([sys.executable, "-B", "-S", "-c",
                            "import ops; assert callable(ops.status)"], cwd=directory, check=True, timeout=5)
