"""Only complete and consistent receipts can qualify the archived product."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from tests.ci import evidence


class Qualification(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.identity = dict(run="11-1", revision="a" * 40, image="sha256:" + "1" * 64,
                             tests="sha256:" + "2" * 64, inputs={"uv.lock": "3" * 64})
        for check in ("lint", "architecture", "python-architecture"):
            (self.root / (check + ".ok")).touch()
        for suite in ("host", "backend", "detached"):
            (self.root / (suite + ".log")).write_text("verified 1 " + "f" * 64)
        for lane in evidence.LANES:
            for name in evidence.files(lane, self.identity):
                (self.root / name).write_bytes(b"a" * 64 if name.startswith("browser-") else b"fixture")

        self.recovery = {key: self.identity[key] for key in ("image", "revision")}
        (self.root / "recovery-receipt.txt").write_text(json.dumps(self.recovery))

    def test_incomplete_or_replaced_results_do_not_qualify(self):
        for lane in evidence.LANES:
            evidence.record(self.root, lane, self.identity)
        proof = evidence.reconcile(self.root, self.identity)
        self.assertEqual(proof["image"], self.identity["image"])
        self.assertEqual(set(proof["browsers"]), {"controlled", "research", "shadow", "execution"})
        for key in ("run", "revision", "image", "tests", "inputs"):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "identity"):
                evidence.reconcile(self.root, {**self.identity, key: "changed"})
        recovery = self.root / "records/recovery/recovery-receipt.txt"
        for key in ("revision", "image"):
            recovery.write_text(json.dumps({**self.recovery, key: "changed"}))
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "Recovery"):
                evidence.reconcile(self.root, self.identity)
        recovery.write_text(json.dumps(self.recovery))
        assets = self.root / "records/browser/assets.txt"
        assets.write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "assets"):
            evidence.reconcile(self.root, self.identity)
        assets.write_bytes(b"fixture")
        (self.root / "records/decisions").rename(self.root / "cancelled")
        with self.assertRaisesRegex(ValueError, "job"):
            evidence.reconcile(self.root, self.identity)

    def test_omitted_prerequisite_and_unfinished_native_run(self):
        (self.root / "lint.ok").unlink()
        with self.assertRaisesRegex(ValueError, "lint"):
            evidence.record(self.root, "prepare", self.identity)
        (self.root / "backend.log").write_text("not completed")
        with self.assertRaises(ValueError):
            evidence.record(self.root, "backend", self.identity)
        with self.assertRaises(FileExistsError):
            evidence.record(self.root, "backend", self.identity)
