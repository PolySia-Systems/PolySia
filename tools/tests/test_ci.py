"""Only complete and consistent receipts can qualify the archived product."""

from contextlib import contextmanager
from hashlib import sha256
import json
import os
import struct
import zlib
from functools import lru_cache
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from tests.ci import evidence


@lru_cache
def png(width=1440, height=965, pixel=0):
    def chunk(name, body):
        return struct.pack(">I", len(body)) + name + body + struct.pack(">I", zlib.crc32(name + body))
    header = struct.pack(">IIBBBBB", width or 300, height, 8, 2, 0, 0, 0)
    pixels = b"\0" + bytes([pixel]) + bytes(((width or 300) * 3 + 1) * height - 2)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(pixels, 1)) + chunk(b"IEND", b"")


def capture(view):
    return png(*evidence.VIEWS[view])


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
        self.enterContext(patch.object(evidence, "VIEWS", {"sample-a": (1440, 980), "sample-b": (360, 640)}))
        self.enterContext(patch.object(evidence, "ACCOUNT_SIZE", (1440, 965)))
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.identity = dict(run="11-1", revision="a" * 40, image="sha256:" + "1" * 64,
                             tests="sha256:" + "2" * 64, inputs={"uv.lock": "3" * 64})
        for check in ("lint", "architecture", "python-architecture"):
            (self.root / (check + ".ok")).touch()
        core = ["test_owner_backup.Archive.test_headless_health_and_retired_routes",
                "test_research_decisions.ResearchDecisions.test_budget"]
        self.plan = dict(host=["test_host.H.test_x"], backend=["test_execution.E.test_send", *core])
        for name, ids in self.plan.items():
            (self.root / (name + ".json")).write_text(json.dumps(ids))
        self.passed = dict(self.plan, detached=["tests." + i for i in core])
        for suite, ids in self.passed.items():
            report = json.dumps(dict(run=self.identity["run"], ids=ids))
            (self.root / (suite + ".log")).write_text("passed " + report + "\n" + evidence.summary(ids))
        for lane in evidence.LANES:
            for name in evidence.files(lane, self.identity):
                if name != "discovery.txt":
                    (self.root / name).write_bytes(b"a" * 64 if name.startswith("browser-") else b"fixture")

        (self.root / "account.png").write_bytes(png())
        (self.root / "account.sha256").write_text(sha256(png()).hexdigest())
        self.results = self.root / "test-results"
        self.captures = self.results / "discovery-fixture"
        self.captures.mkdir(parents=True)
        for view in reversed(evidence.VIEWS):
            (self.captures / (view + ".png")).write_bytes(capture(view))
        (self.captures / "private-note.png").write_bytes(b"PRIVATE-TEST-MARKER")
        self.manifest = self.root / "discovery.txt"
        self.manifest.write_bytes(b"stale")
        evidence.collect_discovery(self.results, self.root)
        self.browser = self.root / "records/browser"

        self.recovery = {key: self.identity[key] for key in ("image", "revision")}
        self.recovery.update(
            project="polysia-recovery-qa-" + "a"*12, clone="polysia-r-" + "1"*30, successor="polysia-r-" + "2"*30,
            database="3"*64, removed="4"*64, successor_removed="5"*64, backup_sha256="6"*64, successor_sha256="7"*64,
            bytes=12345, export_seconds=2.3, restore_seconds=1.5, independent_restores=2, chained_restores=2,
            web_refused=True, verified_partial_and_terminal=True, pending_survived_restart=True, history_preserved=True,
            restored_interlock=True, recovered_equals_source=True, cleanup_repeated=True, cross_restore_controls_rejected=True,
            reused_draft_revision_rejected=True, restored_restrictions=True, private_held=True,
            spendable="1.515000", spent_fees="0.025000", repeated_history=dict(runs=850, observations=408000, checksum="8"*64),
            recovery_io=dict(unchanged=1000, queries=4, writes=0, elapsed_seconds=1.2, python_peak_bytes=1234))
        (self.root / "recovery-receipt.txt").write_text(json.dumps(self.recovery))

    def record_all(self):
        for lane in evidence.LANES:
            (self.root / "database.id").write_text("b" * 64)
            evidence.record(self.root, lane, self.identity)

    def test_recovery_requires_a_database_separate_from_backend(self):
        self.record_all()
        evidence.reconcile(self.root, self.identity)
        records = self.root / "records"
        backend = json.loads((records / "backend/receipt.json").read_bytes())
        path = records / "recovery/recovery-receipt.txt"
        recovery = json.loads(path.read_bytes())
        recovery["database"] = backend["database"]
        path.write_text(json.dumps(recovery))
        with self.assertRaisesRegex(ValueError, "Shared recovery database"):
            evidence.reconcile(self.root, self.identity)

    def test_png_header_requires_an_intact_checksum(self):
        path = self.root / "account.png"
        raw = bytearray(png())
        path.write_bytes(raw)
        digest = evidence.image_digest(path, 1440, 965, exact=True)
        self.assertEqual(digest, sha256(raw).hexdigest())
        crc = 16 + int.from_bytes(raw[8:12], "big")
        raw[crc] ^= 1
        path.write_bytes(raw)
        with self.assertRaisesRegex(ValueError, "Invalid PNG chunk"):
            evidence.image_digest(path, 1440, 965, exact=True)

    def test_only_approved_captures_survive_collection_and_transfer(self):
        with patch.object(evidence, "VIEWS", {}), self.assertRaisesRegex(ValueError, "approved visual evidence plan"):
            evidence.collect_discovery(self.results, self.root)
        expected = b"".join(f"{sha256(capture(v)).hexdigest()}  {v}.png\n".encode() for v in evidence.VIEWS)
        self.assertEqual(len(set(expected.splitlines())), len(evidence.VIEWS))
        self.assertEqual(self.manifest.read_bytes(), expected)
        self.results.rename(self.root / "replaced")
        self.record_all()
        digest = sha256(expected).hexdigest()
        self.assertEqual(json.loads((self.browser / "receipt.json").read_bytes())["discovery"], digest)
        self.assertEqual({p.name for p in self.browser.iterdir()}, {
            "receipt.json", "assets.txt", "discovery.txt", "account.png",
            evidence.browser_file(self.identity, "controlled"), evidence.browser_file(self.identity, "research"),
        })
        self.manifest.unlink()
        (self.root / "discovery.sha256").unlink()
        self.assertEqual(evidence.reconcile(self.root, self.identity)["discovery"], digest)
        self.assertEqual(self.manifest.read_bytes(), expected)

    def test_capture_must_be_unique_nonempty_regular_and_in_place(self):
        capture = self.captures / "sample-a.png"
        for invalid in (png()[:22], png(1440, 100), png(1440, 981), png(320, 980)):
            capture.write_bytes(invalid)
            with self.assertRaisesRegex(ValueError, "PNG"):
                evidence.collect_discovery(self.results, self.root)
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
        for path in (self.captures / "sample-a.png", self.captures, self.results):
            with self.subTest(path=path.name), linked(path), self.assertRaises(ValueError):
                evidence.collect_discovery(self.results, self.root)
        self.record_all()
        with linked(self.browser / "discovery.txt"), self.assertRaisesRegex(ValueError, "invalid"):
            evidence.reconcile(self.root, self.identity)

    def test_invalid_list_cannot_be_recorded_even_with_matching_digest(self):
        content = self.manifest.read_bytes().replace(b"sample-a.png", b"private-note.png")
        self.manifest.write_bytes(content)
        (self.root / "discovery.sha256").write_text(sha256(content).hexdigest())
        with self.assertRaisesRegex(ValueError, "Discovery entry"):
            evidence.record(self.root, "browser", self.identity)

    def test_validly_formatted_change_before_recording_is_rejected(self):
        account = self.root / "account.png"
        for invalid in (png()[:22], png(1439), png(pixel=1)):
            account.write_bytes(invalid)
            with self.assertRaisesRegex(ValueError, "PNG|account"):
                evidence.record(self.root, "browser", self.identity)
            self.browser.rmdir()
        account.write_bytes(png())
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
        account = self.browser / "account.png"
        for invalid in (png()[:22], png(1439), png(pixel=1)):
            account.write_bytes(invalid)
            with self.assertRaisesRegex(ValueError, "PNG|account"):
                evidence.reconcile(self.root, self.identity)
        account.write_bytes(png())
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
        for field in self.recovery:
            changed = self.recovery.copy()
            del changed[field]
            with self.subTest(missing=field), self.assertRaisesRegex(ValueError, "Recovery"):
                evidence.recovery_result(changed, self.identity)
        for change in (dict(history_preserved=False), dict(restored_restrictions=False), dict(private_held=1),
                       dict(bytes=True), dict(bytes=0), dict(chained_restores=2.0), dict(independent_restores=0),
                       dict(successor=self.recovery["clone"]), dict(removed=self.recovery["database"]),
                       dict(repeated_history=None), dict(backup_sha256="g"*64), dict(spent_fees="0"),
                       dict(recovery_io=dict(self.recovery["recovery_io"], writes=False))):
            recovery.write_text(json.dumps({**self.recovery, **change}))
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, "Recovery"):
                evidence.reconcile(self.root, self.identity)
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
        ids = self.plan["backend"]
        for bad in (dict(self.passed, backend=ids[1:]), dict(self.passed, backend=ids + ids[:1]),
                    dict(self.passed, backend=["test_execution.E.test_other", *ids[1:]]),
                    dict(self.passed, host=ids, backend=self.plan["host"]),
                    dict(self.passed, detached=self.passed["detached"][1:])):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                evidence.native_results(self.plan, bad)
        host = self.root / "host.log"
        host.write_text(host.read_text().replace("11-1", "11-2"))
        with self.assertRaisesRegex(ValueError, "Stale"):
            evidence.record(self.root, "prepare", self.identity)
        (self.root / "records/prepare").rmdir()
        (self.root / "lint.ok").unlink()
        with self.assertRaisesRegex(ValueError, "lint"):
            evidence.record(self.root, "prepare", self.identity)
        (self.root / "backend.log").write_text("not completed")
        with self.assertRaises(ValueError):
            evidence.record(self.root, "backend", self.identity)
        with self.assertRaises(FileExistsError):
            evidence.record(self.root, "backend", self.identity)
