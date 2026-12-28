"""One private streaming transfer per application process."""

import asyncio
from contextlib import ExitStack
import hashlib
import subprocess
from threading import BoundedSemaphore

from fastapi.responses import StreamingResponse
import psycopg

from polysia.backup import BackupBusy, archive
from polysia.backup_capacity import OPERATOR_BACKUP, capacity_warning
from polysia.errors import Failure, WorkspaceError


WRITE_SECONDS = 10
TRANSFER_SECONDS = 120
DOWNLOAD = BoundedSemaphore(1)


class Transfer(StreamingResponse):
    def __init__(self, resources, stream, headers):
        self.resources = resources
        super().__init__(
            iter(lambda: stream.read(65536), b""), media_type="application/octet-stream", headers=headers
        )

    async def __call__(self, scope, receive, send):
        async def bounded(message):
            active = scope.get("state", {}).get("owner_active")
            if active and not active():
                raise ConnectionAbortedError("Workspace session ended")
            async with asyncio.timeout(WRITE_SECONDS):
                await send(message)

        try:
            async with asyncio.timeout(TRANSFER_SECONDS):
                await super().__call__(scope, receive, bounded)
        finally:
            self.resources.close()


def download():
    if not DOWNLOAD.acquire(blocking=False):
        raise WorkspaceError(Failure.CONFLICT, "A backup download is in progress.")
    with ExitStack() as resources:
        resources.callback(DOWNLOAD.release)
        try:
            stream, size = resources.enter_context(archive())
            checksum = hashlib.file_digest(stream, "sha256").hexdigest()
            stream.seek(0)
            headers = {
                "Content-Disposition": f'attachment; filename="polysia-{checksum}.sql"',
                "X-Backup-SHA256": checksum,
                "Content-Length": str(size),
                "Cache-Control": "private, no-store",
            }
            if warning := capacity_warning(size):
                headers["X-Backup-Capacity-Warning"] = warning
            return Transfer(resources.pop_all(), stream, headers)
        except BackupBusy as error:
            raise WorkspaceError(Failure.CONFLICT, str(error)) from None
        except OSError, psycopg.Error, RuntimeError, ValueError, subprocess.SubprocessError:
            raise WorkspaceError(
                Failure.UNAVAILABLE, f"Backup unavailable. Check storage and readiness. For larger archives use {OPERATOR_BACKUP}."
            ) from None
