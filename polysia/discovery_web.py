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


def asset_present(asset):
    try:
        return asset.is_file() and asset.stat().st_size > 0
    except OSError:
        return False


def missing_entry_assets():
    return [f"ui/workspace-*.{kind}" for kind in ("css", "js")
            if kind not in WORKSPACE_ENTRIES or not asset_present(UI_ASSETS[WORKSPACE_ENTRIES[kind]])]


def missing_discovery_assets():
    return [f"static/{name}" for name, _ in ASSETS.values() if not asset_present(STATIC / name)]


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
    if method != "GET" or path not in ASSETS:
        return False
    name, mime = ASSETS[path]
    content = (STATIC / name).read_bytes()
    if path == "/":
        entry = WORKSPACE_ENTRIES.get("js")
        module = f'<script type="module" src="{entry}"></script>' if entry else ""
        content = content.replace(b"{{RUN_DIRECTORY_MODULE}}", module.encode())
    handler.reply(200, mime, content)
    return True
