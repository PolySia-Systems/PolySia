"""Serve the local research workspace and the bounded discovery API."""

import re
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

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
    "/assets/wallet-positions.js": ("wallet-positions.js", "text/javascript; charset=utf-8"),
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


# Only generated, content-addressed entry assets in this installed image are served.
UI = Path(__file__).with_name("ui")
UI_ASSETS = {
    "/ui/" + asset.name: asset for asset in UI.glob("workspace-*")
    if asset.is_file() and re.fullmatch(r"workspace-[A-Za-z0-9_-]+\.(js|css)", asset.name)
}
WORKSPACE_ENTRIES = {
    asset.suffix[1:]: path for path, asset in UI_ASSETS.items()
}


def handle(handler, method, path):
    if method == "GET" and path == "/ui/third-party-notices.txt":
        notice = UI / "third-party-notices.md"
        if notice.is_file():
            handler.reply(200, "text/plain; charset=utf-8", notice.read_bytes())
            return True
    if method == "GET" and path in UI_ASSETS:
        asset = UI_ASSETS[path]
        mime = "text/javascript" if asset.suffix == ".js" else "text/css"
        handler.reply(200, mime + "; charset=utf-8", asset.read_bytes(),
                      cache_control="public, max-age=31536000, immutable")
        return True
    if path.startswith("/api/"):
        return discovery_api.handle(handler, method, path)
    if method != "GET" or path not in ASSETS:
        return False
    name, mime = ASSETS[path]
    if path == "/accounts" and "js" in WORKSPACE_ENTRIES and parse_qs(urlsplit(handler.path).query).get("ui") != ["classic"]:
        shell = (STATIC / name).read_text(encoding="utf-8")
        # The existing page initializes first and also works if this module is unavailable.
        module = f'<script type="module" src="{WORKSPACE_ENTRIES["js"]}"></script>'
        handler.reply(200, mime, shell.replace("</body>", module+"</body>").encode())
        return True
    handler.reply(200, mime, (STATIC / name).read_bytes())
    return True
