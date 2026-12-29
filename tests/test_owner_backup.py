"""Exercise the installed pg_dump, the exported snapshot and HTTP resource controls."""

from contextlib import contextmanager, nullcontext
from hashlib import sha256
from pathlib import Path
from http.client import HTTPConnection
import asyncio
import socket
from time import monotonic, sleep

from granian.server.embed.asyncio import Server
from granian.constants import Interfaces, HTTPModes
from granian.http import HTTP1Settings
import json
from tests.qa_database import database_enabled
import subprocess
import threading
import unittest
from unittest.mock import patch
from uuid import uuid4

import psycopg

from polysia import backup, backup_web, foundation, web


DUMP_VERSION = b"-- Dumped by pg_dump version 19."


class BackupHeadroom(unittest.TestCase):
    def test_limit_includes_header_and_rejects_an_exactly_full_dump(self):
        def finish_dump(command, *, stdout, **options):
            self.assertIn(f"--fsize={limit}", command)
            self.assertEqual(stdout.tell(), len(backup.HEADER))
            stdout.write(b"\n\\restrict sample\n")
            end = b"\n-- PostgreSQL database dump complete\n--\n\n\\unrestrict sample\n\n"
            stdout.seek(size - len(end))
            stdout.write(end)

        for operator, limit in ((False, 256 * 1024**2), (True, 320 * 1024**2)):
            for size in (limit - 1, limit, limit + 1):
                with self.subTest(size=size), patch.object(backup, "connect") as connect, \
                        patch.object(backup.subprocess, "run", side_effect=finish_dump):
                    database = connect.return_value.__enter__.return_value
                    rows = [(True,), None if operator else (False,), ("synthetic-snapshot",)]
                    database.execute.return_value.fetchone.side_effect = rows
                    if size < limit:
                        with backup.archive(operator=operator) as (stream, measured):
                            self.assertEqual(measured, size)
                            self.assertEqual(stream.readline(), backup.HEADER)
                    else:
                        with self.assertRaisesRegex(ValueError, f"{limit // 1024**2} MiB"), backup.archive(operator=operator):
                            self.fail("An oversized dump became available for download.")

    def test_successful_process_with_incomplete_dump_cannot_publish(self):
        complete = b"\n-- PostgreSQL database dump complete\n--\n\n\\unrestrict first\n\n"
        for tail in (b"", complete[:-4], complete.replace(b"first", b"other")):
            def partial(command, *, stdout, **kwargs):
                stdout.write(b"\n\\restrict first\n" + tail)

            with self.subTest(tail=tail), patch.object(backup, "connect") as connect, \
                    patch.object(backup.subprocess, "run", side_effect=partial):
                db = connect.return_value.__enter__.return_value
                db.execute.return_value.fetchone.side_effect = [(True,), None, ("snapshot",)]
                with self.assertRaisesRegex(ValueError, "Incomplete"), backup.archive(operator=True):
                    self.fail("An incomplete dump was released.")

    def test_operator_rejects_an_invalid_provider_journal_before_dumping(self):
        with patch.object(backup,"connect") as connect, patch.object(backup.subprocess,"run") as dump, \
                patch("polysia.read_recovery.verify_archive",side_effect=ValueError("Invalid journal")) as verify:
            db = connect.return_value.__enter__.return_value
            db.execute.return_value.fetchone.side_effect = [(True,), (1,)]
            with self.assertRaisesRegex(ValueError,"Invalid journal"), backup.archive(operator=True):
                self.fail("An unverified provider journal reached the dump.")
            verify.assert_called_once_with(db)
            dump.assert_not_called()

    def test_operator_warning_uses_completed_archive_bytes(self):
        from polysia.backup_capacity import capacity_warning

        self.assertIsNone(capacity_warning(224 * 1024**2 - 1))
        self.assertIn("33,554,432 bytes", capacity_warning(224 * 1024**2))
        self.assertIn("26,926,949 bytes", capacity_warning(241_508_507))
        self.assertIn("python3 tools/maintenance.py backup", capacity_warning(224 * 1024**2))
        self.assertIsNone(capacity_warning(288 * 1024**2 - 1, operator=True))
        self.assertIn("320 MiB", capacity_warning(288 * 1024**2, operator=True))

    def test_browser_cannot_request_operator_capacity(self):
        from fastapi.testclient import TestClient

        with patch.object(backup_web, "archive", side_effect=ValueError) as create:
            with TestClient(web.application(), base_url="http://localhost", client=("127.0.0.1", 50000)) as client:
                result = client.post("/operations/backup?operator=true",
                                     headers={"Origin": "http://localhost", "X-Operator": "1"})
                if result.status_code not in (400, 403, 422):
                    self.assertEqual(result.status_code, 503)
                    create.assert_called_once_with()
                else:
                    create.assert_not_called()
            with self.assertRaises(backup_web.WorkspaceError) as rejected:
                backup_web.download()
            self.assertIn("python3 tools/maintenance.py backup", str(rejected.exception))
            create.assert_called_with()


@contextmanager
def readiness_server():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    loop = asyncio.new_event_loop()
    server = Server(web.application(), port=port, interface=Interfaces.ASGI, http=HTTPModes.http1,
                    http1_settings=HTTP1Settings(header_read_timeout=4000), log_enabled=False)
    thread = threading.Thread(target=loop.run_until_complete, args=(server.serve(),))
    thread.start()
    try:
        until = monotonic() + 5
        while True:
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=.2):
                    break
            except OSError:
                if monotonic() > until:
                    raise
                sleep(.02)
        yield port
    finally:
        loop.call_soon_threadsafe(server.stop)
        thread.join(timeout=8)
        if thread.is_alive():
            raise RuntimeError("Server did not stop")
        loop.close()


def request(port, path, body=None):
    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        headers = {"Content-Type": "application/json", "Origin": f"http://127.0.0.1:{port}"} if body else {}
        connection.request("POST" if body else "GET", path, json.dumps(body) if body else None, headers)
        response = connection.getresponse()
        return response.status, response.read()
    finally:
        connection.close()


@unittest.skipUnless(database_enabled("POLYSIA_BACKUP_TEST_DB"), "requires isolated PostgreSQL")
class Archive(unittest.TestCase):
    def test_readiness_rejects_missing_table_and_wrong_column_type(self):
        state = foundation.status()
        self.assertTrue(state["ready"])
        self.assertEqual(state["schema"], foundation.SCHEMA_VERSION)
        for alter, restore, error in (
            ("ALTER TABLE discovery_pages RENAME TO readiness_test_pages",
             "ALTER TABLE readiness_test_pages RENAME TO discovery_pages", "schema_missing"),
            ("ALTER TABLE draft_receipts RENAME TO readiness_test_receipts",
             "ALTER TABLE readiness_test_receipts RENAME TO draft_receipts", "schema_missing"),
            ("ALTER TABLE watched_wallets RENAME TO readiness_test_wallets",
             "ALTER TABLE readiness_test_wallets RENAME TO watched_wallets", "schema_missing"),
            ("ALTER TABLE watched_wallets ALTER COLUMN label TYPE varchar(60)",
             "ALTER TABLE watched_wallets ALTER COLUMN label TYPE text", "schema_incompatible"),
        ):
            with self.subTest(error=error), readiness_server() as port:
                with foundation.database() as db:
                    db.execute(alter)
                try:
                    code, raw = request(port, "/health")
                    self.assertEqual(code, 503)
                    state = json.loads(raw)
                    self.assertFalse(state["ready"])
                    self.assertEqual(state["error"], error)
                    self.assertEqual(state["components"], [alter.split()[2]])
                    self.assertEqual(state["diagnostic"]["scope"], "health")
                    self.assertEqual(state["diagnostic"]["reason"], error)
                    self.assertEqual(state["diagnostic"]["next_action"],
                                     "Check /health and the installed host status for the schema and release.")
                finally:
                    with foundation.database() as db:
                        db.execute(restore)
        self.assertTrue(foundation.status()["ready"])

    def test_missing_control_rows_or_keys_block_startup_and_archive_without_reseeding(self):
        from polysia import backup_contract, initialize

        initialize.initialize_schema()
        with foundation.database() as db:
            db.execute(backup_contract.CHECK)
            for table, field, keys in (
                ("discovery_settings", "preferences",
                 ("budget_usd", "entry_usd", "policy", "appearance", "time_zone", "table_spacing", "operations_refresh")),
                ("read_policy", "caps", ("concurrency", "budget")),
            ):
                for key in (None, *keys):
                    with self.subTest(table=table, key=key):
                        # Both consumers inspect the same damaged snapshot inside a savepoint.
                        with self.assertRaisesRegex(psycopg.errors.RaiseException, "Unsupported workspace storage"):
                            with db.transaction():
                                if key is None:
                                    db.execute(f"DELETE FROM public.{table}")
                                else:
                                    db.execute(f"UPDATE public.{table} SET {field}={field} - %s::text", (key,))
                                status = foundation.storage_status(db)
                                self.assertEqual(status["error"], "schema_uninitialized")
                                self.assertEqual(status["components"], [table])
                                with patch.object(initialize, "database", return_value=nullcontext(db)):
                                    with self.assertRaisesRegex(RuntimeError, "incomplete workspace"):
                                        initialize.initialize_schema()
                                self.assertEqual(foundation.storage_status(db), status)
                                db.execute(backup_contract.CHECK)
                        self.assertTrue(foundation.storage_status(db)["ready"])
            db.execute(backup_contract.CHECK)
        initialize.initialize_schema()

    def test_owner_recovery_requires_a_matching_checkpoint_and_an_actual_settings_fault(self):
        from psycopg.types.json import Jsonb
        from polysia.api import owner
        from polysia.discovery_workspace import settings
        from polysia.storage_schema import DEFAULT_PREFERENCES

        with foundation.database() as db, db.transaction(force_rollback=True):
            previous = dict(period="day",revision=6,preferences=dict(DEFAULT_PREFERENCES,time_zone="Europe/Helsinki"))
            change = dict(previous=previous,keys=["operations_refresh"],changed_at="2026-12-28T00:00:00+00:00")
            damaged = dict(previous["preferences"],operations_refresh="invalid",discovery_layout=None)
            db.execute("UPDATE discovery_settings SET period='day',revision=7,preferences=%s,change_record=%s",
                       (Jsonb(damaged),Jsonb(change)))
            initial = owner.settings_recovery(db)
            self.assertEqual(initial["replace"],["discovery_layout","operations_refresh"])
            self.assertNotIn("invalid",json.dumps(initial))
            layout = dict(order=["wallet"],hidden=[],widths={},pinned=None,sort=None,descending=True)
            saved = dict(previous["preferences"],discovery_layout=dict(predictions_advanced=layout))
            broken = dict(damaged,discovery_layout=dict(predictions_advanced=dict(layout,descending=1)))
            db.execute("UPDATE discovery_settings SET preferences=%s,change_record=%s",
                       (Jsonb(broken),Jsonb(dict(change,previous=dict(previous,preferences=saved)))))
            self.assertEqual(owner.settings_recovery(db)["replace"],["discovery_layout","operations_refresh"])
            db.execute("UPDATE discovery_settings SET preferences=%s,change_record=%s",(Jsonb(damaged),Jsonb(change)))
            self.assertEqual(settings(db)["revision"],7)
            db.execute("UPDATE discovery_settings SET preferences=preferences-'time_zone'")
            with self.assertRaises(ValueError):
                owner.settings_recovery(db,initial["review"])
            self.assertFalse(foundation.storage_status(db)["ready"])
            proposal = owner.settings_recovery(db)
            for fault in (dict(previous,revision=4),
                          dict(previous,preferences=dict(DEFAULT_PREFERENCES,time_zone="Missing/Zone")),
                          dict(previous,preferences=dict(DEFAULT_PREFERENCES,entry_usd="99.00")),
                          dict(previous,preferences=dict(DEFAULT_PREFERENCES,future=True))):
                db.execute("UPDATE discovery_settings SET change_record=%s",(Jsonb(dict(change,previous=fault)),))
                with self.assertRaises(ValueError):
                    owner.settings_recovery(db)
            db.execute("UPDATE discovery_settings SET change_record=%s",(Jsonb(change),))
            with patch.object(foundation,"database_instance",return_value=str(uuid4())):
                with self.assertRaises(ValueError):
                    owner.settings_recovery(db,proposal["review"])
            controls = "SELECT send_state,send_revision,send_since FROM schema_metadata"
            before = db.execute(controls).fetchone()
            result = owner.settings_recovery(db,proposal["review"])
            self.assertEqual((result["status"],result["source"],result["revision"]),("restored",6,8))
            self.assertEqual(settings(db),dict(previous,revision=8))
            self.assertTrue(foundation.storage_status(db)["ready"])
            self.assertEqual(owner.settings_recovery(db)["status"],"valid")
            with self.assertRaises(ValueError):
                owner.settings_recovery(db,proposal["review"])
            self.assertEqual(db.execute(controls).fetchone(),before)

    def test_headless_health_and_retired_routes(self):
        with readiness_server() as port:
            code, raw = request(port, "/health")
            self.assertEqual(code, 200)
            state = json.loads(raw)
            self.assertTrue(state["ready"])
            self.assertEqual(state["schema"], 16)
            self.assertEqual(state["schema"], foundation.SCHEMA_VERSION)
            self.assertEqual(state["diagnostic"]["reason"], "ok")
            code, raw = request(port, "/api/release-status")
            self.assertEqual((code, json.loads(raw)), (200, {"phase": "unconfigured"}))
            self.assertEqual(request(port, "/api/release-request")[0], 405)
            retired = Path(__file__).with_name("retired-paths.txt").read_text().splitlines()
            self.assertEqual(len(set(retired)), 13)
            for path in [*retired, "/assets/../release.txt"]:
                with self.subTest(path=path):
                    self.assertEqual(request(port, path), (404, b"Page not found."))

    def test_headless_backup_preserves_http_guards_and_archive_receipt(self):
        path = "/operations/backup"
        with readiness_server() as port:
            origin = f"http://127.0.0.1:{port}"

            def send(body=b"", *, headers=None, method="POST"):
                connection = HTTPConnection("127.0.0.1", port, timeout=15)
                try:
                    connection.request(method, path, body, headers if headers is not None else {"Origin": origin})
                    response = connection.getresponse()
                    return response.status, response.headers, response.read()
                finally:
                    connection.close()

            self.assertEqual(send(method="GET")[0], 405)
            self.assertEqual(send(headers={"Origin": "http://example.test"})[0], 403)
            self.assertEqual(send(headers={"Host": "example.test", "Origin": origin})[0], 403)
            self.assertEqual(send(b"x")[0], 400)
            with backup_web.DOWNLOAD:
                self.assertEqual(send()[0], 409)
            code, headers, body = send()
            self.assertEqual(code, 200)
            self.assertEqual(headers["Cache-Control"], "private, no-store")
            self.assertEqual(int(headers["Content-Length"]), len(body))
            self.assertEqual(headers["X-Backup-SHA256"], sha256(body).hexdigest())
            self.assertTrue(body.startswith(backup.HEADER))
            self.assertIn(DUMP_VERSION, body)

    def test_wallet_creation_requires_a_usable_address_key(self):
        with readiness_server() as port:
            address = "0x" + uuid4().hex.rjust(40, "0")
            def wallet(label):
                status, raw = request(port, "/api/watch", {"id":str(uuid4()), "address": address, "label": label})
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
                    self.assertEqual(wallet("Recovered")[0], 409)
                    self.assertIn(initial, json.loads(request(port, "/api/watched")[1])["wallets"])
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
                self.assertIn(DUMP_VERSION, data)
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


class StreamingDeadlines(unittest.IsolatedAsyncioTestCase):
    async def test_total_budget_releases_even_a_progressing_transfer(self):
        from contextlib import ExitStack
        from io import BytesIO
        self.assertEqual((backup_web.WRITE_SECONDS,backup_web.TRANSFER_SECONDS),(10,120))
        stream = BytesIO(b"A"*1024**2)
        resources = ExitStack()
        resources.callback(stream.close)
        response = backup_web.Transfer(resources,stream,{})
        sent = []
        async def send(message):
            sent.append(message["type"])
            await asyncio.sleep(.025)
        with patch.object(backup_web,"TRANSFER_SECONDS",.15),self.assertRaises(TimeoutError):
            await response({"type":"http","asgi":{"spec_version":"2.4"}},None,send)
        self.assertTrue(stream.closed)
        self.assertEqual(sent.count("http.response.start"),1)
        self.assertTrue(0 < sent.count("http.response.body") < 16)
