"""Stopped, nontrading read recovery. No HTTP entry point or private reactivation."""
from datetime import UTC, datetime, timedelta
from hashlib import sha256
import json

from psycopg.types.json import Jsonb

from polysia import execution_recovery, read_limits as limits
from polysia.account_access import Access, Identity


def fingerprint(record):
    return sha256(json.dumps(record, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def ancestry(traffic, source):
    lineage = traffic.get("lineage", [])
    if (len(set([*lineage, source])) != len(lineage) + 1
            or bool(lineage) != bool(traffic.get("recovered"))
            or bool(lineage) != bool(traffic.get("private_held"))):
        raise ValueError("Unverified recovery lineage.")
    return lineage, lineage[0] if lineage else source


def grants_at(db, origin, *, lock=True):
    grants = {}
    for lifetime, operation, wallet, actor, value in db.execute(
            "SELECT lifetime::text,operation::text,wallet,actor,evidence FROM account_access ORDER BY operation"
            + (" FOR UPDATE" if lock else "")):
        entry = Access.model_validate(value)
        if (lifetime, operation, wallet) != (origin, entry.operation, entry.wallet):
            raise ValueError("Inconsistent original access evidence.")
        grants[operation] = actor, value
    return grants


def verify_archive(db):
    """Replay the provider journals in the exact read-only snapshot exported to pg_dump."""
    source, traffic, now = db.execute("""SELECT instance_id::text,traffic,
        floor(extract(epoch FROM statement_timestamp())*1000)::bigint FROM schema_metadata CROSS JOIN read_policy""").fetchone()
    lineage, origin = ancestry(traffic, source)
    grants = grants_at(db, origin, lock=False)
    ledger = execution_recovery.ledger(db, lock=False)
    providers = {a["wallet"] for a in ledger["accounts"] if a["policy"]["environment"]=="provider"}
    for _, value in grants.values():
        if value["wallet"] in providers:
            if value["status"] not in ("expired", "rejected", "revoked"):
                raise ValueError("Close provider access and reconcile every grant before backup.")
            terminal(value, now)
    evidence = {k:[row for row in rows if row["wallet"] in providers] for k,rows in ledger.items()}
    execution_recovery.verify(db, evidence, origin, len(lineage), grants)


def terminal(value, sealed):
    """Only the source clock and the original grant can establish expiry."""
    entry = Access.model_validate(value)
    if entry.status in ("readable", "expired"):
        expiry = datetime.fromisoformat(entry.expires)
        if expiry.tzinfo is not None and expiry <= datetime(1970, 1, 1, tzinfo=UTC) + timedelta(milliseconds=sealed):
            if entry.status == "readable":
                entry.status = "expired"
                entry.revision += 1
            return entry.model_dump()
    if entry.status not in ("revoked", "rejected"):
        raise ValueError("Reconcile pending requests and revoke readable access or wait for verified expiry before sealing.")
    return value


def seal(*, stopped=None):
    """Fence the source before the recovery operator takes a final independent record."""
    with limits.locked(write=True) as (db, source, rev, caps, traffic, held, now):
        db.execute("SELECT pg_advisory_xact_lock(81074039)")
        active, unresolved, _ = limits.current(traffic, now)
        if held or active or now < traffic.get("last", 0):
            raise ValueError("Source unavailable or reads still outstanding.")
        if unresolved:
            digest = fingerprint(unresolved)
            if stopped is None or not stopped(source, digest):
                raise ValueError("Verify all readers stopped against the outstanding attempts.")
            # This stopped-source transaction also seals the installation. No
            # unknown response earns HTTP success, timeout or delivery credit.
            traffic.update(active={}, reconciled=dict(digest=digest, at=now, count=len(unresolved)))
            limits.update(db, traffic)
        lineage, origin = ancestry(traffic, source)
        grants = grants_at(db, origin)
        for operation, (actor, value) in grants.items():
            closed = terminal(value, now)
            if closed != value:
                db.execute("UPDATE account_access SET evidence=%s WHERE operation=%s", (Jsonb(closed), operation))
                grants[operation] = actor, closed
        changes = db.execute("""SELECT evidence FROM read_changes
                                 WHERE evidence->'request'->>'lifetime'=%s
                                 AND revision>(evidence->'request'->>'revision')::int
                                 ORDER BY revision""", (source,)).fetchall()
        ledger = execution_recovery.capture(db, origin, len(lineage), grants)
        db.execute("UPDATE read_policy SET held=true")
        return dict(source=source, execution=ledger, revision=rev, caps=caps.model_dump(), traffic=traffic, sealed=now,
                    access=[[a, row] for a, row in grants.values()], changes=[row[0] for row in changes])


def recover(record, target, trusted_digest, authorize):
    """The stopped operator must independently verify provenance, completeness and exclusive ownership."""
    with limits.locked(write=True) as (db, lifetime, revision, caps, old, held, now):
        db.execute("SELECT pg_advisory_xact_lock(81074039)")
        source = old.get("restored_from")
        if (not held or not source or lifetime != target or lifetime == source or not record
                or record.get("source") != source or fingerprint(record) != trusted_digest
                or not authorize(target, trusted_digest)):
            raise ValueError("Unverified recovery point.")
        traffic = record["traffic"]
        lineage, origin = ancestry(traffic, source)
        if (ancestry(old, source) != (lineage, origin) or target in lineage
                or old.get("recovered") != traffic.get("recovered")):
            raise ValueError("Record belongs to another restoration.")
        if (traffic.get("active") or record["sealed"] < old.get("last", 0)
                or record["sealed"] < traffic.get("last", 0) or now < record["sealed"]):
            raise ValueError("Unverified activity or clock.")
        # Only a contiguous sequence of tighter limits can survive this handoff.
        for value in record["changes"]:
            receipt = limits.LimitReceipt.model_validate(value)
            if receipt.resulting_revision <= revision:
                continue
            if (not receipt.committed or receipt.request.lifetime != source
                    or receipt.request.revision != revision or receipt.resulting_revision != revision+1
                    or receipt.before != caps or receipt.after.model_dump() != (
                        caps.model_dump() | receipt.request.change.model_dump(exclude_unset=True))
                    or any(v is not None and (w is None or w > v) for v, w in (
                        (caps.budget, receipt.after.budget), (caps.concurrency, receipt.after.concurrency)))):
                raise ValueError("Incomplete or wider restrictions.")
            revision, caps = receipt.resulting_revision, receipt.after
            db.execute("INSERT INTO read_changes VALUES (%s,%s,%s)",
                       (receipt.request.reference, revision, Jsonb(value)))
        if revision != record["revision"] or caps.model_dump() != record["caps"]:
            raise ValueError("Missing restrictions.")
        prior = grants_at(db, origin)
        grants = {}
        for actor, value in record["access"]:
            entry = Access.model_validate(value)
            previous = prior.pop(entry.operation, None)
            if not previous:
                raise ValueError("Final account connection absent from archive. Keep held and obtain a verified "
                                 "archive after the addition or replacement with its matching final record.")
            if actor != previous[0] or terminal(value, record["sealed"]) != value:
                raise ValueError("Unresolved access. Keep the installation held.")
            original = previous[1]
            if value != original:
                allowed = {"pending": ("rejected", "revoked", "expired"),
                           "readable": ("expired", "revoked"), "revoking": ("revoked",)}
                if (entry.status not in allowed.get(original["status"], ())
                        or entry.revision <= original["revision"]
                        or any(value[field] != original[field] for field in Identity.model_fields)):
                    raise ValueError("Access changed without original grant evidence.")
                db.execute("UPDATE account_access SET evidence=%s WHERE operation=%s",
                           (Jsonb(value), entry.operation))
            grants[entry.operation] = actor, value
        if prior:
            raise ValueError("Archived connection absent from final evidence. Keep held and verify removal "
                             "against a later archive with its matching final record.")
        execution_recovery.restore(db, origin, len(lineage), grants, record.get("execution"))
        if not authorize(target, trusted_digest):
            raise ValueError("Recovery ownership changed. Keep the installation held.")
        # Charge a full fresh window for any units outstanding at the seal.
        # An interrupted handoff can never increase the available amount.
        _, _, charges = limits.current(traffic, record["sealed"])
        recovered = dict(traffic, charges=[[now, r[1], r[2]] for r in charges],
                         waiting={}, last=now, applied=None, private_held=True, recovered=trusted_digest,
                         lineage=[*lineage, source])
        db.execute("UPDATE read_policy SET held=false,caps=%s,revision=%s,traffic=%s",
                   (Jsonb(caps.model_dump()), revision, Jsonb(recovered)))
