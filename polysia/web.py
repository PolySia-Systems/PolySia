"""Loopback development service. The host publishes this through an SSH tunnel."""

import json
import os
import signal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Timer
from time import monotonic
from urllib.parse import urlsplit

from polysia import diagnostics, workspace_api
from polysia.foundation import initialize_schema, status
from polysia.graphical import serve_asset


STOP_BUDGET = 8.0  # Leave headroom before the container runtime sends KILL.


class Handler(BaseHTTPRequestHandler):
    # A client can open a socket without ever sending its request headers.
    timeout = 4

    def reply(self, status_code: int, content_type: str, body: bytes, *, etag=None):
        diagnostics.http_result(status_code)
        self.send_response(status_code)
        reference = diagnostics.reference()
        if reference:
            self.send_header("Server-Timing", f"app;dur={(monotonic() - self.request_started) * 1000:.3f}")
            self.send_header("X-PolySia-Reference", reference)
        self.send_header("Content-Type", content_type)
        if status_code != 304:
            self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "public, no-cache" if etag else "no-store")
        if etag:
            self.send_header("ETag", etag)
        if content_type.startswith("text/html"):
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Referrer-Policy", "no-referrer")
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
        self.connection.settimeout(None)  # Body reads and backup transfers own their deadlines.
        path = urlsplit(self.path).path
        self.request_started = monotonic()
        with diagnostics.operation("request", diagnostics.http_scope(path)):
            self.route(method, path)

    def route(self, method, path):
        if path == "/operations/backup":
            from polysia.backup_web import download
            return download(self, method)
        if method == "GET" and path == "/health":
            state = status()
            state["diagnostic"] = diagnostics.health_observation(state)
            return self.reply(200 if state["ready"] else 503, "application/json", json.dumps(state).encode())
        if workspace_api.handle(self, method, path):
            return
        if method == "GET" and serve_asset(self, path, appearance=workspace_api.initial_appearance):
            return
        self.reply(404, "text/plain; charset=utf-8", b"Page not found.")


class Server(ThreadingHTTPServer):
    # server_close waits for accepted handlers before their last records are drained.
    daemon_threads = False
    timeout = 0.2
    stopping = False

    def stop(self, *_):
        self.stopping = True

    def verify_request(self, request, client_address):
        return not self.stopping


def interrupted():
    # The installed app is PID 1 in its own PID namespace. Exiting also stops
    # a wedged matcher or dump child. Never infer rollback from a lost response.
    try:
        os.write(2, b"HTTP stop deadline exceeded. Diagnostics may be incomplete. "
                    b"Read back saved state before retrying interrupted requests.\n")
    finally:
        os._exit(1)


def serve(server, providers):
    """Run the HTTP process through shutdown, including the final diagnostic drain."""
    with server:
        signal.signal(signal.SIGTERM, server.stop)
        print(f"PolySia development HTTP service listening on port {server.server_port}. "
              "Check /health for readiness.", flush=True)
        # shutdown() would deadlock on the serving thread. Check TERM between accepts.
        while not server.stopping:
            server.handle_request()
        # One deadline across handler joins, optional export and interpreter pool joins.
        drain_by = monotonic() + STOP_BUDGET - 0.5
        deadline = Timer(STOP_BUDGET, interrupted)
        deadline.daemon = True
        deadline.start()
    # An optional sink must not consume the time needed to exit after a late response.
    diagnostics.flush_before_exit(providers or (), timeout=max(0, min(3, drain_by - monotonic())))


if __name__ == "__main__":
    from polysia.monitoring import enable
    providers = enable("polysia-app")
    initialize_schema()
    serve(Server(("0.0.0.0", 8000), Handler), providers)
