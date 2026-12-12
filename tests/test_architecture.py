"""Keep the public research, presentation and financial runtime boundaries independently testable."""

import ast
from pathlib import Path
import tomllib
import unittest


PACKAGE = Path(__file__).resolve().parents[1] / "polysia"
FINANCIAL_ROOTS = {"shadow_worker", "shadow_match", "joint_forward", "strategy_policy", "shadow_cycle"}
PRESENTATION = {"web", "workspace_api", "joint_workspace", "shadow_workspace", "discovery_web", "backup_web"}
RESEARCH = {"explore", "discovery_data", "discovery_detail", "selection_review"}


def imported_names(tree):
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            yield from (alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            if node.level == 1 and node.module:
                yield "polysia." + node.module
            elif (node.level == 1 and node.module is None) or node.module == "polysia":
                yield from ("polysia." + alias.name for alias in node.names)
            elif node.module:
                yield node.module


def violations(sources):
    imports = {}
    issues = []
    for name, source in sources.items():
        tree = ast.parse(source)
        imports[name] = set(imported_names(tree))
        for node in ast.walk(tree):
            if isinstance(node, ast.Attribute):
                native = node.attr in {"submit_order", "submit_order_list"}
                sdk = node.attr in {"place_limit_order", "place_market_order", "place_order", "post_order", "post_orders"}
                if sdk or (native and name != "shadow_match"):
                    issues.append(f"{name}:{node.lineno} introduces a second submission path")
    # foundation initializes all schemas through local imports. Those imports are not invoked by
    # a worker opening its connection. Its eager imports still participate in the runtime graph.
    if "foundation" in sources:
        tree = ast.parse(sources["foundation"])
        tree.body = [node for node in tree.body if isinstance(node, (ast.Import, ast.ImportFrom))]
        imports["foundation"] = set(imported_names(tree))
    for root in sorted(FINANCIAL_ROOTS & sources.keys()):
        queue = [(root,)]
        seen = set()
        while queue:
            path = queue.pop()
            name = path[-1]
            if name in seen:
                continue
            seen.add(name)
            for target in imports.get(name, ()):
                if target.startswith("polysia."):
                    local = target.split(".")[1]
                    if local in PRESENTATION | RESEARCH:
                        issues.append(" -> ".join((*path, local)))
                    elif local not in seen:
                        queue.append((*path, local))
                elif target.split(".")[0] == "rich" or target.startswith("opentelemetry.exporter"):
                    issues.append(" -> ".join((*path, target)))
    return issues


class Architecture(unittest.TestCase):
    def test_release_requires_v2_and_direct_validation_and_telemetry_dependencies(self):
        manifest = tomllib.loads((PACKAGE.parent / "pyproject.toml").read_text(encoding="utf-8"))
        pins = dict(requirement.split("==") for requirement in manifest["project"]["dependencies"])
        self.assertRegex(pins["nautilus-trader"], r"^2\.")
        # Imported by application modules even when supplied transitively by SDKs.
        self.assertIn("pydantic", pins)
        self.assertIn("opentelemetry-api", pins)

    def test_application_graph_and_single_submission_boundary(self):
        sources = {p.stem: p.read_text(encoding="utf-8") for p in PACKAGE.glob("*.py")}
        self.assertEqual(violations(sources), [])
        # Presence and effects of native submission are exercised through the
        # real matching engine and durable journal in test_shadow_cycle.

    def test_native_call_can_be_bound_without_allowing_a_second_submitter(self):
        self.assertEqual(violations({"shadow_match": "def send(engine, approved):\n"
                                   "    submit = engine.submit_order\n    submit(approved)"}), [])
        for module, attribute in (("shadow_match", "post_order"), ("another_worker", "submit_order"),
                                  ("another_worker", "place_limit_order"), ("shadow_match", "place_market_order")):
            with self.subTest(module=module, attribute=attribute):
                source = f"def send(client, approved):\n    submit = client.{attribute}\n    submit(approved)"
                self.assertEqual(violations({module: source}),
                                 [f"{module}:2 introduces a second submission path"])

    def test_presentation_leak_through_helper_and_parallel_submitter_are_detected(self):
        deficient = {"shadow_cycle": "from polysia import extra_adapter",
                     "extra_adapter": "from polysia.web import Handler",
                     "other_route": "def send(client, order): client.post_order(order)"}
        self.assertCountEqual(violations(deficient), [
            "shadow_cycle -> extra_adapter -> web",
            "other_route:1 introduces a second submission path",
        ])

    def test_relative_imports_preserve_the_same_financial_boundary(self):
        imports = {"shadow_worker": "from . import adapter",
                   "adapter": "from .explore import board"}
        self.assertEqual(violations(imports), ["shadow_worker -> adapter -> explore"])
