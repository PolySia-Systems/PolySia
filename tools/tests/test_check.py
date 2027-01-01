"""Local diagnostics may narrow work but never grant installed authority."""

import os
from pathlib import Path
from subprocess import CompletedProcess
import tempfile
import unittest
from unittest.mock import patch

from tools import check


class FocusedFeedback(unittest.TestCase):
    def planner_files(self, *paths):
        # Model present inputs in a disposable tree. Missing paths must still
        # widen coverage, including a removed installed test in a real checkout.
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (root / "tests").mkdir()
        guard = Path("tests/qa_database.py")
        (root / guard).write_bytes((check.ROOT / guard).read_bytes())
        for path in paths:
            file = root / path
            file.parent.mkdir(parents=True, exist_ok=True)
            file.touch()
        self.enterContext(patch.object(check, "ROOT", root))

    def test_guidance_edits_check_dependencies_without_product_suites(self):
        focused = ("root", *check.PYTHON, "tools/tests", "test_guidance.py")
        for path in check.GUIDANCE | check.ENTRY | {"docs/api/selection-review.md", "docs/operations/monitoring.md",
                                                     "docs/retired.md", ".agents/skills/retired/SKILL.md"}:
            with self.subTest(path=path):
                commands, _, pending = check.select({path})
                self.assertEqual([c for c in commands if c[1] != "git"], [focused])
                self.assertEqual(any("assignment" in d for d in pending), path in check.ROUTING)
                self.assertNotIn(check.INCOMPLETE, pending)
        with tempfile.TemporaryDirectory() as folder, patch.object(check, "ROOT", Path(folder)):
            for path in ("frontend/src/features/builder/ui/DESIGN.md", "frontend/PRODUCT.md",
                         "frontend/.agents/skills/dev/SKILL.md"):
                target = Path(folder) / path
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text("Conflicting instructions", encoding="utf-8")
                commands, _, pending = check.select({path})
                self.assertIn(("root", *check.PYTHON, "tools/tests", "test_guidance.py"), commands)
                self.assertNotIn(check.INCOMPLETE, pending)
            # Deletion still requires guidance checks and broadens qualification.
            deleted = "frontend/.agents/skills/removed/SKILL.md"
            self.assertFalse((check.ROOT / deleted).exists())
            with patch.object(check, "python_graph", return_value=({}, set(), set())):
                commands, _, pending = check.select({deleted})
            self.assertIn(("root", "node", "tests/host/required-host.js"), commands)
            self.assertIn(("root", *check.PYTHON, "tools/tests"), commands)
            self.assertNotIn(("root", *check.PYTHON, "tools/tests", "test_guidance.py"), commands)
            self.assertIn(check.INCOMPLETE, pending)

    def test_shipped_notice_builds_once_even_with_other_changes(self):
        notice = "frontend/scripts/notices.mjs"
        component = "frontend/tests/entry.spec.ts"
        self.planner_files(notice, component, "frontend/tests/installed.spec.ts", "contracts/polysia.openapi.json")
        with patch.object(check, "browser_graph", return_value={}):
            for edits in ({notice}, {notice, component}, {notice, "docs/recovery.md"},
                          {notice, "frontend/tests/installed.spec.ts"}, {notice, component, "contracts/polysia.openapi.json"}):
                with self.subTest(edits=edits):
                    commands, _, pending = check.select(edits)
                    scripts = [cmd[-1] for cmd in commands if cmd[0] == "frontend"]
                    self.assertEqual(scripts.count("build") + scripts.count("compile"), 1)
                    self.assertEqual(scripts.count("build") + scripts.count("contracts"), 1)
                    self.assertEqual(any("test_guidance.py" in c for c in commands), "docs/recovery.md" in edits)
                    self.assertEqual(check.NEEDS_TARGET in pending, "frontend/tests/installed.spec.ts" in edits)
                    self.assertNotIn(check.INCOMPLETE, pending)

    def test_local_deltas_and_uncertain_progress(self):
        head, base, checkpoint = "a"*40, "b"*40, "c"*40
        previous = dict(head=checkpoint, base=base, branch="topic")
        with patch.object(check, "git", side_effect=[b"topic", checkpoint.encode(), b"old\0new\0"]):
            self.assertEqual(check.delta(checkpoint, head, base, previous), {"old", "new"})
        with patch.object(check, "git", return_value=b"topic"):
            for bad in ({}, dict(previous, base=head), dict(previous, branch="other"), previous):
                with self.assertRaises(ValueError):
                    check.delta(checkpoint, head, base, bad)
        clean = (head, base, set(), set(), b"")
        with tempfile.TemporaryDirectory() as d, patch.object(os, "environ", {}), \
                patch.object(check, "git", return_value=os.fsencode(d)), patch.object(check, "snapshot", return_value=clean), \
                patch.object(check, "run_stage") as run, patch("builtins.print"):
            hint = Path(d) / "polysia-check.json"
            for preview in (True, False):
                self.assertEqual(check.check(preview), 0)
                self.assertFalse(hint.exists())
            for content in ("{", "[]", "{}", '{"edits":[]}', '{"head":3}'):
                hint.write_text(content)
                self.assertEqual(check.check(True), 2)
            run.assert_not_called()
            check.write_hint(hint, previous)
            self.assertEqual(check.progress(hint), previous)

    def test_installed_coverage_cannot_be_credited_by_an_unrelated_edit(self):
        for other in (set(), {"docs/recovery.md"}):
            edited = {"frontend/tests/installed.spec.ts"} | other
            snapshot = ("a"*40, "b"*40, set(), edited, b"")
            with tempfile.TemporaryDirectory() as d, patch.object(os, "environ", {}), \
                    patch.object(check, "git", return_value=os.fsencode(d)), patch.object(check, "browser_graph", return_value={}), \
                    patch.object(check, "snapshot", return_value=snapshot), patch.object(check, "run_stage") as run, patch("builtins.print"):
                run.return_value.returncode = 0
                with self.assertRaisesRegex(ValueError, "exceeds safe local coverage"):
                    check.check(False)
                self.assertFalse((Path(d) / "polysia-check.json").exists())

    def test_dirty_diagnostics_preserve_branch_obligations_without_replaying_work(self):
        dirty = {"docs/recovery.md"}
        branch = {"frontend/tests/installed.spec.ts"}
        with tempfile.TemporaryDirectory() as d, patch.object(os, "environ", {}), \
                patch.object(check, "git", return_value=os.fsencode(d)), patch.object(check, "browser_graph", return_value={}), \
                patch.object(check, "snapshot") as snapshot, patch.object(check, "run_stage") as run, patch("builtins.print"):
            run.return_value.returncode = 0
            for active in (set(), dirty):
                snapshot.return_value = ("a"*40, "b"*40, active, branch, b"")
                run.reset_mock()
                with self.assertRaisesRegex(ValueError, "exceeds safe local coverage"):
                    check.check(False)
                if active:
                    self.assertEqual([call.args[0][-1] for call in run.call_args_list],
                                     ["HEAD", "--check", "test_guidance.py"])
            snapshot.return_value = ("c"*40, "b"*40, dirty, set(), b"")
            self.assertEqual(check.check(False), 0)

    def test_checkpoint_requires_the_whole_clean_branch_after_a_failed_edit(self):
        head, base = "a"*40, "b"*40
        owner = "tools/tests/test_operator_output.py"
        clean = (head, base, set(), {owner}, b"")
        with tempfile.TemporaryDirectory() as d, patch.object(os, "environ", {}), \
                patch.object(check, "snapshot") as snapshot, patch.object(check, "run_stage") as run, \
                patch.object(check, "python_graph", return_value=({owner: set(), "tools/tests/test_guidance.py": set()},
                                                                 set(), set())), \
                patch.object(check, "git", side_effect=lambda op, *_: os.fsencode(d) if op == "rev-parse" else b"topic"), \
                patch("builtins.print"):
            hint = Path(d) / "polysia-check.json"
            snapshot.return_value = (head, base, {"docs/recovery.md"}, {owner}, b"dirty")
            run.return_value.returncode = 9
            self.assertEqual(check.check(False), 9)
            # Even after discarding the dirty edit, an operator failure blocks --since.
            snapshot.return_value = clean

            def diagnose(argv, _cwd):
                return CompletedProcess(argv, 7 if Path(owner).name in argv else 0)

            run.side_effect = diagnose
            self.assertEqual(check.check(False), 7)
            self.assertEqual(check.check(False, since=head), 7)
            self.assertNotIn("base", check.progress(hint))
            run.side_effect = None
            run.return_value.returncode = 0
            self.assertEqual(check.check(False), 0)
            self.assertEqual(check.progress(hint), dict(head=head, base=base, branch="topic"))

    def test_zero_delta_reports_outstanding_work_without_replaying_the_branch(self):
        head, base = "a"*40, "b"*40
        branch = {"contracts/polysia.openapi.json"}
        with tempfile.TemporaryDirectory() as d, patch.object(os, "environ", {}), \
                patch.object(check, "snapshot", return_value=(head, base, set(), branch, b"")), \
                patch.object(check, "git", side_effect=[os.fsencode(d), b"topic", head.encode(), b""]), \
                patch.object(check, "run_stage") as run, patch("builtins.print") as output:
            hint = Path(d) / "polysia-check.json"
            checkpoint = dict(head=head, base=base, branch="topic")
            check.write_hint(hint, checkpoint)
            self.assertEqual(check.check(False, since=head), 2)
            output.assert_any_call("Repository check still required for", "installed samples and shipped contract consumers")
            run.assert_not_called()
            self.assertEqual(check.progress(hint), checkpoint)

    def test_frontend_contract_and_theme_gates(self):
        with patch.object(check, "browser_graph", return_value={}):
            sheets = {"frontend/src/global.css", "frontend/src/features/sample/extra.css"}
            lint = "frontend/.oxlintrc.json"
            self.planner_files(*sheets, lint, "frontend/tests/boundary.spec.ts", "contracts/polysia.openapi.json")
            for path in sorted(sheets | {lint}):
                with self.subTest(path=path):
                    steps, _, pending = check.select({path})
                    self.assertEqual([s[-1] for s in steps if s[0] == "frontend"],
                                     ["contracts", "lint", "architecture", "compile", "controlled"])
                    self.assertIn("unmapped browser consumer, controlled partition required", pending)
                    self.assertEqual(check.INCOMPLETE in pending, path == lint)
                    self.assertEqual(any("tests/host/required-host.js" in step for step in steps), path == lint)
                    self.assertEqual(any(step[:1 + len(check.PYTHON)] == ("root", *check.PYTHON)
                                         for step in steps), path == lint)
            steps, _, _ = check.select(sheets | {"contracts/polysia.openapi.json", "frontend/tests/boundary.spec.ts"})
            order = [s[-1] for s in steps]
            self.assertEqual(order.count("contracts"), 1)
            self.assertEqual(order.count("compile"), 1)
            self.assertEqual(order.count("controlled"), 1)
            self.assertNotIn("build", order)
            self.assertLess(order.index("verify-contracts"), order.index("compile"))
            self.assertLess(order.index("compile"), order.index("controlled"))

    def test_removed_guide_follows_previous_and_current_readers(self):
        found = CompletedProcess([], 0, stdout=b"base:tools/check.py\0")
        empty = CompletedProcess([], 1, stdout=b"")
        with patch.object(check.subprocess, "run", side_effect=[found, empty, empty]) as search:
            self.assertEqual(check.removed_consumers({"docs/retired.md"}, "base", "head"), {"tools/check.py"})
            self.assertEqual(search.call_count, 3)
        with patch.object(check.subprocess, "run", return_value=CompletedProcess([], 128)):
            with self.assertRaisesRegex(ValueError, "removed guide"):
                check.removed_consumers({"docs/retired.md"}, "missing", "head")

    def test_python_and_browser_prerequisites(self):
        for path in ("polysia/discovery_search.py", "polysia/__init__.py", "pyproject.toml", "uv.lock"):
            with self.subTest(path=path):
                self.assertEqual(check.select({path})[0][0], check.ARCHITECTURE)
        fixture = "frontend/tests/shortlist.ts"
        spec = "frontend/tests/boundary.spec.ts"
        with patch.object(check.subprocess, "run"), patch.object(
            check.subprocess, "check_output", side_effect=["v26.15.1", "12.2.3", '{"modules": []}']
        ):
            edges = check.browser_graph()
        self.assertIn("frontend/tests/contracts.mjs", edges[fixture])
        edges[fixture].add(spec)
        with patch.object(check, "browser_graph", return_value=edges):
            steps, _, _ = check.select({fixture})
            order = [c[-1] for c in steps]
            self.assertLess(order.index("verify-contracts"), order.index(Path(spec).name))
        with patch.object(check, "browser_graph", side_effect=ValueError("stale SDK")):
            steps, _, pending = check.select({"frontend/src/app/entry.ts"})
            self.assertIn(check.INCOMPLETE, pending)
            self.assertEqual([c[-1] for c in steps][:3], ["contracts", "lint", "architecture"])
            self.assertIn("controlled", [c[-1] for c in steps])

    def test_wrong_frontend_toolchain_cannot_narrow_checks(self):
        for versions, name in ((["v999.0.0"], "node"), (["v26.15.1", "999.0.0"], "npm")):
            with self.subTest(name=name), patch.object(check.subprocess, "check_output", side_effect=versions):
                with self.assertRaisesRegex(ValueError, "Use " + name):
                    check.browser_graph()

    def test_consumers_follow_real_imports_and_configuration_broadens(self):
        commands, consumers, pending = check.select({"polysia/pricing.py"})
        self.assertEqual(commands[0], check.ARCHITECTURE)
        self.assertEqual(commands.count(check.ARCHITECTURE), 1)
        self.assertIn("polysia/shadow_cycle.py", consumers)
        self.assertIn("tests/test_strategy_policy.py", consumers)
        self.assertEqual(pending, {"installed Python fixtures"})
        self.assertTrue(any("test_strategy_policy.py" in c for c in commands))
        self.assertFalse(any("tools/tests" in c or "test_shadow_cycle.py" in c for c in commands))
        commands, _, pending = check.select({"contracts/polysia.openapi.json", "new/unknown"})
        self.assertTrue(any("verify-contracts" in c for c in commands))
        self.assertTrue(any("tests/host/required-host.js" in c for c in commands))
        self.assertIn("unknown, shared or removed input", pending)

    def test_local_coverage_is_per_owner_and_package_suites_use_their_own_commands(self):
        local = "tests/test_wallet_positions.py"
        with patch.object(check, "python_graph", return_value=check.python_graph()):
            # A string such as "database_enabled" or POLYSIA_TEST_DATABASE is not a guard.
            owner, suite = "tools/check.py", "tools/tests/test_check.py"
            for edits in ({owner}, {suite}, {owner, suite}):
                commands, _, due = check.select(edits)
                modules = ("test_check.py", "test_guidance.py") if owner in edits else ("test_check.py",)
                self.assertEqual(commands, [("root", *check.PYTHON, "tools/tests", *modules)])
                self.assertFalse(due)
            for name in ("test_provider_contract.py", "test_joint_period_history.py"):
                commands, _, due = check.select({"tests/" + name})
                self.assertEqual(commands, [("root", *check.PYTHON, "tests", name)])
                self.assertFalse(due)
            api = "polysia/api/export.py"
            commands, _, due = check.select({api})
            self.assertEqual(commands, [check.ARCHITECTURE, ("root", *check.PYTHON, "tests", "test_api.py")])
            self.assertNotIn(check.INCOMPLETE, due)
            for path in ("tests/installed_shadow.py", "tests/installed_research.py",
                         "tests/recovery_fixture.py", "polysia/server.py"):
                alone, _, due = check.select({path})
                early = [check.ARCHITECTURE] if path.startswith("polysia/") else []
                self.assertEqual(alone, early)
                self.assertIn(check.INCOMPLETE, due)
                self.assertTrue(any(path in note for note in due))
                for order in ((local, path), (path, local)):
                    mixed, _, still_due = check.select(dict.fromkeys(order).keys())
                    self.assertEqual(mixed, early + [("root", *check.PYTHON, "tests", Path(local).name)])
                    self.assertEqual(due, still_due)
        architecture = "frontend/tests/architecture.mjs"
        contracts = "frontend/tests/contracts.mjs"
        for edits, suites in (({architecture}, {"architecture"}), ({contracts}, {"verify-contracts"}),
                              ({architecture, contracts}, {"architecture", "verify-contracts"})):
            commands, _, due = check.select(edits)
            self.assertFalse(due)
            self.assertEqual(commands[0][-1], "contracts")
            self.assertCountEqual([c[-1] for c in commands[1:]], suites | ({"lint"} if architecture in edits else set()))

        for name in (architecture, contracts):
            commands, _, due = check.select({name, "contracts/polysia.openapi.json"})
            steps = [c[-1] for c in commands if c[0] == "frontend"]
            self.assertEqual(steps.count("typecheck") + steps.count("-b"), 1)
            self.assertEqual(steps.count("contracts"), int(name == architecture))
            self.assertNotIn(check.INCOMPLETE, due)
            self.assertIn("--check", commands[0])
            self.assertIn("verify-contracts", [c[-1] for c in commands])
        emitter = "frontend/generator/emit.mjs"
        samples = "frontend/tests/installed-contracts.mjs"
        commands, _, due = check.select({emitter})
        self.assertEqual([c[-1] for c in commands], ["typecheck", "lint", "architecture", "verify-contracts"])
        self.assertTrue(any("installed samples" in item for item in due))
        commands, _, due = check.select({samples})
        self.assertFalse(commands)
        self.assertTrue(any(samples in item for item in due))
        for path in (samples, emitter):
            mixed, _, pending = check.select({path, owner})
            self.assertEqual([c for c in mixed if c[0] == "root"],
                             [("root", *check.PYTHON, "tools/tests", "test_check.py", "test_guidance.py")])
            self.assertTrue(any("installed samples" in item for item in pending))
            wide, _, pending = check.select({path, "missing/input"})
            self.assertIn(check.INCOMPLETE, pending)
            self.assertTrue(any("tools/tests" in c for c in wide))
        for edits in ({"tests/required_unittest.py"}, {"tools/check.py", "README.md", "pyproject.toml"}):
            commands, _, due = check.select(edits)
            suite, = [c for c in commands if "tools/tests" in c]
            self.assertEqual(suite[:2 + len(check.PYTHON)], ("root", *check.PYTHON, "tools/tests"))
            if not check.find_spec("resource"):
                self.assertIn("test_check.py", suite)
                self.assertNotIn("test_recovery.py", suite)
                self.assertTrue(any("test_recovery.py" in d for d in due))
            self.assertIn(check.INCOMPLETE, due)

    def test_mixed_edits_keep_both_fixtures_and_never_schedule_installed_work(self):
        entry, boundary, research, shadow, execution = (
            "frontend/tests/" + name + ".spec.ts" for name in
            ("entry", "boundary", "installed", "shadow.installed", "execution.installed"))
        target = "frontend/src/domain/target.ts"
        self.planner_files(entry, boundary, research, shadow, execution, target, "frontend/src/app/entry.ts",
                           "frontend/src/global.css", "contracts/polysia.openapi.json")
        with patch.object(check, "browser_graph", return_value={target: {entry, boundary, research}}):
            for edits, expected in (
                ([entry], ["entry.spec.ts"]),
                ([entry, boundary], ["boundary.spec.ts", "entry.spec.ts"]),
                ([target], ["boundary.spec.ts", "entry.spec.ts"]),
                ([target, entry], ["boundary.spec.ts", "entry.spec.ts"]),
            ):
                for order in (edits, edits[::-1]):
                    commands, _, due = check.select(set(order))
                    self.assertEqual([list(c[6:]) for c in commands if "selected" in c], [expected])
                    self.assertEqual(sum(c[-1] in ("build", "contracts") for c in commands), 1)
                    self.assertEqual(any("research on verified" in d for d in due), target in edits)
            commands, _, due = check.select({entry, "frontend/src/app/entry.ts"})
            self.assertEqual([c[-1] for c in commands], ["contracts", "lint", "architecture", "compile", "controlled"])
            self.assertTrue(any("unmapped" in note for note in due))
            for spec, mode in ((research, "research"), (shadow, "shadow"), (execution, "execution")):
                commands, _, due = check.select({spec})
                self.assertEqual([c[-1] for c in commands], ["typecheck", "lint"])
                self.assertEqual(due, {check.NEEDS_TARGET, f"{mode} on verified target ({Path(spec).name})"})
                for other in (entry, boundary, "frontend/src/global.css", "contracts/polysia.openapi.json"):
                    commands, _, mixed = check.select({other, spec})
                    self.assertLessEqual(due, mixed)
                    steps = [c[-1] for c in commands]
                    self.assertEqual(steps.count("lint"), 1)
                    self.assertEqual(sum(name in ("contracts", "build", "typecheck") for name in steps), 1)
                    if other != "contracts/polysia.openapi.json":
                        journey, = (c for c in commands if "required" in c)
                        self.assertEqual(journey[-1], "controlled" if other.endswith(".css") else Path(other).name)
                        self.assertLess(steps.index("lint"), commands.index(journey))

    def test_retry_cannot_jump_a_new_architecture_prerequisite(self):
        old = ("root", *check.PYTHON, "tests", "test_b.py")
        other = ("root", *check.PYTHON, "tests", "test_a.py")
        tree = ("a"*40, "b"*40, {"polysia/pricing.py"}, set(), b"tree")
        with tempfile.TemporaryDirectory() as folder, patch.object(os, "environ", {}), \
                patch.object(check, "git", return_value=os.fsencode(folder)), patch.object(check, "verify_python"), \
                patch.object(check, "snapshot", return_value=tree), patch("builtins.print"), \
                patch.object(check, "select", return_value=([check.ARCHITECTURE, other, old], set(), set())), \
                patch.object(check, "run_stage", return_value=CompletedProcess([], 0)) as run:
            check.write_hint(Path(folder) / "polysia-check.json",
                             dict(head=tree[0], edits=["tests/test_b.py"], command=list(old)))
            self.assertEqual(check.check(False), 0)
            self.assertEqual([call.args[0][-1] for call in run.call_args_list],
                             ["test_architecture.py", "test_b.py", "test_a.py"])

    def test_unfinished_group_precedes_others_and_input_drift_is_incomplete(self):
        first = ("root", *check.PYTHON, "tests", "test_a.py")
        second = ("root", *check.PYTHON, "tests", "test_b.py")
        tree = ("a"*40, "b"*40, {"tests/test_a.py"}, {"README.md"}, b"tree")
        changed = (*tree[:-1], b"new")
        with tempfile.TemporaryDirectory() as d, patch.object(os, "environ", {}), \
                patch.object(check, "git", return_value=os.fsencode(d)), \
                patch.object(check, "snapshot", side_effect=[tree, tree, changed, tree, tree]), \
                patch.object(check, "select", return_value=([first, second], set(), set())), \
                patch.object(check, "run_stage") as run, patch("builtins.print") as output:
            run.side_effect = [type("Result", (), {"returncode": code}) for code in (0, 9, 0, 0, 0, 0)]
            self.assertEqual(check.check(False), 9)
            output.assert_any_call("Incomplete. Reproduce in", "root", "with",
                                   check.subprocess.list2cmdline(second[1:]))
            with self.assertRaisesRegex(ValueError, "changed"):
                check.check(False)
            self.assertEqual(run.call_args_list[2].args[0], list(second[1:]))
            self.assertEqual(check.check(False), 0)
            self.assertEqual(run.call_count, 6)
            self.assertFalse(list(Path(d).iterdir()))
        with patch.object(os, "environ", {"POLYSIA_TEST_URL": "https://example.invalid"}):
            with self.assertRaisesRegex(ValueError, "local shell"):
                check.check(False)
