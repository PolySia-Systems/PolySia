"""Verify the candidate handoff and bound image without using a real workspace."""

from contextlib import nullcontext, redirect_stderr, redirect_stdout
from io import StringIO
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import ANY, MagicMock, patch
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import ops
import release_supply as supply
import workspace


REVISION = "a" * 40
IMAGE = "sha256:" + "b" * 64
OTHER = "sha256:" + "c" * 64
PROJECT = "polysia-candidate-qa"


class CandidateHandoff(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.root = Path(root.name)
        source = self.root / "source"
        additions = {"polysia/version.txt": "0.2.19\n", "polysia/update-contract.txt": "2\n"}
        for name in {*supply.INPUTS, "tools/ops.py", "tools/workspace.py", "tools/release_supply.py",
                     "tools/release_update.py", "tools/connect.ps1", *additions}:
            path = source/name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(REVISION if name == "polysia/release.txt" else additions.get(name, name))
        archive = self.root/"source.tar"
        with tarfile.open(archive, "w") as stream:
            for path in source.iterdir():
                stream.add(path, arcname=path.name)
        self.bundle, self.proof = self.root/"bundle.zip", self.root/"receipt.zip"
        with ZipFile(self.bundle, "w") as stream:
            stream.write(archive, "source.tar")
            stream.writestr("app.tar.zst", b"fixture application")
        self.receipt = dict(revision=REVISION, image=IMAGE, tests=OTHER, run="10-1",
                            assets="1"*64, cases={k:"verified 1 "+"2"*64 for k in ("host","detached","backend")},
                            browsers={k:"3"*64 for k in ("controlled","research","shadow","execution")},
                            inputs={p:supply.digest(source/p)["sha256"] for p in supply.INPUTS},
                            candidate=dict(id=14,tree="4"*40,digest="sha256:"+supply.digest(self.bundle)["sha256"]))
        self.destination = self.root/"selected"
        self.proof_digest = self.write_receipt()
        def mocked(target, **kwargs):
            manager = patch(target, **kwargs)
            result = manager.start()
            self.addCleanup(manager.stop)
            return result
        for target in ("ops.check_host", "workspace.local_docker", "workspace.claim"):
            mocked(target)
        mocked("ops.launcher_identity", return_value="9"*32)
        mocked("workspace.inventory",return_value=({},set(),None))
        self.owner = mocked("ops.select_profile")
        self.load = mocked("subprocess.run", return_value=subprocess.CompletedProcess([], 0))
        def selected(*args, **kwargs):
            # Record image load, child launches and status in one ordered command history.
            process = MagicMock()
            process.__enter__.return_value.wait.return_value = self.load(*args, **kwargs).returncode
            return process
        mocked("subprocess.Popen", side_effect=selected)
        self.inspect = mocked("workspace.inspect", return_value={"Id":IMAGE})
        self.verify = mocked("workspace.verify_image")

    def write_receipt(self):
        with ZipFile(self.proof, "w") as stream:
            stream.writestr("release-receipt.json", json.dumps(self.receipt))
        return "sha256:" + supply.digest(self.proof)["sha256"]

    def install(self):
        return supply.install_candidate(self.bundle, self.proof, self.proof_digest, self.destination, PROJECT, "19200")

    @patch.dict(os.environ, {}, clear=True)
    def test_select_and_repeat_the_exact_candidate_without_loading_twice(self):
        self.inspect.side_effect = [subprocess.CalledProcessError(1, ["docker"]), {"Id":IMAGE}]
        with redirect_stdout(StringIO()) as out:
            self.assertEqual(self.install(), 0)
        command, = [line for line in out.getvalue().splitlines() if line.startswith("& {")]
        self.assertIn(f'${{s}}:{self.destination}/tools/connect.ps1', command)
        self.assertIn(supply.digest(self.destination/"tools/connect.ps1")["sha256"], command)
        self.assertIn(f" -Project {PROJECT} -Port 19200 -Installation {'9'*32}"
                      f" -ReleaseDirectory {self.destination} -CreateShortcut }} finally", command)
        self.assertNotIn("Updater", out.getvalue())
        self.assertEqual(self.destination.joinpath("polysia/release.txt").read_text(), REVISION)
        self.assertEqual(self.load.call_args_list[0].args[0][:3], ["docker","image","load"])
        command = [sys.executable, "-B", str(self.destination/"tools/ops.py"), "install", "--image-id", IMAGE]
        self.assertEqual(self.load.call_args.args[0], command)
        self.owner.assert_called_once_with(PROJECT,"19200",["live"],directory=self.destination,
            candidate=dict(image=IMAGE,revision=REVISION,receipt=self.proof_digest,fresh=True))
        self.assertEqual(self.install(), 0)
        self.assertEqual([call.args[0] for call in self.load.call_args_list[1:]], [command, command])
        self.verify.assert_called_with(IMAGE, REVISION)

    def test_disposable_candidate_never_selects_an_owner(self):
        for flag in ("CI","POLYSIA_TEST_REVISION"):
            with patch.dict(os.environ, {flag:"1"}, clear=True):
                self.assertEqual(self.install(), 0)
        self.owner.assert_not_called()

    def test_interrupted_child_can_retry_same_selection_without_reloading(self):
        self.inspect.side_effect = [subprocess.CalledProcessError(1, ["docker"]), {"Id":IMAGE}]
        self.load.side_effect = [subprocess.CompletedProcess([], code) for code in (0, 130, 0)]
        previous = os.umask(0)
        try:
            self.assertEqual(self.install(), 130)
        finally:
            os.umask(previous)
        self.assertFalse(self.destination.stat().st_mode & 0o022)
        self.assertEqual(self.install(), 0)
        self.assertEqual(self.load.call_count, 3)
        self.assertEqual(self.load.call_args_list[1].args[0], self.load.call_args_list[2].args[0])

    def test_foreground_interrupt_preserves_each_route_without_completing_setup(self):
        self.published_fixture()
        for install, repair in ((self.install, "approved archives"), (self.published_install, "POLYSIA_RELEASE_TAG=v0.2.19")):
            for replies in ([-2], [KeyboardInterrupt, 130], [KeyboardInterrupt, subprocess.TimeoutExpired([], 5)]):
                with patch("subprocess.Popen") as launch, redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as err:
                    child = launch.return_value.__enter__.return_value
                    child.wait.side_effect = replies
                    self.assertEqual(install(), 130)
                    self.assertIn(repair, err.getvalue())
                    self.assertEqual(out.getvalue(), "")
                    self.assertEqual(err.getvalue().count("Interrupted"), 0 if replies[-1] == 130 else 1)
                    self.assertEqual(child.kill.called, isinstance(replies[-1], subprocess.TimeoutExpired))
        self.enable.assert_not_called()
        self.assertFalse(json.loads((self.host/PROJECT/"published-install.json").read_bytes())["complete"])

    def test_wrong_receipt_or_archive_fails_before_docker_or_source_selection(self):
        correct = self.proof_digest
        self.proof_digest = OTHER
        with self.assertRaises(ops.InstallError):
            self.install()
        self.proof_digest = correct
        with self.bundle.open("ab") as stream:
            stream.write(b"changed")
        with self.assertRaises(ops.InstallError):
            self.install()
        self.assertFalse(self.destination.exists())
        self.inspect.assert_not_called()
        self.load.assert_not_called()
        self.owner.assert_not_called()

    def test_wrong_source_revision_and_unsafe_existing_tree_refused(self):
        self.receipt["revision"] = "d"*40
        self.proof_digest = self.write_receipt()
        with self.assertRaises(ops.InstallError):
            self.install()
        self.assertFalse(self.destination.exists())
        self.inspect.assert_not_called()
        self.receipt["revision"] = REVISION
        self.proof_digest = self.write_receipt()
        self.assertEqual(self.install(), 0)
        self.load.reset_mock()
        self.inspect.reset_mock()
        path = self.destination/"tools/ops.py"
        path.chmod(0o666)
        with self.assertRaises(ops.InstallError):
            self.install()
        self.assertEqual(path.read_text(), "tools/ops.py")
        path.chmod(0o644)
        path.write_text("changed")
        with self.assertRaises(ops.InstallError):
            self.install()
        self.assertEqual(path.read_text(), "changed")
        self.inspect.assert_not_called()
        self.load.assert_not_called()

    def test_zip_extraction_uses_private_verified_snapshot(self):
        assets = self.root/"assets"
        assets.mkdir()
        def mutate(snapshot):
            self.proof.write_bytes(b"changed after snapshot")
            return ZipFile(snapshot)
        with patch.object(supply, "ZipFile", side_effect=mutate):
            supply.verified_zip(self.proof, self.proof_digest, self.root/"private.zip",
                                128 << 20, ("release-receipt.json",), assets)
        self.assertEqual(json.loads((assets/"release-receipt.json").read_text()), self.receipt)

    def test_foreign_writable_parent_does_not_select_release(self):
        self.root.chmod(0o777)
        try:
            with self.assertRaises(ops.InstallError):
                self.install()
        finally:
            self.root.chmod(0o700)
        self.assertFalse(self.destination.exists())
        self.load.assert_not_called()

    def test_release_path_must_be_usable_by_private_launcher(self):
        self.destination = self.root / "not a shell-safe path"
        with self.assertRaisesRegex(ops.InstallError, "shell-safe"):
            self.install()
        self.assertFalse(self.destination.exists())
        self.load.assert_not_called()

    def published_fixture(self):
        """Use actual prepared assets with a controlled, fixed GitHub origin."""
        self.published = self.root/"published"
        self.manifest = supply.prepare(self.bundle, self.proof, self.proof_digest, None, self.published)
        self.info = dict(id=19, immutable=True, draft=False, prerelease=False, tag_name="v0.2.19",
                         target_commitish=REVISION, assets=[dict(name=p.name, state="uploaded",
                         size=p.stat().st_size, digest="sha256:"+supply.digest(p)["sha256"])
                         for p in self.published.iterdir()])
        self.host = self.root/"host"
        self.host.mkdir()
        self.calls = []
        self.verified = set()
        for target, kwargs in (("workspace.INSTALLATIONS", {"new": self.host}), ("ops.stable_host", {}),
                               ("workspace.inventory", {"return_value": ({}, set(), None)}),
                               ("workspace.docker", {"return_value": ""}), ("ops.enable_stable", {"return_value": 0})):
            manager = patch(target, **kwargs)
            value = manager.start()
            if target == "ops.enable_stable":
                self.enable = value
            self.addCleanup(manager.stop)
        return self.host/PROJECT/"releases"/REVISION

    def origin(self, *args, **kwargs):
        self.calls.append(args)
        if args[:2] == ("gh", "api"):
            self.assertIn("repos/PolySia-Systems/PolySia/releases/tags/v0.2.19", args)
            return json.dumps(self.info)
        if args[:3] == ("docker", "image", "load"):
            self.assertEqual(self.verified, set(supply.LIMIT))
            self.assertEqual(Path(args[-1]).read_bytes(), b"fixture application")
            return
        self.assertIn(supply.ORIGIN, args)
        if args[2] == "download":
            shutil.copyfile(self.published/args[-3], Path(args[-1])/args[-3])
        elif args[2] == "verify-asset":
            path = Path(args[4])
            self.assertEqual(supply.digest(path), supply.digest(self.published/path.name))
            self.verified.add(path.name)
        else:
            self.assertEqual(args[2], "verify")

    def published_install(self):
        return supply.install_published("v0.2.19", self.root/"source.tar", PROJECT, "18765", run=self.origin)

    def check_child(self, target, *arguments):
        child = self.load.call_args
        self.assertEqual(child.args[0], [sys.executable, "-B", str(target/"tools/ops.py"), *arguments])
        env = child.kwargs["env"]
        self.assertEqual((child.kwargs["cwd"], env["POLYSIA_PROJECT"], env["POLYSIA_PORT"]),
                         (target, PROJECT, "18765"))

    def test_initial_release_and_repeat_use_exact_image_and_existing_stable_entry(self):
        target = self.published_fixture()
        self.assertEqual(self.manifest["impact"], "initial-install")
        self.assertEqual(self.manifest["from"], [])
        head = supply.latest(self.origin, "v0.2.19")
        supply.validate_package(self.manifest, head)
        with self.assertRaises(supply.Incompatible):
            supply.validate(self.manifest, head, self.root/OTHER)
        self.inspect.side_effect = [subprocess.CalledProcessError(1, ["docker"]), {"Id":IMAGE}]
        self.assertEqual(self.published_install(), 0)
        self.assertEqual((self.host/PROJECT/"current").resolve(), target)
        self.assertEqual(target.joinpath("polysia/release.txt").read_text(), REVISION)
        self.check_child(target, "install", "--image-id", IMAGE)
        self.enable.assert_called_once_with(PROJECT, "18765", target)
        self.calls.clear()
        self.verified.clear()
        self.assertEqual(self.published_install(), 0)
        self.check_child(target, "status")
        self.enable.assert_called_once_with(PROJECT, "18765", target)
        self.assertTrue(json.loads((self.host/PROJECT/"published-install.json").read_text())["complete"])
        self.assertEqual(self.inspect.call_count, 1)
        self.assertNotIn("app.tar.zst", self.verified)
        self.assertFalse(any(c[:3] == ("docker", "image", "load") for c in self.calls))
        self.assertFalse(any(c[:3] == ("gh", "release", "download") and "source.tar" in c for c in self.calls))

    def test_published_interrupted_install_does_not_enable_agent_and_can_retry(self):
        target = self.published_fixture()
        self.load.side_effect = [subprocess.CompletedProcess([], code) for code in (130, 0)]
        self.enable.side_effect = [1, 0]
        marker = self.host/PROJECT/"published-install.json"
        self.assertEqual(self.published_install(), 130)
        self.assertIs(json.loads(marker.read_bytes())["complete"], False)
        self.enable.assert_not_called()
        self.assertEqual((self.host/PROJECT/"current").resolve(), target)
        self.assertEqual(self.published_install(), 1)
        self.check_child(target, "install", "--image-id", IMAGE)
        self.enable.assert_called_once_with(PROJECT, "18765", target)
        self.assertIs(json.loads(marker.read_bytes())["complete"], False)

        def selected(project, action, port, *, observed, candidate_image):
            self.assertEqual((project, action, port, candidate_image), (PROJECT, "setup", "18765", IMAGE))
            observed.update({name: {"State": {"Running": True, "Health": {"Status": "healthy"}}}
                             for name in ("db", "app", "shadow-worker")})
            return IMAGE

        def retry(args, *, cwd, env):
            with patch.dict(os.environ, env, clear=True), patch("ops.check_install", return_value=REVISION), \
                    patch("workspace.preflight", side_effect=selected), patch("ops.compose", return_value="nobody"), \
                    patch("ops.status", return_value=dict(ready=True, release={"source_revision": REVISION})), \
                    patch("ops.application") as initialize:
                state = ops.setup(env["POLYSIA_PROJECT"], install=True, image_id=args[-1])
                self.assertEqual(state, (REVISION, IMAGE, True))
                initialize.assert_not_called()
            return subprocess.CompletedProcess(args, 0)

        self.load.side_effect = retry
        self.assertEqual(self.published_install(), 0)
        self.check_child(target, "install", "--image-id", IMAGE)
        self.load.side_effect = self.enable.side_effect = None
        self.assertEqual(self.enable.call_count, 2)
        self.enable.assert_called_with(PROJECT, "18765", target)
        self.assertIs(json.loads(marker.read_bytes())["complete"], True)
        self.assertEqual((self.host/PROJECT/"current").resolve(), target)
        self.assertEqual(self.published_install(), 0)
        self.check_child(target, "status")
        self.assertEqual((self.load.call_count, self.enable.call_count), (4, 2))

    def test_published_ready_requires_updater_and_completion_record(self):
        import release_update
        target = self.published_fixture()
        marker = self.host/PROJECT/"published-install.json"
        self.enable.side_effect = [ops.InstallError("Update service unavailable."), 0, 0]
        with redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as err:
            self.assertEqual(self.published_install(), 1)
            self.assertFalse(json.loads(marker.read_bytes())["complete"])
            with patch.object(release_update, "write_json", side_effect=OSError("private marker detail")):
                self.assertEqual(self.published_install(), 1)
            self.assertFalse(json.loads(marker.read_bytes())["complete"])
            combined = out.getvalue() + err.getvalue()
            self.assertEqual(combined.count("Partial"), 2)
            self.assertIn("POLYSIA_RELEASE_TAG=v0.2.19", combined)
            for value in ("Ready", "connect.ps1", "private marker detail"):
                self.assertNotIn(value, combined)
            self.assertEqual(self.published_install(), 0)
            self.assertTrue(json.loads(marker.read_bytes())["complete"])
            self.assertEqual(out.getvalue().count("Ready"), 1)
            command, = [line for line in out.getvalue().splitlines() if line.startswith("& {")]
            self.assertIn(f'${{s}}:{self.host}/{PROJECT}/current/tools/connect.ps1', command)
            self.assertIn(supply.digest(target/"tools/connect.ps1")["sha256"], command)
            self.assertIn(f" -Project {PROJECT} -Port 18765 -Installation {'9'*32} -CreateShortcut }} finally", command)
            self.assertNotIn("-ReleaseDirectory", command)
        self.load.return_value = subprocess.CompletedProcess([], 1)
        with redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as err:
            self.assertEqual(self.published_install(), 1)
            self.check_child(target, "status")
            self.assertIn("Already installed", err.getvalue())
            self.assertNotIn("Ready", out.getvalue())
            self.assertNotIn("/5", err.getvalue())
        self.assertEqual(self.enable.call_count, 3)

    def test_visible_completion_after_failed_sync_needs_durable_confirmation_without_restart(self):
        import release_update
        target = self.published_fixture()
        marker = self.host/PROJECT/"published-install.json"
        sync = release_update.sync_directory

        def fail_after_rename(directory):
            if json.loads(marker.read_bytes())["complete"]:
                raise OSError("private storage detail")
            sync(directory)

        with (patch.object(release_update, "sync_directory", side_effect=fail_after_rename),
              redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as err):
            self.assertEqual(self.published_install(), 1)
            self.assertTrue(json.loads(marker.read_bytes())["complete"])
            self.assertEqual(self.published_install(), 1)
            self.assertEqual(err.getvalue().count("Partial"), 2)
            self.assertNotIn("Already installed", err.getvalue())
            self.assertNotIn("private storage detail", err.getvalue())
            self.assertEqual(out.getvalue(), "")
            self.assertEqual(self.load.call_count, 1)
        with patch.object(release_update, "sync_directory", wraps=sync) as confirmed:
            self.assertEqual(self.published_install(), 0)
            confirmed.assert_called_once_with(marker.parent)
        self.check_child(target, "status")
        self.enable.assert_called_once_with(PROJECT, "18765", target)

    def test_published_rejects_untrusted_bootstrap_before_installation(self):
        target = self.published_fixture()
        with (self.root/"source.tar").open("ab") as archive:
            archive.write(b"tamper")
        with self.assertRaises(ops.InstallError):
            self.published_install()
        self.assertFalse(target.exists())
        self.inspect.assert_not_called()
        self.load.assert_not_called()

    def test_published_never_replaces_selected_release_or_adopts_unselected_state(self):
        target = self.published_fixture()
        with patch("workspace.inventory", return_value=({"foreign": {}}, set(), None)):
            with self.assertRaises(ops.InstallError):
                self.published_install()
        self.assertFalse(target.exists())
        different = target.parent/("f"*40)
        different.mkdir(parents=True)
        current = self.host/PROJECT/"current"
        current.symlink_to(different)
        with self.assertRaises(ops.InstallError):
            self.published_install()
        self.assertEqual(current.resolve(), different)
        self.inspect.assert_not_called()
        self.load.assert_not_called()

    def test_published_refuses_matching_private_selection_without_receipt(self):
        target = self.published_fixture()
        target.mkdir(parents=True)
        supply.unpack(self.root/"source.tar", target)
        current = self.host/PROJECT/"current"
        current.symlink_to(target)
        with self.assertRaises(ops.InstallError):
            self.published_install()
        self.assertEqual(current.resolve(), target)
        self.inspect.assert_not_called()
        self.load.assert_not_called()
        self.enable.assert_not_called()

    def test_published_refuses_unverified_tag_and_asset(self):
        target = self.published_fixture()
        for change in (dict(immutable=False), dict(prerelease=True), dict(tag_name="v0.2.18")):
            previous = self.info
            self.info = dict(previous, **change)
            with self.assertRaises(ops.InstallError):
                self.published_install()
            self.info = previous
        def refuse(*args, **kwargs):
            if args[:3] == ("gh", "release", "verify-asset"):
                raise subprocess.CalledProcessError(1, args)
            return self.origin(*args, **kwargs)
        with self.assertRaises(ops.InstallError):
            supply.install_published("v0.2.19", self.root/"source.tar", PROJECT, "18765", run=refuse)
        self.assertFalse(target.exists())
        self.inspect.assert_not_called()
        self.load.assert_not_called()


class BootstrapContract(unittest.TestCase):
    def test_documented_bootstrap_authenticates_the_fixed_asset_before_python(self):
        # Exercise the actual copy-paste command, not a second installer. The
        # GitHub responses are controlled; this does not prove a real attestation.
        readme = (ops.ROOT/"README.md").read_text().split("### Install an official release", 1)[1]
        shell = readme.split("```sh\n", 1)[1].split("```", 1)[0]
        self.assertEqual(len(shell.strip().splitlines()), 1)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            tools = root/"tools"
            tools.mkdir()
            for name in ("ops.py", "workspace.py", "release_supply.py", "release_update.py"):
                (tools/name).write_text("# fixture\n")
            archive = root/"source.tar"
            with tarfile.open(archive, "w") as stream:
                stream.add(tools, arcname="tools")
            trace = root/"trace"
            # Exercise the documented integrity pin and the real preflight offline.
            for name, body in {
                "id": 'echo "${UID_FIXTURE:-0}"',
                "uname": 'if [ "$1" = -m ]; then echo x86_64; else echo Linux; fi',
                "systemctl": 'exit 0',
                "docker": 'test "$*" = "compose version" && test -z "$NO_COMPOSE"',
            }.items():
                command = root/name
                command.write_text("#!/bin/sh\n" + body + "\n")
                command.chmod(0o700)
            fixture = f"#!{sys.executable}\n" + '''import os, signal, sys

def interrupt(stage):
    if os.getenv("INTERRUPT_STAGE") != stage:
        return
    # Only signal the isolated foreground group created by this test.
    group = int(os.environ["FIXTURE_GROUP"])
    if group != os.getsid(0) or group != os.getpgrp():
        sys.exit("Command left the foreground process group")
    signal.signal(signal.SIGINT, signal.SIG_DFL)
    os.killpg(group, signal.SIGINT)
'''
            curl = root/"curl"
            curl.write_text(fixture + '''from pathlib import Path
if sys.argv[1:8] != ["-qfs", "--max-time", "30", "--max-filesize", "32768",
                     "https://raw.githubusercontent.com/PolySia-Systems/PolySia/main/tools/install.sh", "-o"]:
    sys.exit(1)
path = Path(sys.argv[8])
path.write_bytes(Path(os.environ["INSTALLER"]).read_bytes())
interrupt("installer")
if os.getenv("TRANSFER_ERROR"):
    sys.exit(28)
if os.getenv("CORRUPT"):
    path.write_text('echo executed >> "$TRACE"; exit 0')
''')
            gh = root/"gh"
            gh.write_text(fixture + '''import shutil
from pathlib import Path
args = sys.argv[1:]
if args[:2] == ["auth", "status"]:
    if "--help" in args:
        for flag in ("--active", "--no-refresh"):
            if os.getenv("MISSING_FLAG") != flag:
                print(flag)
        sys.exit(0)
    if "--no-refresh" not in args or os.getenv("GH_PROMPT_DISABLED") != "1":
        sys.exit(2)
    if "--hostname" not in args or args[args.index("--hostname")+1] != "github.com" or os.getenv("NO_AUTH"):
        sys.exit(1)
    sys.exit(int(bool(os.getenv("STALE_SECONDARY")) and "--active" not in args))
if args[-1] == "--help":
    # gh 2.46 returns zero and prints the parent's usage for unknown subcommands.
    print("gh release", "<command>" if os.getenv("OLD_GH") else args[1], "[flags]")
    sys.exit(0)
with open(os.environ["TRACE"], "a") as out:
    out.write(" ".join(args[:2]) + "\\n")
if args[:2] == ["release", "view"]:
    print("v0.2.19")
elif args[0] == "api":
    print(os.environ["ASSET"])
elif args[:2] == ["release", "download"]:
    if os.getenv("TIMEOUT"):
        print("PRIVATE-GITHUB-MARKER", file=sys.stderr)
        sys.exit(124)
    work = Path(args[args.index("--dir")+1])
    shutil.copyfile(os.environ["ARCHIVE"], work/"source.tar")
    Path(os.environ["WORK"]).write_text(str(work))
    interrupt("download")
elif args[:2] == ["release", "verify-asset"] and os.getenv("DENY"):
    sys.exit(1)
''')
            python = root/"python3"
            python.write_text(fixture + """import json
if sys.argv[1:4] == ["-I", "-S", "-c"]:
    sys.exit(int(bool(os.getenv("OLD_PYTHON"))))
with open(os.environ["TRACE"], "a") as out:
    print("python " + json.dumps(sys.argv[1:]), file=out)
interrupt("install")
""")
            work = root / "work"
            for program in (curl, gh, python):
                program.chmod(0o700)
            valid = "v0.2.19\t" + str(archive.stat().st_size) + "\tsha256:" + supply.digest(archive)["sha256"]
            env = dict(os.environ, PATH=str(root)+os.pathsep+os.environ["PATH"], TRACE=str(trace), INTERRUPT_STAGE="",
                       INSTALLER=str(ops.ROOT/"tools/install.sh"), TMPDIR=str(root),
                       WORK=str(work), ARCHIVE=str(archive), ASSET=valid, POLYSIA_RELEASE_TAG="v0.2.19")
            for overrides in ({}, {"POLYSIA_RELEASE_TAG": ""}, {"ASSET": ""}, {"POLYSIA_RELEASE_TAG": "v0.2.19\nother"},
                              {"ASSET": valid[:-64]+"a"*64}, {"DENY": "1"}, {"CORRUPT": "1"}, {"TRANSFER_ERROR": "1"},
                              {"UID_FIXTURE": "1000"}, {"NO_COMPOSE": "1"}, {"OLD_GH": "1"},
                              {"OLD_PYTHON": "1"}, {"NO_AUTH": "1"}, {"TIMEOUT": "1"},
                              {"STALE_SECONDARY": "1"}, {"MISSING_FLAG": "--active"}, {"MISSING_FLAG": "--no-refresh"}):
                with self.subTest(overrides=overrides):
                    trace.write_text("")
                    result = subprocess.run(["sh", "-c", shell], env=dict(env, **overrides),
                                            capture_output=True, text=True, timeout=15)
                    calls = trace.read_text().splitlines()
                    self.assertFalse(list(root.glob("tmp.*")))
                    self.assertIn("Downloading the PolySia installer", result.stderr)
                    if "api --hostname" in calls:
                        self.assertEqual(result.stderr.splitlines().count("export POLYSIA_RELEASE_TAG=v0.2.19"), 1)
                    else:
                        self.assertNotIn("export POLYSIA_RELEASE_TAG=", result.stderr)
                    if overrides.keys() & {"CORRUPT", "TRANSFER_ERROR"}:
                        self.assertEqual(calls, [])
                        self.assertNotIn("Checking server requirements", result.stderr)
                        self.assertEqual(result.stderr.count("Failed"), 1)
                        self.assertIn("checksum" if "CORRUPT" in overrides else "GitHub access", result.stderr)
                    if "TIMEOUT" in overrides:
                        self.assertIn("Source download timed out", result.stderr)
                        self.assertNotIn("PRIVATE-GITHUB-MARKER", result.stdout + result.stderr)
                        self.assertEqual(calls[-1], "release download")
                    if "MISSING_FLAG" in overrides:
                        self.assertIn("Upgrade GitHub CLI", result.stderr)
                        self.assertIn(overrides["MISSING_FLAG"], result.stderr)
                    if overrides.keys() & {"UID_FIXTURE", "NO_COMPOSE", "OLD_GH", "OLD_PYTHON", "NO_AUTH", "MISSING_FLAG"}:
                        self.assertEqual(calls, [])
                    if not overrides or overrides == {"POLYSIA_RELEASE_TAG": ""} or "STALE_SECONDARY" in overrides:
                        self.assertEqual(result.returncode, 0, result.stderr)
                        directory = Path(work.read_text())
                        expected = ["-B", str(directory/"tools/ops.py"), "install", "--published",
                                    "v0.2.19", str(directory/"source.tar")]
                        self.assertEqual(calls, (["release view"] if "POLYSIA_RELEASE_TAG" in overrides else []) +
                                         ["api --hostname", "release verify", "release download",
                                          "release verify-asset", "python " + json.dumps(expected)])
                    else:
                        self.assertNotEqual(result.returncode, 0)
                        self.assertFalse(any(c.startswith("python ") for c in calls))

            # A background runner can ignore SIGINT. A new session isolates the
            # group but only the child should restore terminal signal handling.
            foreground = """import os, signal, sys
signal.signal(signal.SIGINT, signal.SIG_DFL)
signal.pthread_sigmask(signal.SIG_UNBLOCK, {signal.SIGINT})
os.environ["FIXTURE_GROUP"] = str(os.getpid())
os.execvp(sys.argv[1], sys.argv[1:])
"""
            for interpreter, stage in (("sh", "installer"), ("bash", "installer"), ("sh", "download"), ("sh", "install")):
                with self.subTest(shell=interpreter, interrupt=stage):
                    trace.write_text("")
                    result = subprocess.run([sys.executable, "-c", foreground, interpreter, "-c", shell],
                                            env=dict(env, INTERRUPT_STAGE=stage), start_new_session=True,
                                            capture_output=True, text=True, timeout=15)
                    self.assertIn(result.returncode, (130, -signal.SIGINT), result.stderr)
                    self.assertFalse(list(root.glob("tmp.*")))
                    self.assertNotIn("Failed", result.stderr)
                    calls = trace.read_text().splitlines()
                    if stage == "installer":
                        self.assertEqual(calls, [])
                        self.assertNotIn("Checking server requirements", result.stderr)
                        self.assertEqual(result.stderr.count("Interrupted"), 1)
                        self.assertIn("Repeat Quick Install", result.stderr)
                    elif stage == "download":
                        self.assertEqual(calls[-1], "release download")
                        self.assertEqual(result.stderr.count("Interrupted"), 1)
                    else:
                        self.assertTrue(calls[-1].startswith("python "))
                        # The silent Python stand-in owns the result after handoff.
                        self.assertNotIn("Interrupted", result.stderr)


class ExactInstallImage(unittest.TestCase):
    def test_verified_local_image_is_claimed_before_initialization_without_build(self):
        with patch.dict(os.environ, {}, clear=True), patch("ops.check_install", return_value=REVISION), \
                patch("workspace.preflight", side_effect=[None, IMAGE, IMAGE]), \
                patch("workspace.verify_image") as verify, patch("workspace.docker") as docker, \
                patch("ops.compose", return_value="nobody") as compose, patch("ops.application") as application:
            self.assertEqual(ops.setup(PROJECT, install=True, image_id=IMAGE), (REVISION, IMAGE, False))
            verify.assert_called_once_with(IMAGE, REVISION)
            docker.assert_called_once_with("image", "tag", IMAGE, PROJECT + "-app:latest")
            application.assert_called_once_with(PROJECT, IMAGE, quiet=True, stderr=ANY)
            self.assertNotIn("build", [call.args[1] for call in compose.call_args_list])

    def test_foreign_tag_or_missing_verified_image_never_builds(self):
        for current in (OTHER, None):
            with self.subTest(current=current), patch.dict(os.environ, {}, clear=True), \
                    patch("ops.check_install", return_value=REVISION), patch("workspace.preflight", return_value=current), \
                    patch("workspace.verify_image", side_effect=subprocess.CalledProcessError(1, ["docker"])), \
                    patch("workspace.docker") as docker, patch("ops.compose") as compose:
                with self.assertRaises(ops.InstallError):
                    ops.setup(PROJECT, install=True, image_id=IMAGE)
                docker.assert_not_called()
                compose.assert_not_called()

    def test_same_revision_wrong_image_cannot_start_or_pass_readiness(self):
        state = dict(ready=True, release={"source_revision":REVISION})
        with patch("workspace.preflight", return_value=OTHER), patch("ops.compose") as compose:
            with self.assertRaises(ops.InstallError):
                ops.start(PROJECT, "18765", None, expected_image=IMAGE)
            compose.assert_not_called()
            with self.assertRaises(ops.InstallError):
                ops.verify_install(PROJECT, "18765", REVISION, state, expected_image=IMAGE)

    def test_start_passes_both_immutable_images_to_compose(self):
        def launch(project, *args, overrides, **kwargs):
            self.assertEqual(project, PROJECT)
            self.assertEqual(len(overrides), 1)
            self.assertEqual(overrides[0].read_text(), f"services:\n  app:\n    image: {IMAGE}\n"
                             f"    build: !reset null\n  shadow-worker:\n    image: {IMAGE}\n")
            self.assertIn("--no-build", args)
            self.assertIn("--no-recreate", args)
            self.assertEqual(args[args.index("--pull") + 1], "never")
        for expected in (None, IMAGE):
            with self.subTest(expected=expected), patch("workspace.preflight", return_value=IMAGE), \
                    patch("ops.compose", side_effect=launch) as compose:
                ops.start(PROJECT, "18765", None, expected_image=expected)
                compose.assert_called_once()

    def test_candidate_waits_for_created_db_before_owner_repair(self):
        before = {"db": {"State": {"Running": False, "Status": "created"}}}
        after = {"db": {"State": {"Running": True, "Health": {"Status": "healthy"}}}}
        def preflight(project, action, *args, observed=None, **kwargs):
            if observed is not None:
                observed.update(before if action == "setup" else after)
            return IMAGE
        for empty in ("t", "f"):
            with self.subTest(empty=empty), patch.dict(os.environ, {}, clear=True), \
                    patch("ops.check_install", return_value=REVISION), \
                    patch("workspace.preflight", side_effect=preflight), \
                    patch("ops.compose", side_effect=["", "postgres", empty, ""]) as compose, \
                    patch("ops.application") as application:
                if empty == "t":
                    self.assertEqual(ops.setup(PROJECT, install=True, image_id=IMAGE), (REVISION, IMAGE, False))
                    application.assert_called_once_with(PROJECT, IMAGE, quiet=True, stderr=ANY)
                    self.assertEqual(compose.call_args.args[-2:], ("-f", "/docker-entrypoint-initdb.d/001-owner.sql"))
                else:
                    with self.assertRaisesRegex(ops.InstallError, "existing database objects"):
                        ops.setup(PROJECT, install=True, image_id=IMAGE)
                    application.assert_not_called()
                    self.assertEqual(compose.call_count, 3)
                self.assertEqual(compose.call_args_list[0].args[1], "up")
                self.assertIn("--no-recreate", compose.call_args_list[0].args)
                self.assertIn("--wait", compose.call_args_list[0].args)

    def test_interrupted_runtime_start_does_not_initialize_existing_store(self):
        services = {"db": {"State": {"Running": True, "Health": {"Status": "healthy"}}},
                    "app": {"State": {"Running": True}}}
        def preflight(project, action, *args, observed=None, **kwargs):
            if observed is not None:
                observed.update(services)
            return IMAGE
        with patch.dict(os.environ, {}, clear=True), patch("ops.check_install", return_value=REVISION), \
                patch("workspace.preflight", side_effect=preflight), patch("ops.compose", return_value="nobody") as compose, \
                patch("ops.status", return_value={"ready": False}), patch("ops.application") as application, \
                patch("monitor.provision", return_value=(18766, "fixture")), patch("ops.start") as start, \
                patch("ops.verify_install", return_value={"schema": 16}) as verify:
            ops.install(PROJECT, "18765", None, image_id=IMAGE)
            compose.assert_called_once()
            application.assert_not_called()
            start.assert_called_once_with(PROJECT, "18765", None, expected_image=IMAGE, quiet_output=nullcontext)
            verify.assert_called_once_with(PROJECT, "18765", REVISION, expected_image=IMAGE)

    def test_orphan_volume_probe_is_read_only_and_refuses_nonempty_storage(self):
        volumes = {PROJECT + "_database": ("created", "path"), PROJECT + "_socket": ("created", "path")}
        for response in ("empty", "nonempty"):
            with self.subTest(response=response), patch("workspace.docker", return_value=response) as docker:
                self.assertEqual(workspace.empty_install_volumes(IMAGE, volumes), response == "empty")
                command = docker.call_args.args
                self.assertIn("--read-only", command)
                self.assertIn(IMAGE, command)
                self.assertEqual(command[command.index("--network") + 1], "none")
                self.assertEqual(command[command.index("--pull") + 1], "never")
                mounts = [command[index + 1] for index, value in enumerate(command) if value == "--mount"]
                self.assertEqual(len(mounts), len(volumes))
                self.assertTrue(all(mount.endswith(",readonly,volume-nocopy") for mount in mounts))
        with patch("workspace.docker") as docker:
            self.assertTrue(workspace.empty_install_volumes(IMAGE, {}))
            docker.assert_not_called()

    def test_private_candidate_does_not_enable_stable_channel(self):
        for arguments in (["--candidate", "bundle", "receipt", OTHER, "selected"], ["--image-id", IMAGE]):
            with self.subTest(arguments=arguments), patch.dict(os.environ, {}, clear=True), patch.object(sys, "argv",
                    ["ops", "install", "--stable", *arguments]), \
                    patch("release_supply.install_candidate") as install, patch("ops.install_stable") as stable:
                with self.assertRaises(SystemExit) as exit:
                    ops.main()
                self.assertEqual(exit.exception.code, 2)
                install.assert_not_called()
                stable.assert_not_called()


class PrivateLauncherContract(unittest.TestCase):
    def test_first_connection_fetches_only_the_pinned_launcher_and_reuses_it(self):
        # Exercise the exact server-emitted command, not a reconstruction of its steps.
        with tempfile.TemporaryDirectory() as scratch:
            root = Path(scratch)
            source = root/"release"
            (source/"tools").mkdir(parents=True)
            launcher = source/"tools/connect.ps1"
            launcher.write_text("""
param($Server,$Project,$Port,$Installation,$ReleaseDirectory,[switch]$CreateShortcut,[switch]$VerifyOnly)
if ($env:POLICY_MODE -eq 'explicit') { throw 'Simulated policy refusal' }
[IO.File]::AppendAllText($env:EVENTS, ("run " + (@($Server,$Project,$Port,$Installation,$ReleaseDirectory,
    [string]$CreateShortcut,[string]$VerifyOnly) -join " ") + [Environment]::NewLine))
""", encoding="utf-8")
            target = "9"*32
            with patch("ops.launcher_identity", return_value=target):
                command = ops.connection_command(PROJECT, "65535", source)
                verify = ops.connection_command(PROJECT, "65535", source, verify_only=True)
            events = root/"events"
            cache = root/"laptop user"/"PolySia"
            saved = cache/("connect-"+supply.digest(launcher)["sha256"]+".ps1")
            receiver = root/"receiver.ps1"
            fixture = """
$ErrorActionPreference = 'Stop'
function Read-Host { return $env:SSH_TARGET }
function Get-ExecutionPolicy {
    param([switch]$List)
    if ($List) {
        return [pscustomobject]@{ExecutionPolicy=if ($env:POLICY_MODE -eq 'explicit') {'Restricted'} else {'Undefined'}}
    }
    if ($env:POLICY_MODE) { return 'Restricted' }
    return 'Unrestricted'
}
function Set-ExecutionPolicy {
    param($Scope,$ExecutionPolicy,[switch]$Force)
    [IO.File]::AppendAllText($env:EVENTS, ("policy $Scope $ExecutionPolicy" + [Environment]::NewLine))
}
function scp.exe {
    [IO.File]::AppendAllText($env:EVENTS, ("copy " + ($args -join " ") + [Environment]::NewLine))
    if ($env:TRANSFER -eq 'corrupt') { [IO.File]::WriteAllText($args[-1], 'untrusted content') }
    else { [IO.File]::Copy($env:LAUNCHER, $args[-1]) }
    $global:LASTEXITCODE = if ($env:TRANSFER -eq 'fail') { 1 } else { 0 }
}
"""
            for mode, ssh, statement, success in (
                    ("corrupt", "fixture", command, False), ("fail", "fixture", command, False),
                    ("ok", "-oProxyCommand=bad", command, False),
                    ("ok", "root@192.0.2.10", command, True), ("ok", "root@192.0.2.10", command, True),
                    ("ok", "root@192.0.2.10", verify, True)):
                with self.subTest(mode=mode, ssh=ssh, verify=statement==verify):
                    before = events.read_text().splitlines() if events.exists() else []
                    receiver.write_text(fixture + statement, encoding="utf-8")
                    result = subprocess.run([shutil.which("pwsh"), "-NoProfile", "-NonInteractive", "-File", str(receiver)],
                                            env=dict(os.environ, LOCALAPPDATA=str(cache.parent), SSH_TARGET=ssh,
                                                     LAUNCHER=str(launcher), EVENTS=str(events), TRANSFER=mode),
                                            cwd=root, capture_output=True, text=True, timeout=15)
                    self.assertEqual(result.returncode == 0, success, result.stderr)
                    observed = (events.read_text().splitlines() if events.exists() else [])[len(before):]
                    if ssh.startswith("-"):
                        self.assertEqual(observed, [])
                    elif success:
                        copies = [line for line in observed if line.startswith("copy ")]
                        self.assertEqual(len(copies), int(not any(line.startswith("run ") for line in before)))
                        if copies:
                            self.assertIn("StrictHostKeyChecking=yes", copies[0])
                            self.assertIn(f"{ssh}:{source}/tools/connect.ps1", copies[0])
                        self.assertEqual(observed[-1], f"run {ssh} {PROJECT} 65535 {target} {source} "
                                                       + ("False True" if statement == verify else "True False"))
                        self.assertEqual(saved.read_bytes(), launcher.read_bytes())
                    else:
                        self.assertEqual(len(observed), 1)
                        self.assertTrue(observed[0].startswith("copy "))
                        self.assertFalse(saved.exists())
                    self.assertEqual(list(cache.glob("*.ps1")), [saved] if saved.exists() else [])
            for policy, success in (("default", True), ("explicit", False)):
                with self.subTest(policy=policy):
                    before = events.read_text().splitlines()
                    receiver.write_text(fixture + command, encoding="utf-8")
                    result = subprocess.run([shutil.which("pwsh"), "-NoProfile", "-NonInteractive", "-File", str(receiver)],
                                            env=dict(os.environ, LOCALAPPDATA=str(cache.parent), SSH_TARGET="fixture",
                                                     LAUNCHER=str(launcher), EVENTS=str(events), TRANSFER="ok",
                                                     POLICY_MODE=policy), cwd=root, capture_output=True, text=True, timeout=15)
                    self.assertEqual(result.returncode == 0, success, result.stderr)
                    observed = events.read_text().splitlines()[len(before):]
                    if success:
                        self.assertEqual(observed[0], "policy Process RemoteSigned")
                        self.assertTrue(observed[1].startswith("run "))
                        self.assertEqual(observed[2:], ["policy Process Undefined"])
                    else:
                        self.assertEqual(observed, [])
            saved.write_bytes(b"unexpected local file")
            before = events.read_bytes()
            receiver.write_text(fixture + command, encoding="utf-8")
            result = subprocess.run([shutil.which("pwsh"), "-NoProfile", "-NonInteractive", "-File", str(receiver)],
                                    env=dict(os.environ, LOCALAPPDATA=str(cache.parent), SSH_TARGET="fixture",
                                             LAUNCHER=str(launcher), EVENTS=str(events), TRANSFER="ok"),
                                    cwd=root, capture_output=True, text=True, timeout=15)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(events.read_bytes(), before)
            self.assertEqual(saved.read_bytes(), b"unexpected local file")

    def test_explicit_release_path_is_used_by_every_remote_host_operation(self):
        import re
        script = (ops.ROOT / "tools/connect.ps1").read_text(encoding="utf-8")
        # The receiver supplies the native dialog and Windows/HTTP APIs, and shadows
        # process and SSH commands in a fresh shell with no external executables.
        with tempfile.TemporaryDirectory() as directory:
            # Windows PowerShell checks the full local path before loading a script.
            length = min(176, 166 - len(directory)) if os.name == "nt" else 176
            copy = (Path(directory) / ("long local path " * 11)[:length].rstrip()
                    / ("connect-O'B\u2018\u2019\u201a\u201b rien-" + "0" * 50 + ".ps1"))
            copy.parent.mkdir()
            copy.write_text(script.replace("[Net.HttpWebRequest]", "[Health]")
                            .replace("function Show-ConnectionDialog {", "function Unused-NativeDialog {")
                            .replace("function Start-PrivateTunnel(", "function Unused-PrivateTunnel(")
                            .replace("function Write-WalletInput {", "function Unused-WalletInput {")
                            .replace("function Read-ConnectionReply {", "function Unused-ConnectionReply {")
                            .replace("[Windows.Forms.MessageBox]", "[Prompt]")
                            .replace("[Environment]::GetFolderPath", "[Desktop]::GetFolderPath"), encoding="utf-8")
            pinned_name = "connect-" + supply.digest(copy)["sha256"] + ".ps1"
            receiver = Path(__file__).with_name("launcher.ps1")
            result = subprocess.run([shutil.which("pwsh"), "-NoProfile", "-NonInteractive", "-File", str(receiver), str(copy)],
                                    env=dict(os.environ, PATH=directory), cwd=directory, text=True,
                                    capture_output=True, timeout=30)
            self.assertEqual(result.returncode, 0, result.stderr)
            records = json.loads(result.stdout)
        ports = {"default": 18765, "last-pair": 65534, "last": 65535, "overflow": 65535}
        conflicts = ("alias", "unrelated", "other-directory", "arguments-case", "unreadable")
        self.assertCountEqual([(r["directory"], r["mode"]) for r in records],
                              [(d, m) for d in ("", "/home/operator/" + "long-release-" * 8 + "Release")
                               for m in ("verify", "open", "saved", "repeat", "case", "truncated", *conflicts, "recover", "wrong", "changed-key", "busy", "decline",
                                         "retry", "changed", "limited", "cancel", "close")]
                              + [("", m) for m in ports] + [("/tmp/../other", "invalid"), ("", "edited")])
        target = "a"*32
        project = "polysia-launcher-qa"
        for record in records:
            directory, mode, events = record["directory"], record["mode"], record["events"]
            with self.subTest(directory=directory, mode=mode):
                self.assertNotIn("0123456789abcdef", str(events))
                self.assertNotIn(":65536", str(events))
                if mode in ("invalid", "busy"):
                    self.assertEqual(events, [])
                    continue
                if mode == "changed-key":
                    self.assertEqual(len(events), 1)
                    self.assertIn("StrictHostKeyChecking=yes", events[0])
                    continue
                if mode == "overflow":
                    self.assertEqual(len(events), 1)
                    self.assertIn("Omit -Monitoring", events[0])
                    continue
                port = ports.get(mode, 19821)
                env = f"POLYSIA_PROJECT={project} POLYSIA_PORT={port}"
                forward = f" -L 127.0.0.1:{port}:127.0.0.1:{port}"
                if mode in ("default", "last-pair"):
                    forward += f" -L 127.0.0.1:{port+1}:127.0.0.1:{port+1}"
                alias = "other" if mode == "alias" else "fixture"
                operator = (directory or f"/opt/{project}/current") + "/tools/ops.py"
                self.assertTrue(events[0].endswith(forward + f" {alias} env {env} python3 -B {operator} execution channel"))
                self.assertEqual(events[-1], "closed")
                if mode == "edited":
                    self.assertEqual(len(events), 3)
                    self.assertIn("launcher changed", events[1])
                    continue
                if mode == "truncated":
                    self.assertEqual(len(events), 5)
                    self.assertTrue(events[1].startswith("shortcut "))
                    self.assertEqual(events[2], "inspect")
                    self.assertIn("Windows did not preserve the shortcut", events[-2])
                    continue
                if mode in conflicts:
                    self.assertEqual(len(events), 4)
                    self.assertEqual(events[1], "inspect")
                    self.assertIn(f"PolySia {project} aaaaaaaa.lnk", events[-2])
                    self.assertIn("off the desktop", events[-2])
                    self.assertIn("verified connection command", events[-2])
                    continue
                operator = (directory or f"/opt/{project}/current") + "/tools/ops.py"
                expected = []
                if mode == "open":
                    suffix = f" -Server fixture -Project {project} -Port 19821 -Installation {target}"
                    if directory:
                        suffix += " -ReleaseDirectory " + directory
                    self.assertTrue(events[1].startswith('shortcut -NoProfile -WindowStyle Hidden -Command "& {'))
                    name = copy.name if directory else pinned_name
                    escaped = re.sub(r"['\u2018\u2019\u201a\u201b]", lambda match: match[0] * 2, name)
                    self.assertIn(f"$p=Join-Path $PWD '{escaped}'", events[1])
                    self.assertNotIn(str(copy.parent), events[1])
                    self.assertLessEqual(len(events[1].removeprefix("shortcut ")), 1023)
                    self.assertIn("Get-FileHash -LiteralPath $p -Algorithm SHA256", events[1])
                    self.assertIn("Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned", events[1])
                    self.assertIn("& $p" + suffix + " } catch", events[1])
                    expected.extend([events[1], "inspect"])
                if mode in ("repeat", "case"):
                    expected.append("inspect")
                if mode == "recover":
                    expected.append(f"{env} python3 -B {operator} start --installation {target}")
                observe = f"env {env} python3 -B {operator} observe {target}"
                if mode == "verify" or mode in ports:
                    expected.append(observe)
                elif mode not in ("wrong", "decline"):
                    expected.extend([observe, f"docker exec {project}-app-1 python -m polysia.api.owner issue",
                                     "open http://127.0.0.1:19821/"] * (3 if mode == "retry" else 1))
                if mode in ("open", "recover","cancel"):
                    expected.append(f"connect {target} {'b'*40}")
                    expected.append("input cancelled" if mode=="cancel" else "one protected input")
                if mode == "changed":
                    self.assertIn("Stop and verify", events[-2])
                    expected.append(events[-2])
                self.assertEqual([e.split(" fixture ", 1)[1] if e.startswith("Receive-Remote ") else e
                                  for e in events[1:-1]], expected)
        pattern = re.search(r"\[ValidatePattern\('([^']+)'\)\]\s*\[string\] \$ReleaseDirectory", script)[1]
        pattern = pattern.replace(r"\z", r"\Z")
        for path in ("/home/operator/polysia-release", "/opt/polysia-prod/releases/012abc"):
            self.assertIsNotNone(re.fullmatch(pattern, path))
        for path in ("/", "relative/path", "/tmp/../other", "/tmp//other", "/tmp/space name",
                     "/tmp/$(id)", "/tmp/other;id", "/tmp/'other'", "/tmp/other\n", "/tmp/other/"):
            self.assertIsNone(re.fullmatch(pattern, path), path)
