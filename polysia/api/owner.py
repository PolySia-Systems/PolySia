"""Private, one-use enrollment from the authenticated installation console.

Only hashes of short-lived passcodes and sessions exist in the app container.
They never enter the database, its backups, image layers or the worker.
"""
from contextlib import contextmanager
from dataclasses import dataclass, field
import fcntl
import hashlib
from ipaddress import ip_address
import json
import os
from pathlib import Path
import re
import secrets
from tempfile import NamedTemporaryFile
from threading import Lock
from time import monotonic, time
from typing import Annotated, Literal

from pydantic import Field, model_validator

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


SessionRef = Annotated[str, Field(pattern="^[0-9a-f]{32}$")]


class SessionTarget(Strict):
    reference: SessionRef
    current: bool


class ActiveSession(SessionTarget):
    age_seconds: Annotated[int, Field(ge=0, lt=LIFETIME)]


class ActiveSessions(Strict):
    sessions: Annotated[list[ActiveSession], Field(min_length=1, max_length=16)]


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
            state.pop("connection", None)
            return target
        code = secrets.token_hex(8)
        state["challenge"] = [digest(code), monotonic(), 5]
        return target, code


@dataclass(frozen=True)
class Session:
    generation: str
    started: float
    host: str
    reference: str = field(default_factory=lambda: secrets.token_hex(16))


class Owner:
    def __init__(self, installation, directory=DIRECTORY):
        self.installation = installation
        self.directory = directory
        self.sessions = {}
        self.read_slot = Lock()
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
            handoff = state.get("connection")
            if handoff and all(s.reference != handoff.get("initiator") for s in self.sessions.values()):
                state.pop("connection")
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

    def session(self, headers):
        return self.sessions[digest(headers["authorization"][7:])]

    def _active(self, headers):
        # Caller holds owner_commit. Never use a bearer digest as a display identifier.
        caller = digest(headers["authorization"][7:])
        generation = self.sessions[caller].generation
        now = monotonic()
        for key, session in self.sessions.items():
            age = now - session.started
            if session.generation == generation and 0 <= age < LIFETIME:
                yield key, ActiveSession(reference=session.reference, current=key == caller,
                                         age_seconds=int(age))

    def active_sessions(self, headers):
        entries = [item for _, item in self._active(headers)]
        if not any(item.current for item in entries):
            return None
        return ActiveSessions(sessions=entries)

    def end_session(self, headers, target):
        active = list(self._active(headers))
        if not any(item.current for _, item in active):
            return False
        for key, item in active:
            if target.reference == item.reference and target.current == item.current:
                del self.sessions[key]
                return True
        return False

    def sign_out(self):
        issue(self.directory, reset=True)
        self.sessions.clear()

    def panel(self,headers,operation):
        if not self.verify(headers,fresh=True):
            raise ValueError("Sign in again before connecting.")
        return digest(operation+" "+headers["authorization"])


def pickup(target,revision,directory=DIRECTORY,*,confirm=None):
    """Only the fixed SSH operation may claim the pending request for local input."""
    with locked(directory) as state:
        entry = state.get("connection")
        if (not entry or entry["claimed"] != (confirm is not None) or entry.get("accepted")
                or state.get("installation")!=target or monotonic() >= entry.get("until", 0)
                or entry["request"]["release"]!=revision
                or entry["request"]["lifetime"].replace("-","")!=target
                or entry["request"]["expires_ms"]<=time()*1000):
            raise ValueError("Return to Accounts and request a new connection.")
        if confirm is not None:
            if digest(json.dumps(entry["request"]) + "\n") != confirm:
                raise ValueError("The launch request changed.")
            entry["accepted"] = True
        else:
            entry["claimed"] = True
        return entry["request"]


class HostCpu(Strict):
    busy: Annotated[int, Field(ge=0)]
    total: Annotated[int, Field(gt=0)]
    elapsed_ms: Annotated[int, Field(gt=0, le=2000)]

    @model_validator(mode="after")
    def consistent(self):
        if self.busy > self.total:
            raise ValueError("Invalid host counters.")
        return self


class HostObservation(Strict):
    observed: int | None
    ipv4: str | None
    ipv6: str | None
    worker_revision: str | None
    uptime_seconds: int | None
    disk_free: int | None
    memory_available: int | None
    disk_total: Annotated[int, Field(gt=0)] | None = None
    memory_total: Annotated[int, Field(gt=0)] | None = None
    cpu: HostCpu | None = None
    remaining_ms: Annotated[int, Field(ge=0, le=120000)] = 0

    @model_validator(mode="after")
    def bounded(self):
        for free, total in ((self.disk_free, self.disk_total), (self.memory_available, self.memory_total)):
            if free is not None and (free < 0 or (total is not None and free > total)):
                raise ValueError("Invalid host capacity.")
        return self


HOST_SAMPLE = Path("/dev/shm/polysia-host")


def host_observation(installation, path=HOST_SAMPLE):
    try:
        with path.open("rb") as stream:
            raw = json.loads(stream.read(1025))
        age = time() - raw["observed"]
        if raw.pop("installation") == installation and 0 <= age < 120:
            raw["remaining_ms"] = int((120 - age) * 1000)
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


def settings_recovery(db, confirmation=None):
    """Review a broken singleton or restore its immediately preceding typed settings."""
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
    from psycopg.types.json import Jsonb
    from polysia import foundation
    from polysia.api.models import Preferences, SettingsChange
    from polysia.storage_schema import DEFAULT_PREFERENCES

    foundation.require_nontrading()
    status = foundation.storage_status(db)
    if not status["ready"] and not (status.get("error")=="schema_uninitialized"
                                    and status.get("components")==["discovery_settings"]):
        raise ValueError("Check workspace recovery first")
    identity = foundation.database_instance(db)
    statement = """SELECT revision,period,preferences,change_record FROM discovery_settings WHERE singleton"""
    revision, period, preferences, change = db.execute(
        statement if confirmation is None else statement+" FOR UPDATE NOWAIT").fetchone() or ()
    if not isinstance(preferences,dict) or preferences.keys()-Preferences.model_fields.keys():
        raise ValueError("Incompatible preference schema")

    def valid(raw):
        if not DEFAULT_PREFERENCES.keys() <= raw.keys():
            return False
        try:
            values = Preferences.model_validate(raw)
            ZoneInfo(values.time_zone)
        except (ValueError,ZoneInfoNotFoundError):
            return False
        return True

    release = foundation.installed_release()["source_revision"]
    if not release:
        raise ValueError("An installed release is required")
    report = dict(installation=identity,release=release,revision=revision)
    if valid(preferences):
        if confirmation is not None:
            raise ValueError("No current fault")
        return dict(report,status="valid")
    prior = SettingsChange.model_validate(change).previous
    restore = change["previous"]["preferences"]
    if prior.revision+1!=revision or revision>=2147483647 or not valid(restore):
        raise ValueError("No compatible checkpoint")
    # JSON booleans and numbers can compare equal in Python, even inside a layout.
    changes = sorted(key for key in preferences.keys()|restore.keys()
                     if key not in preferences or key not in restore or
                     json.dumps(preferences[key],sort_keys=True)!=json.dumps(restore[key],sort_keys=True))
    if prior.period!=period:
        changes.append("period")
    review = foundation.control_stamp(db,"settings-recovery",revision,[release,period,preferences,change])
    if confirmation is None:
        return dict(report,status="review",previous=prior.revision,replace=changes,review=review)
    if confirmation!=review:
        raise ValueError("Review changed")
    # Never carry damaged values or the old command receipt into a new revision.
    db.execute("""UPDATE discovery_settings SET period=%s,preferences=%s,revision=revision+1,
               change_record=NULL WHERE singleton""",(prior.period,Jsonb(restore)))
    if not foundation.storage_status(db)["ready"]:
        raise ValueError("Storage still unavailable")
    return dict(installation=identity,release=release,status="restored",revision=revision+1,source=prior.revision)


def settings_console(confirmation=None):
    import psycopg
    from polysia.foundation import connect

    try:
        with connect() as db:
            if confirmation is None:
                db.execute("SET TRANSACTION READ ONLY")
            result = settings_recovery(db,confirmation)
    except (OSError,ValueError,psycopg.Error):
        # Validation errors may include arbitrary damaged settings and database details.
        raise SystemExit("Cannot verify recovery. Inspect the installation and run settings-check again. "
                         "If no compatible checkpoint exists, follow docs/recovery.md.") from None
    print(json.dumps(result,sort_keys=True))


if __name__ == "__main__":
    import sys

    if sys.argv[1:] == ["settings-check"]:
        settings_console()
    elif len(sys.argv)==3 and sys.argv[1]=="settings-restore" and re.fullmatch("[0-9a-f]{64}",sys.argv[2]):
        settings_console(sys.argv[2])
    elif sys.argv[1:] == ["--help"]:
        print("Protected console: issue | revoke | settings-check | settings-restore REVIEW. "
              "Check the installation and affected keys before restoring the preceding settings revision.")
    elif len(sys.argv)==4 and sys.argv[1]=="read-access":
        from polysia.api.read_handoff import deliver
        try:
            deliver(DIRECTORY, *sys.argv[2:], sys.stdin.buffer, print)
        except (ValueError, OSError):
            sys.exit("No matching read request. Return to Accounts.")
    elif len(sys.argv)==5 and sys.argv[1]=="accept-input":
        try:
            pickup(*sys.argv[2:4], confirm=sys.argv[4])
            print("accepted")
        except (ValueError, KeyError, OSError):
            sys.exit("The pending connection changed.")
    elif len(sys.argv)==4 and sys.argv[1]=="pickup":
        try:
            print(json.dumps(pickup(*sys.argv[2:])))
        except (ValueError,KeyError,OSError):
            sys.exit("No pending connection. Start in Accounts.")
    elif sys.argv[1:] == ["observe"]:
        publish_host(json.loads(sys.stdin.buffer.read(1025)))
    elif sys.argv[1:] == ["revoke"]:
        issue(reset=True)
        print("Workspace sessions revoked. Trading grants and pending orders are unchanged.")
    elif sys.argv[1:] == ["issue"]:
        print(*issue())
    else:
        sys.exit("Run python -m polysia.api.owner --help on the protected installation console.")
