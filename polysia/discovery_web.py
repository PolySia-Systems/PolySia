"""Serve only the installed workspace's named public assets."""

import hashlib
import re
from pathlib import Path


STATIC = Path(__file__).with_name("static")
ASSETS = {
    "/assets/lockup-on-light.svg": ("lockup-on-light.svg", "image/svg+xml"),
    "/assets/lockup-on-dark.svg": ("lockup-on-dark.svg", "image/svg+xml"),
    "/assets/appearance.js": ("appearance.js", "text/javascript; charset=utf-8"),
    "/assets/dm-sans.woff2": ("dm-sans.woff2", "font/woff2"),
    "/assets/symbol-on-dark.svg": ("symbol-on-dark.svg", "image/svg+xml"),
    "/assets/wordmark-on-dark.svg": ("wordmark-on-dark.svg", "image/svg+xml"),
    "/assets/favicon-32.png": ("favicon-32.png", "image/png"),
}


# Only generated, content-addressed entry assets in this installed image are served.
UI = Path(__file__).with_name("ui")
UI_ASSETS = {
    "/ui/" + asset.name: asset for asset in UI.glob("*")
    if asset.is_file() and re.fullmatch(r"(?:workspace-[A-Za-z0-9_-]+\.(?:js|css)|chunk-[A-Za-z0-9_-]+\.js)", asset.name)
}
WORKSPACE_ENTRIES = {}
for suffix in (".css", ".js"):
    entries = [path for path, asset in UI_ASSETS.items() if asset.name.startswith("workspace-") and asset.suffix == suffix]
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
    if path in ASSETS:
        # Stable public URLs can change at release time. Validate the actual served bytes.
        tag = '"' + hashlib.sha256(content).hexdigest() + '"'
        condition = ",".join(handler.headers.get_all("If-None-Match", [])).strip()
        # Opaque tags may contain commas. GET uses weak comparison (RFC 9110 §13.1.2).
        tags = re.finditer(r'(?:^|,)\s*(?:W/)?("[!#-~\x80-\xff]*")\s*(?=,|$)', condition)
        unchanged = condition == "*" or any(match[1] == tag for match in tags)
        handler.reply(304 if unchanged else 200, mime, b"" if unchanged else content,
                      cache_control="public, no-cache", etag=tag)
        return True
    handler.reply(200, mime, content, cache_control=cache)
    return True
