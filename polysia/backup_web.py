"""Download a private database archive through the loopback owner workspace."""

import hashlib
import json
import re
import subprocess
from threading import BoundedSemaphore
from time import monotonic

import psycopg

from polysia.backup import BackupBusy, archive

DOWNLOAD = BoundedSemaphore(1)


def reply_error(handler, status, message):
    handler.reply(status, "application/json; charset=utf-8", json.dumps({"error":message}).encode())


def download(handler, method):
    if method != "POST":
        return reply_error(handler, 405, "Use Download backup in Operations.")
    hosts = handler.headers.get_all("Host", [])
    origins = handler.headers.get_all("Origin", [])
    if (len(hosts) != 1 or not re.fullmatch(r"(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?", hosts[0], re.I)
            or len(origins) != 1 or origins[0].lower() != "http://" + hosts[0].lower()):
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
