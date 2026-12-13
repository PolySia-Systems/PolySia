"""Download a private database archive through the loopback owner workspace."""

import hashlib
import json
import subprocess
from threading import BoundedSemaphore
from time import monotonic

import psycopg

from polysia.backup import BackupBusy, archive
from polysia.backup_capacity import capacity_warning
from polysia.workspace_http import local_host, same_workspace_origin

DOWNLOAD = BoundedSemaphore(1)


def reply_error(handler, status, message):
    handler.reply(status, "application/json; charset=utf-8", json.dumps({"error":message}).encode())


def download(handler, method):
    if method != "POST":
        return reply_error(handler, 405, "Use the authorized POST /operations/backup request or the host backup command.")
    if not same_workspace_origin(handler.headers, local_host(handler.headers)):
        return reply_error(handler, 403, "Use the same local PolySia workspace to download a backup.")
    if (handler.path != "/operations/backup" or handler.headers.get("Transfer-Encoding")
            or handler.headers.get_all("Content-Length", []) != ["0"]):
        return reply_error(handler, 400, "The backup request must have an empty body and no parameters.")
    if not DOWNLOAD.acquire(blocking=False):
        return reply_error(handler, 409, "A backup download is in progress. Try again after it finishes.")
    sent = False
    try:
        with archive() as (stream, size):
            checksum = hashlib.file_digest(stream, "sha256").hexdigest()
            stream.seek(0)
            handler.send_response(200)
            handler.send_header("Content-Type", "application/octet-stream")
            handler.send_header("Content-Disposition", f'attachment; filename="polysia-{checksum}.sql"')
            handler.send_header("X-Backup-SHA256", checksum)
            handler.send_header("Cache-Control", "private, no-store")
            handler.send_header("X-Content-Type-Options", "nosniff")
            warning = capacity_warning(size)
            if warning:
                handler.send_header("X-Backup-Capacity-Warning", warning)
            handler.send_header("Content-Length", str(size))
            sent = True
            handler.end_headers()
            deadline = monotonic() + 120
            while chunk := stream.read(65536):
                remaining = deadline - monotonic()
                if remaining <= 0:
                    raise TimeoutError("Transfer deadline exceeded")
                handler.connection.settimeout(min(10, remaining))
                handler.wfile.write(chunk)
    except BackupBusy as error:
        reply_error(handler, 409, str(error))
    except (OSError, psycopg.Error, RuntimeError, ValueError, subprocess.SubprocessError) as error:
        handler.log_message("Backup interrupted (%s)", type(error).__name__)
        if not sent:
            reply_error(handler, 503, "Backup unavailable. Check storage, workspace compatibility and free space, then retry.")
    finally:
        DOWNLOAD.release()
