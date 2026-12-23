"""Local diagnostics may narrow work but never grant installed authority."""

import json
import os
import posixpath
from pathlib import Path
import re
from subprocess import CompletedProcess
import tempfile
import tomllib
import unittest
from unittest.mock import patch

from tools import check


class FocusedFeedback(unittest.TestCase):
    def test_ui_guidance_resolves_from_the_checkout_and_nested_tasks(self):
        entries = {"PRODUCT.md", "DESIGN.md"}
        policy = "docs/capabilities.md"
        workflow = ".github/workflows/ci.yml"
        example = "frontend/src/features/builder/ui/copy-size.tsx"
        tracked = check.names("ls-files", "-z")
        files = tracked | check.names("ls-files", "-o", "--exclude-standard", "-z")
        self.assertLessEqual(entries | {policy}, tracked)
        required = {
            "AGENTS.md": entries | {policy + "#ui-skill-policy"},
            "PRODUCT.md": {"docs/architecture.md#decision-rights", "docs/project-state.md",
                           "docs/product-interaction-requirements.md#visual-language",
                           "docs/product-interaction-requirements.md#required-check"},
            "DESIGN.md": {policy + "#ui-skill-policy", example, "frontend/src/components/theme.css",
                          "docs/architecture.md#composable-ui-architecture",
                          "docs/product-interaction-requirements.md#shadow-decision",
                          "frontend/tests/shadow.installed.spec.ts"},
            policy: {"../PRODUCT.md", "../DESIGN.md", "../" + example,
                     "architecture.md#composable-ui-architecture",
                     "product-interaction-requirements.md#required-check",
                     "acceptance.md#interface-qualification"},
        }

        def verify(paths, replacements):
            def read(path):
                self.assertIn(path, paths, "Missing design target " + path)
                if path in replacements:
                    return replacements[path]
                return (check.ROOT / path).read_text(encoding="utf-8")

            for path in paths:
                if path.rsplit("/", 1)[-1].lower() in ("design.md", "product.md"):
                    self.assertIn(path, entries, "Shadowing design entry " + path)
            for path, links in required.items():
                actual = set(re.findall(r"\]\(([^)]+)\)", read(path)))
                self.assertLessEqual(links, actual, path)
                for link in links:
                    target, _, anchor = link.partition("#")
                    destination = posixpath.normpath(posixpath.join(posixpath.dirname(path), target))
                    body = read(destination)
                    self.assertTrue(body.strip(), destination)
                    if anchor:
                        headings = re.findall(r"(?m)^#+ (.+)$", body)
                        self.assertIn(anchor, [re.sub(r"[^\w -]", "", h.lower()).replace(" ", "-")
                                               for h in headings], link)
            for command in ("npm run lint", "npm run architecture", "python3 -m tests.required_unittest tools/tests"):
                self.assertIn(command, [line.strip() for line in read(workflow).splitlines()], workflow)
            self.assertIn("required-host.js tests/architecture.mjs",
                          json.loads(read("frontend/package.json"))["scripts"]["architecture"])

        verify(files, {})
        for missing in entries | {policy, example}:
            with self.subTest(missing=missing), self.assertRaisesRegex(AssertionError, "Missing design target"):
                verify(files - {missing}, {})
        for path, body in {
            "AGENTS.md": (check.ROOT / "AGENTS.md").read_text(encoding="utf-8").replace(
                policy + "#ui-skill-policy", "docs/capabilities.md#available-capabilities"),
            "DESIGN.md": "", "PRODUCT.md": "", policy: "",
            "frontend/src/features/builder/DESIGN.md": "Use a different theme",
            "docs/architecture.md": "# No destinations",
            "docs/product-interaction-requirements.md": "# No checks",
            workflow: (check.ROOT / workflow).read_text(encoding="utf-8").replace("npm run architecture", ""),
        }.items():
            with self.subTest(path=path), self.assertRaises(AssertionError):
                verify(files | {path}, {path: body})

    def test_assignment_routes_match_briefs_and_settings(self):
        guide = "POLYSIA_EXECUTION_SETUP.md"
        text = (check.ROOT / guide).read_text(encoding="utf-8")
        config = tomllib.loads((check.ROOT / ".codex/config.toml").read_text(encoding="utf-8"))
        self.assertTrue(config["agents"]["enabled"])
        paths = (check.ROOT / ".codex/agents").glob("polysia-*.toml")
        roles = {p.stem.replace("-", "_"): p for p in paths}
        self.assertEqual(set(roles), {"polysia_executor", "polysia_routine_executor", "polysia_reviewer"})

        def settings(data):
            return data["model"], data["model_reasoning_effort"]

        for name, path in roles.items():
            with self.subTest(role=name):
                role = tomllib.loads(path.read_text(encoding="utf-8"))
                self.assertEqual(role["name"], name)
                target = "Review" if name.endswith("_reviewer") else "Execute"
                self.assertEqual(text.splitlines().count("### " + target), 1, guide + " needs " + target)
                self.assertEqual(re.findall(r"POLYSIA_EXECUTION_SETUP\.md#[\w-]+", role["developer_instructions"]),
                                 [guide + "#" + target.lower()], name)
                link = path.relative_to(check.ROOT).as_posix()
                responsibility = {
                    "polysia_executor": "Complex or high-risk implementation",
                    "polysia_routine_executor": "Routine implementation",
                    "polysia_reviewer": "Independent review, including consequential and final acceptance",
                }[name]
                self.assertEqual([row.split("|")[1].strip() for row in text.splitlines()
                                  if f"]({link})" in row], [responsibility])
                # Independent acceptance pins. Rendering the guide is not configuration.
                expected = {
                    "polysia_executor": ("gpt-6.3-astra", "high"),
                    "polysia_routine_executor": ("gpt-6.2-sol", "xhigh"),
                    "polysia_reviewer": ("gpt-6.3-astra", "xhigh"),
                }
                self.assertEqual(settings(role), expected[name])
                if name == "polysia_executor":
                    self.assertEqual(settings(role), settings(config))
                if name == "polysia_routine_executor":
                    agents = config["agents"]
                    self.assertEqual(settings(role), (agents["default_subagent_model"],
                                                      agents["default_subagent_reasoning_effort"]))
        for path in check.GUIDANCE:
            commands, _, pending = check.select({path})
            self.assertEqual(commands[-1], ("root", *check.PYTHON, "tools/tests", "test_check.py"))
            self.assertNotIn(check.INCOMPLETE, pending)
        with tempfile.TemporaryDirectory() as folder, patch.object(check, "ROOT", Path(folder)):
            for path in ("frontend/src/features/builder/ui/DESIGN.md", "frontend/PRODUCT.md",
                         "frontend/.agents/skills/dev/SKILL.md"):
                target = Path(folder) / path
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text("Conflicting instructions", encoding="utf-8")
                commands, _, pending = check.select({path})
                self.assertIn(("root", *check.PYTHON, "tools/tests", "test_check.py"), commands)
                self.assertNotIn(check.INCOMPLETE, pending)
            # Deletion still requires guidance checks and broadens qualification.
            deleted = "frontend/.agents/skills/removed/SKILL.md"
            self.assertFalse((check.ROOT / deleted).exists())
            with patch.object(check, "python_graph", return_value=({}, set(), set())):
                commands, _, pending = check.select({deleted})
            self.assertIn(("root", "node", "tests/host/required-host.js"), commands)
            self.assertIn(("root", *check.PYTHON, "tools/tests"), commands)
            self.assertNotIn(("root", *check.PYTHON, "tools/tests", "test_check.py"), commands)
            self.assertIn(check.INCOMPLETE, pending)

    def test_guidance_destinations_and_fragments(self):
        def verify(path, text):
            for url in re.findall(r"\]\(([^)]+)\)", text):
                if re.match(r"\w+:|//", url):
                    continue
                name, _, anchor = url.partition("#")
                dest = posixpath.normpath(posixpath.join(posixpath.dirname(path), name)) if name else path
                file = check.ROOT / dest
                self.assertTrue(file.exists(), (path, url))
                if anchor and file.suffix == ".md":
                    body = file.read_text(encoding="utf-8") if name else text
                    headings = re.findall(r"(?m)^#+ (.+)$", body)
                    self.assertIn(anchor, [re.sub(r"[^\w -]", "", h.lower()).replace(" ", "-")
                                           for h in headings], (path, url))
        for path in check.ENTRY | {p for p in check.GUIDANCE if p.endswith(".md")}:
            verify(path, (check.ROOT / path).read_text(encoding="utf-8"))
            commands, _, pending = check.select({path})
            self.assertTrue(any("test_check.py" in c for c in commands))
            self.assertEqual(any("assignment" in d for d in pending), path in check.ROUTING)
        for link in ("#lost", "missing.md", "docs/acceptance.md#lost"):
            with self.assertRaises(AssertionError):
                verify("AGENTS.md", f"**Lost** [target]({link})")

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
                    self.assertEqual([call.args[0][0] for call in run.call_args_list], ["git", "git"])
            snapshot.return_value = ("c"*40, "b"*40, dirty, set(), b"")
            self.assertEqual(check.check(False), 0)

    def test_checkpoint_requires_the_whole_clean_branch_after_a_failed_edit(self):
        head, base = "a"*40, "b"*40
        owner = "tools/tests/test_operator_output.py"
        clean = (head, base, set(), {owner}, b"")
        with tempfile.TemporaryDirectory() as d, patch.object(os, "environ", {}), \
                patch.object(check, "snapshot") as snapshot, patch.object(check, "run_stage") as run, \
                patch.object(check, "python_graph", return_value=({owner: set()}, set(), set())), \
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
            theme = "frontend/src/components/theme.css"
            steps, _, _ = check.select({theme})
            self.assertEqual([s[-1] for s in steps], ["build", "architecture", "controlled"])
            steps, _, _ = check.select({theme, "contracts/polysia.openapi.json", "frontend/tests/editing.spec.ts"})
            order = [s[-1] for s in steps]
            self.assertEqual(order.count("contracts"), 1)
            self.assertNotIn("build", order)
            self.assertLess(order.index("verify-contracts"), order.index("compile"))
            self.assertLess(order.index("compile"), order.index("controlled"))

    def test_consumers_follow_real_imports_and_configuration_broadens(self):
        commands, consumers, pending = check.select({"polysia/pricing.py"})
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
                self.assertEqual(commands, [("root", *check.PYTHON, "tools/tests", "test_check.py")])
                self.assertFalse(due)
            for name in ("test_provider_contract.py", "test_joint_period_history.py"):
                commands, _, due = check.select({"tests/" + name})
                self.assertEqual(commands, [("root", *check.PYTHON, "tests", name)])
                self.assertFalse(due)
            api = "polysia/api/export.py"
            commands, _, due = check.select({api})
            self.assertEqual(commands, [("root", *check.PYTHON, "tests", "test_api.py")])
            self.assertNotIn(check.INCOMPLETE, due)
            for path in ("tests/installed_shadow.py", "tests/installed_research.py",
                         "tests/recovery_fixture.py", "polysia/server.py"):
                alone, _, due = check.select({path})
                self.assertEqual(alone, [])
                self.assertIn(check.INCOMPLETE, due)
                self.assertTrue(any(path in note for note in due))
                for order in ((local, path), (path, local)):
                    mixed, _, still_due = check.select(dict.fromkeys(order).keys())
                    self.assertEqual(mixed, [("root", *check.PYTHON, "tests", Path(local).name)])
                    self.assertEqual(due, still_due)
        architecture = "frontend/tests/architecture.mjs"
        contracts = "frontend/tests/contracts.mjs"
        for edits, suites in (({architecture}, {"architecture"}), ({contracts}, {"verify-contracts"}),
                              ({architecture, contracts}, {"architecture", "verify-contracts"})):
            commands, _, due = check.select(edits)
            self.assertFalse(due)
            self.assertEqual(commands[0][-1], "contracts")
            self.assertCountEqual([c[-1] for c in commands[1:]], suites)

        for name in (architecture, contracts):
            commands, _, due = check.select({name, "contracts/polysia.openapi.json"})
            self.assertEqual([c[-1] for c in commands if c[0] == "frontend"].count("typecheck"), 1)
            self.assertFalse(any(c[-1] == "contracts" for c in commands))
            self.assertNotIn(check.INCOMPLETE, due)
            self.assertIn("--check", commands[0])
            self.assertIn("verify-contracts", [c[-1] for c in commands])
        emitter = "frontend/generator/emit.mjs"
        samples = "frontend/tests/installed-contracts.mjs"
        commands, _, due = check.select({emitter})
        self.assertEqual([c[-1] for c in commands], ["typecheck", "verify-contracts", "architecture"])
        self.assertTrue(any("installed samples" in item for item in due))
        commands, _, due = check.select({samples})
        self.assertFalse(commands)
        self.assertTrue(any(samples in item for item in due))
        for path in (samples, emitter):
            mixed, _, pending = check.select({path, owner})
            self.assertEqual([c[-1] for c in mixed if c[0] == "root"], ["test_check.py"])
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
        component, edit, discovery, research, shadow, execution = (
            "frontend/tests/" + name + ".spec.ts" for name in
            ("components", "editing", "discovery", "installed", "shadow.installed", "execution.installed"))
        target, values = "frontend/src/domain/target.ts", "frontend/src/financial/values.tsx"
        with patch.object(check, "browser_graph", return_value={
                target: {edit, discovery, research}, values: {component}}):
            for edits, expected in (
                ([component], [["components.spec.ts"]]),
                ([component, edit], [["components.spec.ts"], ["editing.spec.ts"]]),
                ([target], [["discovery.spec.ts", "editing.spec.ts"]]),
                ([target, values], [["components.spec.ts"], ["discovery.spec.ts", "editing.spec.ts"]]),
            ):
                for order in (edits, edits[::-1]):
                    commands, _, due = check.select(set(order))
                    self.assertEqual([list(c[6:]) for c in commands if "selected" in c], expected)
                    self.assertEqual(sum(c[-1] in ("build", "contracts") for c in commands), 1)
                    if len(expected) == 2:
                        setup = ["contracts", "lint"] if target in edits else ["contracts"]
                        prefix = setup + ["components.spec.ts", "compile"]
                        self.assertEqual([c[-1] for c in commands[:len(prefix)]], prefix)
                    self.assertEqual(any("research on verified" in d for d in due), target in edits)
            commands, _, due = check.select({component, "frontend/src/app/App.tsx"})
            self.assertEqual([c[-1] for c in commands], ["build", "controlled"])
            self.assertTrue(any("unmapped" in note for note in due))
            for spec, mode in ((research, "research"), (shadow, "shadow"), (execution, "execution")):
                commands, _, due = check.select({spec})
                self.assertEqual([c[-1] for c in commands], ["typecheck", "lint"])
                self.assertEqual(due, {check.NEEDS_TARGET, f"{mode} on verified target ({Path(spec).name})"})
                for other in (component, edit, "frontend/src/components/theme.css", "contracts/polysia.openapi.json"):
                    commands, _, mixed = check.select({other, spec})
                    self.assertLessEqual(due, mixed)
                    steps = [c[-1] for c in commands]
                    self.assertEqual(steps.count("lint"), 1)
                    self.assertEqual(sum(name in ("contracts", "build", "typecheck") for name in steps), 1)
                    if other != "contracts/polysia.openapi.json":
                        journey, = (c for c in commands if "required" in c)
                        self.assertEqual(journey[-1], "controlled" if other.endswith(".css") else Path(other).name)
                        self.assertLess(steps.index("lint"), commands.index(journey))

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
        with patch.dict(os.environ, {"POLYSIA_TEST_URL": "https://example.invalid"}):
            with self.assertRaisesRegex(ValueError, "local shell"):
                check.check(False)
