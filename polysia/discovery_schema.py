"""M1 private workspace for the single operator using the loopback SSH tunnel."""

from decimal import Decimal
import re
from uuid import UUID

from psycopg.types.json import Jsonb

from polysia.foundation import connect
from polysia.workspace_http import WorkspaceError


PERIODS = ("day", "week", "month", "all")
DRAFT_FIELDS = ("id", "revision", "address", "name", "budget_usd", "entry_usd")


def migrate(db):
    from polysia import watch_accounts
    watch_accounts.migrate(db)
    db.execute("""
        CREATE TABLE IF NOT EXISTS discovery_selections (
            address text PRIMARY KEY CHECK (address ~ '^0x[0-9a-f]{40}$'),
            name text NOT NULL,
            evidence jsonb NOT NULL,
            saved_at timestamptz NOT NULL DEFAULT now()
        )
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS discovery_drafts (
            id uuid PRIMARY KEY,
            revision integer NOT NULL CHECK (revision > 0),
            address text NOT NULL REFERENCES discovery_selections,
            name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
            budget_usd numeric(10,2) NOT NULL CHECK (budget_usd > 0 AND budget_usd <= 1000000),
            entry_usd numeric(10,2) NOT NULL CHECK (entry_usd > 0 AND entry_usd <= budget_usd),
            policy_version integer NOT NULL DEFAULT 1 CHECK (policy_version = 1),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
    """)
    db.execute("""
        CREATE TABLE IF NOT EXISTS discovery_settings (
            singleton boolean PRIMARY KEY CHECK (singleton),
            period text NOT NULL CHECK (period IN ('day','week','month','all')),
            revision integer NOT NULL CHECK (revision >= 0)
        )
    """)
    db.execute("INSERT INTO discovery_settings VALUES (true, 'week', 0) ON CONFLICT DO NOTHING")


def address_value(raw):
    if not isinstance(raw, str) or not re.fullmatch(r"0x[0-9a-fA-F]{40}", raw):
        raise WorkspaceError(400, "Enter a wallet address beginning with 0x and containing 40 hexadecimal digits.")
    return raw.lower()


def period_value(raw):
    if raw not in PERIODS:
        raise WorkspaceError(400, "Choose day, week, month or all.")
    return raw


def revision_value(raw):
    if type(raw) is not int or not 0 <= raw < 2147483647:
        raise WorkspaceError(400, "This revision is invalid. Reload your workspace.")
    return raw


def money(raw, label):
    if not isinstance(raw, str) or not re.fullmatch(r"[0-9]{1,7}(?:\.[0-9]{1,2})?", raw):
        raise WorkspaceError(400, f"Enter {label} as a positive dollar amount with up to two decimal places.")
    value = Decimal(raw)
    if not Decimal("0.01") <= value <= Decimal("1000000"):
        raise WorkspaceError(400, f"{label.capitalize()} must be between $0.01 and $1,000,000.")
    return f"{value:.2f}"


def draft_definition(body):
    if set(body) != set(DRAFT_FIELDS):
        raise WorkspaceError(400, "The draft fields are incomplete or unsupported.")
    try:
        draft_id = str(UUID(str(body["id"])))
    except ValueError:
        raise WorkspaceError(400, "The draft ID is invalid. Open the builder again.")
    name = body["name"]
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80 or not name.isprintable():
        raise WorkspaceError(400, "Give the draft a name between 1 and 80 printable characters.")
    budget = money(body["budget_usd"], "budget")
    entry = money(body["entry_usd"], "entry size")
    if Decimal(entry) > Decimal(budget):
        raise WorkspaceError(400, "The entry size exceeds the strategy budget. Reduce the entry or edit the budget.")
    return dict(id=draft_id, revision=revision_value(body["revision"]), address=address_value(body["address"]),
                name=name.strip(), budget_usd=budget, entry_usd=entry)


def with_preview(draft):
    return dict(draft, preview=(
        f"{draft['name']} follows {draft['address']} in Predictions. "
        f"Plan up to ${draft['entry_usd']} per first eligible buy in each outcome, "
        f"within a total simulated budget of ${draft['budget_usd']} including costs. "
        "Skip repeats and entries that cannot fit the remaining budget or market minimum. "
        "Hold eligible positions through resolution; the entire allocated stake is at risk. "
        "Draft only. No account is attached and no run or redemption is active."
    ))


def saved_selections(db):
    return [dict(address=a, name=n, evidence=ev, saved_at=when.isoformat()) for a, n, ev, when in db.execute(
        "SELECT address,name,evidence,saved_at FROM discovery_selections ORDER BY saved_at DESC,address"
    )]


def workspace():
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        period, revision = db.execute("SELECT period,revision FROM discovery_settings WHERE singleton").fetchone()
        drafts = [with_preview(dict(zip(DRAFT_FIELDS, row))) for row in db.execute(
            "SELECT id::text,revision,address,name,budget_usd::text,entry_usd::text "
            "FROM discovery_drafts ORDER BY updated_at DESC,id"
        )]
        return dict(period=period, revision=revision, selections=saved_selections(db), drafts=drafts)


def save_selection(evidence):
    with connect() as db:
        db.execute("INSERT INTO discovery_selections(address,name,evidence) VALUES (%s,%s,%s) "
                   "ON CONFLICT (address) DO NOTHING", (evidence["address"], evidence["name"], Jsonb(evidence)))
        address, name = db.execute("SELECT address,name FROM discovery_selections WHERE address=%s",
                                   (evidence["address"],)).fetchone()
        return dict(address=address, name=name)


def save_draft(draft):
    with connect() as db:
        if not db.execute("SELECT 1 FROM discovery_selections WHERE address=%s", (draft["address"],)).fetchone():
            raise WorkspaceError(400, "Save this trader to your workspace before saving the draft.")
        if draft["revision"] == 0:
            result = db.execute("""
                INSERT INTO discovery_drafts(id,revision,address,name,budget_usd,entry_usd)
                VALUES (%(id)s,1,%(address)s,%(name)s,%(budget_usd)s,%(entry_usd)s)
                ON CONFLICT (id) DO NOTHING RETURNING revision
            """, draft)
        else:
            result = db.execute("""
                UPDATE discovery_drafts SET revision=revision+1, address=%(address)s,
                    name=%(name)s, budget_usd=%(budget_usd)s, entry_usd=%(entry_usd)s, updated_at=now()
                WHERE id=%(id)s AND revision=%(revision)s RETURNING revision
            """, draft)
        row = result.fetchone()
        if row is None:
            raise WorkspaceError(409, "This draft has changed. Reload your workspace before saving again.")
        return with_preview(dict(draft, revision=row[0]))


def save_settings(period, revision):
    with connect() as db:
        row = db.execute("UPDATE discovery_settings SET period=%s, revision=revision+1 "
                         "WHERE singleton AND revision=%s RETURNING revision", (period, revision)).fetchone()
        if row is None:
            raise WorkspaceError(409, "The period was changed elsewhere. Reload your workspace before saving.")
        return dict(period=period, revision=row[0])
