"""Check package reachability, external provider boundaries and the sole submission owner."""

import ast
from graphlib import CycleError, TopologicalSorter
from pathlib import Path
import sys
import tempfile
import tomllib
import unittest

import grimp


PACKAGE = Path(__file__).resolve().parents[1] / "polysia"
FINANCIAL = {"execution_operator", "execution_recovery", "execution", "shadow_worker", "shadow_match", "joint_forward", "joint_shadow", "joint_exposure", "strategy_policy", "shadow_cycle"}
PRESENTATION = {"server", "web", "api", "graphical", "backup_web", "monitoring"}
RESEARCH = {"explore", "selection_review", "watch_accounts"}
ADAPTERS = {"public_transport", "account_access", "public_http", "public_sdk", "public_books", "perps", "discovery_data", "discovery_detail", "explore", "wallet_positions",
            "watch_accounts", "shadow_public", "discovery_sample"}
PROVIDER_CALLS = {"list_wallet_open_orders", "get_market", "get_order_book", "list_activity", "list_positions", "list_trader_leaderboard",
                  "get_trader_leaderboard_standing", "get_public_profile", "AsyncPublicClient",
                  "get_portfolio_value", "get_resolutions", "get_user_stats", "get_user_pnl",
                  "list_combo_activity", "list_combo_positions", "list_trades"}


def violations(package):
    graph = grimp.build_graph(package.name, include_external_packages=True, cache_dir=None)
    issues = []
    targets = {"fastapi", "starlette", "rich", "granian"}
    roots = set()
    order = TopologicalSorter()
    # Include real initializer imports and reexports. Implicit package loading
    # affects reachability below, but is not a return import from every child.
    for module in sorted(graph.modules):
        if module == package.name or module.startswith(package.name + "."):
            order.add(module, *sorted(graph.find_modules_directly_imported_by(module)))
    try:
        order.prepare()
    except CycleError as error:
        issues.append("import cycle: " + " -> ".join(error.args[1]))
    for module in graph.modules:
        if module == package.name:
            name = ""
        elif module.startswith(package.name + "."):
            name = module.removeprefix(package.name + ".")
            # Importing any submodule also executes each containing initializer.
            graph.add_import(importer=module, imported=module.rpartition(".")[0])
        else:
            continue
        role = name.split(".")[0]
        if role in FINANCIAL:
            roots.add(module)
        if role.startswith("discovery_") or role in PRESENTATION | RESEARCH:
            targets.add(module)
        path = package.joinpath(*name.split("."))
        source = path / "__init__.py" if path.is_dir() else path.with_suffix(".py")
        for node in ast.walk(ast.parse(source.read_bytes())):
            if isinstance(node, (ast.ImportFrom, ast.Import)):
                if isinstance(node, ast.ImportFrom):
                    if node.level:
                        continue
                    imports = [f"{node.module}.{alias.name}" for alias in node.names]
                else:
                    imports = [alias.name for alias in node.names]
                if any(i == "opentelemetry.exporter" or i.startswith("opentelemetry.exporter.") for i in imports):
                    targets.add(module)
                if role not in ADAPTERS and any(i.split(".")[0] in {"polymarket", "httpx"} for i in imports):
                    issues.append(f"{name}:{node.lineno} imports a provider outside its adapter")
            if (role not in ADAPTERS and isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
                    and node.func.attr == "search" and any(k.arg == "search_profiles" for k in node.keywords)):
                issues.append(f"{name}:{node.lineno} searches a provider outside its adapter")
            if isinstance(node, ast.Attribute):
                native = node.attr in {"submit_order", "submit_order_list"}
                sdk = node.attr in {"place_limit_order", "place_market_order", "place_order", "post_order", "post_orders"}
                if sdk or (native and name != "shadow_match"):
                    issues.append(f"{name}:{node.lineno} introduces a second submission path")
                if node.attr in PROVIDER_CALLS and role not in ADAPTERS:
                    issues.append(f"{name}:{node.lineno} calls a provider outside its adapter")
    if not roots:
        raise AssertionError("No financial modules were checked")
    for root in sorted(roots):
        for target in sorted(targets & graph.modules):
            chain = (root,) if root == target else graph.find_shortest_chain(root, target)
            if chain:
                issues.append(" -> ".join(chain))
    return issues


def check_fixture(**sources):
    with tempfile.TemporaryDirectory() as directory:
        package = Path(directory) / "fixture"
        package.mkdir()
        (package / "__init__.py").touch()
        for name, body in sources.items():
            path = package.joinpath(*name.split(".")).with_suffix(".py")
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(body, encoding="utf-8")
        sys.path.insert(0, directory)
        try:
            return violations(package)
        finally:
            sys.path.remove(directory)


class Architecture(unittest.TestCase):
    def test_release_requires_v2_and_direct_validation_and_telemetry_dependencies(self):
        manifest = tomllib.loads((PACKAGE.parent / "pyproject.toml").read_text(encoding="utf-8"))
        pins = dict(requirement.split("==") for requirement in manifest["project"]["dependencies"])
        self.assertRegex(pins["nautilus-trader"], r"^2\.")
        # Imported by application modules even when supplied transitively by SDKs.
        self.assertIn("pydantic", pins)
        self.assertIn("opentelemetry-api", pins)

    def test_application_graph_and_single_submission_boundary(self):
        self.assertEqual(violations(PACKAGE), [])

    def test_discovery_modules_stay_out_of_the_financial_graph(self):
        issues = check_fixture(shadow_cycle="from fixture import discovery_trials", discovery_trials="")
        self.assertIn("fixture.shadow_cycle -> fixture.discovery_trials", issues)

    def test_indirect_import_cycle_through_package_reexport(self):
        modules = {"shadow_worker": "def later(): from .helpers import acquire",
                   "helpers.__init__": "from .nested import acquire",
                   "helpers.nested": "from fixture import shadow_worker"}
        problems = check_fixture(**modules)
        self.assertEqual(len(problems), 1)
        for name in ("fixture.shadow_worker", "fixture.helpers", "fixture.helpers.nested"):
            self.assertIn(name, problems[0])
        modules["helpers.nested"] = "def acquire(): pass"
        self.assertEqual(check_fixture(**modules), [])

    def test_native_call_can_be_bound_without_allowing_a_second_submitter(self):
        self.assertEqual(check_fixture(shadow_match="submit = engine.submit_order"), [])
        for module, attribute in (("shadow_match", "post_order"), ("another_worker", "submit_order"),
                                  ("another_worker", "place_limit_order"), ("shadow_match", "place_market_order")):
            with self.subTest(module=module, attribute=attribute):
                source = f"def send(client, order): client.{attribute}(order)"
                self.assertEqual(check_fixture(shadow_worker="", **{module:source}),
                                 [f"{module}:1 introduces a second submission path"])

    def test_nested_import_and_reexport_report_the_full_chain(self):
        sources = {"shadow_worker": "def later(): from .helpers import acquire",
                   "helpers.__init__": "from .nested import acquire",
                   "helpers.nested": "from fixture.explore import acquire", "explore": "acquire = None"}
        self.assertEqual(check_fixture(**sources), [
            "fixture.shadow_worker -> fixture.helpers -> fixture.helpers.nested -> fixture.explore"])
        sources["helpers.nested"] = "def acquire(): pass"
        self.assertEqual(check_fixture(**sources), [])

    def test_package_initializers_are_implicit_dependencies(self):
        self.assertIn("fixture.shadow_worker -> fixture -> rich",
                      check_fixture(shadow_worker="", __init__="import rich"))
        source = {"shadow_worker": "import fixture.tasks.execute",
                  "tasks.__init__": "from opentelemetry import exporter as telemetry",
                  "tasks.execute": "def run(): pass"}
        self.assertIn("fixture.shadow_worker -> fixture.tasks.execute -> fixture.tasks",
                      check_fixture(**source))
        source["tasks.__init__"] = "from opentelemetry import trace"
        self.assertEqual(check_fixture(**source), [])

    def test_direct_and_qualified_external_violations(self):
        for source in ("import fixture.web", "from opentelemetry.exporter.otlp import x",
                       "from opentelemetry import exporter", "import rich", "import fastapi",
                       "client.list_activity()", "client.get_user_stats()", "client.get_resolutions()",
                       "client.search(q='test', search_profiles=True)", "import polymarket"):
            with self.subTest(source=source):
                self.assertTrue(check_fixture(shadow_worker=source, web=""))
