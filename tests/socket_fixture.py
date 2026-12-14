"""Exercise the installed launch policy with a controlled, slow workspace read."""

from contextlib import contextmanager
import tempfile
import sys
import time

from polysia import backup_web, diagnostics, monitoring, server, web
from polysia.api import research
from tests.discovery_preview import SETTINGS

records = []


class Sink:
    def force_flush(self, **kwargs):
        print("flushed", [event["reference"] for event in records], flush=True)
        return True


def enable(_):
    diagnostics._export_record = records.append
    return (Sink(),)


def read():
    print("reading", flush=True)
    time.sleep(0.65)
    return SETTINGS


@contextmanager
def archive():
    with tempfile.TemporaryFile() as output:
        size = 16 * 1024 * 1024
        output.truncate(size)
        yield output, size


def fixture():
    backup_web.archive = archive
    monitoring.enable = enable
    app = web.installed()
    app.dependency_overrides[research.snapshot] = lambda: read
    return app


if __name__ == "__main__":
    server.launch("tests.socket_fixture:fixture", address="127.0.0.1", port=int(sys.argv[1]))
