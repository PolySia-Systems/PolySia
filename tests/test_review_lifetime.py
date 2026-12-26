"""Reused numbers after a restore must not transfer reviewed authority."""

from decimal import Decimal
import json
import unittest
from uuid import uuid4

from fastapi.testclient import TestClient

from polysia import discovery_workspace, foundation, joint_source, shadow_cycle, shadow_store, web
from tests.qa_database import database_enabled
from tests.research_fixture import save_draft, save_selection
from tests.test_joint_shadow import START, observation


def edit_form(draft):
    current = next(d for d in discovery_workspace.workspace()["drafts"] if d["id"] == draft["id"])
    return dict(draft, edit_base=current["edit_base"])


@unittest.skipUnless(database_enabled("POLYSIA_SHADOW_TEST_DB"), "isolated PostgreSQL required")
class ReviewLifetime(unittest.TestCase):
    def test_overwritten_draft_receipts(self):
        leader = "0x" + uuid4().hex + "00112233"
        save_selection(dict(name="Paired", address=leader))

        def session():
            return TestClient(web.application(), base_url="http://localhost", headers={"origin": "http://localhost"})

        def lookup():
            response = client.get("/api/draft-receipt", params={"draft": draft["id"], "revision": 2})
            self.assertEqual(response.status_code, 200, response.text)
            return response.json()["receipt"]

        saved = []
        for amount in ("25.00", "35.00"):
            draft = dict(id=str(uuid4()), revision=0, name="Same", address=leader, budget_usd="50.00",
                         entry_usd="2.00", policy="hold_to_resolution")
            save_draft(draft)
            edit = edit_form(dict(draft, budget_usd=amount, revision=1))
            with session() as client:
                self.assertIsNone(lookup())
                proposal = client.post("/api/preview", json=edit).json()
                command = dict(edit, review=proposal["review"])
                self.assertEqual(client.post("/api/draft", json=command).status_code, 200)
            save_draft(edit_form(dict(draft, revision=2)))
            saved.append((draft, proposal, command))

        with session() as client:
            for draft, proposal, command in saved:
                receipt = lookup()
                self.assertEqual(receipt["reference"], proposal["save_reference"])
                self.assertNotEqual(receipt["reference"], proposal["review"])
                self.assertTrue(receipt["same_lifetime"])
                self.assertEqual(receipt["terms_id"], proposal["terms_id"])
                self.assertEqual(client.post("/api/draft", json=command).status_code, 409)
                self.assertEqual(client.post("/api/draft", json=dict(command, name="Other")).status_code, 400)
                with foundation.connect() as db:
                    rows = db.execute("SELECT reference,terms_id,recorded_at FROM draft_receipts WHERE "
                                      "draft_id=%s ORDER BY revision", (draft["id"],)).fetchall()
                    self.assertEqual(len(rows), 3)
                    self.assertEqual((*rows[1][:2], rows[1][2].isoformat()),
                                     (receipt["reference"], receipt["terms_id"], receipt["recorded_at"]))
                    self.assertEqual(db.execute("SELECT revision,budget_usd FROM discovery_drafts "
                                                "WHERE id=%s", (draft["id"],)).fetchone(), (3, Decimal(50)))
                self.assertEqual(lookup(), receipt)
            with foundation.connect() as db:
                db.execute("UPDATE schema_metadata SET instance_id=gen_random_uuid()")
            self.assertEqual(lookup(), dict(receipt, same_lifetime=False))
            self.assertEqual(client.post("/api/draft", json=command).status_code, 400)

    def test_open_rename_cannot_rebase_itself_across_restore_or_intervening_edit(self):
        client = TestClient(web.application(), base_url="http://localhost", headers={"origin": "http://localhost"})
        self.addCleanup(client.close)
        leader = "0x" + uuid4().hex + "00112233"
        save_selection(dict(name="Original", address=leader))
        draft = dict(id=str(uuid4()), revision=0, name="Original", address=leader, budget_usd="50.00",
                     entry_usd="2.00", policy="hold_to_resolution")
        save_draft(draft)
        save_draft(edit_form(dict(draft, revision=1)))
        original = edit_form(dict(draft, revision=2, name="Renamed"))

        def submit(form):
            response = client.post("/api/preview", json=form)
            self.assertEqual(response.status_code, 200, response.text)
            return dict(form, review=response.json()["review"])

        def evidence():
            with foundation.connect() as db:
                return (db.execute("SELECT * FROM discovery_drafts WHERE id=%s", (draft["id"],)).fetchone(),
                        db.execute("SELECT * FROM draft_receipts WHERE draft_id=%s ORDER BY revision",
                                   (draft["id"],)).fetchall())

        prior = submit(original)
        with foundation.connect() as db:
            db.execute("UPDATE schema_metadata SET instance_id=gen_random_uuid()")
        for amount in ("50.00", "80.00"):
            before = evidence()
            self.assertEqual(client.post("/api/preview", json=original).status_code, 409)
            self.assertEqual(client.post("/api/draft", json=prior).status_code, 400)
            fresh = submit(edit_form(original))
            self.assertEqual(client.post("/api/draft", json=dict(fresh, edit_base=original["edit_base"])).status_code, 409)
            self.assertEqual(before, evidence())
            if amount == "50.00":
                with foundation.connect() as db:
                    db.execute("DELETE FROM draft_receipts WHERE draft_id=%s AND revision=2", (draft["id"],))
                    db.execute("UPDATE discovery_drafts SET revision=1 WHERE id=%s", (draft["id"],))
                save_draft(edit_form(dict(draft, revision=1, budget_usd="80.00")))
                changed = evidence()
                self.assertEqual(client.post("/api/draft", json=fresh).status_code, 409)
                self.assertEqual(changed, evidence())
        terms = edit_form(dict(original, budget_usd="80.00"))
        response = client.post("/api/draft", json=submit(terms))
        self.assertEqual(response.status_code, 200)
        saved = response.json()
        self.assertEqual((saved["revision"], saved["name"], saved["budget_usd"]), (3, "Renamed", "80.00"))
        self.assertEqual(evidence()[1][:2], before[1])
        self.assertEqual(len(evidence()[1]), 3)
        self.assertEqual(saved, next(d for d in discovery_workspace.workspace()["drafts"] if d["id"] == draft["id"]))

    def test_reused_revision_and_existing_results(self):
        client = TestClient(web.application(), base_url="http://localhost", headers={"origin": "http://localhost"})
        self.addCleanup(client.close)
        leader = "0x" + uuid4().hex + "00112233"
        save_selection(dict(name="Paired", address=leader))
        with foundation.connect() as db:
            source = shadow_store.create(db, leader=leader, budget=Decimal("20"), entry=Decimal("2"),
                                         source="replay", policy="hold_to_resolution", start_ms=START)
        event = observation(leader=leader, book=None)
        shadow_cycle.observe(source, event)
        window = joint_source.preview(source)["windows"][0]["digest"]

        def preview(path, body):
            response = client.post("/api/" + path, json=body)
            self.assertEqual(response.status_code, 200, response.text)
            return response.json()

        drafts = []
        for n in range(2):
            draft = dict(id=str(uuid4()), revision=0, name="Paired", address=leader, budget_usd="10.00",
                         entry_usd="2.00", policy="exit_on_later_sale")
            save_draft(draft)
            save_draft(edit_form(dict(draft, revision=1)))
            drafts.append(dict(draft, revision=2))

        def prepare():
            commands = []
            for draft in drafts:
                review = preview("preview", edit_form(draft))
                commands.append(("activate", dict(draft=draft["id"], revision=2, review=review["activation_review"])))
            for path, extra in [
                ("joint-forward-start", dict(asset_cap_usd="5.00")),
                ("joint-start", dict(start_ms=START, tape=json.dumps([event]))),
                ("joint-start", dict(source=str(source), window=window)),
            ]:
                request = dict(shared_account_id=ids[len(commands)-2], cash="6.00",
                               drafts=[[d["id"], 2] for d in drafts], **extra)
                proof = preview("joint-review", request)["review"]
                commands.append((path, dict(request, review=proof)))
            return commands

        ids = [str(uuid4()) for _ in range(3)]
        old = prepare()
        edit = edit_form(dict(drafts[0], name="New"))
        old_edit = dict(edit, review=preview("preview", edit)["review"])

        def snapshot():
            with foundation.connect() as db:
                return (
                    db.execute("SELECT id,revision,name,entry_usd FROM discovery_drafts WHERE address=%s ORDER BY id",
                               (leader,)).fetchall(),
                    db.execute("SELECT id,config,state FROM shadow_runs WHERE config->>'leader'=%s ORDER BY id",
                               (leader,)).fetchall(),
                    db.execute("SELECT * FROM shadow_shared_accounts WHERE id=ANY(%s::uuid[]) ORDER BY id",
                               (ids,)).fetchall(),
                )

        def rotate():
            with foundation.connect() as db:
                db.execute("UPDATE public.schema_metadata SET instance_id=gen_random_uuid()")

        def reject(commands, expected=409):
            before = snapshot()
            for path, command in commands:
                response = client.post("/api/" + path, json=command)
                self.assertEqual(response.status_code, expected, (path, response.text[:200]))
            self.assertEqual(before, snapshot())

        reject([(path, {k: v for k, v in body.items() if k != "review"}) for path, body in old], 400)
        rotate()
        reject(old)
        reject([("draft", old_edit)], 400)
        for draft in reversed(drafts):
            pending = prepare()
            with foundation.connect() as db:
                db.execute("DELETE FROM draft_receipts WHERE draft_id=%s AND revision=2", (draft["id"],))
                db.execute("UPDATE discovery_drafts SET revision=1 WHERE id=%s", (draft["id"],))
            draft["entry_usd"] = "3.00"
            save_draft(edit_form(dict(draft, revision=1)))
            reject([pending[drafts.index(draft)], *pending[2:]])
        current = prepare()
        save_draft(dict(drafts[0], revision=0, id=str(uuid4())))
        for path, body in current:
            preview(path, body)
        committed = snapshot()
        self.assertEqual([len(rows) for rows in committed], [3, 3, 3])
        for path, body in current:
            preview(path, body)
        self.assertEqual(snapshot(), committed)
        reject([(path, dict(body, cash="7.00")) for path, body in current[2:]])
        rotate()
        reject(current)
        for path, body in prepare():
            preview(path, body)
        self.assertEqual(snapshot(), committed)
