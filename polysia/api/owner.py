"""Private, one-use enrollment from the authenticated installation console.

Only hashes of short-lived passcodes and sessions exist in the app container.
They never enter the database, its backups, image layers or the worker.
"""
from contextlib import contextmanager
from dataclasses import dataclass
import fcntl
import hashlib
from ipaddress import ip_address
import json
import os
from pathlib import Path
import re
import secrets
from tempfile import NamedTemporaryFile
from time import monotonic, time
from typing import Annotated, Literal

from pydantic import Field

from polysia import STABLE_VERSION
from polysia.value_types import Strict

DIRECTORY = Path("/tmp/polysia-owner")
LIFETIME = 3600
FRESH = 300
Version = Annotated[str, Field(pattern=STABLE_VERSION)]


class SignIn(Strict):
    installation: Annotated[str, Field(pattern="^[0-9a-f]{32}$")]
    code: Annotated[str, Field(pattern="^[0-9a-f]{16}$", repr=False)]


class SignedIn(Strict):
    version: Version
    installation: Annotated[str, Field(pattern="^[0-9a-f]{32}$")]
    bearer: Annotated[str, Field(pattern="^[0-9a-f]{64}$", repr=False)]
    lifetime: Literal[LIFETIME]


class SignedOut(Strict):
    signed_out: Literal[True]


def digest(value):
    return hashlib.sha256(value.encode("ascii")).hexdigest()


@contextmanager
def locked(directory, *, write=True):
    directory.mkdir(mode=0o700, exist_ok=True)
    metadata = directory.lstat()
    if (metadata.st_mode & 0o177777) != 0o40700 or metadata.st_uid != os.getuid():
        raise PermissionError("Invalid owner directory")
    with (directory / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        path = directory / "access"
        state = json.loads(path.read_bytes()) if path.exists() else {}
        yield state
        if not write:
            return
        with NamedTemporaryFile(dir=directory, delete=False) as file:
            file.write(json.dumps(state).encode())
        os.replace(file.name, path)


def issue(directory=DIRECTORY, *, reset=False):
    with locked(directory) as state:
        target = state["installation"]
        if reset:
            state["generation"] = secrets.token_hex(16)
            state.pop("challenge", None)
            return target
        code = secrets.token_hex(8)
        state["challenge"] = [digest(code), monotonic(), 5]
        return target, code


@dataclass(frozen=True)
class Session:
    generation: str
    started: float
    host: str


class Owner:
    def __init__(self, installation, directory=DIRECTORY):
        self.installation = installation
        self.directory = directory
        self.sessions = {}
        with locked(directory) as state:
            # The protected launcher can inspect this non-secret marker while stopped.
            with NamedTemporaryFile(dir=directory, delete=False) as marker:
                marker.write(installation.encode("ascii"))
            os.replace(marker.name, directory / "installation")
            state.clear()
            state.update(installation=installation, generation=secrets.token_hex(16))

    def sign_in(self, body, host):
        with locked(self.directory) as state:
            challenge = state.get("challenge")
            if not challenge or state["installation"] != body.installation or body.installation != self.installation:
                return None
            expected, created, attempts = challenge
            now = monotonic()
            if not 0 <= now - created < 120 or attempts <= 0:
                state.pop("challenge")
                return None
            if not secrets.compare_digest(expected, digest(body.code)):
                challenge[2] -= 1
                return None
            state.pop("challenge")
            bearer = secrets.token_hex(32)
            self.sessions = {key: value for key, value in self.sessions.items()
                             if value.generation == state["generation"] and 0 <= now-value.started < LIFETIME}
            if len(self.sessions) >= 16:
                self.sessions.pop(next(iter(self.sessions)))
            self.sessions[digest(bearer)] = Session(state["generation"], now, host)
            from polysia.foundation import product_version
            return SignedIn(installation=self.installation, bearer=bearer, lifetime=LIFETIME, version=product_version())

    def verify(self, headers, *, fresh=False):
        tokens = headers.getlist("authorization")
        if len(tokens) != 1 or not re.fullmatch("Bearer [0-9a-f]{64}", tokens[0]):
            return False
        session = self.sessions.get(digest(tokens[0][7:]))
        if (not session or session.host != headers.get("host")
                or headers.getlist("x-polysia-installation") != [self.installation]
                or not 0 <= monotonic() - session.started < (FRESH if fresh else LIFETIME)):
            return False
        state = json.loads((self.directory / "access").read_bytes())
        return state.get("generation") == session.generation and state.get("installation") == self.installation

    def sign_out(self):
        issue(self.directory, reset=True)
        self.sessions.clear()


class HostObservation(Strict):
    observed: int | None
    ipv4: str | None
    ipv6: str | None
    worker_revision: str | None
    uptime_seconds: int | None
    disk_free: int | None
    memory_available: int | None


HOST_SAMPLE = Path("/dev/shm/polysia-host")


def host_observation(installation, path=HOST_SAMPLE):
    try:
        with path.open("rb") as stream:
            raw = json.loads(stream.read(1025))
        if raw.pop("installation") == installation and 0 <= time()-raw["observed"] < 3600:
            for family in (4, 6):
                value = raw["ipv" + str(family)]
                if value is not None and ip_address(value).version != family:
                    raise ValueError
            return HostObservation.model_validate(raw)
    except (OSError, KeyError, TypeError, ValueError):
        pass
    return HostObservation(observed=None, ipv4=None, ipv6=None, worker_revision=None,
                           uptime_seconds=None, disk_free=None, memory_available=None)


def publish_host(data):
    target = data.pop("installation")
    with locked(DIRECTORY, write=False) as state:
        if state.get("installation") != target:
            raise ValueError("Host observation is for another installation.")
        sample = HostObservation.model_validate(data)
        with NamedTemporaryFile(dir=HOST_SAMPLE.parent, delete=False) as file:
            file.write(json.dumps(dict(sample.model_dump(), installation=target)).encode())
        os.replace(file.name, HOST_SAMPLE)


if __name__ == "__main__":
    import sys

    if sys.argv[1:] == ["observe"]:
        publish_host(json.loads(sys.stdin.buffer.read(1025)))
    elif sys.argv[1:] == ["revoke"]:
        issue(reset=True)
        print("Workspace sessions revoked. Trading grants and pending orders are unchanged.")
    elif sys.argv[1:] == ["issue"]:
        print(*issue())
    else:
        sys.exit("Use issue or revoke on the protected installation console.")
