"""Merge qualification must be grounded in the exact complete PR run."""

from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch
from zipfile import ZipFile

from tests.ci import evidence, reuse


class Integration(TestCase):
    def setUp(self):
        self.repo = "owner/project"
        self.base, self.head, self.tested, self.sha, self.tree = (letter * 40 for letter in "abcde")
        repo = {"full_name": self.repo}
        self.pr = dict(number=4, merge_commit_sha=self.sha, merged_at="2026-01-03T00:00:00Z",
                       head=dict(sha=self.head, repo=repo), base=dict(sha=self.base, repo=repo, ref="main"))
        self.run = dict(id=102, run_attempt=2, event="pull_request", head_repository=repo, head_sha=self.head,
                        path=".github/workflows/ci.yml", status="completed", conclusion="success",
                        updated_at="2026-01-02T00:00:00Z")
        self.commit = dict(sha=self.tested, tree=dict(sha=self.tree), parents=[dict(sha=self.base), dict(sha=self.head)])
        self.jobs = [dict(name=name, conclusion="success") for name in (
            "Quick Install and early checks", "Full qualification", "Repository check",
            "Qualify backend", "Qualify browser", "Qualify decisions", "Qualify recovery")]
        self.archive = dict(id=21, name="candidate-102-2-" + "8" * 64, expired=False, size_in_bytes=180, digest="sha256:" + "f" * 64)
        self.report = dict(id=22, name="release-receipt-102-2", expired=False)
        self.candidate = evidence.candidate(dict(CANDIDATE_ID="21", CANDIDATE_DIGEST="f" * 64, SOURCE_TREE=self.tree,
                                                PR_NUMBER="4", PR_HEAD=self.head, PR_BASE=self.base))
        inputs = {path: sha256(Path(path).read_bytes()).hexdigest() for path in evidence.INPUTS}
        inputs["polysia/release.txt"] = sha256((self.tested + "\n").encode()).hexdigest()
        self.receipt = dict(revision=self.tested, candidate=self.candidate, run="102-2", inputs=inputs,
                            tests="sha256:" + "9" * 64, image="sha256:" + "8" * 64, assets="7" * 64,
                            cases={k: "verified 1 " + "6" * 64 for k in ("backend", "host", "detached")})
        self.receipt.update(account="5"*64, discovery="6"*64, recovery="7"*64)
        self.receipt["browsers"] = {mode: "4" * 64 for values in evidence.BROWSERS.values() for mode in values}
        self.api = {
            f"commits/{self.sha}/pulls": [self.pr],
            f"actions/workflows/ci.yml/runs?event=pull_request&head_sha={self.head}&per_page=1":
                {"workflow_runs": [self.run]},
            "actions/runs/102/attempts/2/jobs": {"jobs": self.jobs},
            "actions/runs/102/artifacts": {"artifacts": [self.archive, self.report]},
            "git/commits/" + self.tested: self.commit,
        }

    def check(self, corrupt=False):
        data = BytesIO()
        with ZipFile(data, "w") as archive:
            archive.writestr("release-receipt.json", json.dumps(self.receipt))
        raw = data.getvalue()
        self.report.update(size_in_bytes=len(raw), digest="sha256:" + sha256(raw).hexdigest())

        def download(path):
            self.assertEqual(path, "actions/artifacts/22/zip")
            return raw + b"!" if corrupt else raw

        def source(command, arg):
            self.assertEqual(command, "show")
            self.assertTrue(arg.startswith(self.sha + ":"))
            return Path(arg.split(":", 1)[1]).read_bytes()

        get = self.api.__getitem__
        with patch.object(reuse, "git", side_effect=source):
            pr = reuse.merged_request(self.repo, self.base, self.sha, get)
            return reuse.integration(self.repo, pr, self.tree, get, download)

    def test_exact_origin_reuses_only_the_unchanged_product(self):
        result = self.check()
        self.assertEqual((result["integration"], result["original_revision"]), (self.sha, self.tested))
        self.assertEqual((result["image"], result["candidate"]["id"]), (self.receipt["image"], 21))
        for obj, change in (
            (self.pr, {"merge_commit_sha": self.head}), (self.pr["base"], {"sha": self.head}),
            (self.pr["head"], {"repo": {"full_name": "other/project"}}),
            (self.run, {"conclusion": "cancelled"}), (self.run, {"run_attempt": 3}),
            (self.run, {"path": "other.yml"}), (self.run, {"event": "push"}),
            (self.run, {"updated_at": "2026-01-04T00:00:00Z"}),
            (self.commit["tree"], {"sha": self.head}), (self.commit, {"parents": []}),
            (self.candidate, {"pr": 42}), (self.archive, {"expired": True}),
            (self.archive, {"id": 99}), (self.archive, {"digest": "sha256:" + "3" * 64}),
            (self.report, {"expired": True}), (self.receipt, {"run": "102-1"}),
            (self.receipt, {"browsers": {}}), (self.receipt, {"account": ""}),
            (self.receipt, {"recovery": "not-verified"}),
            (self.receipt, {"image": "sha256:" + "1" * 64}),
            (self.receipt, {"cases": {}}), (self.receipt["inputs"], {"uv.lock": "changed"}),
            *((job, {"conclusion": "skipped"}) for job in self.jobs),
        ):
            with self.subTest(change=change, job=obj.get("name")), patch.dict(obj, change):
                with self.assertRaises((ValueError, KeyError)):
                    self.check()
        with self.assertRaisesRegex(ValueError, "digest"):
            self.check(corrupt=True)
        self.api["commits/" + self.sha + "/pulls"] = []
        with self.assertRaises(ValueError):
            self.check()

    def test_only_plain_notes_or_product_edits_are_eligible(self):
        note = b":100644 100644 a b M\0docs/notes/usage.md\0"
        product = b":100644 100644 a b M\0polysia/features.py\0"
        for raw, expected in (
            (note, "docs"), (product, "product"), (note + product, "full"), (b"", "full"),
            (note.replace(b"100644", b"120000"), "full"), (note.replace(b" M\0", b" D\0"), "full"),
            (note.replace(b"docs/notes/usage.md", b"frontend/LICENSE.shadcn.md"), "full"),
            (product.replace(b"polysia/features.py", b"tests/ci/reuse.py"), "full"),
        ):
            with self.subTest(raw=raw), patch.object(reuse, "git", return_value=raw):
                self.assertEqual(reuse.scope(self.base, self.sha), expected)
