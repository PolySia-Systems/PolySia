"""Serve only the installed Vite entry and fingerprinted public files."""

from hashlib import sha256
from pathlib import Path
import re

from fastapi import HTTPException, Response

ROOT = Path(__file__).with_name("ui")
TYPES = {
    "js": "text/javascript; charset=utf-8",
    "css": "text/css; charset=utf-8",
    "svg": "image/svg+xml",
    "png": "image/png",
    "woff2": "font/woff2",
}


def asset_response(path, root=ROOT, *, appearance, if_none_match=None):
    entry = path in ("/", "/notices.txt")
    asset = re.fullmatch(r"/assets/[\w.-]+-[-\w]{8,}\.([a-z0-9]+)", path, re.ASCII)
    if not entry and (not asset or asset[1] not in TYPES):
        raise HTTPException(404)
    file = root / ("index.html" if path == "/" else path[1:])
    try:
        body = file.read_bytes()
    except FileNotFoundError, IsADirectoryError:
        raise HTTPException(404)
    if path == "/":
        mode = appearance()
        if mode in ("light", "dark"):
            body = body.replace(
                b'data-workspace-appearance="system"',
                b'data-workspace-appearance="' + mode.encode("ascii") + b'"',
                1,
            )
    if entry:
        media = "text/html" if path == "/" else "text/plain"
        headers = {"X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer"} if path == "/" else {}
        return Response(body, media_type=media, headers=headers)
    tag = '"' + sha256(body).hexdigest() + '"'
    unchanged = if_none_match == tag
    return Response(
        b"" if unchanged else body,
        status_code=304 if unchanged else 200,
        media_type=TYPES[asset[1]],
        headers={"ETag": tag, "Cache-Control": "public, no-cache"},
    )
