"""Loopback-only preview of the retained build. No database or provider calls."""

import argparse
import os
from decimal import Decimal
from hashlib import sha256
from fastapi import Request
from pathlib import Path

from polysia import server, web
from polysia.api import research
from polysia.errors import Failure, WorkspaceError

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
                preferences=dict(appearance="system", operations_refresh="normal", table_spacing="auto", time_zone="UTC", budget_usd="50.00",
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
    return 200, dict(source_id="perps_leaderboard" if perps else "data_standing", source_version=1 if perps else 2,
                     family=family, category=category, period=period, sort=sort, definitions=defs,
                     rows=rows[12:] if cursor else rows[:12],
                     next_cursor=token if not cursor and len(rows) > 12 else None,
                     source="Polymarket Perps leaderboard v1" if perps else "Polymarket Predictions Data API v2",
                     provider_at=None, stale=category == "esports",
                     observed_at="2026-12-13T14:32:18.001002+00:00", total=len(rows) if perps else None,
                     coverage="Synthetic sample · " + ("Up to 1,000 accounts can be browsed." if perps else
                     "One ranking page. The total population is unknown."))


def sample():
    app = web.application(sample=True, assets_root=Path(os.environ.get("POLYSIA_SAMPLE_ASSETS", "frontend/dist")))

    def palette(request: Request):
        return request.headers.get("X-Sample-Appearance", "system")

    def snapshot(request: Request):
        return lambda: dict(SETTINGS, preferences=dict(SETTINGS["preferences"], appearance=palette(request)))

    def rankings():
        def load(**query):
            status, result = board(query)
            if status != 200:
                raise WorkspaceError(Failure.CONFLICT if status == 409 else Failure.INVALID, result["error"])
            return result
        return load

    def appearance(request: Request):
        return lambda: palette(request)
    app.dependency_overrides[web.appearance] = appearance
    app.dependency_overrides[research.snapshot] = snapshot
    app.dependency_overrides[research.rankings] = rankings
    return app


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=18785)
    parser.add_argument("--container", action="store_true")
    parser.add_argument("--assets", type=Path, default=Path("frontend/dist"))
    config = parser.parse_args()
    os.environ["POLYSIA_SAMPLE_ASSETS"] = str(config.assets.resolve())
    if not (config.assets / "index.html").is_file():
        parser.error("Build the frontend first.")
    server.launch("tests.discovery_preview:sample", address="0.0.0.0" if config.container else "127.0.0.1", port=config.port)
