"""Serve the local research workspace and the bounded discovery API."""

from pathlib import Path

from polysia import discovery_api


STATIC = Path(__file__).with_name("static")
ASSETS = {
    "/joint-shadow": ("joint.html", "text/html; charset=utf-8"),
    "/assets/joint.js": ("joint.js", "text/javascript; charset=utf-8"),
    "/assets/joint.css": ("joint.css", "text/css; charset=utf-8"),
    "/assets/operations.css": ("operations.css", "text/css; charset=utf-8"),
    "/assets/release.js": ("release.js", "text/javascript; charset=utf-8"),
    "/assets/backup.js": ("backup.js", "text/javascript; charset=utf-8"),
    "/accounts": ("accounts.html", "text/html; charset=utf-8"),
    "/assets/accounts.js": ("accounts.js", "text/javascript; charset=utf-8"),
    "/": ("research.html", "text/html; charset=utf-8"),
    "/explore": ("explore.html", "text/html; charset=utf-8"),
    "/assets/explore.js": ("explore.js", "text/javascript; charset=utf-8"),
    "/assets/explore.css": ("explore.css", "text/css; charset=utf-8"),
    "/assets/workspace.css": ("workspace.css", "text/css; charset=utf-8"),
    "/assets/shadow.js": ("shadow.js", "text/javascript; charset=utf-8"),
    "/assets/workspace.js": ("workspace.js", "text/javascript; charset=utf-8"),
    "/assets/pico.min.css": ("pico.min.css", "text/css; charset=utf-8"),
    "/assets/dm-sans.woff2": ("dm-sans.woff2", "font/woff2"),
    "/assets/mark.svg": ("mark.svg", "image/svg+xml"),
}


def handle(handler, method, path):
    if path.startswith("/api/"):
        return discovery_api.handle(handler, method, path)
    if method != "GET" or path not in ASSETS:
        return False
    name, mime = ASSETS[path]
    handler.reply(200, mime, (STATIC / name).read_bytes())
    return True
