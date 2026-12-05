"""Keep the public research, presentation and financial runtime boundaries independently testable."""

import ast
from pathlib import Path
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
        if name != "shadow_match":
            for node in ast.walk(tree):
                if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                    if node.func.attr in {"submit_order", "submit_order_list", "post_order", "post_orders"}:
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
    def test_application_graph_and_single_submission_boundary(self):
        sources = {p.stem: p.read_text(encoding="utf-8") for p in PACKAGE.glob("*.py")}
        self.assertEqual(violations(sources), [])
        self.assertIn("self.submit_order(order)", sources["shadow_match"])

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
