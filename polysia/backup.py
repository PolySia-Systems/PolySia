"""Private, consistent archive shared by the API and operator CLI."""

from contextlib import contextmanager
import hashlib
import os
import re
import subprocess
import sys
import tempfile

import psycopg

from polysia.backup_capacity import MIB, OPERATOR_MAX_BYTES
from polysia.backup_contract import CHECK, HEADER, MAX_BYTES
from polysia.storage_schema import TABLES
from polysia.foundation import connect, require_nontrading


class BackupBusy(RuntimeError):
    pass


def check_dump(output, size):
    """A successful pinned pg_dump must close the restriction it opened."""
    output.seek(len(HEADER))
    start = re.search(rb"(?m)^\\restrict ([A-Za-z0-9]+)$", output.read(512))
    output.seek(max(len(HEADER), size - 512))
    if not start or not output.read(512).endswith(
            b"\n-- PostgreSQL database dump complete\n--\n\n\\unrestrict " + start[1] + b"\n\n"):
        raise ValueError("Incomplete PostgreSQL dump.")


@contextmanager
def archive(*, operator=False, receipt=None):
    require_nontrading()
    limit = OPERATOR_MAX_BYTES if operator else MAX_BYTES
    with tempfile.TemporaryFile(mode="w+b") as output:
        with connect() as db:
            db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            if not db.execute("SELECT pg_try_advisory_xact_lock(81074027) "
                              "AND pg_try_advisory_xact_lock_shared(81074001)").fetchone()[0]:
                raise BackupBusy("Another backup or schema change is in progress. Try again shortly.")
            db.execute(CHECK)
            if not operator and db.execute("SELECT EXISTS(SELECT FROM account_access) OR EXISTS(SELECT FROM execution_accounts)").fetchone()[0]:
                raise BackupBusy("Account records require protected operator recovery.")
            if operator and db.execute("SELECT 1 FROM execution_accounts WHERE policy->>'environment'='provider' LIMIT 1").fetchone():
                from polysia.read_recovery import verify_archive
                verify_archive(db)
            if receipt is not None:
                # The start of this repeatable-read transaction is a conservative
                # cutoff, never the later time at which the dump finished.
                receipt["installation"],receipt["cutoff"] = db.execute("""
                    SELECT replace(instance_id::text,'-',''),floor(extract(epoch FROM transaction_timestamp()))::bigint
                    FROM schema_metadata""").fetchone()
            snapshot = db.execute("SELECT pg_export_snapshot()").fetchone()[0]
            args = ["prlimit", f"--fsize={limit}", "--", "/opt/pgclient/pg_dump",
                    "--dbname=polysia", "--no-owner", "--no-privileges", "--strict-names",
                    "--lock-wait-timeout=5s", "--snapshot", snapshot]
            args.extend("--table=public." + name for name in TABLES)
            output.write(HEADER)
            output.flush()
            subprocess.run(args, stdout=output, stderr=subprocess.DEVNULL, check=True, timeout=90,
                           env=dict(os.environ, LD_LIBRARY_PATH="/opt/pgclient/lib", PGCONNECT_TIMEOUT="3"))
        size = output.tell()
        if not len(HEADER) < size < limit:
            raise ValueError(f"Archive size outside the supported {limit // MIB} MiB limit.")
        check_dump(output, size)
        output.seek(0)
        yield output, size


if __name__ == "__main__":
    try:
        receipt = {}
        with archive(operator=True,receipt=receipt) as (stream, size):
            checksum = hashlib.sha256()
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                checksum.update(block)
                if sys.stdout.buffer.write(block) != len(block):
                    raise OSError("Short archive write")
            sys.stdout.buffer.flush()
            if stream.tell() != size:
                raise OSError("Short archive read")
            if sys.argv[1:] == ["--receipt"]:
                print(f"PolySia-Backup {size} {checksum.hexdigest()} {receipt['installation']} {receipt['cutoff']}",
                      file=sys.stderr, flush=True)
    except (OSError, ValueError, RuntimeError, psycopg.Error, subprocess.SubprocessError) as error:
        sys.exit(f"Backup unavailable ({type(error).__name__}). Check readiness, space and the {OPERATOR_MAX_BYTES // MIB} MiB operator limit.")
