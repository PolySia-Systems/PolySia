"""Exercise the installed pg_dump 18, the exported snapshot and HTTP resource controls."""

import json
import os
import subprocess
import threading
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

import psycopg

from polysia import backup, discovery_web, foundation, web


@unittest.skipUnless(os.getenv("POLYSIA_BACKUP_TEST_DB") == "1", "requires isolated PostgreSQL")
class Archive(unittest.TestCase):
    def test_readiness_rejects_missing_table_and_wrong_column_type(self):
        self.assertTrue(foundation.status()["ready"])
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

    def test_one_snapshot_for_guard_and_dump(self):
        before, after = uuid4(), uuid4()
        foundation.write_probe(before)
        original = subprocess.run
        def concurrent_write(*args, **kwargs):
            foundation.write_probe(after)
            return original(*args, **kwargs)
        try:
            with patch.object(backup.subprocess, "run", side_effect=concurrent_write), backup.archive() as (f, n, _):
                data = f.read()
                self.assertEqual(len(data), n)
                self.assertIn(str(before).encode(), data)
                self.assertNotIn(str(after).encode(), data)
        finally:
            with foundation.connect() as db:
                db.execute("DELETE FROM foundation_probes WHERE id IN (%s,%s)", (before, after))

    def test_migration_lock_and_unknown_storage_fail_closed(self):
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
