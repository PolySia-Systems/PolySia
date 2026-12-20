"""Bounded host diagnostics for the ordinary operator, using only the standard library."""

from contextlib import contextmanager
import os
import re
from threading import Thread


@contextmanager
def diagnostic_tail():
    """Drain stderr without blocking the child or retaining unbounded output."""
    read_fd, write_fd = os.pipe()
    tail = bytearray()

    def drain(reader):
        with reader:
            while chunk := reader.read(4096):
                tail.extend(chunk)
                del tail[:-8192]

    thread = Thread(target=drain, args=(os.fdopen(read_fd, "rb"),))
    thread.start()
    try:
        with os.fdopen(write_fd, "wb") as writer:
            yield writer, tail
    finally:
        thread.join()


def initializer_failure(project, tail):
    # Only the initializer's finite messages can reach the terminal. Compose may
    # include provider text, paths or arbitrary container output on the same stream.
    lines = bytes(tail).splitlines()
    for line in reversed(lines):
        match = re.fullmatch(rb"Database operation failed \(([0-9A-Z]{5}|connection)\)\. Check service status and retry\.", line)
        if match:
            state = match[1].decode("ascii")
            if state == "57014":
                return (f"Database initialization was canceled (SQLSTATE {state}). Check for an exclusive "
                        "schema maintenance lock. Let its owner finish before repeating Quick Install.\n"
                        f"docker compose --project-name {project} exec -T --user postgres db psql -X -d polysia "
                        "-c \"SELECT pid, mode FROM pg_locks WHERE relation = 'public.schema_metadata'::regclass "
                        "AND granted AND mode = 'AccessExclusiveLock'\"")
            cause = "Database connection failed" if state == "connection" else f"Database initialization failed (SQLSTATE {state})"
            return f"{cause}. Inspect the database with docker compose --project-name {project} logs --tail 60 db."
        if line == b"Unsupported or incomplete workspace. Check the matching release and recovery tools.":
            return ("The installed storage schema is incompatible with this release. Preserve the existing "
                    "workspace and use its matching release or a verified backup and the recovery guide.")
        if line in (b"Workspace update in progress. Retry after Operations verifies the release.",
                    b"Workspace update recovery in progress. Check Operations."):
            return "A release update holds the workspace. Check Software update in Operations before retrying."
    return (f"The storage initializer exited without a recognized diagnostic. Inspect the database with "
            f"docker compose --project-name {project} logs --tail 60 db and verify the installed schema.")
