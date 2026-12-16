"""Synthetic grant lifecycle and SDK wallet coverage through installed HTTP operations."""
from datetime import UTC, datetime, timedelta
from unittest import TestCase, skipUnless
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient

from polysia import account_access, web
from polysia.foundation import connect
from tests.account_peer import A, C, Peer
from tests.qa_database import database_enabled


class Coverage(TestCase):
    def test_second_session_and_empty_continuation(self):
        peer = Peer()
        sdk = peer.orders(peer.accounts[0])
        self.assertEqual(list(sdk.list_wallet_open_orders(signer_addresses=[C]).iter_items()), [])
        self.assertEqual(str(account_access.commitments(sdk, A)), "0.40")
        self.assertEqual(peer.pages[-2:], [{}, {"cursor": "next"}])
        self.assertIsNone(account_access.commitments(sdk, C))
        peer.fail_page = True
        with self.assertRaises(TimeoutError):
            account_access.commitments(sdk, A)


@skipUnless(database_enabled("POLYSIA_TEST_DATABASE"), "requires isolated account storage")
class Lifecycle(TestCase):
    def setUp(self):
        self.peer = Peer()
        self.peer.actor = str(uuid4())
        self.app = web.application()
        self.app.state.account_peer = self.peer
        self.client = TestClient(self.app, base_url="http://localhost", headers={"origin": "http://localhost"})
        self.addCleanup(self.client.close)
        self.addCleanup(self.cleanup_actor)
        self.operation = str(uuid4())

    def cleanup_actor(self):
        with connect() as db:
            db.execute("DELETE FROM account_access WHERE actor=%s", (self.peer.actor,))

    def subject(self):
        response = self.client.get("/api/connections").json()
        row = response["accounts"][0]
        return dict(wallet=row["wallet"], revision=row["revision"], session=row["session"],
                    lifetime=response["lifetime"])

    def change(self, action, **kwargs):
        body = dict(self.subject(), action=action, operation=self.operation)
        return self.client.post("/api/connection", json={**body, **kwargs})

    def test_denial_lost_response_reconciliation_pause_scope_loss_and_revoke(self):
        original = self.subject()
        with patch.object(self.app.state, "account_peer", None):
            self.assertEqual(self.client.get("/api/connections").status_code, 403)
            self.assertEqual(self.client.post("/api/connection", json=dict(
                original, operation=self.operation, action="connect")).status_code, 403)
        self.peer.interrupted = True
        self.assertEqual(self.change("connect").status_code, 500)
        self.assertEqual(self.change("connect", **original).status_code, 409)
        self.assertEqual(self.change("reconcile").json()["status"], "readable")
        self.assertEqual(len(self.peer.results), 1)
        query = dict(self.subject(), section="funds")

        def read():
            return self.client.get("/api/account-section", params=query)
        self.peer.fail_page = True
        self.assertIsNone(read().json()["available"])
        self.peer.fail_page = False
        result = read()
        self.assertEqual(result.json()["available"], "4.60")
        self.assertNotIn("nested-must-not-leak", result.text)
        self.assertEqual(self.client.post("/operations/backup").status_code, 409)
        self.assertTrue(self.change("pause").json()["paused"])
        self.assertEqual(read().status_code, 409)
        self.assertFalse(self.change("resume").json()["paused"])
        query.update(self.subject())
        original_balance = self.peer.balance

        def late(row):
            self.peer.allowed = False
            return original_balance(row)
        with patch.object(self.peer, "balance", late):
            self.assertEqual(read().status_code, 409)
        self.assertEqual(read().status_code, 403)
        self.peer.allowed, self.peer.interrupted = True, False
        self.assertEqual(self.change("revoke").json()["status"], "revoked")
        self.assertEqual(read().status_code, 409)
        self.assertEqual(self.change("connect").status_code, 409)

    def test_wrong_identity_rejection_expiry_and_rotation(self):
        self.assertEqual(self.change("connect", wallet=C).status_code, 409)
        self.assertEqual(self.change("connect", session=str(uuid4())).status_code, 409)
        self.peer.reject = True
        self.assertEqual(self.change("connect").json()["status"], "rejected")
        self.operation = str(uuid4())
        self.peer.reject = False
        self.assertEqual(self.change("connect").json()["status"], "readable")
        query = dict(self.subject(), section="funds")
        self.peer.accounts[0].session = str(uuid4())
        self.assertEqual(self.client.get("/api/account-section", params=query).status_code, 409)
        self.peer.accounts[0].expires = (datetime.now(UTC)-timedelta(seconds=1)).isoformat()
        self.assertEqual(self.client.get("/api/connections").json()["accounts"][0]["status"], "expired")
