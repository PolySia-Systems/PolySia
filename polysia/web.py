"""Loopback development service. The host publishes this through an SSH tunnel."""

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from time import monotonic
from urllib.parse import parse_qs, urlsplit

from polysia import diagnostics, discovery_web, workspace_api
from polysia.foundation import initialize_schema, status


OPERATIONS_SHELL = Path(__file__).with_name("operations_app.html")
WORKSPACE_SHELL = Path(__file__).with_name("workspace_app.html")
PAGES = {
    "/": ("Discovery", "research"), "/trader": ("Trader profile", "research"),
    "/saved": ("Saved workspace", "research"), "/runs": ("Shadow runs", "run-directory"),
    "/selection-review": ("Saved rank review", "selection-review"), "/accounts": ("Wallets", "wallets"),
    "/joint-period": ("Shared account period report", "joint-period"),
    "/joint-shadow": ("Shared-account replays", "joint-replay"),
}


def entry_tags():
    entries = discovery_web.WORKSPACE_ENTRIES
    return ('<script src="/assets/appearance.js"></script>'
            f'<link rel="stylesheet" href="{entries["css"]}">'
            f'<script type="module" src="{entries["js"]}"></script>')


class Handler(BaseHTTPRequestHandler):
    def reply(self, status_code: int, content_type: str, body: bytes, *, cache_control="no-store", etag=None):
        diagnostics.http_result(status_code)
        self.send_response(status_code)
        reference = diagnostics.reference()
        if reference:
            self.send_header("Server-Timing", f"app;dur={(monotonic() - self.request_started) * 1000:.3f}")
            self.send_header("X-PolySia-Reference", reference)
        self.send_header("Content-Type", content_type)
        if status_code != 304:
            self.send_header("Content-Length", str(len(body)))
        if etag is not None:
            self.send_header("ETag", etag)
        self.send_header("Cache-Control", cache_control)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def log_request(self, code="-", size="-"):
        # Scoped diagnostics records the result without exporting request paths or peer addresses.
        pass

    def log_error(self, format, *args):
        diagnostics.http_result(400)

    def do_GET(self):
        self.dispatch("GET")

    def do_POST(self):
        self.dispatch("POST")

    def dispatch(self, method):
        path = urlsplit(self.path).path
        self.request_started = monotonic()
        with diagnostics.operation("request", diagnostics.http_scope(path)):
            self.route(method, path)

    def route(self, method, path):
        if method == "GET" and path in PAGES:
            title, mount = PAGES[path]
            if path == "/joint-shadow" and "forward" in parse_qs(urlsplit(self.path).query, keep_blank_values=True):
                title, mount = "Shared Shadow accounts", "joint-forward"
            shell = discovery_web.read_asset(WORKSPACE_SHELL)
            if not shell or discovery_web.missing_entry_assets():
                return self.frontend_unavailable()
            page = shell.replace(b"{{TITLE}}", title.encode()).replace(b"{{MOUNT}}", mount.encode())
            return self.reply(200, "text/html; charset=utf-8", page.replace(b"{{ASSETS}}", entry_tags().encode()))
        if path == "/operations/backup":
            from polysia.backup_web import download
            return download(self, method)
        if method == "GET" and path in ("/health", "/operations"):
            return self.operations(path)
        if workspace_api.handle(self, method, path) or discovery_web.handle(self, method, path):
            return
        self.reply(404, "text/plain; charset=utf-8", b"Page not found.")

    def frontend_unavailable(self):
        return self.reply(503, "text/plain; charset=utf-8",
                          b"Workspace assets are unavailable. Check /health and rebuild the locked application image.")

    def operations(self, path):
        state = status()
        missing_entries = discovery_web.missing_entry_assets()
        shell = discovery_web.read_asset(OPERATIONS_SHELL, limit=1 if path == "/health" else -1)
        missing_shells = []
        if not shell:
            missing_shells.append(OPERATIONS_SHELL.name)
        if not discovery_web.asset_readable(WORKSPACE_SHELL):
            missing_shells.append(WORKSPACE_SHELL.name)
        missing = missing_entries + missing_shells + discovery_web.missing_discovery_assets()
        if missing and state["ready"]:
            state.update(ready=False, error="frontend_incomplete", components=missing)
        state["diagnostic"] = diagnostics.health_observation(state)
        code = 200 if state["ready"] else 503
        if path == "/health":
            return self.reply(code, "application/json", json.dumps(state).encode())
        if missing_entries or not shell:
            return self.frontend_unavailable()
        from polysia.monitoring import configuration
        monitoring = configuration()
        if monitoring:
            state["monitoring_port"] = monitoring["port"]
        # JSON inside a script element must never form an HTML closing tag.
        initial = json.dumps(state).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
        page = shell.replace(b"{{ASSETS}}", entry_tags().encode()).replace(b"{{INITIAL_HEALTH}}", initial.encode())
        self.reply(code, "text/html; charset=utf-8", page)


if __name__ == "__main__":
    from polysia.monitoring import enable
    enable("polysia-app")
    initialize_schema()
    with ThreadingHTTPServer(("0.0.0.0", 8000), Handler) as server:
        print("PolySia development HTTP service listening on port 8000. Check /health for readiness.", flush=True)
        server.serve_forever()
