"""Stopped, nontrading read recovery. No HTTP entry point or private reactivation."""
from hashlib import sha256
import json

from psycopg.types.json import Jsonb

from polysia import execution_recovery, read_limits as limits
from polysia.account_access import Access


def fingerprint(record):
    return sha256(json.dumps(record, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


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
        grants = db.execute("""SELECT actor, evidence FROM account_access
                                WHERE lifetime=%s ORDER BY operation""", (source,)).fetchall()
        changes = db.execute("""SELECT evidence FROM read_changes
                                 WHERE evidence->'request'->>'lifetime'=%s
                                 AND revision>(evidence->'request'->>'revision')::int
                                 ORDER BY revision""", (source,)).fetchall()
        ledger = execution_recovery.capture(db,source)
        db.execute("UPDATE read_policy SET held=true")
        return dict(source=source, execution=ledger, revision=rev, caps=caps.model_dump(), traffic=traffic, sealed=now,
                    access=[[a, row] for a, row in grants], changes=[row[0] for row in changes])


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
        prior = {str(ref): (actor, row) for ref, actor, row in db.execute(
            "SELECT operation, actor, evidence FROM account_access WHERE lifetime=%s", (source,))}
        for actor, value in record["access"]:
            entry = Access.model_validate(value)
            original = prior.pop(entry.operation, None)
            if (not original or original[0] != actor or original[1]["wallet"] != entry.wallet
                    or original[1]["session"] != entry.session or entry.revision < original[1]["revision"]
                    or entry.status not in ("revoked", "expired", "rejected")):
                raise ValueError("Unresolved access. Keep the installation held.")
            db.execute("UPDATE account_access SET evidence=%s WHERE lifetime=%s AND operation=%s",
                       (Jsonb(value), source, entry.operation))
        execution_recovery.restore(db, source, record.get("execution"))
        if prior or not authorize(target, trusted_digest):
            raise ValueError("Incomplete access history or ownership changed.")
        # Charge a full fresh window for any units outstanding at the seal.
        # An interrupted handoff can never increase the available amount.
        _, _, charges = limits.current(traffic, record["sealed"])
        recovered = dict(traffic, charges=[[now, r[1], r[2]] for r in charges],
                         waiting={}, last=now, applied=None, private_held=True, recovered=trusted_digest)
        db.execute("UPDATE read_policy SET held=false,caps=%s,revision=%s,traffic=%s",
                   (Jsonb(caps.model_dump()), revision, Jsonb(recovered)))
