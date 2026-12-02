"""Create the same private, consistent Shadow archive for the owner UI and offline operator CLI."""

from contextlib import contextmanager
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile

import psycopg

from polysia.backup_contract import CHECK, HEADER, MAX_BYTES, TABLES
from polysia.foundation import connect, validate_mode


class BackupBusy(RuntimeError):
    pass


@contextmanager
def archive():
    validate_mode()
    with tempfile.TemporaryFile(mode="w+b") as output:
        with connect() as db:
            db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            if not db.execute("SELECT pg_try_advisory_xact_lock(81074027) "
                              "AND pg_try_advisory_xact_lock_shared(81074001)").fetchone()[0]:
                raise BackupBusy("Another backup or schema change is in progress. Try again shortly.")
            db.execute(CHECK)
            optional = [row[0] for row in db.execute(
                "SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace "
                "AND relname IN ('watched_wallets','shadow_joint_replays') ORDER BY relname")]
            snapshot = db.execute("SELECT pg_export_snapshot()").fetchone()[0]
            args = ["prlimit", f"--fsize={MAX_BYTES}", "--", "/opt/pgclient/pg_dump",
                    "--dbname=polysia", "--no-owner", "--no-privileges", "--strict-names",
                    "--lock-wait-timeout=5s", "--snapshot", snapshot]
            args.extend("--table=public." + name for name in (*TABLES, *optional))
            output.write(HEADER)
            output.flush()
            subprocess.run(args, stdout=output, stderr=subprocess.DEVNULL, check=True, timeout=90,
                           env=dict(os.environ, LD_LIBRARY_PATH="/opt/pgclient/lib", PGCONNECT_TIMEOUT="3"))
        size = output.tell()
        if not len(HEADER) < size < MAX_BYTES:
            raise ValueError("Archive size outside the supported 256 MiB limit.")
        output.seek(0)
        checksum = hashlib.file_digest(output, "sha256").hexdigest()
        output.seek(0)
        yield output, size, checksum


if __name__ == "__main__":
    try:
        with archive() as (stream, _, _):
            shutil.copyfileobj(stream, sys.stdout.buffer, length=65536)
    except (OSError, ValueError, RuntimeError, psycopg.Error, subprocess.SubprocessError) as error:
        sys.exit(f"Backup unavailable ({type(error).__name__}). Check database readiness, supported schema and space.")

