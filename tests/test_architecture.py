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
# Package prefixes are roles. A new top-level family needs an explicit decision.
PURE = {"clock", "operating", "api.query_types", "joint_identity", "search_contract", "errors", "lifetime", "value_types", "public_identity", "pricing", "strategy_models",
        "strategy_policy", "strategy_terms", "shadow_capacity", "shadow_evidence", "joint_exposure"}
FINANCIAL = {"account_access", "execution", "strategy_policy", "pricing", "strategy_terms"}
PRESENTATION = {"server", "web", "api", "graphical", "backup_web", "monitoring", "shadow", "joint_cli", "preview"}
RESEARCH = {"drafts", "explore", "selection_review", "watch_accounts", "wallet_positions", "wallet_models", "wallet_bookmarks", "perps"}
INFRASTRUCTURE = {"", "draft_records", "foundation", "storage_schema", "initialize", "release_request", "projections",
                  "backup", "backup_capacity", "backup_contract", "diagnostics", "read_limits", "read_recovery",
                  "read_operator", "public_books", "public_http", "public_sdk", "public_transport"}


def classify(name):
    role = name.split(".")[0]
    if name in PURE:
        return "pure"
    if role in PRESENTATION:
        return "presentation"
    if role in FINANCIAL or role.startswith(("execution_", "shadow_", "joint_")):
        return "financial"
    if role in RESEARCH or role.startswith("discovery_"):
        return "research"
    if role in INFRASTRUCTURE:
        return "infrastructure"
    return None


ADAPTERS = {"public_transport", "account_access", "public_http", "public_sdk", "public_books", "perps", "discovery_data", "discovery_detail", "explore", "wallet_positions",
            "watch_accounts", "shadow_public", "discovery_sample"}
PROVIDER_CALLS = {"list_wallet_open_orders", "get_market", "get_order_book", "list_activity", "list_positions", "list_trader_leaderboard",
                  "get_trader_leaderboard_standing", "get_public_profile", "AsyncPublicClient",
                  "get_portfolio_value", "get_resolutions", "get_user_stats", "get_user_pnl",
                  "list_combo_activity", "list_combo_positions", "list_trades"}
SCOPED_READS = {"get_order_books", "get_price", "get_prices", "list_account_trades"}
SDK_WRITES = {"cancel_order", "cancel_orders", "cancel_all_orders", "cancel_all_wallet_orders",
              "cancel_market_orders", "post_heartbeat"}


def provider_member(node):
    """Include bound methods and literal getattr without treating local models as clients."""
    if isinstance(node, ast.Attribute):
        return node.value, node.attr
    if (isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "getattr"
            and len(node.args) >= 2 and isinstance(node.args[1], ast.Constant)
            and isinstance(node.args[1].value, str)):
        return node.args[0], node.args[1].value
    return None, None


class ProviderRoles(ast.NodeVisitor):
    """Track provider aliases per lexical scope, including injected clients."""
    def __init__(self):
        self.bindings = {}
        self.accesses = set()

    def provider(self, node):
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.BitOr):
            return self.provider(node.left) or self.provider(node.right)
        if isinstance(node, ast.Subscript):
            return self.provider(node.value) or self.provider(node.slice)
        if isinstance(node, ast.Tuple):
            return any(map(self.provider, node.elts))
        if isinstance(node, ast.Call):
            if self.name(node.func) == "borrowed" and node.args:
                return self.provider(node.args[0])
            return self.provider(node.func)
        if isinstance(node, ast.Name) and node.id in self.bindings:
            return self.bindings[node.id]
        return self.name(node).lower().endswith(
            ("client", "sdk", "provider", "clob", "transport", "service", "account_reader"))

    @staticmethod
    def name(node):
        return node.id if isinstance(node, ast.Name) else getattr(node, "attr", "")

    def annotated(self, name, annotation):
        # A nullable or forward-referenced provider still owns its methods.
        # An opaque annotation cannot dismiss a client role inferred from its name.
        if isinstance(annotation, ast.Constant) and isinstance(annotation.value, str):
            try:
                annotation = ast.parse(annotation.value, mode="eval").body
            except SyntaxError:
                annotation = None
        if annotation is None or any(self.name(part) in {"Any", "object"} for part in ast.walk(annotation)):
            return self.provider(annotation) or self.provider(ast.Name(id=name))
        return self.provider(annotation)

    def visit_FunctionDef(self, node):
        outer = self.bindings
        self.bindings = outer.copy()
        for arg in (*node.args.posonlyargs, *node.args.args, *node.args.kwonlyargs):
            self.bindings.pop(arg.arg, None)
            if arg.annotation:
                self.bindings[arg.arg] = self.annotated(arg.arg, arg.annotation)
        self.generic_visit(node)
        self.bindings = outer

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_Assign(self, node):
        self.visit(node.value)
        source = self.provider(node.value)
        for target in node.targets:
            if isinstance(target, ast.Name):
                self.bindings[target.id] = source

    def visit_AnnAssign(self, node):
        self.generic_visit(node)
        if isinstance(node.target, ast.Name):
            self.bindings[node.target.id] = self.provider(node.value) or self.annotated(node.target.id, node.annotation)

    def visit_TypeAlias(self, node):
        self.bindings[node.name.id] = self.annotated(node.name.id, node.value)

    def visit_withitem(self, node):
        self.visit(node.context_expr)
        if isinstance(node.optional_vars, ast.Name):
            self.bindings[node.optional_vars.id] = self.provider(node.context_expr)

    def visit_ImportFrom(self, node):
        for alias in node.names:
            if alias.asname:
                self.bindings[alias.asname] = self.provider(ast.Name(id=alias.name))

    def generic_visit(self, node):
        receiver, member = provider_member(node)
        if member and self.provider(receiver):
            self.accesses.add(node)
        super().generic_visit(node)


def violations(package):
    graph = grimp.build_graph(package.name, include_external_packages=True, cache_dir=None)
    issues = []
    targets = {"fastapi", "starlette", "rich", "granian"}
    roots = set()
    pure = set()
    impure = {"psycopg", "polymarket", "httpx", "nautilus_trader"}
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
        category = classify(name)
        if category is None:
            issues.append(f"{name}: unclassified production module")
        if category == "pure":
            pure.add(module)
        elif name and name != "api":
            impure.add(module)
        if category == "financial" or role in FINANCIAL:
            roots.add(module)
        if name != "api" and category in ("research", "presentation"):
            targets.add(module)
        path = package.joinpath(*name.split("."))
        source = path / "__init__.py" if path.is_dir() else path.with_suffix(".py")
        tree = ast.parse(source.read_bytes())
        roles = ProviderRoles()
        roles.visit(tree)
        for node in ast.walk(tree):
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
            _, member = provider_member(node)
            if member:
                native = member in {"submit_order", "submit_order_list"}
                sdk = member in {"place_limit_order", "place_market_order", "place_order", "post_order", "post_orders"}
                if sdk or (native and name != "shadow_match") or (member in SDK_WRITES and node in roles.accesses):
                    issues.append(f"{name}:{node.lineno} introduces a second submission path")
                if role not in ADAPTERS and (member in PROVIDER_CALLS or
                                             member in SCOPED_READS and node in roles.accesses):
                    issues.append(f"{name}:{node.lineno} calls a provider outside its adapter")
    if not roots:
        raise AssertionError("No financial modules were checked")
    for root in sorted(pure):
        for target in sorted((impure | targets) & graph.modules):
            chain = graph.find_shortest_chain(root, target)
            if chain:
                issues.append(" -> ".join(chain))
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

    def test_new_roles_and_neutral_dependencies(self):
        self.assertEqual(check_fixture(shadow_new="from . import value_types", value_types=""), [])
        self.assertIn("orphan: unclassified production module", check_fixture(shadow_new="", orphan=""))
        issues = check_fixture(shadow_new="", strategy_terms="from . import pricing",
                               pricing="def late(): from . import foundation", foundation="import psycopg")
        self.assertIn("fixture.strategy_terms -> fixture.pricing -> fixture.foundation", issues)

    def test_terms_and_values_load_without_storage_or_presentation(self):
        import subprocess
        subprocess.run([sys.executable, "-c", """
import sys
for name in ("psycopg", "polysia.storage_schema", "polysia.preview"):
    sys.modules[name] = None
from polysia import strategy_terms, value_types
from polysia.api import query_types
assert not any(m.startswith(("polysia.api.models", "polysia.api.runs", "fastapi", "polysia.discovery_", "polysia.execution")) for m in sys.modules)
"""], check=True)

    def test_discovery_modules_stay_out_of_the_financial_graph(self):
        issues = check_fixture(shadow_cycle="from fixture import discovery_trials", discovery_trials="")
        self.assertIn("fixture.shadow_cycle -> fixture.discovery_trials", issues)

    def test_indirect_import_cycle_through_package_reexport(self):
        modules = {"shadow_worker": "def later(): from .shadow_helpers import acquire",
                   "shadow_helpers.__init__": "from .nested import acquire",
                   "shadow_helpers.nested": "from fixture import shadow_worker"}
        problems = check_fixture(**modules)
        self.assertEqual(len(problems), 1)
        for name in ("fixture.shadow_worker", "fixture.shadow_helpers", "fixture.shadow_helpers.nested"):
            self.assertIn(name, problems[0])
        modules["shadow_helpers.nested"] = "def acquire(): pass"
        self.assertEqual(check_fixture(**modules), [])

    def test_native_call_can_be_bound_without_allowing_a_second_submitter(self):
        self.assertEqual(check_fixture(shadow_match="submit = engine.submit_order"), [])
        for module, attribute in (("shadow_match", "post_order"), ("shadow_another_worker", "submit_order"),
                                  ("shadow_another_worker", "place_limit_order"), ("shadow_match", "place_market_order")):
            with self.subTest(module=module, attribute=attribute):
                source = f"def send(client, order): client.{attribute}(order)"
                self.assertEqual(check_fixture(shadow_worker="", **{module:source}),
                                 [f"{module}:1 introduces a second submission path"])

    def test_scoped_provider_methods_and_local_neighbors(self):
        for method in ("get_order_books", "get_price", "list_account_trades", "cancel_order", "cancel_all_wallet_orders"):
            with self.subTest(method=method):
                read = method in SCOPED_READS
                direct = f"invoke = client.{method}"
                indirect = f"getattr(session.client, '{method}')()"
                for source in (direct, indirect, f"s = provider\ns.{method}()",
                               f"async def run(client: AsyncPublicClient | None):\n    if client: await client.{method}()",
                               f"def run(client: object): client.{method}()",
                               f"type Reader = Optional[AsyncPublicClient]\ndef run(api: 'Reader'): api.{method}()",
                               f"api: Union[AsyncPublicClient, None] = resolve()\napi.{method}()",
                               f"s = service\ngetattr(s, '{method}')()",
                               f"api = client\nf = api.{method}\nf()",
                               f"async with sdk.borrowed(sdk.public_client) as client:\n    client.{method}()",
                               f"from fixture.public_sdk import public_client as make\napi = make()\napi.{method}()",
                               f"async with sdk.account_reader(check) as api:\n    api.{method}()"):
                    self.assertTrue(check_fixture(shadow_worker=source))
                    self.assertEqual(bool(check_fixture(shadow_worker="", public_books=source, public_sdk="")), not read)
                self.assertEqual(check_fixture(shadow_worker=f"record.{method}()"), [])
                local = f"wallet_client = LocalRecord()\nwallet_client.{method}()"
                self.assertEqual(check_fixture(shadow_worker=local), [])
                local_pool = f"async with borrowed(LocalRecord) as client:\n    client.{method}()"
                self.assertEqual(check_fixture(shadow_worker=local_pool), [])
                local_type = f"def run(client: 'LocalRecord | None'):\n    if client: client.{method}()"
                self.assertEqual(check_fixture(shadow_worker=local_type), [])

    def test_nested_import_and_reexport_report_the_full_chain(self):
        sources = {"shadow_worker": "def later(): from .shadow_helpers import acquire",
                   "shadow_helpers.__init__": "from .nested import acquire",
                   "shadow_helpers.nested": "from fixture.explore import acquire", "explore": "acquire = None"}
        self.assertEqual(check_fixture(**sources), [
            "fixture.shadow_helpers -> fixture.shadow_helpers.nested -> fixture.explore",
            "fixture.shadow_helpers.nested -> fixture.explore",
            "fixture.shadow_worker -> fixture.shadow_helpers -> fixture.shadow_helpers.nested -> fixture.explore"])
        sources["shadow_helpers.nested"] = "def acquire(): pass"
        self.assertEqual(check_fixture(**sources), [])

    def test_package_initializers_are_implicit_dependencies(self):
        self.assertIn("fixture.shadow_worker -> fixture -> rich",
                      check_fixture(shadow_worker="", __init__="import rich"))
        source = {"shadow_worker": "import fixture.shadow_tasks.execute",
                  "shadow_tasks.__init__": "from opentelemetry import exporter as telemetry",
                  "shadow_tasks.execute": "def run(): pass"}
        self.assertIn("fixture.shadow_worker -> fixture.shadow_tasks.execute -> fixture.shadow_tasks",
                      check_fixture(**source))
        source["shadow_tasks.__init__"] = "from opentelemetry import trace"
        self.assertEqual(check_fixture(**source), [])

    def test_direct_and_qualified_external_violations(self):
        for source in ("import fixture.web", "from opentelemetry.exporter.otlp import x",
                       "from opentelemetry import exporter", "import rich", "import fastapi",
                       "client.list_activity()", "client.get_user_stats()", "client.get_resolutions()",
                       "client.search(q='test', search_profiles=True)", "import polymarket"):
            with self.subTest(source=source):
                self.assertTrue(check_fixture(shadow_worker=source, web=""))
