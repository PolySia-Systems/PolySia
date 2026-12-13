"""Serve only the installed Vite entry and fingerprinted public files."""

from hashlib import sha256
from pathlib import Path
import re

from polysia.workspace_http import local_host

ROOT = Path(__file__).with_name("ui")
TYPES = {
    "js": "text/javascript; charset=utf-8",
    "css": "text/css; charset=utf-8",
    "svg": "image/svg+xml",
    "png": "image/png",
    "woff2": "font/woff2",
}


def serve_asset(handler, path, root=ROOT, *, appearance):
    entry = path in ("/", "/notices.txt")
    asset = re.fullmatch(r"/assets/[\w.-]+-[-\w]{8,}\.([a-z0-9]+)", path, re.ASCII)
    if not entry and (not asset or asset[1] not in TYPES):
        return False
    if local_host(handler.headers) is None:
        handler.reply(403, "text/plain", b"Use the local workspace.")
        return True
    file = root / ("index.html" if path == "/" else path[1:])
    try:
        body = file.read_bytes()
    except (FileNotFoundError, IsADirectoryError):
        return False
    if path == "/":
        mode = appearance()
        if mode in ("light", "dark"):
            body = body.replace(b'data-workspace-appearance="system"',
                                b'data-workspace-appearance="' + mode.encode("ascii") + b'"', 1)
    if entry:
        media = "text/html" if path == "/" else "text/plain"
        handler.reply(200, media + "; charset=utf-8", body)
    else:
        tag = '"' + sha256(body).hexdigest() + '"'
        unchanged = handler.headers.get("If-None-Match") == tag
        handler.reply(304 if unchanged else 200, TYPES[asset[1]], b"" if unchanged else body, etag=tag)
    return True
