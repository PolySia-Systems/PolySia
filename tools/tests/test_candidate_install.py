"""Verify the candidate handoff and bound image without using a real workspace."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch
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
        for name in {*supply.INPUTS, "tools/ops.py"}:
            path = source/name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(REVISION if name == "polysia/release.txt" else name)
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
        self.load = mocked("subprocess.run", return_value=subprocess.CompletedProcess([], 0))
        self.inspect = mocked("workspace.inspect", return_value={"Id":IMAGE})
        self.verify = mocked("workspace.verify_image")

    def write_receipt(self):
        with ZipFile(self.proof, "w") as stream:
            stream.writestr("release-receipt.json", json.dumps(self.receipt))
        return "sha256:" + supply.digest(self.proof)["sha256"]

    def install(self):
        return supply.install_candidate(self.bundle, self.proof, self.proof_digest, self.destination)

    def test_select_and_repeat_the_exact_candidate_without_loading_twice(self):
        self.inspect.side_effect = [subprocess.CalledProcessError(1, ["docker"]), {"Id":IMAGE}]
        self.assertEqual(self.install(), 0)
        self.assertEqual(self.destination.joinpath("polysia/release.txt").read_text(), REVISION)
        self.assertEqual(self.load.call_args_list[0].args[0][:3], ["docker","image","load"])
        command = [sys.executable, "-B", str(self.destination/"tools/ops.py"), "install", "--image-id", IMAGE]
        self.assertEqual(self.load.call_args.args[0], command)
        self.assertEqual(self.install(), 0)
        self.assertEqual([call.args[0] for call in self.load.call_args_list[1:]], [command, command])
        self.verify.assert_called_with(IMAGE, REVISION)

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


class ExactInstallImage(unittest.TestCase):
    def test_verified_local_image_is_claimed_before_initialization_without_build(self):
        with patch.dict(os.environ, {}, clear=True), patch("ops.check_install", return_value=REVISION), \
                patch("workspace.preflight", side_effect=[None, IMAGE, IMAGE]), \
                patch("workspace.verify_image") as verify, patch("workspace.docker") as docker, \
                patch("ops.compose", return_value="nobody") as compose, patch("ops.application") as application:
            self.assertEqual(ops.setup(PROJECT, install=True, image_id=IMAGE), (REVISION, IMAGE, False))
            verify.assert_called_once_with(IMAGE, REVISION)
            docker.assert_called_once_with("image", "tag", IMAGE, PROJECT + "-app:latest")
            application.assert_called_once_with(PROJECT, IMAGE)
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
