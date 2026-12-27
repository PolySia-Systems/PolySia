"""Validate the public host notice before reading or requesting an update."""

import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from polysia import foundation, release_request
from polysia.errors import Failure, WorkspaceError


class ReleaseNotice(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (self.root / "state").mkdir()
        (self.root / "inbox").mkdir()
        (self.root / "state" / "offer.lock").touch()
        self.path = self.root / "state" / "notice.json"
        self.enterContext(patch.object(release_request, "ROOT", self.root))
        self.valid = dict(id="a" * 32, target="b" * 40, phase="staged", detail="")

    def test_replacement_excludes_new_operations_until_interrupted_hold_is_recovered(self):
        import fcntl
        import os

        state = self.root / "state"
        self.enterContext(patch.object(foundation, "WORKSPACE_STATE", state))
        descriptor = os.open(state, os.O_RDONLY | os.O_DIRECTORY)
        try:
            fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaises(foundation.MaintenanceActive), foundation.workspace_operation():
                self.fail("admitted during replacement")
            hold = state / "workspace-hold.json"
            hold.write_text(json.dumps({"id": self.valid["id"]}))
        finally:
            os.close(descriptor)
        with self.assertRaises(foundation.MaintenanceActive), foundation.workspace_operation():
            self.fail("admitted after interrupted replacement")
        hold.unlink()
        with foundation.workspace_operation():
            self.assertFalse(hold.exists())

    def test_missing_notice_and_valid_host_phases(self):
        self.assertEqual(release_request.notice(), {"phase": "unconfigured"})
        with self.assertRaises(WorkspaceError) as error:
            release_request.request({"id": self.valid["id"]},check=lambda:[])
        self.assertEqual(error.exception.kind, Failure.CONFLICT)
        for phase in ("staged", "applying", "verified", "failed", "rolling_back",
                      "rolled_back", "rollback_failed", "withdrawn"):
            with self.subTest(phase=phase):
                expected = dict(self.valid, phase=phase)
                self.path.write_text(json.dumps(expected), encoding="utf-8")
                self.assertEqual(release_request.notice(), expected)

    def test_stale_channel_cannot_authorize_an_older_offer(self):
        notice = dict(self.valid, version="0.2.0")
        self.path.write_text(json.dumps(notice))
        channel = self.path.with_name("channel.json")
        request = {"id": self.valid["id"]}
        with patch("time.time", return_value=50000):
            for value in (None, dict(status="available",checked=1), dict(status="available",checked=50001),
                          dict(status="available",checked=True), dict(status="withdrawn",checked=49999)):
                if value:
                    channel.write_text(json.dumps(value))
                with self.assertRaises(WorkspaceError):
                    release_request.request(request, check=lambda:[])
                self.assertEqual(list((self.root/"inbox").iterdir()), [])
            channel.write_text(json.dumps(dict(status="available",checked=49999)))
            for _ in range(2):
                self.assertEqual(release_request.request(request, check=lambda:[]), dict(notice, phase="requested"))
            self.assertEqual(list((self.root/"inbox").iterdir()), [self.root/"inbox"/request["id"]])

    def test_malformed_notices_fail_closed(self):
        invalid = [None, [], {}, dict(self.valid, id=1), dict(self.valid, id="../outside"),
                   dict(self.valid, target="short"), dict(self.valid, target=None),
                   dict(self.valid, phase="unknown"), dict(self.valid, phase=[]),
                   dict(self.valid, detail=None), dict(self.valid, extra="unexpected"),
                   dict(self.valid, phase="requested"), dict(self.valid, version="1.2.3-beta"),
                   dict(self.valid, version="0.1.0\n"), dict(self.valid, version="9.01.3")]
        for field in self.valid:
            invalid.append({k: v for k, v in self.valid.items() if k != field})
        raw = json.dumps(self.valid).encode()
        duplicate = raw[:-1] + b', "phase": "staged"}'
        payloads = [json.dumps(value).encode() for value in invalid]
        payloads += [b"{", b"\xff", duplicate, raw + b" " * 4096, raw + b"garbage"]
        for payload in payloads:
            with self.subTest(payload=payload[:120]):
                self.path.write_bytes(payload)
                for call in (release_request.notice,
                             lambda: release_request.request({"id": self.valid["id"]},check=lambda:[])):
                    with self.assertRaises(WorkspaceError) as error:
                        call()
                    self.assertEqual(error.exception.kind, Failure.UNAVAILABLE)
                self.assertEqual(list((self.root / "inbox").iterdir()), [])

    def test_exact_staged_request_and_idempotent_readback(self):
        self.path.write_text(json.dumps(self.valid), encoding="utf-8")
        with self.assertRaises(WorkspaceError) as error:
            release_request.request({"id": "c" * 32},check=lambda:[])
        self.assertEqual(error.exception.kind, Failure.CONFLICT)
        self.assertEqual(list((self.root / "inbox").iterdir()), [])
        with self.assertRaises(WorkspaceError):
            release_request.request({"id":self.valid["id"]},check=lambda:["execution"])
        self.assertEqual(list((self.root / "inbox").iterdir()), [])
        expected = dict(self.valid, phase="requested")
        self.assertEqual(release_request.request({"id": self.valid["id"]},check=lambda:[]), expected)
        self.assertEqual(release_request.request({"id": self.valid["id"]},check=lambda:[]), expected)
        self.assertEqual(release_request.notice(), expected)
        self.assertEqual([p.name for p in (self.root / "inbox").iterdir()], [self.valid["id"]])
