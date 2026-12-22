"""Compact observed activity. A repeat is not a new order or proof of coverage."""

from collections import defaultdict
from datetime import datetime, timedelta

from psycopg.types.json import Jsonb

from polysia import discovery_sample as sample
from polysia.public_identity import decimal_text


def movements(page):
    # A provider can return several identical fills in the same transaction.
    # Preserve the multiset. A later inconsistent delivery is ambiguous until
    # a real ordinal disambiguates it. Never select one of the versions by price.
    groups = defaultdict(list)
    cutoff = datetime.fromisoformat(page["observed_at"])
    for row in page["rows"]:
        at = datetime.fromisoformat(row["at"])
        if cutoff - timedelta(days=sample.LIGHT_DAYS) <= at <= cutoff:
            key = sample.digest([row[f] for f in ("address", "transaction", "side", "asset")])
            groups[key].append(row)
    for key, rows in groups.items():
        first = rows[0]
        fingerprint = sample.digest(sorted([x[k] for k in ("at", "condition", "shares", "price")] for x in rows))
        yield dict(
            identity=key,
            address=first["address"],
            at=first["at"],
            market=first["condition"],
            buy=first["side"] == "BUY",
            quantity=first["shares"],
            price=first["price"],
            fingerprint=fingerprint,
            ambiguous=len(rows) != 1,
        )


def retain(cur, search, page):
    """Update only new or disputed movements. This runs in the publication transaction."""
    cutoff = datetime.fromisoformat(page["observed_at"])
    floor = cutoff - timedelta(days=sample.LIGHT_DAYS)
    cur.execute("DELETE FROM discovery_flows WHERE search_id=%s AND at_time<%s", (search, floor))
    cur.execute(
        """INSERT INTO discovery_flows AS f
        SELECT %s,x.identity,x.address,x.at,x.market,x.buy,x.quantity,x.price,x.fingerprint,x.ambiguous
        FROM jsonb_to_recordset(%s) AS x(identity text,address text,at timestamptz,market text,
          buy boolean,quantity numeric,price numeric,fingerprint text,ambiguous boolean)
        ON CONFLICT (search_id,identity) DO UPDATE SET ambiguous=true
        WHERE NOT f.ambiguous AND excluded.fingerprint<>f.fingerprint""",
        (search, Jsonb(list(movements(page)))),
    )
    # An ambiguous movement affects its wallet's monetary totals only.
    addresses = list(page.get("automatic", {}))
    if not addresses:
        return
    rows = cur.execute(
        """SELECT address,count(DISTINCT (at_time AT TIME ZONE 'UTC')::date) AS days,
        count(DISTINCT market) AS markets,count(*) FILTER (WHERE buy AND NOT ambiguous) AS purchases,
        count(DISTINCT market) FILTER (WHERE buy AND NOT ambiguous) AS purchased_markets,
        coalesce(sum(quantity*price) FILTER (WHERE buy),0) AS bought,sum(quantity*price) AS turnover,
        count(*) FILTER (WHERE ambiguous) AS ambiguous,max(at_time) AS latest
        FROM discovery_flows WHERE search_id=%s AND address=ANY(%s) AND at_time BETWEEN %s AND %s
        GROUP BY address""",
        (search, addresses, floor, cutoff),
    ).fetchall()
    for r in rows:

        def cash(key):
            return None if r["ambiguous"] else decimal_text(r[key])

        page["automatic"][r["address"]]["window"] = dict(
            days=r["days"],
            markets=r["markets"],
            purchases=r["purchases"],
            purchased_markets=r["purchased_markets"],
            bought_usdc=cash("bought"),
            turnover_usdc=cash("turnover"),
            ambiguous=r["ambiguous"],
            latest=r["latest"].isoformat(),
        )
