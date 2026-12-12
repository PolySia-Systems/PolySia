"""Exercise the installed pg_dump, the exported snapshot and HTTP resource controls."""

from contextlib import contextmanager
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
from tests.qa_database import database_enabled
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import threading
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

import psycopg

from polysia import backup, discovery_web, foundation, web


class BackupHeadroom(unittest.TestCase):
    def test_limit_includes_header_and_rejects_an_exactly_full_dump(self):
        limit = 256 * 1024**2

        def finish_dump(command, *, stdout, **options):
            self.assertIn(f"--fsize={limit}", command)
            self.assertEqual(stdout.tell(), len(backup.HEADER))
            # Simulate the resulting file offset without allocating a large buffer.
            stdout.seek(size)

        for size in (limit - 1, limit, limit + 1):
            with self.subTest(size=size), patch.object(backup, "connect"), \
                    patch.object(backup.subprocess, "run", side_effect=finish_dump):
                if size < limit:
                    with backup.archive() as (stream, measured):
                        self.assertEqual(measured, size)
                        self.assertEqual(stream.readline(), backup.HEADER)
                else:
                    with self.assertRaisesRegex(ValueError, "256 MiB"), backup.archive():
                        self.fail("An oversized dump became available for download.")

    def test_operator_warning_uses_completed_archive_bytes(self):
        from polysia.backup_capacity import capacity_warning

        self.assertIsNone(capacity_warning(224 * 1024**2 - 1))
        self.assertIn("33,554,432 bytes", capacity_warning(224 * 1024**2))
        self.assertIn("26,926,949 bytes", capacity_warning(241_508_507))


@contextmanager
def readiness_server():
    with ThreadingHTTPServer(("127.0.0.1", 0), web.Handler) as server:
        thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02})
        thread.start()
        try:
            yield server.server_port
        finally:
            server.shutdown()
            thread.join()


def request(port, path, body=None):
    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        headers = {"Content-Type": "application/json", "Origin": f"http://127.0.0.1:{port}"} if body else {}
        connection.request("POST" if body else "GET", path, json.dumps(body) if body else None, headers)
        response = connection.getresponse()
        return response.status, response.read()
    finally:
        connection.close()


class PublicAssetCache(unittest.TestCase):
    def test_returning_browser_revalidates_current_bytes_and_failures(self):
        def get(path, condition=None):
            connection = HTTPConnection("127.0.0.1", port, timeout=5)
            try:
                headers = {"If-None-Match": condition} if condition else {}
                connection.request("GET", path, headers=headers)
                response = connection.getresponse()
                return response.status, response.headers, response.read()
            finally:
                connection.close()

        with TemporaryDirectory() as directory, readiness_server() as port:
            asset = Path(directory) / "appearance.js"
            asset.write_bytes(b"first release")
            with patch.object(discovery_web, "STATIC", asset.parent):
                path = "/assets/appearance.js"
                code, headers, body = get(path)
                self.assertEqual((code, body), (200, b"first release"))
                self.assertEqual(headers["Cache-Control"], "public, no-cache")
                tag = headers["ETag"]
                for condition in (tag, "*", f'"other,tag", W/{tag}'):
                    code, headers, body = get(path, condition)
                    self.assertEqual((code, body, headers["ETag"]), (304, b"", tag))
                    self.assertEqual(headers["Cache-Control"], "public, no-cache")
                    self.assertNotIn("Content-Length", headers)
                asset.write_bytes(b"other release")
                code, headers, body = get(path, tag)
                self.assertEqual((code, body), (200, b"other release"))
                self.assertNotEqual(headers["ETag"], tag)
                asset.unlink()
                code, headers, _ = get(path, "*")
                self.assertEqual((code, headers["Cache-Control"]), (503, "no-store"))
                code, headers, _ = get("/unavailable-route", "*")
                self.assertEqual((code, headers["Cache-Control"]), (404, "no-store"))
                self.assertNotIn("ETag", headers)


@unittest.skipUnless(database_enabled("POLYSIA_BACKUP_TEST_DB"), "requires isolated PostgreSQL")
class Archive(unittest.TestCase):
    def test_readiness_rejects_missing_table_and_wrong_column_type(self):
        state = foundation.status()
        self.assertTrue(state["ready"])
        self.assertEqual(state["schema"], foundation.SCHEMA_VERSION)
        for alter, restore, error in (
            ("ALTER TABLE watched_wallets RENAME TO readiness_test_wallets",
             "ALTER TABLE readiness_test_wallets RENAME TO watched_wallets", "schema_missing"),
            ("ALTER TABLE watched_wallets ALTER COLUMN label TYPE varchar(60)",
             "ALTER TABLE watched_wallets ALTER COLUMN label TYPE text", "schema_incompatible"),
        ):
            with self.subTest(error=error):
                with foundation.database() as db:
                    db.execute(alter)
                try:
                    state = foundation.status()
                    self.assertFalse(state["ready"])
                    self.assertEqual(state["error"], error)
                    self.assertEqual(state["components"], ["watched_wallets"])
                finally:
                    with foundation.database() as db:
                        db.execute(restore)
        self.assertTrue(foundation.status()["ready"])

    def test_health_and_operations_reject_an_incomplete_frontend(self):
        self.assertEqual(discovery_web.missing_entry_assets(), [])
        entries = {"js": discovery_web.WORKSPACE_ENTRIES["js"]}
        handler = Mock()
        with patch.object(discovery_web, "WORKSPACE_ENTRIES", entries):
            web.Handler.operations(handler, "/health")
            code, mime, body = handler.reply.call_args.args
            self.assertEqual((code, mime), (503, "application/json"))
            state = json.loads(body)
            self.assertFalse(state["ready"])
            self.assertEqual(state["error"], "frontend_incomplete")
            self.assertEqual(state["components"], ["ui/workspace-*.css"])

            web.Handler.operations(handler, "/operations")
            handler.frontend_unavailable.assert_called_once_with()


    def test_unreadable_bundle_returns_503_and_recovers(self):
        route = discovery_web.WORKSPACE_ENTRIES["css"]
        contents = discovery_web.UI_ASSETS[route].read_bytes()
        with TemporaryDirectory() as directory, readiness_server() as port:
            css = Path(directory) / "workspace-test.css"
            css.write_bytes(contents)
            with patch.dict(discovery_web.UI_ASSETS, {route: css}):
                self.assertEqual(request(port, "/health")[0], 200)
                css.chmod(0)
                self.assertEqual(css.stat().st_size, len(contents))
                with self.assertRaises(PermissionError):
                    css.read_bytes()

                status, raw = request(port, "/health")
                self.assertEqual(status, 503)
                health = json.loads(raw)
                self.assertFalse(health["ready"])
                self.assertEqual(health["error"], "frontend_incomplete")
                self.assertEqual(health["components"], ["ui/workspace-*.css"])
                for path in ("/operations", "/accounts", route):
                    self.assertEqual(request(port, path)[0], 503, path)

                css.chmod(0o644)
                for path in ("/health", "/operations", "/accounts"):
                    self.assertEqual(request(port, path)[0], 200, path)
                self.assertEqual(request(port, route), (200, contents))

    def test_wallet_upsert_requires_a_usable_address_key(self):
        with readiness_server() as port:
            address = "0x" + uuid4().hex.rjust(40, "0")
            def wallet(label):
                status, raw = request(port, "/api/watch", {"address": address, "label": label})
                return status, json.loads(raw)

            status, initial = wallet("Readiness test")
            self.assertEqual(status, 200)
            with foundation.database() as db:
                db.execute("ALTER TABLE watched_wallets DROP CONSTRAINT watched_wallets_address_key")
            try:
                for index in ("", "UNIQUE (address) DEFERRABLE",
                              "ON watched_wallets (address) WHERE address > ''",
                              "ON watched_wallets ((lower(address)))",
                              "ON watched_wallets (id) INCLUDE (address)",
                              "ON watched_wallets (address, label)"):
                    with self.subTest(index=index):
                        if index:
                            with foundation.database() as db:
                                if index.startswith("UNIQUE"):
                                    db.execute("ALTER TABLE watched_wallets ADD CONSTRAINT readiness_test_key " + index)
                                else:
                                    db.execute("CREATE UNIQUE INDEX readiness_test_key " + index)
                        try:
                            self.assertEqual(wallet("Unavailable")[0], 503)
                            status, raw = request(port, "/health")
                            self.assertEqual(status, 503)
                            health = json.loads(raw)
                            self.assertFalse(health["ready"])
                            self.assertEqual(health["error"], "schema_incompatible")
                            self.assertEqual(health["components"], ["watched_wallets"])
                            self.assertEqual(request(port, "/operations")[0], 503)
                        finally:
                            if index:
                                with foundation.database() as db:
                                    if index.startswith("UNIQUE"):
                                        db.execute("ALTER TABLE watched_wallets DROP CONSTRAINT readiness_test_key")
                                    else:
                                        db.execute("DROP INDEX readiness_test_key")
                with foundation.database() as db:
                    db.execute("CREATE UNIQUE INDEX readiness_test_key ON watched_wallets (address) INCLUDE (label)")
                try:
                    self.assertEqual(request(port, "/health")[0], 200)
                    self.assertEqual(request(port, "/operations")[0], 200)
                    self.assertEqual(wallet("Recovered"), (200, dict(initial, label="Recovered")))
                finally:
                    with foundation.database() as db:
                        db.execute("DROP INDEX readiness_test_key")
            finally:
                with foundation.database() as db:
                    db.execute("ALTER TABLE watched_wallets ADD CONSTRAINT watched_wallets_address_key UNIQUE (address)")
                    db.execute("DELETE FROM watched_wallets WHERE address = %s", (address,))

    def test_shadow_identity_accepts_reordered_equivalent_key(self):
        with foundation.database() as db:
            db.execute("ALTER TABLE shadow_observations DROP CONSTRAINT shadow_observations_pkey")
        try:
            state = foundation.status()
            self.assertFalse(state["ready"])
            self.assertEqual(state["error"], "schema_incompatible")
            self.assertEqual(state["components"], ["shadow_observations"])
            with foundation.database() as db:
                db.execute("CREATE UNIQUE INDEX readiness_test_observations "
                           "ON shadow_observations (source_id, run_id) INCLUDE (event)")
            try:
                self.assertTrue(foundation.status()["ready"])
            finally:
                with foundation.database() as db:
                    db.execute("DROP INDEX readiness_test_observations")
        finally:
            with foundation.database() as db:
                db.execute("ALTER TABLE shadow_observations ADD PRIMARY KEY (run_id, source_id)")

    def test_one_snapshot_for_guard_and_dump(self):
        before, after = uuid4(), uuid4()

        def add_wallet(key, suffix):
            with foundation.connect() as db:
                db.execute("INSERT INTO watched_wallets VALUES (%s,%s,%s)",
                           (key, "0x" + key.hex + suffix, "Backup snapshot fixture"))

        add_wallet(before, "00000001")
        original = subprocess.run

        def concurrent_write(*args, **kwargs):
            add_wallet(after, "00000002")
            return original(*args, **kwargs)
        try:
            with patch.object(backup.subprocess, "run", side_effect=concurrent_write), backup.archive() as (f, n):
                data = f.read()
                self.assertEqual(len(data), n)
                self.assertEqual(data.splitlines()[0], b"-- PolySia Shadow workspace backup v1 PostgreSQL 19")
                self.assertIn(b"-- Dumped by pg_dump version 19.", data)
                self.assertIn(str(before).encode(), data)
                self.assertNotIn(str(after).encode(), data)
        finally:
            with foundation.connect() as db:
                db.execute("DELETE FROM watched_wallets WHERE id IN (%s,%s)", (before, after))

    def test_schema_lock_and_unknown_storage_fail_closed(self):
        with foundation.connect() as db:
            db.execute("SELECT pg_advisory_xact_lock(81074001)")
            with self.assertRaises(backup.BackupBusy), backup.archive():
                self.fail()
        with foundation.connect() as db:
            db.execute("CREATE TABLE backup_qa_unknown (id int)")
        try:
            with self.assertRaises(psycopg.Error), backup.archive():
                self.fail()
        finally:
            with foundation.connect() as db:
                db.execute("DROP TABLE backup_qa_unknown")

    def test_overlapping_archives_share_database_lock(self):
        original = subprocess.run
        entered, release = threading.Event(), threading.Event()
        errors = []
        def slow(*args, **kwargs):
            entered.set()
            if not release.wait(5):
                raise TimeoutError()
            return original(*args, **kwargs)
        def first():
            try:
                with backup.archive():
                    pass
            except Exception as error:
                errors.append(error)
        with patch.object(backup.subprocess, "run", side_effect=slow):
            worker = threading.Thread(target=first)
            worker.start()
            try:
                self.assertTrue(entered.wait(5))
                with self.assertRaises(backup.BackupBusy), backup.archive():
                    self.fail()
            finally:
                release.set()
                worker.join(10)
        self.assertFalse(errors)
        self.assertFalse(worker.is_alive())
