"""Loopback-only preview of the retained build. No database or provider calls."""

import argparse
from decimal import Decimal
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from polysia.graphical import serve_asset
from polysia.workspace_http import local_host

# Fixed observations for exercising the transport and rendered product.
SAMPLE = [
    ("Northstar", "284730.58", "3452061.79"),
    ("meridian.eth", "219405.20", "12859917.34"),
    ("Quasar", "172951.03", "1640232.00"),
    ("Atlas Capital", "148216.90", "7835466.83"),
    ("Tidal", "97140.00", "2350741.26"),
    ("0xBluefin", "92603.79", "5017392.07"),
    ("Delta Research", "79105.63", "386254.13"),
    ("halcyon", "76354.00", "6156037.97"),
    ("Silverline", "65218.52", "778011.50"),
    ("skylark", "58423.08", "600413.00"),
    ("Boreal", "49052.24", "290719.60"),
    ("Lyra", "48395.75", "809381.00"),
    ("Lighthouse Research and Market Analytics", "34298.60", "43819.00"),
    ("Juniper", "33892.06", "32548.20"),
    ("Aster", "31483.23", "61850.47"),
    ("Arcadia", "28172.00", "54168.93"),
    ("Flux", "26073.25", "88319.02"),
    ("Nova", "19156.27", "98145.70"),
    ("Waypoint", "15113.07", "24099.50"),
    ("Cedar", "12308.82", "60584.00"),
    ("Parallax", "0.00", "5589.02"),
    ("Arden", "-0.00000001", "8086.29"),
    ("Solstice", "-11562.06", "10940022.35"),
    ("Nadir", "-29081.39", "6213022.65"),
]
SETTINGS = dict(period="week", revision=0, selections=[], drafts=[], linked_runs=[],
                preferences=dict(appearance="system", time_zone="UTC", budget_usd="50.00",
                                 entry_usd="5.00", policy="hold_to_resolution"))


def board(query):
    family = query["family"]
    perps, combos = family == "perps", family == "combos"
    category = query.get("category", {"predictions": "overall", "combos": "combos", "perps": None}[family])
    period, sort = query["period"], query["sort"]
    scope = f"{family}.{category}" if category else family
    token = f"{scope}-{period}-{sort}-2"
    cursor = query.get("cursor")
    if cursor and cursor != token:
        return 409, {"error": "Expired cursor."}
    if combos and sort != "pnl":
        return 400, {"error": "Volume unavailable."}
    factor = {"day": Decimal("0.14"), "week": 1, "month": 3, "all": 9}[period]
    factor *= {"overall": 1, "sports": Decimal("0.37"), "esports": Decimal("0.21"),
               "combos": Decimal("0.71"), None: Decimal("1.83")}[category]
    rows = []
    for name, pnl, volume in SAMPLE:
        address = "0x" + sha256((family + name).encode()).hexdigest()[:40]
        rows.append(dict(name=address if perps else name, address=address,
                         pnl=format(Decimal(pnl) * factor, "f"),
                         volume=None if combos else format(Decimal(volume) * factor, "f")))
    rows.sort(key=lambda r: Decimal(r[sort]), reverse=True)
    for i, row in enumerate(rows):
        row["rank"] = i + 1
    if category == "esports":
        if period == "day":
            rows = []
        else:
            rows = rows[:8]
            rows[-1]["pnl" if sort == "volume" else "volume"] = None
    basis = ("Lifetime realized PnL." if period == "all" else
             "Marked equity change net of flows in the provider window.")
    if perps:
        basis = "Realized PnL after trading fees and including funding. Excludes unrealized gains."
    elif category == "overall":
        basis += " Includes Combos."
    elif combos:
        basis += " Combos category only."
    else:
        basis += f" Provider topic: {category}."
    defs = dict(
        pnl=dict(id=f"{scope}.pnl.{period}.v1", unit="USD" if perps else "USDC", meaning=basis),
        volume=dict(id=f"{scope}.volume.{period}.v1",
                    unit="unavailable" if combos else "USD notional" if perps else "shares",
                    meaning="The Combos category publishes PnL only." if combos else
                    "Perps traded notional for this account and calendar window." if perps else
                    "Wallet share volume over the same provider window."))
    return 200, dict(family=family, category=category, period=period, sort=sort, definitions=defs,
                     rows=rows[12:] if cursor else rows[:12],
                     next_cursor=token if not cursor and len(rows) > 12 else None,
                     source="Polymarket Perps leaderboard v1" if perps else "Polymarket Predictions Data API v2",
                     provider_at=None, stale=category == "esports",
                     observed_at="2026-12-13T14:32:18.001002+00:00", total=len(rows) if perps else None,
                     coverage="Synthetic sample · " + ("Up to 1,000 accounts can be browsed." if perps else
                     "One ranking page. The total population is unknown."))


class Preview(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, content_type, body, *, etag=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if not local_host(self.headers):
            self.send_error(403)
            return
        url = urlsplit(self.path)
        preferences = SETTINGS["preferences"]
        mode = self.headers.get("X-Sample-Appearance", preferences["appearance"])
        if serve_asset(self, url.path, self.server.assets, appearance=lambda: mode):
            return
        if url.path == "/api/workspace":
            result = 200, dict(SETTINGS, preferences=dict(preferences, appearance=mode))
        elif url.path == "/api/explore-board":
            try:
                result = board({k: v[0] for k, v in parse_qs(url.query).items()})
            except KeyError:
                result = 400, {"error": "Unsupported sample scope."}
        else:
            self.send_error(404)
            return
        status, data = result
        self.reply(status, "application/json", json.dumps(data).encode())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=18785)
    parser.add_argument("--assets", type=Path, default=Path("frontend/dist"))
    config = parser.parse_args()
    if not (config.assets / "index.html").is_file():
        parser.error("Build the frontend or provide the extracted installed assets.")
    with ThreadingHTTPServer(("127.0.0.1", config.port), Preview) as server:
        server.assets = config.assets.resolve()
        print(f"Synthetic research preview at http://127.0.0.1:{config.port}/", flush=True)
        server.serve_forever()
