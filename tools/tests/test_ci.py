"""Only complete and consistent receipts can qualify the archived product."""

from contextlib import contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from tests.ci import evidence


@contextmanager
def linked(path):
    if os.name == "nt":
        # Windows checkouts may lack the privilege to create symbolic links.
        with patch.object(Path, "is_symlink", lambda p: p == path):
            yield
        return
    with TemporaryDirectory() as directory:
        original = path.rename(Path(directory) / "original")
        path.symlink_to(original)
        try:
            yield
        finally:
            path.unlink()
            original.rename(path)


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
                if name != "discovery.txt":
                    (self.root / name).write_bytes(b"a" * 64 if name.startswith("browser-") else b"fixture")

        self.results = self.root / "test-results"
        self.captures = self.results / "discovery-fixture"
        self.captures.mkdir(parents=True)
        for view in reversed(evidence.DISCOVERY):
            (self.captures / (view + ".png")).write_bytes(view.encode())
        (self.captures / "private-note.png").write_bytes(b"PRIVATE-TEST-MARKER")
        self.manifest = self.root / "discovery.txt"
        self.manifest.write_bytes(b"stale")
        evidence.collect_discovery(self.results, self.root)
        self.browser = self.root / "records/browser"

        self.recovery = {key: self.identity[key] for key in ("image", "revision")}
        (self.root / "recovery-receipt.txt").write_text(json.dumps(self.recovery))

    def record_all(self):
        for lane in evidence.LANES:
            evidence.record(self.root, lane, self.identity)

    def test_only_approved_captures_survive_collection_and_transfer(self):
        expected = b"".join(f"{sha256(v.encode()).hexdigest()}  {v}.png\n".encode() for v in evidence.DISCOVERY)
        self.assertEqual(len(set(expected.splitlines())), 19)
        self.assertEqual(self.manifest.read_bytes(), expected)
        self.results.rename(self.root / "replaced")
        self.record_all()
        digest = sha256(expected).hexdigest()
        self.assertEqual(json.loads((self.browser / "receipt.json").read_bytes())["discovery"], digest)
        self.assertEqual({p.name for p in self.browser.iterdir()}, {
            "receipt.json", "assets.txt", "discovery.txt", "account-1440.png",
            evidence.browser_file(self.identity, "controlled"), evidence.browser_file(self.identity, "research"),
        })
        self.manifest.unlink()
        (self.root / "discovery.sha256").unlink()
        self.assertEqual(evidence.reconcile(self.root, self.identity)["discovery"], digest)
        self.assertEqual(self.manifest.read_bytes(), expected)

    def test_capture_must_be_unique_nonempty_regular_and_in_place(self):
        capture = self.captures / "desktop-light.png"
        other = self.results / "discovery-other"
        other.mkdir()
        (other / capture.name).write_bytes(b"duplicate")
        with self.assertRaisesRegex(ValueError, "one capture"):
            evidence.collect_discovery(self.results, self.root)
        (other / capture.name).unlink()
        capture.rename(self.results / capture.name)
        with self.assertRaisesRegex(ValueError, "one capture"):
            evidence.collect_discovery(self.results, self.root)
        capture.touch()
        with self.assertRaisesRegex(ValueError, "invalid"):
            evidence.collect_discovery(self.results, self.root)
        capture.unlink()
        capture.mkdir()
        with self.assertRaisesRegex(ValueError, "invalid"):
            evidence.collect_discovery(self.results, self.root)

    def test_linked_capture_directory_or_manifest_is_rejected(self):
        for path in (self.captures / "desktop-light.png", self.captures, self.results):
            with self.subTest(path=path.name), linked(path), self.assertRaises(ValueError):
                evidence.collect_discovery(self.results, self.root)
        self.record_all()
        with linked(self.browser / "discovery.txt"), self.assertRaisesRegex(ValueError, "invalid"):
            evidence.reconcile(self.root, self.identity)

    def test_invalid_list_cannot_be_recorded_even_with_matching_digest(self):
        content = self.manifest.read_bytes().replace(b"desktop-light.png", b"private-note.png")
        self.manifest.write_bytes(content)
        (self.root / "discovery.sha256").write_text(sha256(content).hexdigest())
        with self.assertRaisesRegex(ValueError, "Discovery entry"):
            evidence.record(self.root, "browser", self.identity)

    def test_validly_formatted_change_before_recording_is_rejected(self):
        self.manifest.write_bytes(b"0" * 64 + self.manifest.read_bytes()[64:])
        with self.assertRaisesRegex(ValueError, "Discovery digest"):
            evidence.record(self.root, "browser", self.identity)

    def test_transferred_manifest_requires_exact_entries_even_with_matching_digest(self):
        self.record_all()
        path = self.browser / "discovery.txt"
        receipt = self.browser / "receipt.json"
        data = json.loads(receipt.read_bytes())
        first, rest = path.read_bytes().split(b"\n", 1)
        second = rest.split(b"\n", 1)[0]
        for defect, content in (
            ("missing", rest), ("duplicate", second + b"\n" + rest),
            ("extra", first + b"\n" + first + b"\n" + rest),
            ("unexpected", b"0" * 64 + b"  other.png\n" + rest),
            ("private", b"0" * 64 + b"  private-note.png\n" + rest),
            ("path", first[:66] + b"../" + first[66:] + b"\n" + rest),
            ("uppercase", b"A" * 64 + first[64:] + b"\n" + rest),
            ("non-hex", b"g" + first[1:] + b"\n" + rest),
            ("short", first[1:] + b"\n" + rest),
            ("long", b"0" + first + b"\n" + rest),
            ("spacing", first[:64] + first[65:] + b"\n" + rest),
            ("blank", first + b"\n\n" + rest),
            ("line ending", first + b"\r\n" + rest),
            ("suffix", first + b".txt\n" + rest),
        ):
            path.write_bytes(content)
            receipt.write_text(json.dumps({**data, "discovery": sha256(content).hexdigest()}))
            with self.subTest(defect=defect), self.assertRaisesRegex(ValueError, "Discovery"):
                evidence.reconcile(self.root, self.identity)

    def test_transferred_files_and_digest_must_match(self):
        self.record_all()
        path = self.browser / "discovery.txt"
        content = path.read_bytes()
        private = self.browser / "private-note.png"
        private.write_bytes(b"PRIVATE-TEST-MARKER")
        with self.assertRaisesRegex(ValueError, "Unexpected evidence"):
            evidence.reconcile(self.root, self.identity)
        private.unlink()
        path.unlink()
        with self.assertRaisesRegex(ValueError, "Unexpected evidence"):
            evidence.reconcile(self.root, self.identity)
        path.touch()
        with self.assertRaisesRegex(ValueError, "invalid"):
            evidence.reconcile(self.root, self.identity)
        path.write_bytes(b"0" * 64 + content[64:])
        with self.assertRaisesRegex(ValueError, "Discovery digest"):
            evidence.reconcile(self.root, self.identity)

    def test_incomplete_or_replaced_results_do_not_qualify(self):
        self.record_all()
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
