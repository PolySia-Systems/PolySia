"""Serve the installed workspace entry assets and classic pages."""

import re
from pathlib import Path


STATIC = Path(__file__).with_name("static")
ASSETS = {
    "/joint-shadow": ("joint.html", "text/html; charset=utf-8"),
    "/assets/joint.js": ("joint.js", "text/javascript; charset=utf-8"),
    "/assets/joint.css": ("joint.css", "text/css; charset=utf-8"),
    "/": ("research.html", "text/html; charset=utf-8"),
    "/explore": ("explore.html", "text/html; charset=utf-8"),
    "/assets/explore.js": ("explore.js", "text/javascript; charset=utf-8"),
    "/assets/explore.css": ("explore.css", "text/css; charset=utf-8"),
    "/assets/tokens.css": ("tokens.css", "text/css; charset=utf-8"),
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
WORKSPACE_ENTRIES = {}
for suffix in (".css", ".js"):
    entries = [path for path, asset in UI_ASSETS.items() if asset.suffix == suffix]
    if len(entries) == 1:
        WORKSPACE_ENTRIES[suffix[1:]] = entries[0]


def read_asset(asset, limit=-1):
    try:
        if asset.is_file():
            with asset.open("rb") as stream:
                return stream.read(limit)
    except OSError:
        pass
    return b""


def asset_readable(asset):
    return bool(read_asset(asset, limit=1))


def missing_entry_assets():
    return [f"ui/workspace-*.{kind}" for kind in ("css", "js")
            if kind not in WORKSPACE_ENTRIES or not asset_readable(UI_ASSETS[WORKSPACE_ENTRIES[kind]])]


def missing_discovery_assets():
    return [f"static/{name}" for name, _ in ASSETS.values() if not asset_readable(STATIC / name)]


def handle(handler, method, path):
    if method != "GET":
        return False

    cache = "no-store"
    if path == "/ui/third-party-notices.txt":
        asset, mime = UI / "third-party-notices.md", "text/plain; charset=utf-8"
    elif path in UI_ASSETS:
        asset = UI_ASSETS[path]
        mime = "text/javascript" if asset.suffix == ".js" else "text/css"
        mime += "; charset=utf-8"
        cache = "public, max-age=31536000, immutable"
    elif path in ASSETS:
        name, mime = ASSETS[path]
        asset = STATIC / name
    else:
        return False

    content = read_asset(asset)
    if not content:
        handler.frontend_unavailable()
        return True
    if path == "/":
        entry = WORKSPACE_ENTRIES.get("js")
        module = f'<script type="module" src="{entry}"></script>' if entry else ""
        content = content.replace(b"{{RUN_DIRECTORY_MODULE}}", module.encode())
    handler.reply(200, mime, content, cache_control=cache)
    return True
