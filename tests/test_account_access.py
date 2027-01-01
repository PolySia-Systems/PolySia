"""Synthetic grant lifecycle and SDK wallet coverage through installed HTTP operations."""
import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from unittest import TestCase, skipUnless
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient

from polysia import account_access, web
from polysia.api.boundary import Problem
from polysia.foundation import connect
from polysia.errors import WorkspaceError
from tests.account_peer import A, C, Peer, sdk_wire
from tests.qa_database import database_enabled


def assert_private_amount_absent(case, response, amount):
    data = response.json()
    Problem.model_validate(data)
    # Seconds and milliseconds can contain the same digits as a private balance.
    observed = data["diagnostic"].pop("observed_at")
    parsed = datetime.fromisoformat(observed)
    case.assertEqual(parsed.tzinfo, UTC)
    case.assertEqual(parsed.isoformat(timespec="milliseconds"), observed)
    case.assertNotIn(amount, json.dumps(data))


class Coverage(TestCase):
    def test_exact_wallet_commitments_include_expiry_and_exclude_owner_credentials(self):
        peer = Peer()
        peer.six_places = True
        pages = peer.orders(peer.accounts[0], lambda: None).list_wallet_open_orders()
        cash, sells, orders = account_access.page_commitments(pages, A, lambda: None, details=True)
        from decimal import Decimal
        self.assertEqual(cash, Decimal("0.4"))
        self.assertEqual(sells, {"12": Decimal("1.25"), "45": Decimal("0.25")})
        self.assertEqual(orders[1].terms.unit, "pUSD")
        self.assertEqual(orders[1].terms.remaining, "1.000000")
        self.assertEqual(Decimal(orders[1].terms.committed), cash)
        self.assertIsNone(orders[1].terms.expires)
        self.assertEqual(orders[0].terms.unit, "shares")
        self.assertNotIn("nested-must-not-leak", repr(orders))

    def test_idle_credential_erasure_without_a_request(self):
        peer = account_access.Provider()
        self.addCleanup(peer.close)
        peer.remember("short", datetime.now(UTC) + timedelta(milliseconds=250), object())
        peer.remember("long", datetime.now(UTC) + timedelta(hours=24), object())
        self.assertGreater(peer._timers["long"].interval,23*3600)
        peer._timers["short"].join(3)
        self.assertEqual(list(peer._grants), ["long"])
        self.assertEqual(list(peer._timers), ["long"])
        peer.close()
        self.assertFalse(peer._grants)
        self.assertFalse(peer._timers)

    def test_second_session_and_empty_continuation(self):
        peer = Peer()
        def check():
            self.assertTrue(peer.permitted())
        sdk = peer.orders(peer.accounts[0], check)
        self.assertEqual(list(sdk.list_wallet_open_orders(signer_addresses=[C]).iter_items()), [])
        result = account_access.commitments(sdk, A, check)
        self.assertIsNotNone(result)
        cash, sells, orders = result
        self.assertEqual(str(cash), "0.40")
        self.assertEqual({k:str(v) for k,v in sells.items()}, {"12":"1.25","45":"0.25"})
        self.assertEqual(len(orders), 4)
        self.assertEqual(peer.pages[-3:], [{}, {"cursor": "next"}, {"cursor": "last"}])
        with self.assertRaises(WorkspaceError):
            account_access.commitments(sdk, C, check)
        peer.fail_page = True
        with self.assertRaises(TimeoutError):
            account_access.commitments(sdk, A, check)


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
        verified = datetime.fromisoformat(response["verified_at"])
        for account in response["accounts"]:
            if account["status"] == "readable":
                self.assertGreater(datetime.fromisoformat(account["expires"]), verified)
        row = response["accounts"][0]
        return dict(wallet=row["wallet"], revision=row["revision"], session=row["session"],
                    lifetime=response["lifetime"])

    def change(self, action, **kwargs):
        body = dict(self.subject(), action=action, operation=self.operation)
        return self.client.post("/api/connection", json={**body, **kwargs})

    def test_denial_lost_response_reconciliation_pause_scope_loss_and_revoke(self):
        original = self.subject()
        with patch.object(self.app.state, "account_peer", None):
            absent = self.client.get("/api/connections")
            self.assertEqual(absent.status_code,403)
            self.assertEqual(absent.json()["diagnostic"]["reason"],"account_unsupported")
            self.assertEqual(self.client.post("/api/connection", json=dict(
                original, operation=self.operation, action="connect")).status_code, 403)
        self.peer.allowed = False
        denied = self.client.get("/api/connections")
        with self.subTest(stage="refused grant"):
            self.assertEqual(denied.status_code,403)
        self.assertEqual(denied.json()["diagnostic"]["reason"],"rejected")
        self.peer.allowed = True
        self.peer.interrupted = True
        with self.subTest(stage="lost response"):
            self.assertEqual(self.change("connect").status_code, 500)
        self.assertEqual(self.change("connect", **original).status_code, 409)
        self.assertEqual(self.change("reconcile").json()["status"], "readable")
        self.assertEqual(len(self.peer.results), 1)
        query = dict(self.subject(), section="funds")

        def read():
            return self.client.post("/api/account-section", json=query)
        self.peer.fail_page = True
        self.assertIsNone(read().json()["available"])
        self.peer.fail_page = False
        self.peer.fail_tail = True
        incomplete = read().json()
        self.assertEqual([incomplete[key] for key in ("available","sell_commitments","orders")], [None]*3)
        self.peer.fail_tail = False
        self.peer.repeated_cursor = True
        repeated = read().json()
        self.assertEqual((repeated["coverage"], repeated["balance"]), ("partial", "5.00"))
        self.assertEqual([repeated[key] for key in ("available","sell_commitments","orders")], [None]*3)
        self.peer.repeated_cursor = False
        with patch.object(self.peer, "balance", return_value={"wallet":"unverified"}):
            self.assertEqual(read().status_code, 409)
        result = read()
        self.assertEqual(result.json()["available"], "4.60")
        self.assertEqual(result.json()["sell_commitments"], {"12":"1.25","45":"0.25"})
        self.assertEqual(len(result.json()["orders"]), 4)
        self.assertNotIn("nested-must-not-leak", result.text)
        self.assertEqual(self.client.post("/operations/backup").status_code, 409)
        paused = self.change("pause").json()
        with self.subTest(stage="pause"):
            self.assertEqual((paused["paused"],paused["operation"],paused["revision"]),(True,self.operation,3))
        self.assertEqual(read().status_code, 409)
        resumed = self.change("resume").json()
        self.assertEqual((resumed["paused"],resumed["operation"],resumed["revision"]),(False,self.operation,4))
        self.assertEqual(read().status_code,409)
        query.update(self.subject())
        original_balance = self.peer.balance

        def late(row, check):
            answer = original_balance(row, check)
            self.peer.allowed = False
            return answer
        with patch.object(self.peer, "balance", late):
            with self.subTest(stage="scope withdrawn"):
                self.assertEqual(read().status_code, 409)
        self.assertEqual(read().status_code, 403)
        self.peer.allowed, self.peer.interrupted = True, False
        with self.subTest(stage="revocation"):
            self.assertEqual(self.change("revoke").json()["status"], "revoked")
        self.assertEqual(read().status_code, 409)
        self.assertEqual(self.change("connect").status_code, 409)

    def test_fence_page_and_attempt_after_authority_loss(self):
        self.assertEqual(self.change("connect").status_code, 200)
        for action in ("withdraw", "retry", "pause", "revoke"):
            self.peer.retry_first = action == "retry"
            body = dict(self.subject(), section="funds")
            class Pages(list):
                def append(pages, params):
                    super().append(params)
                    if len(pages)==1:
                        if action in ("withdraw","retry"):
                            self.peer.allowed = False
                        else:
                            self.assertEqual(self.change(action).status_code, 200)
            self.peer.pages = Pages()
            with self.subTest(action=action), patch(
                "polysia.diagnostics._now", return_value="2026-12-27T16:04:25.002+00:00"
            ):
                result = self.client.post("/api/account-section", json=body)
                self.assertEqual(result.status_code,409)
                assert_private_amount_absent(self, result, "5.00")
                self.assertEqual(self.peer.pages,[{}])
            self.peer.allowed = True
            if action == "pause":
                self.assertEqual(self.change("resume").status_code,200)
            if action != "revoke":
                self.peer.pages = []
                recovered = self.client.post("/api/account-section", json=dict(self.subject(),section="funds"))
                self.assertEqual(recovered.json()["available"], "4.60")
                self.assertEqual(len(self.peer.pages),3)
        self.assertEqual(len(self.peer.results),1)

    def test_terminal_coverage_is_required_even_for_empty_sections(self):
        self.assertEqual(self.change("connect").status_code,200)
        subject = self.subject()
        for section,key,zero in (("positions","holdings",[]),("history","count",0)):
            base = dict(wallet=A,session=subject["session"],observed=datetime.now(UTC).isoformat(),
                        section=section,complete=True, continuation=None, **{key:zero})
            def read(raw):
                with patch.object(self.peer,"section",return_value=raw):
                    return self.client.post("/api/account-section",json=dict(subject,section=section))
            for cursor in (None,"more"):
                result = read(dict(base,complete=False,continuation=cursor)).json()
                self.assertEqual(result["coverage"],"partial")
                self.assertIsNone(result["history_count"])
            for invalid in (dict(base,continuation="more"), {k:v for k,v in base.items() if k!="complete"}):
                self.assertNotEqual(read(invalid).status_code,200)
            terminal = read(base).json()
            self.assertEqual(terminal["coverage"], "complete")
            self.assertEqual(terminal["holdings" if key=="holdings" else "history_count"],zero)
        self.assertEqual(len(self.peer.results),1)

    def test_maker_disagreement_invalidates_access_and_exact_precision_recovers(self):
        self.assertEqual(self.change("connect").status_code, 200)
        body = dict(self.subject(), section="funds")
        self.peer.other_wallet = True
        refusal = self.client.post("/api/account-section", json=body)
        self.assertEqual(refusal.status_code,409)
        assert_private_amount_absent(self, refusal, "5.00")
        self.peer.other_wallet, self.peer.six_places = False, True
        recovered = self.client.post("/api/account-section", json=body)
        self.assertEqual(recovered.status_code, 200)
        self.assertEqual(recovered.json()["available"], "4.60")
        self.assertEqual(len(self.peer.results), 1)

    def test_section_recovery_scope_conflict_and_no_late_publication(self):
        self.assertEqual(self.change("connect").status_code, 200)
        subject = self.subject()

        def read(section):
            return self.client.post("/api/account-section", json=dict(subject, section=section))

        self.assertEqual(read("history").json()["coverage"], "missing")
        self.assertEqual(read("funds").json()["available"], "4.60")
        self.assertEqual(read("positions").json()["holdings"][0]["shares"], "2.00")
        observed = datetime.now(UTC).isoformat()
        result = dict(wallet=A, session=subject["session"], observed=observed, count=3,
                      section="history", complete=True, continuation=None)
        with patch.object(self.peer, "section", return_value=dict(result, session=str(uuid4()))):
            self.assertEqual(read("history").status_code, 409)
        with patch.object(self.peer, "section", return_value=result):
            self.assertEqual(read("history").json()["history_count"], 3)
        self.assertEqual(len(self.peer.results), 1)
        def interrupted(*args):
            self.assertTrue(self.change("pause").json()["paused"])
            return result
        with patch.object(self.peer, "section", side_effect=interrupted):
            self.assertEqual(read("history").status_code, 409)
        self.assertEqual(read("positions").status_code, 409)
        self.assertFalse(self.change("resume").json()["paused"])
        subject.update(self.subject())
        self.assertEqual(read("funds").json()["available"], "4.60")

    def test_unresolved_attempt_survives_session_replacement_in_both_directions(self):
        original = self.subject()
        self.peer.interrupted = True
        for action, state, final in (("connect","pending","readable"),("revoke","revoking","revoked")):
            self.assertEqual(self.change(action).status_code, 500)
            self.peer.accounts[0].session = str(uuid4())
            row = self.client.get("/api/connections").json()["accounts"][0]
            self.assertEqual((row["status"],row["session"],row["operation"]),
                             (state,original["session"],self.operation))
            self.assertEqual(self.change("connect",operation=str(uuid4())).status_code,409)
            self.assertEqual(self.change("reconcile").json()["status"],final)
            self.assertEqual(len(self.peer.results),1)
        self.peer.interrupted = False
        self.operation = str(uuid4())
        self.assertEqual(self.change("connect").json()["status"],"readable")
        self.assertEqual(sum(r["status"]=="readable" for r in self.peer.results.values()),1)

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
        self.assertEqual(self.client.post("/api/account-section", json=query).status_code, 409)
        self.assertEqual(self.client.get("/api/connections").json()["accounts"][0]["status"], "changed")
        self.assertEqual(self.change("connect", operation=str(uuid4())).status_code, 409)
        self.assertEqual(self.change("revoke").json()["status"], "revoked")
        self.peer.accounts[0].expires = (datetime.now(UTC)-timedelta(seconds=1)).isoformat()
        self.assertEqual(self.client.get("/api/connections").json()["accounts"][0]["status"], "expired")


@skipUnless(database_enabled("POLYSIA_TEST_DATABASE"), "requires isolated account storage")
class InstalledOwner(TestCase):
    def isolate_metered_reads(self):
        # SDK outages reduce the installation-wide concurrency cap even after
        # the retry delay expires. Keep that feedback for the entire scenario.
        from psycopg.types.json import Jsonb

        def restore():
            with connect() as db:
                db.execute("UPDATE read_policy SET traffic=%s", (Jsonb(saved),))

        with connect() as db:
            saved, held = db.execute("SELECT traffic,held FROM read_policy FOR UPDATE").fetchone()
            self.assertFalse(held or saved.get("active") or saved.get("waiting"))
            db.execute("UPDATE read_policy SET traffic='{}'")
        self.addCleanup(restore)

    def setUp(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from polysia.api import owner

        directory = Path(self.enterContext(TemporaryDirectory())) / "access"
        self.peer = account_access.Provider()
        self.peer.actor = str(uuid4())
        self.app = web.application()
        self.app.state.installed = True
        self.app.state.account_peer = self.peer
        self.app.state.owner = owner.Owner("1" * 32, directory)
        self.client = self.enterContext(TestClient(self.app, base_url="http://localhost", headers={"origin": "http://localhost"}))
        target, code = owner.issue(directory)
        signed = self.client.post("/api/sign-in", json=dict(installation=target, code=code)).json()
        self.client.headers["Authorization"] = "Bearer " + signed["bearer"]
        self.client.headers["X-PolySia-Installation"] = target
        self.addCleanup(self.cleanup_actor)
        self.lifetime = self.directory()["lifetime"]

    def cleanup_actor(self):
        with connect() as db:
            db.execute("DELETE FROM account_access WHERE actor=%s", (self.peer.actor,))

    def directory(self):
        response = self.client.get("/api/connections")
        self.assertEqual(response.status_code, 200)
        return response.json()

    def private_read(self, body):
        plan = dict(body)
        with patch("polysia.api.read_handoff.receive", return_value=plan.pop("key")):
            return self.client.post("/api/connect-account", json=plan)

    def add(self, wallet, expected=200, replace=None):
        from types import SimpleNamespace
        from polysia.public_sdk import ReadGrant

        async def verify(_, check):
            check()
            return ReadGrant(C, wallet, SimpleNamespace(key='fixture')), SimpleNamespace(balance=1000001)

        body = dict(lifetime=self.lifetime, operation=str(uuid4()), key="1" * 64, replace=replace)
        with patch("polysia.public_sdk.existing_owner", verify):
            response = self.private_read(body)
        self.assertEqual(response.status_code, expected)
        self.assertNotIn(body["key"], response.text)
        if expected != 200:
            return response.json()
        self.assertEqual(response.json()["cash"], "1.000001")
        account = response.json()["account"]
        self.assertIn(account, self.directory()["accounts"])
        return account

    def subject(self, row):
        return dict(lifetime=self.lifetime, wallet=row["wallet"], revision=row["revision"], session=row["session"])

    def change(self, row, action):
        return self.client.post("/api/connection", json=dict(self.subject(row), operation=row["operation"], action=action))

    def test_private_grant_rejects_browser_signer_before_enrollment(self):
        plan = dict(lifetime=self.lifetime, operation=str(uuid4()), key="1" * 64)
        with patch("polysia.api.read_handoff.receive") as receive, patch.object(self.peer, "enroll") as enroll:
            response = self.client.post("/api/connect-account", json=plan)
            self.assertEqual(response.status_code, 400)
            self.assertNotIn(plan["key"], response.text)
            receive.assert_not_called()
            enroll.assert_not_called()

    def test_live_request_binds_selected_owner_and_has_no_spending_effect(self):
        from types import SimpleNamespace
        from polysia import execution_host as host
        from polysia.api import accounts
        from tests.account_peer import B

        row = self.add(A)
        writer = str(uuid4())
        self.app.state.order_host = host.Host()
        self.enterContext(patch.object(accounts,"order_capability",return_value=True))
        self.enterContext(patch("polysia.foundation.live_profile",return_value=True))
        self.enterContext(patch.object(host,"writer_session",return_value=writer))
        options = dict(wallet=A,future=True,automatic=True,manual=False,maximum="8.00",fees="0.50",
                       per_order="4.00",entries=2,minutes=15,reductions=True)
        body = dict(lifetime=self.lifetime,operation=str(uuid4()),scope=options,replace=self.subject(row))
        send = lambda plan: self.client.post("/api/live-connection",json=plan)
        self.assertEqual(send(dict(body,scope=dict(options,wallet=B))).status_code,409)
        self.assertEqual(send(dict(body,key="invalid")).status_code,400)
        self.assertEqual(send(dict(body,scope=dict(options,minutes=61))).status_code,409)
        from time import monotonic
        with patch.object(accounts, "monotonic", return_value=monotonic()+220):
            self.assertEqual(send(body).status_code,409)
        response = send(body)
        self.assertEqual(response.status_code,200)
        ticket = response.json()
        self.assertEqual(ticket.keys(),{"request","operation","expires_ms"})
        self.assertEqual(ticket["operation"],body["operation"])
        self.assertEqual(send(body).status_code,409)
        cancel = lambda ticket: self.client.post("/api/cancel-live-connection",json=ticket)
        self.assertEqual(cancel(dict(ticket,request=str(uuid4()))).status_code,409)
        self.assertEqual(cancel(ticket).status_code,200)
        self.assertEqual(cancel(ticket).status_code,409)
        self.assertEqual(self.client.post("/api/finish-live-connection",json=ticket).status_code,409)
        draft,terms = str(uuid4()),"b"*64
        def preview():
            return accounts.live_preview(self.peer,self.app.state.order_host,draft,terms)
        self.assertEqual(preview(),dict(decision="disabled",account=None,blocker="signer"))
        limit = SimpleNamespace(**options,writer=writer,live=True,expires_ms=int(datetime.now(UTC).timestamp()*1000)+60000)
        with patch.object(host,"permission",return_value=SimpleNamespace(limit=limit,maximum="8.00",fees="0.50")):
            directory = self.directory()
            self.assertEqual(directory["accounts"],[row])
            self.assertEqual(directory["signing"][0]["session"],row["session"])
            self.assertEqual(preview()["decision"],"review_required")
            self.assertEqual(preview()["account"],A)
            limit.writer = str(uuid4())
            self.assertEqual(preview()["blocker"],"signer")
        with connect() as db:
            self.assertFalse(db.execute("SELECT 1 FROM execution_accounts WHERE owner_ref=%s",(self.peer.actor,)).fetchone())

        from polysia.api import owner
        access = self.app.state.owner
        def second_session():
            target, code = owner.issue(access.directory)
            return self.client.post("/api/sign-in", json=dict(installation=target, code=code)).json()
        def end(current):
            listing = self.client.get("/api/owner-sessions").json()["sessions"]
            item = next(s for s in listing if s["current"] == current)
            result = self.client.post("/api/end-session", json=dict(reference=item["reference"], current=current))
            self.assertEqual(result.status_code, 200)

        with patch.object(host, "cancel_connection") as cancel_wait:
            for claimed in (False, True):
                self.assertEqual(send(dict(body, operation=str(uuid4()))).status_code, 200)
                second_session()
                end(False)
                cancel_wait.assert_not_called()
                with owner.locked(access.directory) as state:
                    state["connection"]["claimed"] = claimed
                replacement = second_session()
                end(True)
                cancel_wait.assert_called_once()
                cancel_wait.reset_mock()
                with owner.locked(access.directory, write=False) as state:
                    self.assertNotIn("connection", state)
                self.client.headers["Authorization"] = "Bearer " + replacement["bearer"]

    def test_notifier_witness_requires_the_same_process_and_exact_active_grants(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from tests.account_peer import B
        self.peer.health=Path(self.enterContext(TemporaryDirectory()))/"read-grants"
        first,other = self.add(A),self.add(B)

        def observed():
            with connect() as db:
                return db.execute("""SELECT encode(sha256(convert_to(string_agg(evidence->>'session',','
                    ORDER BY (evidence->>'session') COLLATE "C"),'UTF8')),'hex')
                    FROM account_access WHERE NOT archived AND actor=%s AND lifetime=%s
                        AND evidence->>'status'='readable'""",(self.peer.actor,self.lifetime)).fetchone()[0]

        before=observed()
        self.assertEqual(self.peer.health.read_text(),before)
        self.peer.discard(first["session"])
        self.assertNotEqual(self.peer.health.read_text(),observed())
        self.assertEqual(next(r for r in self.directory()["accounts"] if r["wallet"]==first["wallet"])["status"],"expired")
        renewed=self.add(A,replace=self.subject(first))
        self.assertNotEqual(renewed["session"],first["session"])
        self.assertNotEqual(observed(),before)
        self.assertEqual(self.peer.health.read_text(),observed())
        self.peer.close()
        self.assertNotEqual(self.peer.health.read_text(),observed())

    def test_commit_denial_clears_the_session_and_leaves_no_grant(self):
        from polysia.api import accounts,owner
        from tests.account_peer import B
        check = accounts.owner_commit
        def revoked(request,**kw):
            owner.issue(self.app.state.owner.directory,reset=True)
            return check(request,**kw)
        with patch.object(accounts,"owner_commit",revoked):
            self.add(B,403)
        self.assertFalse(self.peer._grants)
        with connect() as db:
            self.assertIsNone(db.execute("SELECT 1 FROM account_access WHERE actor=%s",
                                         (self.peer.actor,)).fetchone())

    def test_older_archive_never_revives_replaced_removed_or_later_accounts(self):
        from tests.account_peer import B
        from tests.recovery_fixture import recover_account_snapshot
        for change in ("revocation","addition","replacement","removal"):
            with self.subTest(change=change), connect() as db:
                first = self.add(A)
                db.execute("""CREATE TEMP TABLE saved_account ON COMMIT DROP AS
                              SELECT * FROM public.account_access WHERE actor=%s""",(self.peer.actor,))
                reason = None
                if change=="addition":
                    self.assertEqual(self.change(self.add(B),"disconnect").status_code,200)
                if change=="replacement":
                    first = self.add(A,replace=self.subject(first))
                if change in ("addition","replacement"):
                    reason = "absent from archive"
                stopped = self.change(first,"disconnect")
                self.assertEqual(stopped.status_code,200)
                if change=="removal":
                    self.assertEqual(self.change(stopped.json(),"remove").status_code,200)
                    reason = "absent from final evidence"
                recover_account_snapshot(db,self.peer.actor,self.lifetime,reason)
                self.cleanup_actor()

    def test_independent_wallet_replacement_disconnect_readd_and_stale_subject(self):
        from tests.account_peer import B

        first = self.add(A)
        other = self.add(B)
        refused = self.add(A, 409)
        rename = dict(self.subject(first),operation=first["operation"],action="rename",label="North")
        named = self.client.post("/api/connection",json=rename).json()
        self.assertEqual(named,first|dict(nickname="North",revision=first["revision"]+1))
        self.assertEqual(self.client.post("/api/connection",json=rename).status_code,409)
        first = named
        self.assertEqual(refused["outcome"], "refused")
        self.assertEqual(refused["existing_connection"], first["operation"])
        self.assertNotIn(A, str(refused))
        self.assertNotIn("existing_connection", self.add(B, 409, self.subject(first)))
        self.assertCountEqual(self.directory()["accounts"], [first, other])
        replacement = self.add(A, replace=self.subject(first))
        self.assertNotEqual(first["session"], replacement["session"])
        self.assertEqual(replacement["nickname"],"North")
        self.assertEqual(self.change(first, "disconnect").status_code, 409)
        self.assertEqual(self.change(replacement, "revoke").status_code, 409)
        disconnected = self.change(replacement, "disconnect").json()
        self.assertEqual(disconnected["status"], "revoked")
        self.assertEqual(self.change(disconnected, "remove").status_code, 200)
        self.assertEqual(self.directory()["accounts"], [other])
        returned = self.add(A)
        self.assertEqual(self.change(replacement, "remove").status_code, 409)
        self.assertCountEqual(self.directory()["accounts"], [other, returned])
        self.assertEqual(len(self.peer._grants), 2)
        restarted = account_access.Provider()
        restarted.actor = self.peer.actor
        self.app.state.account_peer = restarted
        self.assertEqual([row["status"] for row in self.directory()["accounts"]], ["expired", "expired"])

    def test_read_only_plan_freezes_current_members_without_reserving(self):
        from tests.research_fixture import save_draft, save_selection

        owner = self.add(A)
        members = []
        for weight in ("60", "40"):
            address = "0x77888888" + uuid4().hex
            save_selection(dict(address=address, name="Member"))
            draft = save_draft(dict(id=str(uuid4()), revision=0, name="Member", address=address,
                               budget_usd="10.01", entry_usd="3.00", policy="hold_to_resolution"))
            members.append(dict(draft=draft["id"], revision=draft["revision"], leader=address,
                                terms=draft["terms_id"], weight=weight))
        body = dict(subject=self.subject(owner), maximum="10.01", fees="0.10", members=members)

        def review(**changes):
            return self.client.post("/api/allocation-review", json=body | changes)

        result = review()
        self.assertEqual(result.status_code, 200)
        receipt = result.json()
        self.assertEqual(receipt["decision"], "disabled")
        self.assertNotIn("permission",receipt)
        confirmation = dict(plan=body,reference=receipt["reference"],mandate=str(uuid4()))
        self.assertEqual(self.client.post("/api/allocation-confirm",json=confirmation).status_code,403)
        self.assertEqual(receipt["plan"], body)
        self.assertEqual(receipt["budgets"], {members[0]["draft"]: "6.00", members[1]["draft"]: "4.00"})
        self.assertEqual(receipt["residue"], "0.01")
        self.assertEqual(receipt, review().json())
        self.assertNotEqual(review(fees="0.09").json()["reference"], receipt["reference"])
        self.assertEqual(review(members=[members[0], members[0]]).status_code, 409)
        for change in (dict(revision=2), dict(leader=A), dict(weight="61"), dict(terms="0"*64)):
            self.assertEqual(review(members=[members[0] | change, members[1]]).status_code, 409)
        self.assertEqual(review(fees="10.02").status_code, 409)
        self.assertEqual(self.change(owner, "pause").status_code, 200)
        self.assertEqual(review().status_code, 409)
        with connect() as db:
            self.assertIsNone(db.execute("SELECT FROM execution_intents WHERE wallet=%s AND "
                "approved#>>'{subject,session}'=%s", (A, owner["session"])).fetchone())

    def test_pause_stays_available_but_reopening_or_removing_requires_recent_login(self):
        from polysia.api import owner
        row = self.add(A)
        with patch.object(owner, "monotonic", return_value=owner.monotonic() + 301):
            paused = self.change(row, "pause").json()
            self.assertTrue(paused["paused"])
            for action in ("resume", "disconnect", "remove"):
                self.assertEqual(self.change(paused, action).status_code, 403)
            self.assertEqual(self.directory()["accounts"], [paused])
        self.assertEqual(self.change(paused, "resume").status_code, 200)

    def test_removing_an_account_stops_unsent_work_and_preserves_uncertain_reserve(self):
        from psycopg.types.json import Jsonb
        from polysia import execution
        from tests.account_peer import B

        self.peer.fence = execution.restrict_connection
        wallet = "0x99999999" + uuid4().hex
        first, other = self.add(wallet), self.add(B)
        def cleanup():
            with connect() as db:
                for table in ("execution_events", "execution_intents", "execution_accounts"):
                    db.execute("DELETE FROM " + table + " WHERE wallet=%s", (wallet,))
        self.addCleanup(cleanup)
        policy = dict(wallet=wallet, network="Polygon", environment="provider", strategies={},
                      session=first["session"], signer=first["signer"], reference=str(uuid4()), maximum="8.00")
        keys = {}
        with connect() as db:
            db.execute("INSERT INTO execution_accounts VALUES(%s,%s,%s,1,%s,false,1,false)",
                       (wallet, self.lifetime, self.peer.actor, Jsonb(policy)))
            for status in ("uncertain", "reserved"):
                identity, instruction = str(uuid4()), str(uuid4())
                keys[status] = identity
                approved = dict(origin="manual", environment="provider", wallet=wallet,
                                subject=self.subject(first), instruction=dict(wallet=wallet,id=instruction),
                                source_action=instruction, order=dict(id=identity))
                db.execute("INSERT INTO execution_intents VALUES(%s,%s,NULL,%s,%s,4,%s)",
                           (identity, wallet, instruction, status, Jsonb(approved)))
        self.assertEqual(len(self.directory()["outstanding"]), 2)
        overview = self.client.get("/api/order-attention").json()
        self.assertTrue(overview["pending"])
        self.assertEqual(overview["snapshot"]["lifetime"],self.lifetime)
        self.assertEqual(overview["snapshot"]["priority"],dict(wallet=wallet,intent=keys["uncertain"],
                         status="uncertain",reserve="4.000000"))
        self.assertEqual(overview["snapshot"]["connections"],2)
        self.assertEqual(overview["snapshot"]["read_expires"],min(first["expires"],other["expires"]))
        self.assertEqual(self.change(first, "remove").status_code, 200)
        directory = self.directory()
        self.assertEqual(directory["accounts"], [other])
        self.assertEqual(directory["outstanding"], [dict(wallet=wallet, intent=keys["uncertain"],
                                                         status="uncertain",reserve="4.000000")])
        self.assertNotIn(first["session"], self.peer._grants)
        self.assertIn(other["session"], self.peer._grants)
        self.assertEqual(self.client.get("/api/order-attention").json()["pending"],True)
        self.add(wallet)
        self.assertEqual(self.directory()["outstanding"], directory["outstanding"])
        with connect() as db:
            self.assertEqual(db.execute("SELECT paused,stopped,generation FROM execution_accounts WHERE wallet=%s",
                                        (wallet,)).fetchone(), (True,True,2))
            self.assertEqual(db.execute("SELECT status,reserve FROM execution_intents WHERE id=%s",
                                        (keys["reserved"],)).fetchone(), ("withheld",0))

    def test_order_activation_requires_provider_scope_owner_and_separate_host_permission(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from types import SimpleNamespace
        from tests import installed_orders as venue
        from tests.research_fixture import save_draft,save_selection
        from tests.test_execution import ref
        from polysia import execution_orders as desk

        self.peer.actor = venue.Connected.actor
        root = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.object(venue,"ROOT",root))
        writer = ref()
        self.enterContext(patch.object(venue.ControlledPeer,"writer_session",return_value=writer))
        self.app.state.order_host = venue.Connected()
        row = self.add(A)
        def cleanup():
            with connect() as db:
                for table in ("execution_events","execution_intents","execution_accounts"):
                    db.execute("DELETE FROM "+table+" WHERE wallet=%s",(A,))
        self.addCleanup(cleanup)
        address = "0x77888888" + uuid4().hex
        save_selection(dict(address=address,name="Tide"))
        draft = save_draft(dict(id=ref(),revision=0,name="Tide",address=address,
                                budget_usd="10.01",entry_usd="3.00",policy="hold_to_resolution",
                                rules=dict(version=1,scope="all",clock="recorded",account_usd="10.00")))
        member = dict(draft=draft["id"],revision=draft["revision"],terms=draft["terms_id"],weight="100",leader=address)
        plan = dict(subject=self.subject(row),maximum="10.00",fees="0.10",members=[member])
        self.assertEqual(self.client.post("/api/allocation-review",json=plan|dict(maximum="10.01")).status_code,409,
                         msg="Deny an over-budget allocation before review")
        def review():
            return self.client.post("/api/allocation-review",json=plan).json()
        self.assertNotIn("permission",review())
        venue.publish("offer")
        receipt = review()
        from concurrent.futures import ThreadPoolExecutor
        different = plan|dict(fees="0.20")
        alternate = self.client.post("/api/allocation-review",json=different).json()
        self.assertEqual(receipt["permission"]["mandate"],alternate["permission"]["mandate"])
        self.assertNotEqual(receipt["reference"],alternate["reference"])
        self.assertEqual(self.directory()["order_reviews"],[])
        self.assertEqual(self.client.get("/api/order-attention").json()["pending"],False)
        confirmation = dict(plan=plan,reference=receipt["reference"],mandate=receipt["permission"]["mandate"],request=ref())
        def result():
            return self.client.post("/api/allocation-result",json=plan["subject"])
        def confirm(**changes):
            return self.client.post("/api/allocation-confirm",json=confirmation|changes)
        def resolve(request):
            return self.client.post("/api/allocation-resolve",json=dict(subject=plan["subject"],request=request))
        approvals = account_access.Allowances(reported=4,covering_cash=4)
        funds = SimpleNamespace(source=True,_obligations=True,closed_only=True,observed=datetime.now(UTC).isoformat(),
                                allowances=approvals)
        from threading import Event
        arrived, release = Event(), Event()
        def delayed_confirmation(*args, reduction):
            self.assertFalse(reduction)
            arrived.set()
            self.assertTrue(release.wait(10))
            return funds
        missing = ref()
        with patch.object(self.peer,"read",side_effect=delayed_confirmation),ThreadPoolExecutor(1) as pool:
            funds.closed_only = False
            late = pool.submit(confirm,request=missing)
            self.assertTrue(arrived.wait(10))
            try:
                withdrawn = resolve(missing).json()
                self.assertEqual(withdrawn["status"],"withdrawn")
                self.assertEqual(withdrawn,resolve(missing).json())
            finally:
                release.set()
            self.assertEqual(late.result().status_code,409, msg="Withdrawal wins over a delayed confirmation")
            self.assertIsNone(result().json()["accepted"])
            funds.closed_only = True
        with patch.object(self.peer,"read",return_value=funds):
            self.assertEqual(confirm().status_code,409)
            funds.closed_only = False
            for counts in (None,account_access.Allowances(reported=3,covering_cash=3),
                           account_access.Allowances(reported=4,covering_cash=3)):
                funds.allowances = counts
                self.assertEqual(confirm().status_code,409)
            funds.allowances = approvals
            self.assertEqual(confirm(plan=plan|dict(fees="0.20")).status_code,409)
            self.assertEqual(confirm(mandate=ref()).status_code,409)
            with patch.object(venue.ControlledPeer,"writer_session",return_value=ref()):
                self.assertEqual(confirm().status_code,409)
            self.assertFalse(self.directory()["order_reviews"])
            self.assertIsNone(result().json()["accepted"])
            with ThreadPoolExecutor(2) as pool:
                responses = list(pool.map(lambda _:confirm(),range(2)))
            self.assertEqual([r.status_code for r in responses],[200,200])
            self.assertEqual(responses[0].json(),responses[1].json())
        with patch.object(self.peer,"read",side_effect=AssertionError("Cannot provision twice")):
            self.assertEqual(confirm().json(),responses[0].json())
            self.assertEqual(confirm(plan=different,reference=alternate["reference"]).status_code,409)
            self.assertEqual(confirm(plan=different).status_code,409)
            self.assertEqual(confirm(mandate=ref()).status_code,409)
        accepted = result().json()
        self.assertEqual(resolve(confirmation["request"]).json()["accepted"],accepted["accepted"])
        self.assertEqual(resolve(missing).json(),withdrawn)
        self.assertEqual(confirm(request=missing).status_code,409)
        self.assertEqual(confirm(request=ref()).status_code,409)
        self.assertEqual(accepted["accepted"],dict(review=receipt,request=confirmation["request"]))
        self.assertEqual(accepted["control"],"check_orders")
        with connect() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM execution_accounts WHERE wallet=%s",(A,)).fetchone(),(1,))
            self.assertEqual(db.execute("SELECT count(*) FROM execution_events WHERE wallet=%s",(A,)).fetchone(),(1,))
            self.assertEqual(db.execute("SELECT count(*) FROM execution_intents WHERE wallet=%s",(A,)).fetchone(),(0,))
        self.assertEqual(self.directory()["order_reviews"],[A])
        book = self.client.post("/api/orders",json=plan["subject"]).json()
        self.assertEqual((book["mandate"],book["records"]),(confirmation["mandate"],[]))
        self.assertEqual(book["members"][0]["leader"],address)
        self.assertEqual(desk.pending(writer=writer),[])
        subject = account_access.Subject(**plan["subject"])
        receiver = self.app.state.order_host.receiver(subject)
        observation = account_access.read(receiver,subject,"funds")
        observation.closed_only = False
        observation.allowances = approvals
        def statement(facts):
            with patch.object(self.peer,"read",return_value=facts.model_copy(deep=True)):
                return self.client.post("/api/account-section",json=dict(plan["subject"],section="funds"))
        self.assertNotIn("order_limits",statement(observation).json())
        observation._obligations = True
        matched = statement(observation)
        self.assertEqual(matched.status_code,200)
        capacity = matched.json()["order_limits"]
        self.assertEqual(capacity["mandate"],confirmation["mandate"])
        # Six unfilled shares at 0.50 consume 3 of 12. The two sale assets
        # independently retain 2 - 1.25 and 0.75 - 0.25 uncommitted shares.
        self.assertEqual(Decimal(capacity["available"]),Decimal(9))
        self.assertEqual(capacity["restriction"],"open")
        for restriction in ("entries_paused","halted"):
            with patch.object(desk.orders,"send_control",return_value=SimpleNamespace(state=restriction)):
                held = statement(observation).json()["order_limits"]
            self.assertEqual(held,dict(capacity,restriction=restriction,debit_limit=held["debit_limit"]))
            self.assertEqual(Decimal(held["debit_limit"]),0)
        self.assertEqual((Decimal(capacity["debit_limit"]),Decimal(capacity["fee_limit"]),
                          capacity["instructions_left"]),(6,Decimal("0.10"),4))
        self.assertEqual({r["asset"]:Decimal(r["shares"]) for r in capacity["uncommitted_shares"]},
                         {"12":Decimal("0.75"),"45":Decimal("0.5")})
        for change in (dict(orders=None),dict(closed_only=True),dict(closed_only=None),dict(allowances=None),
                       dict(allowances=account_access.Allowances(reported=4,covering_cash=3))):
            self.assertNotIn("order_limits",statement(observation.model_copy(update=change)).json())
        changed = observation.model_copy(deep=True)
        changed.orders[0].order_id = "other"
        self.assertNotIn("order_limits",statement(changed).json())
        self.assertEqual(statement(observation.model_copy(update={"observed":"2025-01-01T00:00:00Z"})).status_code,409)
        self.assertEqual(statement(observation).json()["order_limits"],capacity)
        with patch.object(desk,"time_ns",return_value=receipt["permission"]["expires_ms"]*1_000_000):
            self.assertEqual(result().json()["control"],"expired")
            self.assertNotIn("order_limits",statement(observation).json())
        # A paused decision can be recovered. Neither its old offer nor an edited fee can resume it.
        control = dict(subject=plan["subject"],mandate=confirmation["mandate"],operation=ref(),
                       scope="account",action="pause",revision=book["revision"],member=None)
        self.assertEqual(self.client.post("/api/order-control",json=control).status_code,200)
        self.assertEqual(result().json()["control"],"paused")
        self.assertNotIn("permission",review())
        self.assertNotIn("permission",self.client.post("/api/allocation-review",json=different).json())
        self.assertEqual(confirm().json(),responses[0].json())
        self.assertEqual(confirm(plan=different,reference=alternate["reference"]).status_code,409)
        # A different host generation, an unused account and a deliberate review are all required.
        import json
        path = root/(row["session"]+".offer")
        host = json.loads(path.read_text())
        manual = different|dict(members=[])
        def reoffer(serial,manual_allowed):
            host["limit"].update(mandate=ref(),run=ref(),generation=serial,manual=manual_allowed)
            path.write_text(json.dumps(host))
            return self.client.post("/api/allocation-review",json=manual).json()
        self.assertNotIn("permission",reoffer(2,False),
                         msg="A new host generation still needs manual permission")
        revised = reoffer(2,True)
        self.assertEqual(revised["replaces"],dict(mandate=confirmation["mandate"],revision=2))
        self.assertEqual(revised["budgets"],{})
        replacement = dict(plan=manual,reference=revised["reference"],mandate=revised["permission"]["mandate"],
                           request=ref())
        with patch.object(self.peer,"read",return_value=funds),ThreadPoolExecutor(2) as pool:
            answers = list(pool.map(lambda _:confirm(**replacement),range(2)))
        self.assertEqual([a.status_code for a in answers],[200,200])
        self.assertEqual(confirm().json(),responses[0].json())
        current = self.client.post("/api/orders",json=plan["subject"]).json()
        self.assertEqual((current["revision"],current["manual"],current["members"],current["records"]),(3,True,[],[]))
        self.assertEqual(result().json()["accepted"]["request"],replacement["request"],
                         msg="Read back the committed successor")
        self.assertEqual(resolve(confirmation["request"]).json()["accepted"],accepted["accepted"])
        paused = control|dict(operation=ref(),mandate=replacement["mandate"],revision=3)
        self.assertEqual(self.client.post("/api/order-control",json=paused).status_code,200)
        # A stop wins while both prospective successors are outside the account lock.
        from threading import Barrier,Event
        arrived, release = Barrier(3), Event()
        def delayed(*args, reduction):
            self.assertFalse(reduction)
            arrived.wait(6)
            release.wait(6)
            return funds
        proposed = reoffer(3,True)
        with patch.object(self.peer,"read",side_effect=delayed),ThreadPoolExecutor(2) as pool:
            requests = [pool.submit(confirm,plan=manual,reference=proposed["reference"],
                        mandate=proposed["permission"]["mandate"],request=ref()) for _ in range(2)]
            try:
                arrived.wait(6)
                self.assertEqual(self.client.post("/api/order-control",json=paused|dict(action="stop",
                                 operation=ref(),revision=4)).status_code,200)
            finally:
                release.set()
            self.assertEqual([r.result().status_code for r in requests],[409,409],
                             msg="Stop fences both in-flight successors")
        self.assertNotIn("permission",reoffer(3,True))
        self.assertEqual(confirm(**replacement).status_code,200)
        self.assertEqual(result().json()["control"],"stopped",
                         msg="A repeat cannot reopen the stopped mandate")
        from polysia import execution, execution_recovery
        self.peer.fence = execution.restrict_connection
        disconnected = self.client.post("/api/connection",json=dict(plan["subject"],operation=row["operation"],
                                                                    action="disconnect"))
        self.assertEqual(disconnected.status_code,200)
        self.assertEqual(result().status_code,409)
        self.assertNotIn(receipt["reference"],result().text)
        with connect() as db:
            grants = {row["operation"]:(self.peer.actor,disconnected.json())}
            ledger = execution_recovery.ledger(db)
            for group in ledger.values():
                group[:] = [item for item in group if item["wallet"]==A]
            execution_recovery.verify(db,ledger,self.lifetime,0,grants)
            ledger["events"][0]["evidence"]["allocation"]["review"]["plan"]["fees"] = "0.20"
            with self.assertRaisesRegex(ValueError,"Allocation"):
                execution_recovery.verify(db,ledger,self.lifetime,0,grants)

    def test_automatic_decision_settles_once_and_a_successor_keeps_the_ledger(self):
        self.automatic_run("successor")

    def test_account_entry_pause_keeps_a_queued_protective_sale(self):
        self.automatic_run("queued")

    def test_account_entry_pause_allows_a_fresh_attributed_reduction(self):
        self.automatic_run("fresh")

    def test_connection_pause_after_entry_pause_withdraws_an_unsent_sale(self):
        self.automatic_run("suspend")

    def test_expired_connection_requires_a_fresh_review_and_preserves_receipts(self):
        self.automatic_run("renew")

    def test_three_token_exits_require_fresh_wallet_evidence_between_sends(self):
        self.automatic_run("tokens")

    def test_expired_connection_cannot_undo_a_terminal_stop(self):
        self.automatic_run("terminal")

    def test_expiry_with_an_unsent_reservation_releases_only_that_claim(self):
        self.automatic_run("unsent")

    def test_owner_reviews_settled_lot_before_zero_cash_reduction_on_new_session(self):
        self.automatic_run("manual")

    def automatic_run(self, scenario):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from types import SimpleNamespace
        from time import time_ns
        from polysia import execution as orders, execution_host as host
        from tests import order_fixture as worker
        from polysia import execution_orders as desk, execution_recovery
        from tests import installed_orders as venue
        from tests.research_fixture import save_draft, save_selection
        from tests.test_execution import ref

        root = Path(self.enterContext(TemporaryDirectory()))
        worker.plug(self,root)
        writer = ref()
        self.enterContext(patch.object(host,"writer_session",return_value=writer))
        self.app.state.order_host = venue_host = host.Host()
        self.peer.actor = venue_host.actor
        self.peer.clearance = execution_recovery.maintenance_receipt
        row = self.add(A)
        def cleanup():
            with connect() as db:
                for table in ("execution_events","execution_intents","execution_accounts"):
                    db.execute("DELETE FROM "+table+" WHERE wallet=%s",(A,))
        self.addCleanup(cleanup)
        subject = account_access.Subject(**self.subject(row))
        leader = "0x77888888"+uuid4().hex
        save_selection(dict(address=leader,name="Fjord"))
        terms = dict(id=ref(),revision=0,name="Fjord",address=leader,
            budget_usd="10.01",entry_usd="1.52",policy="exit_on_later_sale")
        improved_price = scenario in ("renew","successor")
        if improved_price:
            terms["entry_usd"] = "2.04"
        if scenario=="tokens":
            terms["budget_usd"] = "20.00"
        if scenario in ("queued","successor"):
            terms["rules"] = dict(version=1,scope="all",clock="recorded",stop_loss="10",sell_floor="0.35")
        draft = save_draft(terms)
        member = dict(draft=draft["id"],revision=draft["revision"],terms=draft["terms_id"],
                      weight="100",leader=leader)
        plan = dict(subject=subject.model_dump(),maximum="10.00",fees="0.10",automatic=True,
                    reductions=True,members=[member])
        if scenario=="tokens":
            plan.update(maximum="20.00",fees="0.20")
        if scenario=="manual":
            del plan["automatic"]
            plan["members"] = []
        def publish(suffix,body):
            (root/(row["session"]+suffix)).write_text(json.dumps(body))
        def offer(generation,**changes):
            limit = dict(mandate=ref(),run=ref(),route=ref(),generation=generation,asset="8090",
                manual=True,automatic=True,reductions=True,writer=writer,host_intervention=True,
                expires_ms=time_ns()//1_000_000+900000,entries=4,per_order="6.00")
            if scenario=="renew" and generation==1:
                limit["per_order"] = "4.00"
            if scenario=="tokens":
                limit.update(entries=6,additional=[dict(asset=token,slug="market-"+token,outcome=0)
                    for token in ("8091","8092")])
            limit.update(changes)
            publish(".permission",dict(transport="disconnected",installation=self.lifetime,
                release=orders.installed_release()["source_revision"],operation=row["operation"],signer=row["signer"],
                wallet=A,session=row["session"],maximum=terms["budget_usd"],fees=plan["fees"],limit=limit))
            return self.client.post("/api/allocation-review",json=plan).json()
        def confirm(review):
            body = dict(request=ref(),reference=review["reference"],plan=plan,mandate=review["permission"]["mandate"])
            funds = SimpleNamespace(source=True,_obligations=True,closed_only=False,observed=datetime.now(UTC).isoformat(),
                                    allowances=account_access.Allowances(reported=4,covering_cash=4))
            with patch.object(self.peer,"read",return_value=funds):
                result = self.client.post("/api/allocation-confirm",json=body)
                self.assertEqual(result.status_code,200)
                self.assertEqual(self.client.post("/api/allocation-confirm",json=body).json(),result.json())
            return body
        def pause(approval,revision):
            response = self.client.post("/api/order-control",json=dict(subject=plan["subject"],scope="account",
                action="pause",operation=ref(),mandate=approval["mandate"],revision=revision,member=None))
            self.assertEqual(response.status_code,200)

        first = confirm(offer(1))
        peer = venue_host.receiver(subject)
        venue.publish("market")
        observed = json.loads((root/(row["session"]+".market")).read_text())
        if improved_price:
            observed["venue"]["fee_rate"] = "0.02"
        observation = dict(mandate=peer.grant.reference,route=peer.grant.route,wallet=A,operation=row["operation"],
            revision=1,observed=datetime.now(UTC).isoformat(),complete=True,permitted=True,closed_only=False,
            allowances=dict(reported=4,covering_cash=4),sell_approved=["8090"],
            cash="12",reserved="3",usable="9",orders=[dict(order_id="outside",asset="12",side="BUY",
                price="0.50",original="8",matched="2")],holdings=[],debited=[],
            quote=observed["venue"],signals=observed["signals"])
        attempts = []
        def dispatch(order,gate):
            gate.authorize(order,order["id"],order["size"],order["limit"])
            attempts.append((order["side"],order["asset"]))
            taker = Decimal(order["size"])
            if order["side"]=="SELL":
                taker *= Decimal(order["limit"])
            venue.accept(order["id"],dict(wallet=A,signature=3,side=order["side"],token=order["asset"],tif="FAK",
                maker=int(Decimal(order["signed"]["amount"])*10**6),
                taker=int(taker*10**6)),"improved" if improved_price else "accept",market_fees=True)
        def settle(key):
            delivered = json.loads((root/(key+".venue")).read_text())
            for kind in ("native","report"):
                (root/(key+"."+kind)).write_text(json.dumps(delivered[kind]))
            worker.readback()
            return delivered["report"]
        if scenario=="tokens":
            from polysia import execution_session
            from unittest.mock import AsyncMock
            assets = ["8090","8091","8092"]
            holdings,debited = [],[]
            sales = {}
            cash = Decimal("12")
            runner = execution_session.Session.__new__(execution_session.Session)
            runner.owner,runner.coverage = subject,None
            def sample(selected,unknown=(),*,complete=True):
                market = venue.observation(peer,{draft["id"]:draft})
                quotes,signals = [],[]
                for index,asset in enumerate(assets,1):
                    condition = "0x"+str(index)*64
                    quotes.append(dict(market["venue"],asset=asset,condition=condition))
                    if asset in selected:
                        signal = market["signals"][draft["id"]]
                        action = dict(signal,id=ref(),asset=asset,condition=condition,
                                      market=dict(signal["market"],condition=condition))
                        if len(debited)==3:
                            action = sales.setdefault(asset,dict(action,side="SELL",price="0.49"))
                        signals.append(action)
                publish(".wallet",dict(observation,revision=len(attempts)+1,complete=complete,
                    observed=datetime.now(UTC).isoformat(),cash=str(cash),usable=str(cash-3),
                    quote=quotes[0],additional=quotes[1:],signals={draft["id"]:signals},
                    holdings=holdings,debited=debited,sale_unknown=list(unknown),
                    sell_approved=[t for t in assets if t not in unknown]))
                receiver = venue_host.receiver(subject)
                if not complete:
                    with self.assertRaises(orders.Withheld):
                        receiver.observe()
                    self.assertFalse(desk.pending(writer=writer))
                    return
                state = receiver.observe()
                runner.sample = AsyncMock(return_value=state.model_copy(update={"signals":{}}))
                with patch.object(execution_session,"signals",return_value=state.signals):
                    runner.observe(receiver,False)
                self.assertEqual([w.asset for w in runner.coverage.waiting if w.reason=="sale"],list(unknown))
                return receiver
            def send(receiver,side,asset):
                key, = desk.pending(writer=writer)
                before = len(attempts)
                desk.deliver(receiver,key,dispatch)
                self.assertEqual(attempts[before:],[(side,asset)])
                report = settle(key)
                self.assertFalse(desk.pending(writer=writer))
                return report
            for asset in assets:
                report = send(sample([asset]),"BUY",asset)
                fill, = report["fills"]
                holdings.append(dict(asset=asset,shares=fill["size"]))
                debited.append(dict(venue_order=report["venue_order"],trade=fill["trade"],amount="1.5075"))
                cash -= Decimal("1.5075")
            sample(assets,complete=False)
            # The SDK fixture maps a malformed token response and a 503 to this same hold.
            for selected,unknown,token in ((assets,["8091"],"8090"),(assets[1:],["8091"],"8092"),
                                           (["8091"],[],"8091")):
                receiver = sample(selected,unknown)
                if token=="8090":
                    self.assertEqual([w.asset for w in runner.coverage.waiting if w.reason=="reprice"],["8092"])
                fill, = send(receiver,"SELL",token)["fills"]
                cash += Decimal(fill["size"])*Decimal(fill["price"])-Decimal(fill["fee"])
                holdings.remove(next(h for h in holdings if h["asset"]==token))
            worker.monitor()
            self.assertFalse(desk.pending(writer=writer))
            self.assertEqual(attempts,[("BUY",t) for t in assets]+[("SELL",t) for t in ("8090","8092","8091")])
            self.assertEqual(len(list(root.glob("*.venue"))),6)
            self.assertIsNone(desk.report(venue_host.receiver(subject),subject).exit_coverage)
            return
        def manual(permission, snapshot, *, refuse=False, **instruction):
            publish(".wallet",snapshot)
            funds = orders.facts(venue_host.receiver(subject),subject)[0]
            funds._obligations, funds.closed_only = True,False
            funds.allowances = account_access.Allowances(**snapshot["allowances"])
            body = dict(subject=plan["subject"],mandate=permission["mandate"],intent=ref(),
                observed_orders=int("opening" in instruction),
                instruction=dict(id=ref(),wallet=A,asset="8090",nominal="4",**instruction))
            with patch.object(self.peer,"read",return_value=funds):
                result = self.client.post("/api/order-review",json=body)
                if refuse:
                    self.assertEqual(result.status_code,409)
                    self.assertFalse(desk.pending(writer=writer))
                    return
                self.assertEqual(result.status_code,200,result.text)
                preview = result.json()
                body.update(review=preview["review"],clock=preview["clock"])
                for _ in range(2):
                    response = self.client.post("/api/order-approve",json=body)
                    self.assertEqual(response.status_code,200,response.text)
            self.assertEqual(desk.pending(writer=writer),[body["intent"]])
            desk.deliver(venue_host.receiver(subject),body["intent"],dispatch)
            return body["intent"],settle(body["intent"])
        if scenario=="manual":
            identity,bought = manual(first,observation,limit="0.50",maximum="2.02")
            self.peer.fence = orders.restrict_connection
            self.peer.discard(row["session"])
            row = self.add(A,replace=self.subject(row))
            subject = account_access.Subject(**self.subject(row))
            plan["subject"] = subject.model_dump()
            self.assertNotIn("permission",offer(2,entries=5))
            self.assertNotIn("permission",offer(2,per_order="3.99"))
            review = offer(2)
            lot = review["replaces"]["lots"][identity]
            self.assertEqual((lot["mandate"],Decimal(lot["shares"])),(first["mandate"],4))
            second = confirm(review)
            peer = venue_host.receiver(subject)
            venue.publish("market")
            latest = json.loads((root/(row["session"]+".market")).read_text())
            snapshot = dict(observation,mandate=second["mandate"],route=peer.grant.route,operation=row["operation"],
                observed=datetime.now(UTC).isoformat(),cash="0",reserved="0",usable="0",orders=[],
                allowances=dict(reported=4,covering_cash=0),quote=latest["venue"],holdings=[dict(asset="8090",shares="4")],
                debited=[dict(venue_order=bought["venue_order"],trade=bought["fills"][0]["trade"],amount="2.01")])
            sell = dict(opening=identity,limit="0.49",maximum_fee="0.01")
            manual(second,dict(snapshot,sell_approved=[]),refuse=True,**sell)
            manual(second,dict(snapshot,holdings=[dict(asset="8090",shares="5")]),refuse=True,**sell)
            sale,_ = manual(second,snapshot,**sell)
            book = self.client.post("/api/orders",json=plan["subject"]).json()
            self.assertEqual(next(r for r in book["records"] if r["intent"]==sale)["handover"],lot)
            self.assertEqual(len(list(root.glob("*.venue"))),2)
            pause(second,book["revision"])
            plan.update(automatic=True,members=[member])
            self.assertNotIn("permission",offer(3,entries=5))
            confirm(offer(3,manual=False))
            self.assertEqual(self.change(row,"disconnect").status_code,200)
            with connect() as db:
                from polysia import read_recovery
                ledger = execution_recovery.ledger(db,wallet=A)
                grants = read_recovery.grants_at(db,self.lifetime)
                execution_recovery.verify(db,ledger,self.lifetime,0,grants)
                self.assertEqual(ledger["events"][-1]["evidence"]["kind"],"flat")
                change = next(e["evidence"]["allocation"] for e in ledger["events"] if "previous" in e["evidence"])
                change["review"]["replaces"]["lots"][identity]["shares"] = "5"
                with self.assertRaises(ValueError):
                    execution_recovery.verify(db,ledger,self.lifetime,0,grants)
            return
        event = observed["signals"][draft["id"]]
        publish(".wallet",observation|dict(signals={draft["id"]:event|dict(source_ms=peer.grant.activation_ms)}))
        worker.monitor()
        self.assertEqual(desk.pending(writer=writer),[])
        publish(".wallet",observation|dict(allowances=dict(reported=4,covering_cash=3),
                signals={draft["id"]:event|dict(id=ref())}))
        worker.monitor()
        self.assertEqual(desk.pending(writer=writer),[])
        publish(".wallet",observation)
        worker.monitor()
        worker.monitor()
        identity, = desk.pending(writer=writer)
        if scenario=="unsent":
            self.peer.fence = orders.restrict_connection
            self.peer.discard(row["session"])
            row = self.add(A,replace=self.subject(row))
            plan["subject"] = self.subject(row)
            self.assertEqual(self.directory()["receipt_only"],[A])
            held = self.client.post("/api/orders",json=plan["subject"])
            self.assertEqual(held.status_code,200)
            book = held.json()
            self.assertTrue(book["paused"] and not book["ready"] and not book["stopped"])
            record, = book["records"]
            self.assertEqual((record["status"],Decimal(record["reserve"])),("withheld",0))
            self.assertFalse(desk.pending(writer=writer))
            self.assertFalse((root/(identity+".venue")).exists())
            confirm(offer(2))
            disconnected = self.change(row,"disconnect")
            self.assertEqual(disconnected.status_code,200)
            with connect() as db:
                from polysia import read_recovery
                ledger = execution_recovery.ledger(db)
                for group in ledger.values():
                    group[:] = [item for item in group if item["wallet"]==A]
                grants = read_recovery.grants_at(db,self.lifetime)
                execution_recovery.verify(db,ledger,self.lifetime,0,grants)
                expiry = next(e["evidence"] for e in ledger["events"] if "expired_session" in e["evidence"])
                expiry["withheld"] = []
                with self.assertRaises(ValueError):
                    execution_recovery.verify(db,ledger,self.lifetime,0,grants)
            return
        desk.deliver(venue_host.receiver(subject),identity,dispatch)
        if scenario in ("successor","renew","terminal"):
            if scenario=="successor":
                pause(first,1)
                self.assertNotIn("permission",offer(2))
            bought = settle(identity)
            if improved_price:
                improved, = bought["fills"]
                self.assertEqual(tuple(Decimal(improved[k]) for k in ("price","size","fee")),
                                 (Decimal(".40"),5,Decimal(".024")))
                held = desk.report(venue_host.receiver(subject),subject).exit_coverage
                self.assertEqual(held.holds,[orders.EXIT_HOLDS[1]] if scenario=="renew" else [])
                self.assertEqual(Decimal(held.lots[identity]),5)
                self.assertEqual(attempts,[("BUY","8090")])
            if scenario!="successor":
                self.peer.fence = orders.restrict_connection
                if scenario=="terminal":
                    response = self.client.post("/api/order-control",json=dict(subject=plan["subject"],scope="account",
                        action="stop",operation=ref(),mandate=first["mandate"],revision=1,member=None))
                    self.assertEqual(response.status_code,200)
                self.peer.discard(row["session"])
                row = self.add(A,replace=self.subject(row))
                self.assertNotEqual(row["session"],subject.session)
                self.assertNotEqual(self.client.post("/api/allocation-review",json=plan).status_code,200)
                subject = account_access.Subject(**self.subject(row))
                plan["subject"] = subject.model_dump()
                self.assertNotIn("permission",offer(1))
                if scenario=="terminal":
                    self.assertNotIn("permission",offer(2))
                    return
            if scenario=="renew":
                # A higher sales limit needs a separate exit-only review. All previous
                # decisions stay consumed and copied buys must be blocked.
                self.assertNotIn("permission", offer(2,entries=5))
                plan["exit_turnover"] = "10.01"
                reviewed = offer(2,entries=5)
                self.assertIn(identity,reviewed["replaces"]["lots"])
                self.assertEqual(attempts,[("BUY","8090")])
                second = confirm(reviewed)
                self.assertNotIn("increase",venue_host.receiver(subject).grant.actions)
                with self.assertRaises(orders.Withheld):
                    orders.check_action(venue_host.receiver(subject).grant,None,False,False)
            else:
                second = confirm(offer(2))
            self.assertNotEqual(first["mandate"],second["mandate"])
            worker.monitor()
            self.assertFalse(desk.pending(writer=writer))
            current = desk.report(venue_host.receiver(subject),subject)
            earlier, = current.records
            self.assertEqual((earlier.status,earlier.mandate),("closed",first["mandate"]))
            self.assertEqual(Decimal(current.committed),Decimal(earlier.fills[0].cost))
            self.assertGreater(Decimal(earlier.fills[0].fee),0)
            self.assertFalse(current.exit_coverage.holds)
            self.assertEqual(Decimal(current.exit_coverage.lots[identity]),Decimal(bought["fills"][0]["size"]))
            from polysia import execution_session
            peer = venue_host.receiver(subject)
            grant = peer.grant
            with connect() as db:
                lots = orders.copy_lots(*orders.usage(db,A))
            lot = lots[identity]
            self.assertTrue(orders.eligible_lot(grant,identity,lot))
            self.assertFalse(orders.eligible_lot(grant.model_copy(update={"lots":None}),identity,lot))
            for change in (dict(shares="4"),dict(run=ref()),dict(asset="12"),dict(mandate=ref())):
                forged = {identity:grant.lots[identity].model_copy(update=change)}
                self.assertFalse(orders.eligible_lot(grant.model_copy(update={"lots":forged}),identity,lot))
            venue.publish("market")
            latest = json.loads((root/(row["session"]+".market")).read_text())
            latest["venue"]["fee_rate"] = "0.02"
            if scenario=="successor":
                latest["venue"]["book"]["bid"] = "0.36"
                signal, = execution_session.protections(grant,lots,
                    orders.ImmediateQuote.model_validate(latest["venue"]),set())[draft["id"]]
                event = signal.model_dump(exclude_unset=True)
            else:
                event = latest["signals"][draft["id"]]|dict(side="SELL",price="0.49")
            match, = bought["fills"]
            paid = Decimal(match["size"])*Decimal(match["price"])+Decimal(match["fee"])
            publish(".wallet",dict(observation,mandate=grant.reference,route=grant.route,operation=row["operation"],
                observed=datetime.now(UTC).isoformat(),cash=str(12-paid),usable=str(9-paid),
                holdings=[dict(asset="8090",shares=match["size"])],
                debited=[dict(venue_order=bought["venue_order"],trade=match["trade"],amount=str(paid))],
                quote=latest["venue"],signals={draft["id"]:event}))
            worker.monitor()
            sale, = desk.pending(writer=writer)
            desk.deliver(peer,sale,dispatch)
            settle(sale)
            worker.monitor()
            self.assertFalse(desk.pending(writer=writer))
            current = desk.report(peer,subject)
            exit_order, = [r for r in current.records if r.opening]
            self.assertEqual((exit_order.opening,exit_order.status,exit_order.exit_reason,exit_order.handover),
                (identity,"closed","stop loss" if scenario=="successor" else "later leader sale",grant.lots[identity]))
            self.assertEqual(len(list(root.glob("*.venue"))),2)
            self.assertEqual(attempts,[("BUY","8090"),("SELL","8090")])
            self.assertIsNone(current.exit_coverage)
            # Independent partial-fill projection, without changing the persisted receipt.
            with connect() as db:
                entries,fills = orders.usage(db,A)
            partial, = fills[sale].values()
            partial["quantity"] = "0.5"
            previous = next(a for *_,a in entries if a["order"]["id"]==sale)
            quote = orders.ImmediateQuote.model_validate(latest["venue"])
            size,_,_,proof = orders.exit_terms(list(reversed(entries)),fills,grant,draft["id"],event,quote)
            self.assertEqual(size,Decimal(match["size"])-Decimal("0.5"))
            self.assertEqual(proof["handover"],previous["handover"])
            previous["handover"] = dict(previous["handover"],shares="4")
            with self.assertRaises(orders.Withheld):
                orders.copy_lots(entries,fills)
        else:
            bought = settle(identity)
            match, = bought["fills"]
            venue.publish("market")
            latest = json.loads((root/(row["session"]+".market")).read_text())
            signal = latest["signals"][draft["id"]]
            if scenario=="queued":
                for field in ("price","shares","complete"):
                    del signal[field]
                signal["side"] = "TICK"
                latest["venue"]["book"]["bid"] = "0.44"
            else:
                pause(first,1)
                signal.update(side="SELL",price="0.49")
            publish(".wallet",dict(observation,revision=2,cash="10.4925",usable="7.4925",
                holdings=[dict(asset="8090",shares=match["size"])],
                debited=[dict(venue_order=bought["venue_order"],trade=match["trade"],amount="1.5075")],
                quote=latest["venue"],signals=latest["signals"]))
            worker.monitor()
            sale, = desk.pending(writer=writer)
            if scenario=="queued":
                pause(first,1)
            self.assertEqual(desk.pending(writer=writer),[sale])
            with patch.object(host,"writer_session",return_value=ref()):
                with self.assertRaises(orders.Withheld):
                    desk.deliver(venue_host.receiver(subject),sale,dispatch)
            self.assertFalse((root/(sale+".venue")).exists())
            if scenario=="suspend":
                self.peer.fence = orders.restrict_connection
                suspended = self.change(row,"pause")
                self.assertEqual(suspended.status_code,200)
                row = suspended.json()
                worker.monitor()
                self.assertFalse(desk.pending(writer=writer))
                self.assertFalse((root/(sale+".venue")).exists())
            else:
                desk.deliver(venue_host.receiver(subject),sale,dispatch)
                settle(sale)
                worker.monitor()
                current = desk.report(venue_host.receiver(subject),subject)
                self.assertTrue(current.paused and not current.stopped)
                self.assertEqual(len(current.records),2)
                exit_order, = [r for r in current.records if r.opening]
                self.assertEqual((exit_order.opening,exit_order.status,exit_order.exit_reason),
                    (identity,"closed","stop loss" if scenario=="queued" else "later leader sale"))
        self.peer.fence = orders.restrict_connection
        disconnected = self.change(row,"disconnect")
        self.assertEqual(disconnected.status_code,200)
        with connect() as db:
            ledger = execution_recovery.ledger(db)
            for group in ledger.values():
                group[:] = [item for item in group if item["wallet"]==A]
            grants = {row["operation"]:(self.peer.actor,disconnected.json())}
            if scenario=="renew":
                from polysia import read_recovery
                grants = read_recovery.grants_at(db,self.lifetime)
            execution_recovery.verify(db,ledger,self.lifetime,0,grants)
            self.assertEqual(ledger["events"][-1]["evidence"]["kind"]=="flat",
                             scenario!="suspend")
            if scenario=="renew":
                hold = next(e["evidence"] for e in ledger["events"] if "expired_session" in e["evidence"])
                del hold["expired_session"]
            elif scenario=="successor":
                old = next(e["evidence"]["previous"] for e in ledger["events"] if "previous" in e["evidence"])
                old["monitor"] = ref()
            else:
                hold = next(e["evidence"] for e in ledger["events"] if e["evidence"]["kind"]=="control")
                hold["withheld"] = [sale]
            with self.assertRaises(ValueError):
                execution_recovery.verify(db,ledger,self.lifetime,0,grants)

    def test_order_report_failure_after_commit_requires_original_intent_readback(self):
        from polysia import execution_orders as desk
        from tests.test_execution import SpendReceiver, Execution, ref

        peer = SpendReceiver()
        self.addCleanup(Execution.cleanup,peer)
        subject = peer.offer([])
        peer.bound = lambda db,row: row.wallet==subject.wallet
        peer.receiver = lambda _: peer
        self.app.state.account_peer = self.app.state.order_host = peer
        body = dict(subject=subject.model_dump(),mandate=peer.grant.reference,
                    intent=ref(),instruction=peer.manual("4").model_dump())
        review = self.client.post("/api/order-review",json=body)
        self.assertEqual(review.status_code,200)
        body["review"] = review.json()["review"]
        body["clock"] = review.json()["clock"]
        peer.qualified = False
        denial = self.client.post("/api/order-approve",json=body)
        self.assertEqual((denial.status_code,denial.json()["outcome"]),(409,"refused"))
        self.assertNotIn(body["intent"],desk.pending())
        peer.qualified = True
        # A read that happens before admission is empty. Only a locked refusal
        # can fence the still-delayed request and let the owner decide again.
        original = dict(body)
        control = dict(subject=body["subject"],mandate=body["mandate"],intent=body["intent"],action="retire")
        self.assertEqual(self.client.post("/api/orders",json=body["subject"]).json()["records"],[])
        self.assertEqual(self.client.post("/api/order-control",json=control|dict(mandate=ref())).status_code,409)
        for _ in range(2):
            resolved = self.client.post("/api/order-control",json=control)
            self.assertEqual(resolved.status_code,200)
            self.assertEqual(resolved.json()["refused_intent"],original["intent"])
            self.assertEqual(resolved.json()["records"],[])
        self.assertEqual(self.client.post("/api/order-approve",json=original).status_code,409)
        with connect() as db:
            self.assertEqual(db.execute("SELECT count(*) FROM execution_events WHERE wallet=%s AND reference=%s",
                             (subject.wallet,"refused:"+original["intent"])).fetchone(),(1,))
        def renewed():
            request = dict(subject=body["subject"],mandate=body["mandate"],intent=ref(),
                           instruction=peer.manual("4").model_dump())
            preview = self.client.post("/api/order-review",json=request)
            self.assertEqual(preview.status_code,200)
            return dict(request,review=preview.json()["review"],clock=preview.json()["clock"])
        stale = renewed()
        body = renewed()
        peer.venue.earliest_ms += 100
        peer.venue.latest_ms += 100
        peer.venue.restriction.observed_ms += 100
        altered = dict(body,clock=dict(body["clock"],latest_ms=body["clock"]["latest_ms"]-1))
        self.assertEqual(self.client.post("/api/order-approve",json=altered).status_code,409)
        self.assertNotIn(body["intent"],desk.pending())
        with patch.object(desk,"report",side_effect=ValueError("interrupted")):
            response = self.client.post("/api/order-approve",json=body)
        self.assertEqual((response.status_code,response.json()["outcome"]),(503,"unknown"))
        self.assertIn(body["intent"],desk.pending())
        read = self.client.post("/api/orders",json=body["subject"])
        repeated = self.client.post("/api/order-approve",json=body)
        self.assertEqual(repeated.status_code,200)
        self.assertEqual(read.json(),repeated.json())
        record, = read.json()["records"]
        self.assertEqual((record["intent"],record["status"]),(body["intent"],"reserved"))
        self.assertEqual(desk.pending().count(body["intent"]),1)
        self.assertEqual(self.client.post("/api/order-approve",json=stale).status_code,409)
        self.assertEqual(self.client.post("/api/order-approve",json=stale|dict(observed_orders=1)).status_code,409)
        accepted = self.client.post("/api/order-control",json=control|dict(intent=body["intent"]))
        self.assertEqual(accepted.json(),read.json())
        self.assertEqual(desk.pending(writer=peer.writer_session()),[body["intent"]])
        self.assertFalse(peer.admissions)
        from polysia import execution as run
        with connect() as db:
            run.restrict_connection(db,peer,subject,"stop",lambda:True)
        Execution.verify_stopped(self,peer,subject)

    def test_failed_grant_storage_leaves_no_identity_or_secret(self):
        with patch("polysia.account_access.store", side_effect=OSError):
            self.add(A, 500)
        self.assertEqual(self.directory()["accounts"], [])
        self.assertEqual(self.peer._grants, {})

    def test_delegation_requires_current_owner_and_fences_revocation_during_read(self):
        from types import SimpleNamespace
        from polysia.public_sdk import ReadGrant, AccountRefused
        from tests.account_peer import B

        owner = self.add(A)
        other = self.add(B)
        original = self.peer._grants[owner["session"]][1]
        body = dict(lifetime=self.lifetime, operation=str(uuid4()), key="1"*64, delegated=True)
        async def verify(_, grant, check):
            check()
            self.assertIs(grant, original)
            session = ReadGrant(B, A, object(), grant, datetime.fromisoformat(owner["expires"]), "CLOB")
            return session, SimpleNamespace(balance=0)

        with patch("polysia.public_sdk.existing_session", verify):
            self.assertEqual(self.private_read(body).status_code, 409)
            body["replace"] = self.subject(owner)
            reply = self.private_read(body)
            self.assertEqual(reply.status_code, 200)
            linked = reply.json()["account"]
            self.assertEqual(linked["delegation"], "CLOB")
            self.assertEqual(linked["expires"], owner["expires"])
            self.assertNotIn(owner["session"], self.peer._grants)
            self.assertEqual(self.change(owner, "remove").status_code, 409)
        with patch("polysia.public_sdk.revalidate", side_effect=[None, AccountRefused()]), \
                patch("polysia.account_access.statement") as read:
            response = self.client.post("/api/account-section", json=dict(self.subject(linked), section="history"))
            self.assertEqual(response.status_code, 409)
            read.assert_awaited_once()
        self.assertNotIn(linked["session"], self.peer._grants)
        self.assertIn(other, self.directory()["accounts"])
        self.assertEqual(self.change(linked, "remove").status_code, 200)
        self.assertEqual(self.directory()["accounts"], [other])

    def test_wallet_head_progresses_across_archive_and_correction_boundaries(self):
        import asyncio
        import httpx
        from polysia import public_sdk as sdk, execution_statement as ledger

        clock = 1797206500
        calls = []

        def movement(index, timestamp):
            return dict(proxy_wallet=wallet, timestamp=timestamp, transaction_hash=f"0x{index:064x}",
                type="TRADE", condition_id="0x"+"2"*64,token_id="7",side="BUY",size="10",
                usdc_size="4.00",price="0.4",outcome="Yes",outcome_index=0,title="Test",slug="test")

        def read(request):
            self.assertEqual((request.method,request.url.path),("GET","/v2/activity"))
            params = request.url.params
            cursor = int(params.get("cursor","0"))
            start,end = int(params["start"]),int(params["end"])
            chosen = [item for item in data if start <= item["timestamp"] <= end]
            calls.append((cursor,end))
            more = cursor+100 < len(chosen)
            page = dict(has_more=more, next_cursor=str(cursor+100) if more else None)
            return httpx.Response(200,json=dict(data=chosen[cursor:cursor+100],pagination=page))

        async def visit(prior, now):
            observed = datetime.fromtimestamp(now,UTC).isoformat()
            async with sdk.public_client() as client:
                return await ledger.catch_up(client,wallet,prior,observed,lambda:None,row["operation"])

        for initial, corrections in ((799,0),(800,0),(801,0),(48,32),(48,33),(150,115)):
            with self.subTest(initial=initial, corrections=corrections):
                wallet = "0xaa111111"+uuid4().hex
                row = self.add(wallet)
                data = [movement(i+1,clock-10-i) for i in range(initial)]
                new = movement(initial+2,clock+11)
                prior = None
                with sdk_wire(read), \
                        patch.object(sdk,"Metered",side_effect=lambda transport,*_, **kwargs:transport):
                    for step in range(6):
                        if step==2:
                            for item in data[:corrections]:
                                item["usdc_size"] = "4.01"
                            data.insert(0,new)
                        calls.clear()
                        batch = asyncio.run(visit(prior,clock+step*10))
                        self.assertLessEqual(len(calls),4)
                        with connect() as db:
                            ledger.apply_batch(db,batch)
                            result = {}
                            ledger.history_page(db,batch.state,result)
                        prior = ledger.Checkpoint.model_validate_json(batch.state.model_dump_json())
                        if step>=2:
                            self.assertEqual(result["movements"][0].transaction,new["transaction_hash"])
                            self.assertNotIn(prior.reason,("capacity","ambiguous"))
                self.assertEqual((prior.records,prior.corrections),(initial+1,corrections))
                with connect() as db:
                    rows, edits = [], []
                    for index in range(initial//100+1):
                        page = {}
                        ledger.history_page(db,prior,page,index)
                        rows.extend(page["movements"])
                        edits.extend(page["activity_window"].changes)
                self.assertEqual([r.transaction for r in rows],[r["transaction_hash"] for r in data])
                self.assertEqual(len(edits),corrections)
                self.assertTrue(all((e.prior.amount_usdc,e.current.amount_usdc)==("4.00","4.01") for e in edits))
                self.assertEqual(self.change(row,"remove").status_code,200)
                with connect() as db:
                    self.assertFalse(db.execute("SELECT 1 FROM account_history WHERE origin=%s",
                                                (row["operation"],)).fetchone())

        for burst,steps,expected in ((100,(1,),13),(101,(1,),18),(101,(1,3,5),25)):
            with self.subTest(burst=burst,steps=steps), sdk_wire(read), \
                    patch.object(sdk,"Metered",side_effect=lambda transport,*_, **kwargs:transport):
                wallet = "0xaa111111"+uuid4().hex
                row = self.add(wallet)
                data = [movement(i+1,clock-10-i) for i in range(450)]
                prior,trace = None,[]
                for step in range(10):
                    if step in steps:
                        data[:0] = [movement(1000+500*step+i,clock+120*step-11-i) for i in range(burst)]
                    calls.clear()
                    batch = asyncio.run(visit(prior,clock+step*120))
                    self.assertLessEqual(len(calls),4)
                    trace.extend(calls)
                    with connect() as db:
                        ledger.apply_batch(db,batch)
                        head = {}
                        ledger.history_page(db,batch.state,head)
                    prior = ledger.Checkpoint.model_validate_json(batch.state.model_dump_json())
                    self.assertEqual(head["movements"][0].transaction,data[0]["transaction_hash"])
                    if prior.reason=="terminal":
                        break
                    self.assertNotEqual(head.get("coverage"),"complete")
                self.assertEqual((prior.reason,prior.records,prior.corrections),("terminal",len(data),0))
                self.assertEqual([offset for offset,end in trace if end==clock],[0,100,200,300,400]*2)
                self.assertEqual(len(trace),expected,trace)
                with connect() as db:
                    identities = []
                    for index in range((len(data)+99)//100):
                        result = {}
                        ledger.history_page(db,prior,result,index)
                        identities.extend(r.transaction for r in result["movements"])
                self.assertEqual(identities,[r["transaction_hash"] for r in data])
                self.assertEqual(self.change(row,"remove").status_code,200)

        for scenario in ("missing","shift","corrected"):
            with self.subTest(scenario=scenario), sdk_wire(read), \
                    patch.object(sdk,"Metered",side_effect=lambda transport,*_, **kwargs:transport):
                wallet = "0xaa111111"+uuid4().hex
                row = self.add(wallet)
                data = [movement(i+1,clock-10-i) for i in range(801)]
                recent = movement(899,clock+5)
                prior = None
                for step in range(9):
                    if step == 1:
                        data.insert(0,recent)
                    if step == 2:
                        if scenario == "missing":
                            data.remove(recent)
                        elif scenario == "shift":
                            displaced = data.pop(230)
                        else:
                            recent["usdc_size"] = "4.01"
                    if step == 3 and scenario != "corrected":
                        if scenario == "missing":
                            data.insert(0,recent)
                        else:
                            data.insert(230,displaced)
                    calls.clear()
                    batch = asyncio.run(visit(prior,clock+step*10))
                    self.assertLessEqual(len(calls),4)
                    with connect() as db:
                        ledger.apply_batch(db,batch)
                        result = {}
                        ledger.history_page(db,batch.state,result)
                    prior = ledger.Checkpoint.model_validate_json(batch.state.model_dump_json())
                    if step == 2:
                        self.assertNotEqual(result.get("coverage"),"complete")
                        self.assertEqual(result["movements"][0].transaction,recent["transaction_hash"])
                        if scenario == "missing":
                            self.assertEqual((prior.reason,prior.records),("ambiguous",802))
                    if step >= 3 and prior.reason == "terminal":
                        break
                self.assertEqual((prior.reason,prior.records,prior.corrections),
                                 ("terminal",802,int(scenario=="corrected")))
                self.assertEqual(self.change(row,"remove").status_code,200)

    def test_redemption_upgrade_preserves_single_booking_corrections_and_ambiguity(self):
        from decimal import Decimal
        from types import SimpleNamespace
        from polysia import execution_statement as ledger

        row = self.add(A)
        when = datetime.now(UTC)
        instant = when.isoformat()
        def redeem(index, outcome, amount):
            return ledger.movement(SimpleNamespace(wallet=A, timestamp=when, transaction_hash="0x"+"7"*64,
                type="REDEEM", condition_id="0x"+"2"*64, outcome_index=index, outcome=outcome,
                amount=Decimal(amount)))

        state = ledger.Checkpoint(wallet=A, origin=row["operation"], snapshot=str(uuid4()), scan=str(uuid4()),
            start=1, end=ledger.epoch(instant), observed=instant, cursor=None, visited=[], reason="terminal",
            records=0, corrections=0)
        def publish(*items):
            state.scan, state.reason = str(uuid4()), "terminal"
            with connect() as db:
                ledger.apply_batch(db, ledger.Batch(state, list(items), [], False))
                result = {}
                ledger.history_page(db, state, result)
            return {r.reference:r.amount_usdc for r in result["movements"]}, result["activity_window"]

        legacy = redeem(None, "No", "2")
        publish(legacy)
        yes = redeem(0, "Yes", "0")
        both = {legacy.reference:"2", yes.reference:"0"}
        self.assertEqual(publish(yes, redeem(1, "No", "2"))[0], both)
        self.assertEqual(state.reason, "terminal")
        lines, window = publish(redeem(1, "No", "2.01"), yes)
        both[legacy.reference] = "2.01"
        self.assertEqual(lines, both)
        self.assertEqual((window.reason, window.records, window.corrections), ("terminal", 2, 1))
        edit, = window.changes
        period = ledger.PeriodRequest(operation=row["operation"],snapshot=state.snapshot,
            start=state.end,end=state.end+1,search="REDEEM")
        with connect() as db:
            report = ledger.period_report(db,state,period)
            self.assertEqual((report.records,report.corrections,len(report.entries)),(2,1,3))
            self.assertEqual(report.totals[0].amount_usdc,"2.01")
            self.assertEqual([x.version for x in report.entries if x.event.reference==legacy.reference],[2,1])
            empty=ledger.period_report(db,state,period.model_copy(update=dict(search="no match")))
            self.assertTrue(empty.complete)
            self.assertEqual((empty.records,empty.entries,empty.totals),(0,[],[]))
            partial=ledger.period_report(db,state.model_copy(update=dict(reason="interrupted")),period)
            self.assertFalse(partial.complete)
            self.assertEqual(partial.totals,report.totals)
            with self.assertRaises(ledger.WorkspaceError):
                ledger.period_report(db,state,period.model_copy(update=dict(snapshot=str(uuid4()))))
            prior = period.model_copy(update=dict(start=state.end-1,end=state.end))
            self.assertEqual(ledger.period_report(db,state,prior).entries,[])
            with self.assertRaises(ledger.WorkspaceError):
                ledger.period_report(db,state,period.model_copy(update=dict(operation=str(uuid4()))))
        self.assertEqual((edit.prior.reference, edit.prior.amount_usdc, edit.current.amount_usdc),
                         (legacy.reference, "2", "2.01"))
        for unclear in ([redeem(None, "Yes", "5")], [redeem(1, "Changed", "7")],
                        [redeem(0, "No", "0"), redeem(1, "No", "2")],
                        [redeem(1, "No", "7"), redeem(1, "No", "8")]):
            self.assertEqual(publish(*unclear)[0], both)
            self.assertEqual((state.reason, state.corrections), ("ambiguous", 1))

    def test_positions_and_signer_trades_continue_without_replaying_the_first_page(self):
        from contextlib import asynccontextmanager
        from decimal import Decimal as D
        from types import SimpleNamespace as Record
        from polysia import public_sdk
        from tests.account_peer import B

        row, other = self.add(A), self.add(B)
        calls = []
        when = datetime.now(UTC)
        def page(items, cursor=None):
            return Record(items=items,has_more=bool(cursor),next_cursor=cursor,limit_reached=False)

        class Positions:
            def __init__(self,status,**query):
                self.status, self.cursor = status,None
            def from_cursor(self,cursor):
                self.cursor = cursor
                return self
            async def __aiter__(self):
                calls.append((self.status,self.cursor))
                def item(i):
                    return Record(wallet=A,status=self.status,asset_id=str(i+1),condition_id="condition",
                        title="Market",outcome="Yes",current_size=D(2),avg_price=D(".5"),current_price=D(".6"),
                        entry_cost_usdc=D(1),entry_fees_usdc=D(0),current_value=D("1.2"),
                        realized_pnl=D(0),unrealized_pnl=D(".2"),archived=False)
                if self.status!="OPEN":
                    yield page([])
                elif not self.cursor:
                    yield page([item(i) for i in range(100)],"p100" if extra else None)
                    if extra:
                        calls.append(("OPEN","continued"))
                        yield page([item(100)])
                elif self.cursor=="p100":
                    yield page([item(100)])
                else:
                    raise AssertionError

        async def activity(**query):
            yield page([])
        async def portfolio(**kwargs):
            return Record(wallet=A,value=D(1))
        async def trades(service,cursor=None):
            calls.append(("trades",cursor))
            def leg(i):
                return Record(order_id=str(i),maker_address=A,owner="fixture",side="SELL",
                    price=D(".4"),asset_id="12",matched_amount=D("2"),fee_rate_bps=None)
            count = 513 if extra else 512
            yield page([Record(id="trade",trader_side="MAKER",transaction_hash=None,matched_at=when,
                status="MATCHED",updated_at=when,maker_orders=[leg(i) for i in range(count)])])

        @asynccontextmanager
        async def service(*args):
            yield Record(list_positions=Positions,list_activity=activity,get_portfolio_value=portfolio)

        def read(section,account=row,**extra):
            return self.client.post("/api/account-section",json=dict(self.subject(account),section=section,**extra))

        with patch.object(public_sdk,"public_client",service),patch.object(public_sdk,"account_reader",service), \
                patch.object(public_sdk,"trade_pages",trades), \
                patch.object(public_sdk.auth,"fetch_api_keys",return_value=["fixture"]) as keys:
            for extra in (False,True):
                calls.clear()
                holdings,complete = public_sdk.protected_read(account_access.position_window(
                    Record(list_positions=Positions),A,"OPEN",lambda:None,{},inventory=True))
                self.assertEqual((complete,len(holdings),len(calls)),(True,100+extra,1+extra))
                for section,feed,field,count in (("positions","OPEN","positions",100),("history","trades","trades",512)):
                    first = read(section)
                    self.assertEqual(first.status_code,200)
                    data = first.json()
                    self.assertEqual(len(data[field]),count)
                    self.assertEqual(data["signer_covered"] if section=="history" else data["coverage"]=="complete",not extra)
                    if not extra:
                        self.assertFalse(data.get("next_pages"))
                        continue
                    link, = data["next_pages"]
                    self.assertEqual((link["feed"],link["index"]),(feed,1))
                    self.assertEqual(read(section,other,more=link).status_code,409)
                    self.assertEqual(read(section,more=dict(link,index=2)).status_code,409)
                    calls.clear()
                    keys.reset_mock()
                    reply = read(section,more=link)
                    self.assertEqual(reply.status_code,200)
                    keys.assert_awaited_once()
                    tail = reply.json()
                    self.assertEqual(tail["resumed"],link)
                    self.assertTrue(tail["reached_end"])
                    self.assertFalse(tail.get("next_pages"))
                    self.assertEqual((tail["coverage"],tail["holdings"]),("partial",[]))
                    key = "order" if feed=="trades" else "asset"
                    all_rows = data[field]+tail[field]
                    self.assertEqual(len(all_rows),count+1)
                    self.assertEqual(len({r[key] for r in all_rows}),count+1)
                    self.assertEqual(calls,[] if feed=="trades" else [("OPEN","p100")])
            fresh_link, = read("history").json()["next_pages"]
            keys.return_value = []
            revoked = read("history", more=fresh_link)
            self.assertEqual(revoked.status_code,409)
            self.assertNotIn("trades", revoked.json())
            self.assertNotIn(row["session"],self.peer._grants)
            self.change(row,"remove")
            self.assertNotIn(row["session"],self.peer._windows)
            self.assertEqual(read("history",self.add(A),more=link).status_code,409)

    def test_cash_period_separates_external_flows_and_rejects_an_unmarked_position(self):
        from decimal import Decimal
        from types import SimpleNamespace
        from polysia import execution_statement as ledger
        row = self.add(A)
        end = int(datetime.now(UTC).timestamp())
        state = ledger.Checkpoint(wallet=A,origin=row["operation"],snapshot=str(uuid4()),scan=str(uuid4()),
            start=1,end=end,observed=datetime.now(UTC).isoformat(),cursor=None,visited=[],reason="terminal",
            records=0,corrections=0)
        def event(at,kind,amount):
            return ledger.movement(SimpleNamespace(wallet=A,type=kind,timestamp=datetime.fromtimestamp(at,UTC),
                transaction_hash="0x"+format(at,"064x"),amount=Decimal(amount)))
        with connect() as db:
            items=[event(end-1,"REWARD","2"),event(end-2,"DEPOSIT","10"),event(end-4,"DEPOSIT","100")]
            ledger.apply_batch(db,ledger.Batch(state,items,[],False))
            q=ledger.PeriodRequest(operation=row["operation"],snapshot=state.snapshot,start=end-2,end=end+1,search="")
            def result(request=q, checkpoint=state):
                report = ledger.period_report(db,checkpoint,request)
                ledger.prepare_valuation(db,checkpoint,report,[])
                return report
            full=result()
            self.assertEqual(full.cash.model_dump(),dict(basis="reported_cash_only",opening_usdc="100",
                closing_usdc="112",external_usdc="10",change_usdc="12",income_usdc="2",opening_records=1))
            self.assertIsNone(result(q.model_copy(update={"search":"REWARD"})).cash)
            self.assertIsNone(result(checkpoint=state.model_copy(update={"reason":"interrupted"})).cash)
            self.assertIsNone(ledger.period_report(db,state,q).cash)
            missing=result(q.model_copy(update={"start":end-4}))
            self.assertIsNone(missing.cash)
            self.assertEqual(missing.records,3)
            state.scan=str(uuid4())
            ledger.apply_batch(db,ledger.Batch(state,[event(end-3,"SPLIT","1")],[],False))
            changed=result(q.model_copy(update={"snapshot":state.snapshot}))
            self.assertIsNone(changed.cash)
            self.assertEqual(changed.totals,full.totals)

    def test_open_inventory_needs_exact_marks_and_fee_inclusive_funding(self):
        from contextlib import asynccontextmanager
        from types import SimpleNamespace as Record
        from polysia import public_sdk

        wallet = "0xaa111111"+uuid4().hex
        row = self.add(wallet)
        subject = self.subject(row)
        start = int(datetime.now(UTC).timestamp())-600
        condition = "0x"+"7"*64
        def event(at,kind,amount,**facts):
            return Record(wallet=wallet,type=kind,timestamp=datetime.fromtimestamp(at,UTC),
                          transaction_hash="0x"+format(at,"064x"),amount=Decimal(amount),**facts)
        # 101 deposited, 10 principal and 1 already-paid fee. 90 cash + 10 marked.
        purchases = [event(start-offset,"TRADE","5.5",asset_id="12",condition_id=condition,
                           shares=Decimal(10),side="BUY",price=Decimal(".50")) for offset in (4,5)]
        items = [event(start,"DEPOSIT","10"),*purchases,event(start-10,"DEPOSIT","101")]
        def fill(i, purchase):
            return Record(id=f"trade-{i}",taker_order_id=f"order-{i}",trader_side="TAKER",
                          status="CONFIRMED",owner="fixture",maker_address=wallet,
                          transaction_hash=purchase.transaction_hash,condition_id=condition,
                          asset_id="12",side="BUY",size=purchase.shares,price=purchase.price,
                          matched_at=purchase.timestamp,updated_at=purchase.timestamp,fee_rate_bps=None)
        legs = []
        position = Record(asset_id="12",condition_id=condition,wallet=wallet,status="OPEN",
                          archived=False,redeemable=False,current_size=Decimal(20),
                          total_size=Decimal(20),entry_cost_usdc=Decimal(10),entry_fees_usdc=Decimal(1))
        def page(rows):
            return Record(items=rows,limit_reached=False,has_more=False,next_cursor=None)
        async def activity(**query):
            self.assertEqual(query["user"],wallet)
            yield page(items)
        async def trades(_):
            yield page(legs)
        def pages(rows):
            async def first_page():
                return page(rows)
            return Record(first_page=first_page)
        def positions(**query):
            self.assertEqual(query,dict(user=wallet,status="OPEN",include_archived=True,
                                        page_size=100,full_history=True))
            return pages([position])
        calls = []
        defect = None
        def prices(*,asset_id,as_of):
            self.assertEqual(asset_id,"12")
            calls.append(as_of)
            opening = as_of==start-1
            if defect=="missing" and opening:
                return pages([])
            return pages([Record(timestamp=datetime.fromtimestamp(as_of-int(defect=="stale"),UTC),
                                 price=Decimal(".50" if opening else ".60"),
                                 resolution_seconds=60 if defect=="bucket" else 0)])
        @asynccontextmanager
        async def service(*args):
            yield Record(list_activity=activity,list_positions=positions,list_price_history=prices)
        with (patch.object(public_sdk,"public_client",service),patch.object(public_sdk,"account_reader",service),
              patch.object(public_sdk,"trade_pages",trades),
              patch.object(public_sdk.auth,"fetch_api_keys",return_value=["fixture"])):
            snapshot = self.client.post("/api/account-section",json=dict(subject,section="history"))
            self.assertEqual(snapshot.status_code,200)
            window = snapshot.json()["activity_window"]
            stop=int(datetime.fromisoformat(window["through"]).timestamp())+1
            interval=dict(operation=row["operation"],snapshot=window["snapshot"],start=start,end=stop,search="")
            def result(**change):
                reply=self.client.post("/api/activity-period",json=dict(subject,interval={**interval,**change}))
                self.assertEqual(reply.status_code,200)
                return reply.json()["report"]
            complete=result()
            self.assertEqual(calls,[start-1,stop-1])
            self.assertIsNone(complete.get("cash"))
            valuation=complete["valuation"]
            self.assertEqual([Decimal(valuation[key+"_usdc"]) for key in
                              ("opening_cash","opening","closing_cash","closing","external","net")],
                             [90,100,100,112,10,2])
            self.assertEqual(valuation["holdings"][0]["entry_fees_usdc"],"1")
            legs.extend(fill(i,item) for i,item in enumerate(purchases))
            self.assertEqual(result()["valuation"],valuation)
            calls.clear()
            # Distinct signer IDs cannot both consume the first acquisition.
            legs[1] = fill(1,purchases[0])
            conflict = result()
            self.assertIsNone(conflict.get("valuation"))
            self.assertEqual(conflict["entries"],complete["entries"])
            self.assertEqual(calls,[])
            legs.pop()
            self.assertEqual(result()["valuation"],valuation)
            for defect in ("missing","bucket","stale"):
                withheld=result()
                self.assertIsNone(withheld.get("valuation"))
                self.assertEqual(withheld["entries"],complete["entries"])
            defect=None
            position.entry_fees_usdc=Decimal(0)
            self.assertIsNone(result().get("valuation"))
            position.entry_fees_usdc=Decimal(1)
            position.wallet=C
            self.assertIsNone(result().get("valuation"))
            position.wallet=wallet
            calls.clear()
            self.assertIsNone(result(search="deposit").get("valuation"))
            self.assertIsNone(result(end=start+1).get("valuation"))
            self.assertEqual(calls,[])
            self.assertEqual(result()["valuation"],valuation)

    def test_repeated_fifth_cursor_preserves_four_rows_then_completes_once(self):
        from contextlib import asynccontextmanager
        from types import SimpleNamespace
        from polysia import public_sdk, execution_statement as ledger

        wallet = "0xaa111111"+uuid4().hex
        row = self.add(wallet)
        observed = datetime.now(UTC) - timedelta(minutes=2)
        def page(items, cursor=None):
            return SimpleNamespace(items=items, limit_reached=False, has_more=cursor is not None, next_cursor=cursor)

        @asynccontextmanager
        async def service(*args):
            yield SimpleNamespace()

        async def trades(_):
            yield page([])

        from tests.installed_orders import wallet_pages
        pages = wallet_pages(wallet, observed, lambda: fault)

        def visit():
            reply = self.client.post("/api/account-section", json=dict(self.subject(row), section="history"))
            self.assertEqual(reply.status_code, 200)
            result = reply.json()
            self.assertTrue(result["signer_covered"])
            rows = result["movements"]
            self.assertEqual(len({r["reference"] for r in rows}), len(rows))
            return result["coverage"], result["history_count"], len(rows), result["activity_window"]["reason"]

        with (patch.object(public_sdk, "public_client", service), patch.object(public_sdk, "account_reader", service),
              patch.object(public_sdk, "trade_pages", trades), patch.object(ledger, "activity_pages", pages)):
            fault = True
            self.assertEqual(visit(), ("partial", None, 4, "continuing"))
            self.assertEqual(visit(), ("partial", None, 4, "ambiguous"))
            fault = False
            for _ in range(2):
                readings = [visit() for _ in range(4)]
                self.assertEqual(readings[-1], ("complete", 5, 5, "terminal"))
                self.assertTrue(all(count is None and 4 <= rows <= 5 for _, count, rows, _ in readings[:-1]))

    def test_wallet_checkpoint_survives_reentry_but_never_removal(self):
        from contextlib import asynccontextmanager
        from decimal import Decimal
        from types import SimpleNamespace
        from polysia import public_sdk

        wallet = "0xaa111111" + uuid4().hex
        row = self.add(wallet)
        amount = Decimal("2.50")
        observed = datetime.now(UTC) - timedelta(minutes=2)
        windows = []

        @asynccontextmanager
        async def service(*args):
            yield SimpleNamespace(list_activity=activity)

        async def activity(**query):
            windows.append(query)
            self.assertEqual(query["user"],wallet)
            event = SimpleNamespace(wallet=wallet,type="DEPOSIT",timestamp=observed,
                                    transaction_hash="0x"+"7"*64,amount=amount)
            yield SimpleNamespace(items=[event],limit_reached=False,has_more=False,next_cursor=None)

        async def trades(_):
            yield SimpleNamespace(items=[],limit_reached=False,has_more=False,next_cursor=None)

        def statement(account):
            with patch.object(public_sdk,"public_client",service), patch.object(public_sdk,"account_reader",service), \
                    patch.object(public_sdk,"trade_pages",trades):
                reply = self.client.post("/api/account-section",json=dict(self.subject(account),section="history"))
            self.assertEqual(reply.status_code,200)
            return reply.json()

        first = statement(row)
        self.assertEqual(first["history_count"],1)
        self.assertEqual(first["movements"][0]["amount_usdc"],"2.50")
        self.assertNotIn("cursor",first["activity_window"])
        self.peer.close()
        self.assertEqual(self.directory()["accounts"][0]["status"],"expired")
        replacement = self.add(wallet,replace=self.subject(row))
        amount = Decimal("3.01")
        second = statement(replacement)
        self.assertEqual(windows[1]["start"],windows[0]["end"]-86400)
        self.assertEqual(second["history_count"],1)
        self.assertEqual(second["movements"][0]["amount_usdc"],"3.01")
        self.assertEqual(second["activity_window"]["changes"][0]["prior"],first["movements"][0])
        request = dict(self.subject(replacement),section="history",
                       page=dict(snapshot=second["activity_window"]["snapshot"],index=0))
        def reviewed_page(keys):
            # The first page carries signer evidence. A public wallet checkpoint
            # alone cannot authorize exporting the signer slice.
            with (patch.object(public_sdk.auth,"fetch_api_keys",side_effect=keys) as permission,
                  patch.object(public_sdk,"trade_pages",wraps=trades) as signer):
                page = self.client.post("/api/account-section",json=request)
                self.assertEqual(permission.await_count,len(keys))
                self.assertEqual(signer.call_count,len(keys)-1)
                return page
        page = reviewed_page([["fixture"],["fixture"]])
        self.assertEqual(page.status_code,200)
        self.assertTrue(page.json()["signer_covered"])
        self.assertEqual(page.json()["movements"],second["movements"])
        interval = dict(operation=replacement["operation"],snapshot=second["activity_window"]["snapshot"],
                        start=int(observed.timestamp())-1,end=int(observed.timestamp())+1,search="deposit")
        def period(scope, **changes):
            with (patch.object(public_sdk.auth,"fetch_api_keys",return_value=["fixture"]),
                  patch.object(public_sdk,"account_reader",service),
                  patch.object(public_sdk,"trade_pages",trades)):
                return self.client.post("/api/activity-period",json=dict(
                    self.subject(scope),interval={**interval,**changes}))
        self.assertEqual(period(replacement,operation=row["operation"]).status_code,409)
        self.assertEqual(period(replacement,snapshot=first["activity_window"]["snapshot"]).status_code,409)
        fresh_period = period(replacement)
        self.assertEqual(fresh_period.status_code,200)
        report = fresh_period.json()["report"]
        self.assertEqual(report["interval"],interval)
        self.assertEqual((report["records"],report["corrections"]),(1,1))
        self.assertEqual([r["event"]["amount_usdc"] for r in report["entries"]],["3.01","2.50"])
        self.assertEqual(report["totals"][0]["amount_usdc"],"3.01")
        self.assertEqual(len(windows),2)
        revoked = reviewed_page([["fixture"],[]])
        self.assertEqual(revoked.status_code,409)
        self.assertNotIn("movements",revoked.json())
        self.assertNotIn(replacement["session"],self.peer._grants)
        request["page"]["snapshot"] = first["activity_window"]["snapshot"]
        self.assertEqual(self.client.post("/api/account-section",json=request).status_code,409)
        self.assertEqual(self.change(replacement,"remove").status_code,200)
        self.assertEqual(self.client.post("/api/account-section",json=request).status_code,409)
        successor = self.add(wallet)
        clean = statement(successor)
        self.assertEqual(clean["activity_window"]["changes"],[])
        self.assertEqual(period(successor,operation=successor["operation"]).status_code,409)
        request.update(self.subject(successor),page=dict(snapshot=clean["activity_window"]["snapshot"],index=0))
        denied = reviewed_page([[]])
        self.assertEqual(denied.status_code,409)
        self.assertNotIn("movements",denied.json())
        self.assertNotIn(successor["session"],self.peer._grants)
        self.assertEqual(windows[-1]["start"],1)

    def test_independent_funds_survive_timeout_only_after_renewed_scope_checks(self):
        from contextlib import asynccontextmanager
        from types import SimpleNamespace
        from polysia import public_sdk

        row = self.add(A)
        query = dict(self.subject(row), section="funds")
        observed = []
        @asynccontextmanager
        async def service(check, grant):
            check()
            yield object()

        async def orders(_):
            if missing == "orders":
                raise TimeoutError
            return [SimpleNamespace(items=[], has_more=False, limit_reached=False)]

        async def restrictions(_):
            if missing != "orders":
                raise TimeoutError
            return False

        async def verify(_, grant):
            observed.append(grant.wallet)
            if missing == "lost":
                self.peer.discard(row["session"])
            if missing == "denied":
                raise public_sdk.AccountRefused("Permission unavailable")

        with patch.object(public_sdk, "account_reader", service), \
                patch.object(public_sdk, "collateral", return_value=SimpleNamespace(balance=10210000, allowances={})), \
                patch.object(public_sdk, "wallet_orders", orders), patch.object(public_sdk, "closed_only", restrictions), \
                patch.object(public_sdk, "require_existing", verify):
            for missing in ("orders", "restrictions"):
                result = self.client.post("/api/account-section", json=query)
                self.assertEqual(result.status_code, 200)
                report = result.json()
                self.assertEqual(report["balance"], "10.210000")
                self.assertTrue(account_access.fresh(report["observed"]))
                self.assertEqual(report["coverage"], "partial")
                self.assertIsNone(report["available"])
                self.assertEqual(report["orders"], None if missing == "orders" else [])
                self.assertIs(report["closed_only"], False if missing == "orders" else None)
            with patch.object(account_access, "fresh", return_value=False):
                result = self.client.post("/api/account-section", json=query)
                self.assertEqual(result.status_code, 409)
                assert_private_amount_absent(self, result, "10.21")
            for missing in ("lost", "denied"):
                if missing == "denied":
                    row = self.add(A, replace=self.subject(row))
                    query = dict(self.subject(row), section="funds")
                result = self.client.post("/api/account-section", json=query)
                self.assertEqual(result.status_code, 409)
                assert_private_amount_absent(self, result, "10.21")
        self.assertEqual(observed, [A]*5)

    def test_owner_buying_power_requires_complete_stable_obligations(self):
        import httpx
        from eth_account import Account
        from polymarket._internal.wallet import derive_beacon_deposit_wallet_address
        from polysia import public_sdk

        # Count physical SDK requests without waiting on the shared transport's
        # production cooldown during the 137-page synthetic feed.
        self.enterContext(patch.object(public_sdk,"Metered",side_effect=lambda http,*_, **kwargs:http))
        signer = Account.create()
        config = public_sdk.PRODUCTION_CONFIG
        wallet = derive_beacon_deposit_wallet_address(signer.address,config.wallet_derivation).lower()
        spenders = [config.exchange_v3,config.standard_exchange,config.neg_risk_exchange,config.neg_risk_adapter]
        market = "0x"+"1"*64
        order = dict(id="order",market=market,asset_id="12",maker_address=wallet,
            signer_address=signer.address,owner="fixture",side="BUY",price="0.50",original_size="6",
            size_matched="0",outcome="Yes",order_type="GTC",status="LIVE",created_at=1780000000,expiration="0")
        calls = []
        visits = []
        lookups, offsets = [],[]
        venue = "0x"+"7"*64
        tx = "0x"+"2"*64
        def wire(request):
            self.assertEqual(request.method,"GET")
            path = request.url.path
            calls.append(path)
            if path=="/v1/user/session-signers" and mode=="outage":
                return httpx.Response(200,json={"signers":None})
            if path=="/data/order/"+venue:
                return httpx.Response(200,json=order|dict(id=venue,order_type="FAK",status="MATCHED",
                    size_matched="1",original_size="1"))
            if path=="/v2/positions":
                query = request.url.params
                self.assertIn(market,str(request.url))
                offset = int(query.get("cursor",0))
                offsets.append(offset)
                total = 800 if mode=="eight" else 801
                if mode.startswith("leg-"):
                    total = 3
                last = min(total,offset+100)
                position = dict(proxy_wallet=wallet,condition_id=market,title="Market",outcome="Yes",
                    current_size="2",avg_price="0.5",entry_cost_usdc="1",entry_fees_usdc="0.01",
                    total_cost_usdc="1.01",current_price="0.6",current_value="1.2",total_size="2",
                    realized_pnl="0",unrealized_pnl="0.2",total_pnl="0.2",percent_pnl="20",
                    percent_realized_pnl="0",status="OPEN",redeemable=False,mergeable=False,
                    negative_risk=False,archived=False,verified=True)
                data = [position|dict(token_id="12" if i==total-1 else str(1000+i)) for i in range(offset,last)]
                if mode=="leg-incomplete":
                    return httpx.Response(200,json=dict(data=data,pagination=dict(has_more=True,next_cursor=None)))
                if offset==800 and mode=="duplicate":
                    data[0]["token_id"] = "1000"
                return httpx.Response(200,json=dict(data=data,pagination=dict(
                    has_more=last<total,next_cursor=str(last) if last<total else None)))
            signers = [dict(address=A,scopes=["CLOB"],valid_until=2050000000)] if mode=="session" else []
            updated = mode=="changed" and calls.count(path)>1
            trade = dict(id="leg",market=market,asset_id="12",owner="fixture",maker_address=wallet,
                taker_order_id="other",side="BUY",trader_side="TAKER",price="0.5",size="1",outcome="Yes",
                status="MATCHED" if mode=="pending" else "CONFIRMED",fee_rate_bps="100",bucket_index=0,
                transaction_hash="0x"+"2"*64,maker_orders=[],match_time="1780000000",last_update="1780000001")
            if path=="/data/trades" and mode in ("failed-other", "failed-target", "wrong-wallet"):
                from tests.native_receiver import component_trade
                outside = component_trade("S6", wallet, venue if mode=="failed-target" else "0x"+"8"*64, "failed")
                outside.update(status="FAILED", market=market, asset_id="12",
                               match_time="1780000000", last_update="1780000001")
                if mode=="wrong-wallet":
                    outside["owner"] = "foreign"
                for maker in outside["maker_orders"]:
                    maker["asset_id"] = "12"
                return httpx.Response(200,json=dict(data=[trade|dict(id="late",taker_order_id=venue),outside],
                    next_cursor="LTE=",limit=100,count=2))
            if path=="/data/trades" and mode in ("page8","page9","early","broken","expired-cursor","lag","replaced"):
                query = request.url.params
                offset = int(query.get("next_cursor",0))
                last = 7 if mode=="page8" else 8
                key = query.get("id")
                visits.append(key or offset)
                if mode=="expired-cursor" and offset==8:
                    return httpx.Response(409,json={"error":"stale cursor"})
                target = key or offset==(0 if mode in ("early","replaced") else last)
                if mode=="lag" or mode=="replaced" and key:
                    target = False
                data = [trade|dict(id="late",taker_order_id=venue)] if target else [trade|dict(id=str(offset))]
                cursor = "LTE=" if key or offset==last else str(offset+1)
                if mode=="broken" and offset==last:
                    cursor = "1"
                return httpx.Response(200,json=dict(data=data,next_cursor=cursor,limit=1,count=1))
            if path=="/data/trades" and mode in ("archive","corrected","eight","duplicate","exact"):
                key = request.url.params.get("id")
                if key:
                    lookups.append(key)
                if mode=="exact":
                    self.assertEqual(request.url.params["asset_id"],"12")
                    key = "late"
                data = [trade|dict(id=key,taker_order_id=venue,
                    price="0.4" if mode=="corrected" else "0.5")] if key else []
                return httpx.Response(200,json=dict(data=data,next_cursor="LTE=",limit=100,count=len(data)))
            if path=="/data/trades" and mode in ("long","repeated-leg","altered","cycle"):
                query = request.url.params
                offset = int(query.get("next_cursor",0))
                visits.append((offset,query.get("after")))
                count = 137 if mode=="long" else 9
                identity = 0 if offset==8 and mode in ("repeated-leg","altered") else offset
                rows = [] if "after" in query else [trade|dict(id=f"leg-{identity}",
                    price="0.4" if mode=="altered" and offset==8 else "0.5")]
                cursor = str(offset+1) if rows and offset+1<count else "LTE="
                if mode=="cycle" and offset==8:
                    cursor = "2"
                return httpx.Response(200,json=dict(data=rows,next_cursor=cursor,limit=1,count=len(rows)))
            if path=="/data/trades" and mode in ("512","513","901","continued","repeat","gap"):
                query = request.url.params
                offset = int(query.get("next_cursor",0))
                visits.append((offset,query.get("after")))
                count = int(mode) if mode.isdecimal() else 901
                if "after" in query:
                    count = 0
                rows = [trade|dict(id=f"leg-{n}") for n in range(offset,min(offset+100,count))]
                cursor = str(offset+100) if offset+100<count else "LTE="
                if mode=="gap":
                    cursor="LTE="
                    rows=[trade,trade]
                return httpx.Response(200,json=dict(data=rows,next_cursor=cursor,limit=100,count=len(rows)))
            offers = [order|dict(id="changed" if updated else "order",
                signer_address=A if mode=="foreign" else signer.address)]
            if mode.startswith("leg-") and path=="/balance-allowance" and request.url.params.get("token_id"):
                if request.url.params["token_id"]=="1001":
                    if mode=="leg-malformed":
                        return httpx.Response(200,json={"balance":{}})
                    if mode in ("leg-401","leg-503"):
                        return httpx.Response(int(mode[4:]),json={"error":"unavailable"})
                return httpx.Response(200,json=dict(balance="2000000",allowances={config.exchange_v3:"2000000"}))
            if mode in ("zero","one","missing-sale","two-keys"):
                offers = []
                if path=="/auth/api-keys" and mode=="two-keys":
                    return httpx.Response(200,json=dict(apiKeys=["fixture","second"]))
                if path=="/balance-allowance":
                    if request.url.params["asset_type"]=="COLLATERAL":
                        return httpx.Response(200,json=dict(balance="1000000" if mode=="one" else "0",allowances={}))
                    self.assertEqual(request.url.params["asset_type"],"CONDITIONAL-V2")
                    return httpx.Response(200,json=dict(balance="2000000",allowances={}
                        if mode=="missing-sale" else {config.exchange_v3:"2000000"}))
            if path=="/data/wallet-open-orders" and mode.startswith("rest-"):
                offset = int(request.url.params.get("cursor",0))
                total = int(mode[5:])
                end = min(offset+(1 if total<=17 else 100),total)
                visits.append(offset)
                data = [order|dict(id=str(n),asset_id="12",side="SELL" if n==total-1 else "BUY",
                    original_size="1.25" if n==total-1 else "0.01") for n in range(offset,end)]
                return httpx.Response(200,json=dict(data=data,next_cursor=str(end) if end<total else ""))
            if mode in ("many-sales","uncovered-sale"):
                offers += [order|dict(id="sale-"+asset,asset_id=asset,side="SELL",
                    original_size="3" if mode=="uncovered-sale" and asset=="12" else "1")
                    for asset in [*map(str,range(1000,1100)),"12"]]
            return httpx.Response(200,json={
                "/public-profile":dict(proxyWallet=wallet),
                "/auth/derive-api-key":dict(apiKey="fixture",passphrase="fixture",secret="dGVzdA=="),
                "/auth/api-keys":dict(apiKeys=[] if mode=="revoked" else ["fixture"]),
                "/balance-allowance":dict(balance="12000000",allowances={s:"12000000" for s in spenders}),
                "/data/wallet-open-orders":dict(data=offers,next_cursor=""),
                "/v1/user/session-signers":dict(wallet=wallet,signers=signers),
                "/data/trades":dict(data=[trade],next_cursor="LTE=",limit=100,count=1),
                "/auth/ban-status/closed-only":dict(closed_only=mode=="closed"),
            }[path])
        mode = "new"
        with sdk_wire(wire):
            result = self.private_read(dict(lifetime=self.lifetime,
                operation=str(uuid4()),key=signer.key.hex()))
            self.assertEqual(result.status_code,200)
            body = dict(self.subject(result.json()["account"]),section="funds")
            for mode in ("512","513","901"):
                with connect() as db:
                    db.execute("UPDATE account_access SET activity=NULL WHERE actor=%s",(self.peer.actor,))
                visits.clear()
                initial = self.client.post("/api/account-section",json=body).json()
                self.assertEqual((initial["available"],len(visits)),
                                 (None,8) if mode=="901" else ("9.000000",6))
                if mode=="901":
                    mode = "continued"
                    self.assertIsNone(self.client.post("/api/account-section",json=body).json()["available"])
                    self.assertEqual(visits[-2:],[(800,None),(900,None)])
                mode = "repeat"
                visits.clear()
                self.assertEqual(Decimal(self.client.post("/api/account-section",json=body).json()["available"]),9)
                self.assertEqual(len(visits),1)
                self.assertTrue(visits[0][1])
            for mode in ("repeated-leg","altered","cycle","long"):
                with connect() as db:
                    db.execute("UPDATE account_access SET activity=NULL WHERE actor=%s",(self.peer.actor,))
                visits.clear()
                for _ in range(18 if mode=="long" else 2):
                    self.assertIsNone(self.client.post("/api/account-section",json=body).json()["available"])
                self.assertEqual([o for o,_ in visits],list(range(137 if mode=="long" else 9)))
                result_after = self.client.post("/api/account-section",json=body).json()
                if mode=="long":
                    self.assertEqual(result_after["available"],"9.000000")
                    self.assertTrue(visits[-1][1])
                else:
                    self.assertIsNone(result_after["available"])
                    self.assertEqual(visits[-8],(0,None))
            from polysia import execution_session
            with connect() as db:
                row = account_access.selected(self.peer,db,account_access.Subject(**self.subject(result.json()["account"])))
            grant = self.peer._grant(row)
            from polysia import execution_orders as desk, execution as orders
            subject = account_access.Subject(**self.subject(result.json()["account"]))
            for mode in ("zero","one","missing-sale","two-keys"):
                if mode=="two-keys":
                    with self.assertRaises(orders.Withheld):
                        desk.verified_funds(self.peer,subject,lambda:True,reduction=True)
                else:
                    funds = desk.verified_funds(self.peer,subject,lambda:True,reduction=True)
                    self.assertEqual(Decimal(funds.balance),int(mode=="one"))
                    self.assertFalse(account_access.collateral_verified(funds))
                offsets.clear()
                observed,positions,_ = public_sdk.protected_read(account_access.execution_balance(
                    grant,row,lambda:None,[dict(asset="12",condition=market,neg_risk=False)],reductions=True))
                self.assertEqual((Decimal(observed["balance"]),positions[0].shares),(int(mode=="one"),"2"))
                self.assertTrue(offsets)
                self.assertFalse(observed["allowances"].covers)
                self.assertEqual(observed["_covered"],mode!="two-keys")
                self.assertEqual(observed["sell_approved"],["12"] if mode in ("zero","one") else [])
            def sample():
                return public_sdk.protected_read(account_access.execution_balance(grant,row,lambda:None,
                    [dict(asset="12",condition=market)]))
            tokens = ["1000","1001","12"]
            def three():
                return public_sdk.protected_read(account_access.execution_balance(grant,row,lambda:None,
                    [dict(asset=asset,condition=market,neg_risk=False) for asset in tokens],reductions=True))
            for mode in ("leg-malformed","leg-current","leg-503"):
                data,holdings,_ = three()
                self.assertEqual({p.asset:p.shares for p in holdings},dict.fromkeys(tokens,"2"))
                self.assertEqual(data["sell_approved"],tokens if mode=="leg-current" else ["1000","12"])
                self.assertEqual(data["sale_unknown"],[] if mode=="leg-current" else ["1001"])
            mode = "leg-401"
            with self.assertRaises(account_access.RequestRejectedError):
                three()
            mode = "leg-incomplete"
            with self.assertRaises((WorkspaceError,account_access.UnexpectedResponseError)):
                three()
            for count in (16,17,512,513):
                mode = "rest-"+str(count)
                visits.clear()
                funds = self.client.post("/api/account-section",json=body).json()
                expected = Decimal("12")-Decimal("0.005")*(count-1)
                self.assertEqual(len(funds["orders"]),count)
                self.assertEqual(Decimal(funds["available"]),expected)
                self.assertEqual(Decimal(funds["sell_commitments"]["12"]),Decimal("1.25"))
                sampled = sample()[0]
                self.assertEqual(Decimal(sampled["balance"])-Decimal(sampled["source"].reserved),expected)
                self.assertEqual(visits,list(range(0,count,1 if count<=17 else 100))*4)
            for mode in ("page8","page9","early","expired-cursor","broken","lag","replaced"):
                visits.clear()
                def inspect():
                    return self.peer.inspect_order(account_access.Subject(**self.subject(result.json()["account"])),
                        row.operation,venue,lambda:True,interval=(1780000000000,1780000001000))
                if mode!="page8":
                    with self.assertRaises(WorkspaceError):
                        inspect()
                    self.assertEqual(visits,list(range(8)))
                if mode in ("broken","expired-cursor","lag","replaced"):
                    with self.assertRaises(WorkspaceError):
                        inspect()
                    self.assertEqual(visits,list(range(9))+(["late"] if mode=="replaced" else []))
                    if mode in ("lag","replaced"):
                        mode = "early"
                        visits.clear()
                        with self.assertRaises(WorkspaceError):
                            inspect()
                        self.assertEqual([leg.trade for leg in inspect()[1]],["late"])
                        self.assertEqual(visits,list(range(9))+["late"])
                else:
                    self.assertEqual([leg.trade for leg in inspect()[1]],["late"])
                    self.assertEqual(visits,list(range(8 if mode=="page8" else 9))+(["late"] if mode=="early" else []))
            mode = "archive"
            for count in (64,65):
                with connect() as db:
                    db.execute("UPDATE account_access SET activity=NULL WHERE actor=%s",(self.peer.actor,))
                lookups.clear()
                expected = {(str(i),venue):(account_access.ledger.settlement_key(
                    wallet,str(i),venue,"12",tx,"BUY","1.00","0.50"),dict(side="BUY",cost="0.51"))
                    for i in range(count)}
                with patch.object(account_access.ledger,"settled_evidence",return_value=expected):
                    for _ in range((count-1)//8):
                        with self.assertRaises(WorkspaceError):
                            sample()
                    offsets.clear()
                    mode = "eight" if count==64 else "archive"
                    funds,inventory,proofs = sample()
                    self.assertEqual((len(lookups),len(set(lookups))),(count,count))
                    self.assertEqual(offsets,list(range(0,800+(count==65),100)))
                    self.assertEqual([(p.asset,p.shares) for p in inventory],[("12","2")])
                    self.assertEqual(len(execution_session.posted(wallet,proofs)),count)
                    self.assertEqual(Decimal(funds["balance"])-Decimal(funds["source"].reserved),9)
                    self.assertEqual(self.client.post("/api/account-section",json=body).json()["available"],"9.000000")
                    self.assertEqual(len(lookups),count+1)
                    mode = "corrected"
                    with self.assertRaises(WorkspaceError):
                        sample()
                    mode = "archive"
                    self.assertEqual(len(sample()[2]),count)
            mode = "many-sales"
            offsets.clear()
            funds,inventory,_ = sample()
            self.assertEqual((len(funds["sell_commitments"]),len(inventory),inventory[-1].asset),(101,101,"12"))
            self.assertEqual(offsets,list(range(0,801,100)))
            mode = "uncovered-sale"
            with self.assertRaises(WorkspaceError):
                sample()
            mode = "duplicate"
            with self.assertRaises(WorkspaceError):
                sample()
            mode = "exact"
            offsets.clear()
            order_row,legs,_,inventory = public_sdk.protected_read(account_access.order_evidence(
                grant,venue,lambda:None,(1780000000000,1780000001000)))
            self.assertEqual((order_row.id,legs[0].trade,inventory[0].asset),(venue,"late","12"))
            self.assertEqual(offsets,list(range(0,801,100)))
            mode = "failed-other"
            def adjacent():
                return public_sdk.protected_read(account_access.order_evidence(grant, venue, lambda:None,
                    (1780000000000,1780000001000), movements=[]))
            self.assertEqual([leg.trade for leg in adjacent()[1]], ["late"])
            self.assertEqual(self.client.post("/api/account-section",json=body).json()["available"], "9.000000")
            mode = "wrong-wallet"
            with self.assertRaises(WorkspaceError):
                adjacent()
            mode = "failed-target"
            with self.assertRaisesRegex(account_access.ledger.Withheld, "Unrepresentable"):
                adjacent()
            for mode in ("full","session","foreign","pending","gap","changed","outage","closed","restored","revoked"):
                with self.subTest(mode=mode):
                    calls.clear()
                    result = self.client.post("/api/account-section",json=body)
                    if mode=="revoked":
                        self.assertEqual(result.status_code,409)
                        self.assertNotIn("balance",result.json())
                        continue
                    self.assertEqual(result.status_code,200)
                    receipt = result.json()
                    self.assertEqual(Decimal(receipt["balance"]),12)
                    if mode in ("full","restored"):
                        self.assertEqual(receipt["coverage"],"complete")
                        self.assertEqual(Decimal(receipt["available"]),9)
                        self.assertEqual(calls.count("/data/wallet-open-orders"),2)
                    else:
                        self.assertEqual(receipt["available"],"0" if mode=="closed" else None)

    def test_partial_cash_after_metered_sdk_rate_limits_requires_fresh_permission(self):
        import httpx
        from eth_account import Account
        from polymarket._internal.wallet import derive_beacon_deposit_wallet_address
        from polysia import public_sdk, read_limits

        self.isolate_metered_reads()
        signer = Account.create()
        wallet = derive_beacon_deposit_wallet_address(signer.address, public_sdk.PRODUCTION_CONFIG.wallet_derivation)
        orders, restrictions, permission = "/data/wallet-open-orders","/auth/ban-status/closed-only","/auth/api-keys"
        calls, limited, revoked = [],set(),False
        def wire(request):
            self.assertEqual(request.method,"GET")
            path = request.url.path
            calls.append(path)
            if path in limited:
                return httpx.Response(429,json={"error":"limited"},headers={"Retry-After":"0"})
            return httpx.Response(200,json={
                "/public-profile":dict(proxyWallet=wallet),
                "/auth/derive-api-key":dict(apiKey="fixture",passphrase="fixture",secret="dGVzdA=="),
                permission:dict(apiKeys=[] if revoked else ["fixture"]),
                "/balance-allowance":dict(balance="10210000",allowances={}),
                orders:dict(data=[],next_cursor=""), restrictions:dict(closed_only=False),
            }[path])
        with sdk_wire(wire):
            result = self.private_read(dict(lifetime=self.lifetime,
                operation=str(uuid4()),key=signer.key.hex()))
            self.assertEqual(result.status_code,200)
            request = dict(self.subject(result.json()["account"]),section="funds")
            for limited in ({orders},{restrictions},{orders,restrictions},set()):
                calls.clear()
                response = self.client.post("/api/account-section",json=request)
                self.assertEqual(response.status_code,200)
                body = response.json()
                self.assertEqual(body["balance"],"10.210000")
                self.assertTrue(account_access.fresh(body["observed"]))
                self.assertIsNone(body["available"])
                self.assertEqual(body["orders"],None if orders in limited else [])
                self.assertIs(body["closed_only"],None if restrictions in limited else False)
                expected = ["/balance-allowance"]
                for path in (orders,restrictions):
                    expected.extend([path]*(read_limits.ATTEMPTS if path in limited else 1))
                self.assertEqual(calls,expected+([permission] if limited else []))
            limited = {restrictions}
            with patch.object(account_access,"fresh",return_value=False):
                result = self.client.post("/api/account-section",json=request)
                self.assertEqual(result.status_code,409)
                assert_private_amount_absent(self, result, "10.21")
            revoked = True
            calls.clear()
            result = self.client.post("/api/account-section",json=request)
            self.assertEqual(calls[-1],permission)
            self.assertEqual(result.status_code,409)
            assert_private_amount_absent(self, result, "10.21")

    def test_position_feeds_survive_optional_value_outage_only_with_current_authority(self):
        from contextlib import asynccontextmanager
        import httpx
        from polysia import public_sdk, read_limits

        self.isolate_metered_reads()
        row = self.add(A)
        query = dict(self.subject(row), section="positions")
        calls = []
        revoked = False

        @asynccontextmanager
        async def service(*args):
            yield object()

        async def permission(_):
            calls.append("permission")
            return [] if revoked else ["fixture"]

        def position(state, asset):
            return dict(proxy_wallet=A, token_id=asset, condition_id="0x"+"1"*64,
                        title="Example market", outcome="Yes", current_size="2", avg_price="0.5",
                        entry_cost_usdc="1", entry_fees_usdc="0.01", total_cost_usdc="1.01",
                        current_price="0.6", current_value="1.2", total_size="2", realized_pnl="0",
                        unrealized_pnl="0.2", total_pnl="0.2", percent_pnl="20",
                        percent_realized_pnl="0", status=state, redeemable=state=="REDEEMABLE",
                        mergeable=False, negative_risk=False, archived=False, verified=True)

        def wire(request):
            nonlocal revoked
            self.assertEqual(request.method, "GET")
            feed = request.url.params.get("status", "value")
            calls.append(feed)
            if feed == failed:
                revoked = revoke_during_read
                return httpx.Response(status, json={"error":"outage"}, headers={"Retry-After":"0"})
            if feed == "value":
                self.assertEqual(request.url.path, "/v2/value")
                return httpx.Response(200, json=dict(data=dict(proxy_wallet=A, value="2.4")))
            self.assertEqual(request.url.path, "/v2/positions")
            due = position("REDEEMABLE", "19")
            self.assertFalse({"filterType","filterAmount","sizeThreshold"} & set(request.url.params))
            small = [dict(position("OPEN", str(n)), current_size=size, total_size=size)
                     for n,size in enumerate(("0.099","0.1","0.101"),20)]
            items = {"OPEN":[position("OPEN", "17"), due, *small], "REDEEMABLE":[due], "CLOSED":[]}
            return httpx.Response(200, json=dict(data=items[feed], pagination=dict(has_more=False, next_cursor=None)))

        with sdk_wire(wire), \
                patch.object(public_sdk, "account_reader", service), \
                patch.object(public_sdk.auth, "fetch_api_keys", permission):
            for failed, status, revoke_during_read in (
                (None, 200, False), ("value", 429, False), ("value", 503, False),
                ("CLOSED", 429, False), (None, 200, False), ("value", 503, True),
            ):
                calls.clear()
                response = self.client.post("/api/account-section", json=query)
                self.assertEqual(calls, [key for key in ("OPEN","REDEEMABLE","CLOSED","value")
                                         for _ in range(read_limits.ATTEMPTS if key == failed else 1)] + ["permission"])
                if revoke_during_read:
                    self.assertEqual(response.status_code, 409)
                    assert_private_amount_absent(self, response, "Example market")
                    continue
                self.assertEqual(response.status_code, 200)
                body = response.json()
                self.assertTrue(account_access.fresh(body["observed"]))
                self.assertEqual(body["coverage"], "complete")
                self.assertTrue(body["redeemable_covered"])
                self.assertEqual(body["closed_covered"], failed != "CLOSED")
                self.assertEqual([(r["asset"], r["state"]) for r in body["positions"]],
                                 [("17","OPEN"), ("20","OPEN"), ("21","OPEN"), ("22","OPEN"), ("19","REDEEMABLE")])
                self.assertEqual([r["shares"] for r in body["positions"][1:4]],["0.099","0.1","0.101"])
                self.assertEqual(body.get("portfolio_usdc"), None if failed == "value" else "2.4")

    def test_existing_permission_uses_get_only_through_the_installed_operation(self):
        import httpx
        from eth_account import Account
        from polymarket._internal.wallet import derive_beacon_deposit_wallet_address
        from polysia.public_sdk import PRODUCTION_CONFIG

        self.isolate_metered_reads()
        signer = Account.create()
        wallet = derive_beacon_deposit_wallet_address(signer.address, PRODUCTION_CONFIG.wallet_derivation)
        key = signer.key.hex()
        calls = []

        def read(request):
            calls.append((request.method, request.url.path))
            self.assertNotIn(key, str(request.url) + str(request.headers))
            self.assertFalse(request.content)
            if request.url.path == "/public-profile":
                self.assertEqual(request.url.host, "gamma-api.polymarket.com")
                return httpx.Response(200, json={"proxyWallet": wallet})
            if request.url.path == "/v2/positions":
                status = request.url.params["status"]
                self.assertEqual("include_archived" in request.url.params, status != "CLOSED")
                def position(asset, state):
                    return dict(proxy_wallet=wallet, token_id=asset, condition_id="0x"+"1"*64,
                        title="Open and redeemable", outcome="Yes", current_size="2", avg_price="0.5",
                        entry_cost_usdc="1", entry_fees_usdc="0.01", total_cost_usdc="1.01", current_price="0.6",
                        current_value="1.2", total_size="2", realized_pnl="0", unrealized_pnl="0.2",
                        total_pnl="0.2", percent_pnl="20", percent_realized_pnl="0", status=state,
                        redeemable=state=="REDEEMABLE", mergeable=False, negative_risk=False,
                        archived=False, verified=True)
                due = position("19", "REDEEMABLE")
                data = {"OPEN": [position("17","OPEN"),due], "REDEEMABLE": [due], "CLOSED": []}
                return httpx.Response(200, json=dict(data=data[status],
                    pagination=dict(has_more=False, next_cursor=None)))
            if request.url.path == "/v2/value":
                return httpx.Response(200, json=dict(data=dict(proxy_wallet=wallet,value="2.4")))
            self.assertEqual(request.url.host, "clob.polymarket.com")
            return httpx.Response(200, json={
                "/auth/derive-api-key": dict(apiKey="fixture", passphrase="fixture", secret="dGVzdA=="),
                "/auth/api-keys": dict(apiKeys=active_keys),
                "/balance-allowance": dict(balance="1234567", allowances={
                    PRODUCTION_CONFIG.exchange_v3: "1234567", PRODUCTION_CONFIG.standard_exchange: "1234566",
                    PRODUCTION_CONFIG.neg_risk_exchange.lower(): str(2**256 - 1), A: "9999999"}),
                "/data/wallet-open-orders": dict(data=[], next_cursor=""),
                "/auth/ban-status/closed-only": dict(closed_only=False),
            }[request.url.path])

        active_keys = ["fixture"]
        body = dict(lifetime=self.lifetime, operation=str(uuid4()), key=key)
        with sdk_wire(read):
            response = self.private_read(body)
        self.assertEqual(calls, [("GET", path) for path in (
            "/public-profile", "/auth/derive-api-key", "/auth/api-keys", "/balance-allowance")])
        self.assertEqual(response.status_code, 200)
        self.assertNotIn(key, response.text)
        self.assertEqual(response.json()["cash"], "1.234567")
        account = response.json()["account"]
        self.assertEqual(account["wallet"], wallet.lower())
        with sdk_wire(read):
            funds = self.client.post("/api/account-section", json=dict(self.subject(account), section="funds"))
        self.assertEqual(funds.status_code, 200)
        self.assertEqual(calls[4:], [("GET", path) for path in (
            "/balance-allowance", "/data/wallet-open-orders", "/auth/ban-status/closed-only")])
        self.assertEqual(funds.json()["allowances"], dict(reported=3, covering_cash=2))
        self.assertFalse(funds.json()["closed_only"])
        self.assertEqual(funds.json()["source"]["cash"], "1.234567")
        self.assertIsNone(funds.json()["available"])
        with sdk_wire(read):
            positions = self.client.post("/api/account-section", json=dict(self.subject(account), section="positions"))
        self.assertEqual(positions.status_code, 200)
        self.assertEqual(calls[7:], [("GET","/v2/positions")]*3 + [("GET","/v2/value"),("GET","/auth/api-keys")])
        report = positions.json()
        self.assertTrue(report["closed_covered"] and report["redeemable_covered"])
        self.assertEqual(report["coverage"], "complete")
        self.assertEqual(report["portfolio_usdc"], "2.4")
        self.assertEqual(report["holdings"], [dict(asset="17", shares="2")])
        self.assertEqual([(p["state"],p["asset"]) for p in report["positions"]],
                         [("OPEN","17"),("REDEEMABLE","19")])
        active_keys.clear()
        with sdk_wire(read):
            revoked = self.client.post("/api/account-section", json=dict(self.subject(account), section="positions"))
        self.assertEqual(revoked.status_code, 409)
        self.assertNotIn("positions",revoked.json())
        self.assertNotIn(account["session"], self.peer._grants)
        self.assertEqual(self.change(account, "remove").status_code, 200)
        self.assertFalse(self.directory()["accounts"])
        self.assertFalse(self.peer._grants)
