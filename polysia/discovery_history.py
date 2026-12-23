"""Compact observed activity. A repeat is not a new order or proof of coverage."""

from collections import defaultdict
from datetime import datetime, timedelta

from psycopg.types.json import Jsonb

from polysia import discovery_sample as sample
from polysia.public_identity import decimal_text, outcome_key


def movement(row):
    return row["address"], row["transaction"].lower(), row["side"], row["asset"]


def leg(row):
    return row["at"], row["condition"], decimal_text(row["shares"]), decimal_text(row["price"])


class PurchaseFacts:
    """Reconcile the requested observations before filtering by wallet or date.

    An intervening page can dispute a purchase but cannot add a candidate.
    Keep only keys present at the endpoints. Compare complete fill multisets.
    """

    def __init__(self, *endpoints):
        self.claims = {}
        self.disputed = set()
        for rows in endpoints:
            self.observe(rows, endpoint=True)

    def observe(self, rows, *, endpoint=False):
        def claim(key, value):
            if (endpoint or key in self.claims) and self.claims.setdefault(key, value) != value:
                self.disputed.add(key)

        fills = defaultdict(list)
        for row in rows:
            asset = row["asset"]
            outcome = outcome_key(row)
            if outcome:
                claim(asset, outcome)
                claim(outcome, asset)
            if row.get("event"):
                claim(row["condition"], row["event"].strip())
            key = movement(row)
            if endpoint or key in self.claims:
                fills[key].append(leg(row))
        for key, items in fills.items():
            claim(key, sorted(items))

    def conflicts(self, row):
        return not self.disputed.isdisjoint((row["asset"], outcome_key(row), row["condition"], movement(row)))


def movements(page):
    # A provider can return several identical fills in the same transaction.
    # Preserve the multiset. A later inconsistent delivery is ambiguous until
    # a real ordinal disambiguates it. Never select one of the versions by price.
    groups = defaultdict(list)
    cutoff = datetime.fromisoformat(page["observed_at"])
    for row in page["rows"]:
        at = datetime.fromisoformat(row["at"])
        if cutoff - timedelta(days=sample.LIGHT_DAYS) <= at <= cutoff:
            key = sample.digest(movement(row))
            groups[key].append(row)
    for key, rows in groups.items():
        first = rows[0]
        fingerprint = sample.digest(sorted(map(leg, rows)))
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
    entries = list(movements(page))
    if entries:
        cur.execute(
            """INSERT INTO discovery_flows AS f
            SELECT %s,x.identity,x.address,x.at,x.market,x.buy,x.quantity,x.price,x.fingerprint,x.ambiguous
            FROM jsonb_to_recordset(%s) AS x(identity text,address text,at timestamptz,market text,
              buy boolean,quantity numeric,price numeric,fingerprint text,ambiguous boolean)
            ON CONFLICT (search_id,identity) DO UPDATE SET ambiguous=true
            WHERE NOT f.ambiguous AND excluded.fingerprint<>f.fingerprint""",
            (search, Jsonb(entries)),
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
