"""Keep the supervisor small. Only the single ASGI worker imports the application."""

from granian import Granian
from granian.constants import HTTPModes, Interfaces
from granian.http import HTTP1Settings


def launch(target, *, address="0.0.0.0", port=8000):
    Granian(
        target,
        factory=True,
        address=address,
        port=port,
        interface=Interfaces.ASGI,
        http=HTTPModes.http1,
        websockets=False,
        workers=1,
        backpressure=32,
        http1_settings=HTTP1Settings(header_read_timeout=4000, max_buffer_size=32768),
        log_enabled=False,
        log_access=False,
        workers_kill_timeout=7,
    ).serve()


if __name__ == "__main__":
    launch("polysia.web:installed")
