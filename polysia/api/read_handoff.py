"""Short local rendezvous for an existing read grant on the protected installation."""
from pathlib import Path
import re
import socket
from time import monotonic, sleep


def endpoint(directory: Path, code: str):
    if not re.fullmatch("[a-f0-9]{8}", code):
        raise ValueError
    return str(directory / ("read-" + code))


def receive(owner, operation, active):
    """No browser or disk carries the signer. Hold only a bounded, single-flight request."""
    address = endpoint(owner.directory, operation[:8])
    deadline = monotonic() + 90
    if not owner.read_slot.acquire(blocking=False):
        raise ValueError
    try:
        with socket.socket(socket.AF_UNIX) as server:
            server.bind(address)
            try:
                server.listen(1)
                server.settimeout(.5)
                while active() and monotonic() < deadline:
                    try:
                        channel, _ = server.accept()
                    except TimeoutError:
                        continue
                    with channel:
                        if not active() or monotonic() >= deadline:
                            raise ValueError
                        channel.sendall(b"ready\n")
                        channel.settimeout(.5)
                        raw = bytearray()
                        while active() and monotonic() < deadline and len(raw) < 68:
                            try:
                                chunk = channel.recv(68-len(raw))
                            except TimeoutError:
                                continue
                            if not chunk:
                                break
                            raw.extend(chunk)
                            if b"\n" in raw:
                                break
                        if (not active() or monotonic() >= deadline
                                or not re.fullmatch(rb"(?:0x)?[0-9a-fA-F]{64}\n", raw)):
                            raise ValueError
                        channel.sendall(b"received\n")
                        return raw[:-1].decode("ascii")
                raise ValueError
            finally:
                Path(address).unlink(missing_ok=True)
    finally:
        owner.read_slot.release()


def deliver(directory, target, code, source, reply):
    """The CLI receives the secret exclusively on the already verified SSH input stream."""
    if not re.fullmatch("[a-f0-9]{32}", target) or (directory/"installation").read_text() != target:
        raise ValueError
    address = endpoint(directory, code)
    with socket.socket(socket.AF_UNIX) as channel:
        channel.settimeout(4)
        for attempt in range(20):
            try:
                channel.connect(address)
                break
            except (FileNotFoundError, ConnectionRefusedError):
                # The socket name becomes visible just before listen().
                if attempt == 19:
                    raise
                sleep(.1)
        with channel.makefile("rb") as stream:
            if stream.readline(16) != b"ready\n":
                raise ValueError
            reply("ready", flush=True)
            data = source.readline(69)
            if not re.fullmatch(rb"(?:0x)?[0-9a-fA-F]{64}\r?\n", data):
                raise ValueError
            channel.sendall(data.rstrip(b"\r\n") + b"\n")
            del data
            if stream.readline(16) != b"received\n":
                raise ValueError
            reply("review", flush=True)
