"""Verify the checkout's guidance by destinations, role bindings and requirement IDs."""

import json
import posixpath
import re
import tomllib
import unittest

from tools import check


def anchors(text):
    return [re.sub(r"[^\w -]", "", h.lower()).replace(" ", "-")
            for h in re.findall(r"(?m)^#+ +(.+?) *$", text)]


def rows(text):
    for line in text.splitlines():
        if line.lstrip().startswith("|"):
            cells = re.split(r"(?<!\\)\|", line.strip().strip("|"))
            yield [cell.strip().strip("*`") for cell in cells]


class Guidance(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tracked = check.names("ls-files", "-z")
        cls.paths = cls.tracked | check.names("ls-files", "-o", "--exclude-standard", "-z")

    def test_ui_guidance_resolves_from_the_checkout_and_nested_tasks(self):
        entries = {"PRODUCT.md", "DESIGN.md"}
        policy = "docs/capabilities.md"
        workflow = ".github/workflows/ci.yml"
        example = "frontend/src/features/builder/ui/copy-size.tsx"
        self.assertLessEqual(entries | {policy}, self.tracked)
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
                     "product-interaction-requirements.md#receipt-and-failure-controls",
                     "../POLYSIA_EXECUTION_SETUP.md#review",
                     "acceptance.md#qualified-design-inputs",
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
                        self.assertIn(anchor, anchors(body), link)
            for command in ("npm run lint", "npm run architecture", "python3 -m tests.required_unittest tools/tests"):
                self.assertIn(command, [line.strip() for line in read(workflow).splitlines()], workflow)
            self.assertIn("required-host.js tests/architecture.mjs",
                          json.loads(read("frontend/package.json"))["scripts"]["architecture"])

        verify(self.paths, {})
        for missing in entries | {policy, example}:
            with self.subTest(missing=missing), self.assertRaisesRegex(AssertionError, "Missing design target"):
                verify(self.paths - {missing}, {})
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
                verify(self.paths | {path}, {path: body})

    def test_assignment_routes_match_briefs_and_settings(self):
        guide = "POLYSIA_EXECUTION_SETUP.md"
        text = (check.ROOT / guide).read_text(encoding="utf-8")
        config = tomllib.loads((check.ROOT / ".codex/config.toml").read_text(encoding="utf-8"))
        self.assertTrue(config["agents"]["enabled"])
        paths = (check.ROOT / ".codex/agents").glob("polysia-*.toml")
        roles = {p.stem.replace("-", "_"): p for p in paths}
        # Independent acceptance pins. Rendering the guide is not configuration.
        expected = {
            "polysia_executor": ("gpt-6.3-astra", "high"),
            "polysia_routine_executor": ("gpt-6.2-sol", "xhigh"),
            "polysia_reviewer": ("gpt-6.3-astra", "xhigh"),
        }
        self.assertEqual(roles.keys(), expected.keys())

        def settings(data):
            return data["model"], data["model_reasoning_effort"]

        def bindings(body):
            return [(row[0], link) for row in rows(body)
                    for link in re.findall(r"\]\((\.codex/agents/[^)]+)\)", "|".join(row))]

        routes = [(name, path.relative_to(check.ROOT).as_posix()) for name, path in roles.items()]
        self.assertCountEqual(bindings(text), routes)
        for name, path in roles.items():
            with self.subTest(role=name):
                role = tomllib.loads(path.read_text(encoding="utf-8"))
                self.assertEqual(role["name"], name)
                target = "review" if name.endswith("_reviewer") else "execute"
                self.assertEqual(anchors(text).count(target), 1, guide + " needs " + target)
                self.assertEqual(re.findall(r"POLYSIA_EXECUTION_SETUP\.md#[\w-]+", role["developer_instructions"]),
                                 [guide + "#" + target], name)
                self.assertEqual(settings(role), expected[name])
                if name == "polysia_executor":
                    self.assertEqual(settings(role), settings(config))
                if name == "polysia_routine_executor":
                    agents = config["agents"]
                    self.assertEqual(settings(role), (agents["default_subagent_model"],
                                                      agents["default_subagent_reasoning_effort"]))

    def test_requirements_have_unique_definitions_and_matching_evidence(self):
        def requirements(path, pattern, width, *, single_table=True):
            ids = []
            text = (check.ROOT / path).read_text(encoding="utf-8")
            # Definitions and evidence each belong to one table. UX spans several.
            tables = set()
            for index, block in enumerate(re.split(r"\n\s*\n", text)):
                for row in rows(block):
                    match = re.fullmatch(pattern, row[0])
                    if match:
                        self.assertEqual(len(row), width, (path, row))
                        self.assertTrue(all(row), (path, row))
                        ids.append(match[1])
                        tables.add(index)
            if single_table:
                self.assertEqual(len(tables), 1, path)
            self.assertCountEqual(ids, set(ids), path)
            return set(ids)

        definitions = requirements("POLYSIA_MASTER_PLAN.md", r"([A-Z]\d{2,})\b.*", 2)
        evidence = requirements("docs/acceptance.md", r"([A-Z]\d{2,})", 4)
        self.assertEqual(definitions, evidence)
        # Losing the same obligation on both sides must still fail.
        self.assertLessEqual({"G00", "Q01", "Q02", *(f"A{i:02}" for i in range(1, 20))}, definitions)
        interactions = requirements("docs/product-interaction-requirements.md", r"(UX\d{2,})", 2, single_table=False)
        self.assertLessEqual({f"UX{i:02}" for i in range(1, 36)}, interactions)

    def test_guidance_destinations_and_fragments(self):
        self.assertLessEqual(check.ENTRY | check.GUIDANCE, self.tracked)
        for path in check.ENTRY | check.GUIDANCE:
            self.assertTrue((check.ROOT / path).is_file(), path)

        def verify(path, text):
            for url in re.findall(r"\]\(([^)]+)\)", text):
                if re.match(r"\w+:|//", url):
                    continue
                name, _, anchor = url.partition("#")
                dest = posixpath.normpath(posixpath.join(posixpath.dirname(path), name)) if name else path
                file = check.ROOT / dest
                self.assertTrue(file.resolve().is_relative_to(check.ROOT) and file.exists(), (path, url))
                if anchor and file.suffix.lower() == ".md":
                    body = file.read_text(encoding="utf-8") if name else text
                    self.assertIn(anchor, anchors(body), (path, url))

        for path in self.paths:
            file = check.ROOT / path
            if path.lower().endswith(".md") and path != check.NOTICE and file.is_file():
                self.assertTrue(file.resolve().is_relative_to(check.ROOT), path)
                verify(path, file.read_text(encoding="utf-8"))
        for link in ("#lost", "missing.md", "docs/acceptance.md#lost"):
            with self.assertRaises(AssertionError):
                verify("AGENTS.md", f"**Lost** [target]({link})")
