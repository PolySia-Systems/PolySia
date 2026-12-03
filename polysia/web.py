"""Loopback development service. The host publishes this through an SSH tunnel."""

import json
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
        forward = path == "/joint-shadow" and "forward" in parse_qs(urlsplit(self.path).query, keep_blank_values=True)
        if method == "GET" and (path in ("/selection-review", "/accounts") or forward):
            title, mount = ("Wallets", "wallets") if path == "/accounts" else ("Saved rank review", "selection-review")
            if forward:
                title, mount = "Shared Shadow accounts", "joint-forward"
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
        shell = Path(__file__).with_name("operations_app.html").read_text(encoding="utf-8")
        assets = ""
        if "js" in entries and "css" in entries:
            assets = (f'<link rel="stylesheet" href="{entries["css"]}">'
                      f'<script type="module" src="{entries["js"]}"></script>')
        else:
            code = 503
        # JSON inside a script element must never form an HTML closing tag.
        initial = json.dumps(state).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
        page = shell.replace("{{ASSETS}}", assets).replace("{{INITIAL_HEALTH}}", initial)
        self.reply(code, "text/html; charset=utf-8", page.encode())


if __name__ == "__main__":
    migrate()
    with ThreadingHTTPServer(("0.0.0.0", 8000), Handler) as server:
        print("PolySia development HTTP service ready on port 8000.", flush=True)
        server.serve_forever()
