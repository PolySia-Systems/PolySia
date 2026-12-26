"""Durable bookmark identities and revision-checked local writes."""

from uuid import UUID

from polysia.errors import Failure, WorkspaceError
from polysia.foundation import connect


def create_schema(db):
    # Retain only used UUIDs after deletion. A delayed create cannot resurrect a bookmark.
    db.execute("CREATE TABLE watch_identities (id uuid PRIMARY KEY)")
    db.execute("""
        CREATE TABLE watched_wallets (
            id uuid PRIMARY KEY,
            address text UNIQUE NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),
            label text NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
            revision integer NOT NULL DEFAULT 1 CHECK (revision > 0)
        )
    """)


def list_wallets():
    with connect() as db:
        return [{"id": str(key), "address": address, "label": label, "revision":revision}
                for key, address, label, revision in db.execute("SELECT id,address,label,revision FROM watched_wallets ORDER BY label,id")]


def create_wallet(bookmark):
    with connect() as db:
        if not db.execute("INSERT INTO watch_identities VALUES (%s) ON CONFLICT DO NOTHING RETURNING id",
                          (bookmark.id,)).fetchone():
            raise WorkspaceError(Failure.CONFLICT, "This bookmark identity has already been used.")
        if not db.execute("""
            INSERT INTO watched_wallets (id,address,label) VALUES (%s,%s,%s)
            ON CONFLICT(address) DO NOTHING RETURNING id
        """, (bookmark.id, bookmark.address, bookmark.label)).fetchone():
            raise WorkspaceError(Failure.CONFLICT, "This address is already watched.")
    return bookmark.model_dump() | {"revision":1}


def rename_wallet(bookmark):
    with connect() as db:
        row = db.execute("""
            UPDATE watched_wallets SET label=%s, revision=revision+1
            WHERE id=%s AND address=%s AND revision=%s RETURNING revision
        """, (bookmark.label, bookmark.id, bookmark.address, bookmark.revision)).fetchone()
        if not row:
            raise WorkspaceError(Failure.CONFLICT, "Refresh the saved bookmark before renaming it.")
    return bookmark.model_dump() | {"revision":row[0]}


def remove_wallet(bookmark):
    with connect() as db:
        row = db.execute("SELECT address,revision FROM watched_wallets WHERE id=%s FOR UPDATE",
                         (bookmark.id,)).fetchone()
        if not row:
            return {"removed":False}
        if row != (bookmark.address, bookmark.revision):
            raise WorkspaceError(Failure.CONFLICT, "Refresh the saved bookmark before removing it.")
        removed = db.execute("DELETE FROM watched_wallets WHERE id=%s RETURNING id", (bookmark.id,)).fetchone()
        return {"removed":removed is not None}


def key_value(fields):
    try:
        if set(fields) == {"id"}:
            return UUID(str(fields["id"]))
    except ValueError:
        pass
    raise WorkspaceError(Failure.INVALID, "Choose one saved wallet.")


def saved_wallet(fields):
    key = key_value(fields)
    with connect() as db:
        row = db.execute("SELECT address,label,revision FROM watched_wallets WHERE id=%s", (key,)).fetchone()
    if not row:
        raise WorkspaceError(Failure.ABSENT, "This watched wallet is unavailable.")
    return {"id":str(key), "address":row[0], "label":row[1], "revision":row[2]}
