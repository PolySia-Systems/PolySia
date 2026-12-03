"""Loopback development service. The host publishes this through an SSH tunnel."""

import json
from html import escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from importlib.util import find_spec
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from polysia.foundation import migrate, status

if find_spec("polysia.discovery_web") is not None:
    from polysia import discovery_web
else:
    discovery_web = None


class Handler(BaseHTTPRequestHandler):
    def reply(self, status_code: int, content_type: str, body: bytes, *, cache_control="no-store"):
        self.send_response(status_code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache_control)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def log_request(self, code="-", size="-"):
        # Record HTTP results without URLs, query strings, cookies or payloads.
        self.log_message("%s %s", self.command, code)

    def do_GET(self):
        self.dispatch("GET")

    def do_POST(self):
        self.dispatch("POST")

    def dispatch(self, method):
        path = urlsplit(self.path).path
        if method == "GET" and path in ("/selection-review", "/accounts"):
            title, mount = ("Wallets", "wallets") if path == "/accounts" else ("Saved rank review", "selection-review")
            entries = discovery_web.WORKSPACE_ENTRIES if discovery_web else {}
            shell = Path(__file__).with_name("workspace_app.html").read_text(encoding="utf-8")
            shell = shell.replace("{{TITLE}}", title).replace("{{MOUNT}}", mount)
            available = "js" in entries and "css" in entries
            assets = (f'<link rel="stylesheet" href="{entries["css"]}"><script type="module" src="{entries["js"]}"></script>'
                      if available else "")
            return self.reply(200 if available else 503, "text/html; charset=utf-8", shell.replace("{{ASSETS}}", assets).encode())
        if path == "/operations/backup":
            from polysia.backup_web import download
            return download(self, method)
        if method == "GET" and path in ("/health", "/operations"):
            return self.operations(path)
        if discovery_web is not None and discovery_web.handle(self, method, path):
            return
        if method == "GET" and path == "/":
            return self.operations(path)
        self.reply(404, "text/plain; charset=utf-8", b"Page not found.")

    def operations(self, path):
        state = status()
        code = 200 if state["ready"] else 503
        if path == "/health":
            return self.reply(code, "application/json", json.dumps(state).encode())
        entries = discovery_web.WORKSPACE_ENTRIES if discovery_web else {}
        if (path == "/operations" and parse_qs(urlsplit(self.path).query).get("ui") != ["classic"]
                and "js" in entries and "css" in entries):
            shell = Path(__file__).with_name("operations_app.html").read_text(encoding="utf-8")
            # JSON inside a script element must never form an HTML closing tag.
            initial = json.dumps(state).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
            shell = shell.replace("{{CSS}}", entries["css"]).replace("{{JS}}", entries["js"])
            return self.reply(code, "text/html; charset=utf-8", shell.replace("{{INITIAL_HEALTH}}", initial).encode())
        page = Path(__file__).with_name("operations.html").read_text(encoding="utf-8")
        replacements = {
            "READY": "true" if state["ready"] else "false",
            "STATUS": "Ready" if state["ready"] else "Needs attention",
            "DETAIL": "Database and schema checks passed." if state["ready"]
                      else "Check the database service, then run setup again.",
            "DATABASE": state.get("database", "Unavailable"), "SCHEMA": state.get("schema", "Unavailable"),
            "PYTHON": state["python"],
            "REVISION": state["release"]["source_revision"] or "Unversioned working copy",
            "ENGINE": state["release"]["packages"]["nautilus-trader"] or "Unavailable",
            "SDK": state["release"]["packages"]["polymarket-client"] or "Unavailable",
        }
        for key, value in replacements.items():
            page = page.replace("{{" + key + "}}", escape(str(value)))
        self.reply(code, "text/html; charset=utf-8", page.encode())


if __name__ == "__main__":
    migrate()
    with ThreadingHTTPServer(("0.0.0.0", 8000), Handler) as server:
        print("PolySia development HTTP service ready on port 8000.", flush=True)
        server.serve_forever()
