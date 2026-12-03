"""Host-only rehearsal and cutover of one independently reviewed same-schema release pair."""

import argparse
from contextlib import contextmanager
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import time
from uuid import uuid4

import maintenance
from ops import status
from polysia.backup_contract import HEADER, MAX_BYTES, TABLES
from release_update import COMPATIBLE, QUIET, SERVICES, Installation, UpdateError, check, command, inspect, write_json


BASE = "329d34db31ea916c139299f61ad3e2f579698781"
TARGET = "b7506964e9e8bff34bb83a6f8b54883a5b82132f"
# Exact reviewed archive content; no generic exemption for schema-bearing modules.
WATCH_HASHES = ("629058a0af2381c4850a32d8b3bc0ad741fd8f2becf889958c0a3be26237649f",
                "03de2ea6d936c942cc81ef2e6f7a55c025d1bbee9b4be48629af4c15253b9b2c")
FULL_KEY = "PolySiaSnapshot"
STRICT_QUIET = (QUIET + " AND NOT EXISTS(SELECT FROM shadow_runs WHERE (state->>'reserved')::numeric "
                "IS DISTINCT FROM 0) AND NOT EXISTS(SELECT FROM shadow_intents WHERE result IS NULL)")
TERMINAL = ("verified", "rolled_back", "withdrawn")


def validate_sources(install):
    old, new = install.release(BASE), install.release(TARGET)
    for name in COMPATIBLE:
        left, right = (directory / name for directory in (old, new))
        if name == "polysia/watch_accounts.py":
            check(tuple(hashlib.sha256(p.read_bytes()).hexdigest() for p in (left,right)) == WATCH_HASHES,
                  "Unexpected watch implementation for this exact qualified pair.")
        else:
            check(left.read_bytes() == right.read_bytes(), "A guarded deployment or storage file differs.")
    check(all((p/"polysia/update-contract.txt").read_text().strip() == "1" for p in (old,new)),
          "Both releases must support the workspace hold.")
    return old, new


def archive_key(path, expected):
    path = maintenance.private_path(path)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        st = os.fstat(fd)
        check(stat.S_ISREG(st.st_mode) and st.st_uid == os.geteuid() and not st.st_mode & 0o077
              and len(HEADER) < st.st_size < MAX_BYTES, "Expected a private owner archive.")
        check(maintenance.digest(stream) == expected, "The original archive receipt does not match.")
        stream.seek(0)
        prefix = stream.read(1024)
        match = re.search(rb"^\\restrict ([A-Za-z0-9]{1,128})$", prefix, re.MULTILINE)
        check(prefix.startswith(HEADER) and match, "Unsupported backup header or PostgreSQL dump.")
        return match[1].decode("ascii")


def dump(project, key, *, archive=False, schema=False, business=False):
    # Private bounded spool, CLI-compatible logical data, constraints, indexes and sequence state.
    args = ["pg_dump", "--dbname=polysia", "--no-owner", "--no-privileges", "--lock-wait-timeout=5s",
            "--restrict-key="+key]
    if schema:
        args.append("--schema-only")
    if business:
        args.extend(("--data-only", "--exclude-table=public.schema_migrations"))
    with tempfile.TemporaryFile(mode="w+b") as output:
        if archive:
            output.write(HEADER)
            output.flush()
            args += ["--strict-names", *("--table=public."+name for name in
                     (*TABLES, "shadow_joint_replays", "watched_wallets"))]
        maintenance.compose(project, "exec", "-T", "--user", "nobody", "db", *args,
                            stdout=output, stderr=subprocess.DEVNULL, preexec_fn=maintenance.limit_dump_size)
        check(0 < output.tell() < MAX_BYTES, "Database dump exceeds the bounded qualification size.")
        return maintenance.digest(output)


def db_identity(install, base=BASE):
    volume = install.volume("database")
    db = inspect("container", install.project+"-db-1")
    labels = db["Config"]["Labels"]
    mount = [m for m in db["Mounts"] if m["Destination"] == "/var/lib/postgresql"]
    check(labels.get("com.docker.compose.project") == install.project and labels.get("com.docker.compose.service") == "db"
          and len(mount) == 1 and mount[0]["Type"] == "volume" and mount[0]["Name"] == install.project+"_database"
          and Path(mount[0]["Source"]) == volume, "Unexpected source database mount.")
    st = volume.stat()
    system_id = install.compose(install.release(base), "exec","-T","--user","postgres","db",
                                "psql","-XqAt","-d","polysia","-c","SELECT system_identifier FROM pg_control_system()")
    return dict(project=install.project, port=install.port, db_container=db["Id"], database_image=db["Image"],
                volume=str(volume), dev=st.st_dev, inode=st.st_ino, system_id=system_id)


def ordinary_idle(install):
    if install.manifest.exists():
        last = json.loads(install.manifest.read_text())
        check(last["phase"] in TERMINAL, "Finish the pending ordinary release before operator maintenance.")
    check(not (install.state/"workspace-hold.json").exists(), "A workspace maintenance hold is active.")


@contextmanager
def exclusive_workspace(install):
    fd = os.open(install.state, os.O_RDONLY | os.O_DIRECTORY)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise UpdateError("A workspace operation is still in progress. Retry when it finishes.")
        yield
    finally:
        os.close(fd)


def quiet(install):
    return install.compose(install.release(BASE), "exec", "-T", "--user","nobody","db","psql",
                           "-XqAt", "-v","ON_ERROR_STOP=1","-d","polysia","-c", STRICT_QUIET) == "t"


def check_snapshot(install, proof):
    key = archive_key(Path(proof["archive"]), proof["archive_sha256"])
    check(db_identity(install) == proof["database"], "The installed database identity changed.")
    check(dump(install.project, key, archive=True) == proof["archive_sha256"],
          "The current workspace differs from the original verified backup. Re-certify a new backup.")
    check(dump(install.project, FULL_KEY) == proof["source_dump"], "The complete source fingerprint changed.")


def qualified_images(install, before, image):
    check(install.image_revision(before) == BASE and install.image_revision(image) == TARGET,
          "The installed or target image differs from the reviewed pair.")


REHEARSAL_LABEL = "org.polysia.rehearsal"


def remember_clone(install, clone):
    path = install.control/"rehearsal.json"
    check(not path.exists() and re.fullmatch(r"polysia-r-[a-f0-9]{30}",clone) and clone != install.project,
          "Unexpected or unfinished rehearsal project.")
    for kind in ("container","volume","network"):
        check(not command("docker",kind,"ls",*(["-a"] if kind == "container" else []),"-q","--filter",
                          f"label=com.docker.compose.project={clone}"), "Rehearsal project already exists.")
    write_json(path, dict(owner=install.project, clone=clone), 0o600)


def reap_clone(install):
    path = install.control/"rehearsal.json"
    if not path.exists():
        return
    record = json.loads(path.read_text())
    clone = record["clone"]
    check(record["owner"] == install.project and clone != install.project
          and re.fullmatch(r"polysia-r-[a-f0-9]{30}",clone), "Invalid private rehearsal ownership record.")
    ids = command("docker","container","ls","-aq","--filter",f"label={REHEARSAL_LABEL}={clone}").splitlines()
    for ident in ids:
        c = inspect("container",ident)
        check(c["Name"] in (f"/{clone}-probe-app",f"/{clone}-probe-worker")
              and c["Config"]["Labels"].get(REHEARSAL_LABEL) == clone, "Unrecognized rehearsal service.")
        command("docker","rm","-f",ident)
    # This project was generated exclusively by restore() and persisted before
    # its first Compose command. Never use a caller-supplied project for removal.
    maintenance.compose(clone,"down","--volumes",stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    path.unlink()
    sync_directory(install.control)


def boot_clone(project, image, revision, *, schema=None):
    """Run both real service entrypoints on the fenced, network-isolated restore."""
    opts = ["docker","run","-d","--label",REHEARSAL_LABEL+"="+project,"--network","none","--cap-drop","ALL",
            "--mount",f"type=volume,source={project}_socket,target=/var/run/postgresql,readonly",
            "--tmpfs","/run/polysia-update/state:rw,nosuid,nodev,size=1m",
            "--tmpfs","/run/polysia-update/inbox:rw,nosuid,nodev,size=1m",
            "-e","PGHOST=/var/run/postgresql","-e","PGDATABASE=polysia","-e","PGUSER=nobody",
            "-e","POLYSIA_ENVIRONMENT_NAME="+project,"-e","POLYSIA_EXECUTION_MODE=shadow","-e","POLYSIA_LIVE_ENABLED=false"]
    started = []
    try:
        # Never pass the production update volumes or the source database socket.
        app = command(*opts,"--name",project+"-probe-app",image)
        started.append(app)
        deadline = time.monotonic() + 40
        while time.monotonic() < deadline:
            check(inspect("container",app)["State"]["Running"], "Restored application startup failed.")
            try:
                raw = command("docker","exec",app,"python","-c","from urllib.request import urlopen; "
                              "print(urlopen('http://127.0.0.1:8000/health',timeout=2).read().decode())")
            except UpdateError:
                time.sleep(1)
                continue
            health = json.loads(raw)
            check(health.get("ready") and health.get("environment") == project and health.get("mode") == "shadow"
                  and (schema is None or health.get("schema") == schema)
                  and health.get("live_enabled") is False and health["release"]["source_revision"] == revision,
                  "Restored application health or source identity failed verification.")
            break
        else:
            raise UpdateError("Restored application did not reach readiness.")
        worker = command(*opts,"--name",project+"-probe-worker", image, "python","-m","polysia.shadow","worker","--serve")
        started.append(worker)
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            check(inspect("container",worker)["State"]["Running"], "Restored worker startup failed.")
            idle = {'{"polls": [], "subscriptions": 0}', '{"in_flight": 0, "polls": [], "subscriptions": 0}'}
            if idle.intersection(command("docker","logs","--tail","4",worker).splitlines()):
                break
            time.sleep(1)
        else:
            raise UpdateError("Restored worker did not report an idle cycle.")
    finally:
        if started:
            command("docker","rm","-f",*started)


def certify(install, archive, receipt, image):
    reap_clone(install)
    ordinary_idle(install)
    old, _ = validate_sources(install)
    check((install.root/"current").resolve() == old, "The current release is not the qualified base.")
    health = status(install.project, install.port)
    check(health.get("ready") and health.get("mode") == "shadow" and health.get("live_enabled") is False
          and health["release"]["source_revision"] == BASE, "The exact starting Shadow release must be healthy.")
    images = install.services()
    check(len(images) == 2 and images[0] == images[1], "Both services must use the previous image.")
    before = images[0]
    qualified_images(install, before, image)
    archive = maintenance.private_path(archive)
    key = archive_key(archive, receipt)
    with exclusive_workspace(install):
        check(quiet(install), "Paused supervision, resolved intents and zero reservations are required.")
        identity = db_identity(install)
        check(dump(install.project, key, archive=True) == receipt, "The installed source differs from the verified archive.")
        source_digest = dump(install.project, FULL_KEY)
        source_schema = dump(install.project, FULL_KEY, schema=True)
    try:
        clone = maintenance.restore(archive, receipt, before_create=lambda name: remember_clone(install,name))["project"]
        check(dump(clone, FULL_KEY, schema=True) == source_schema,
              "The restore does not reproduce the full source schema.")
        clone_digest = dump(clone, FULL_KEY)
        for engine, revision in ((before, BASE), (image, TARGET), (before, BASE)):
            boot_clone(clone, engine, revision)
            check(dump(clone, FULL_KEY) == clone_digest, "A schema, data or sequence change occurred on the restored clone.")
    finally:
        reap_clone(install)
    job = dict(version=2, id=uuid4().hex, phase="certified", base=BASE, target=TARGET, before=before,image=image,
               database=identity, archive=str(archive), archive_sha256=receipt, source_dump=source_digest,
               restore_dump=clone_digest, schema_dump=source_schema)
    target = install.control/"same-schema.json"
    if target.exists():
        check(json.loads(target.read_text())["phase"] in ("certified", *TERMINAL),
              "Recover the existing operator maintenance intent.")
    write_json(target, job, 0o600)
    return job


def operator_notice(install, job, detail):
    # Ordinary controllers of both exact releases leave failed jobs alone until an
    # operator retries an accepted marker. This private job has no browser marker.
    install.publish(dict(id=job["id"], target=TARGET, base=BASE, before=job["before"], image=job["image"],
                         phase="failed", detail=detail))


def sync_directory(path):
    fd = os.open(path, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def finalize(install, job):
    # The committed 'finalizing' receipt means services, source, full DB and link
    # were verified while exclusively fenced. Recover publication without replaying.
    outcome = job["outcome"]
    ordinary = json.loads(install.manifest.read_text())
    if ordinary["id"] == job["id"]:
        check(ordinary["phase"] in ("failed", outcome), "Unexpected ordinary release state.")
        if ordinary["phase"] != outcome:
            revision = TARGET if outcome == "verified" else BASE
            image = job["image"] if outcome == "verified" else job["before"]
            check((install.root/"current").resolve() == install.release(revision)
                  and install.services() == [image, image], "The verified installation changed before publication.")
            if outcome != "withdrawn":
                held = json.loads((install.state/"workspace-hold.json").read_text())
                check(held.get("id") == job["id"], "The verified workspace interlock is missing.")
                check_snapshot(install, job)
            install.publish(dict(ordinary, phase=outcome,
                                 detail="Operator canceled before service replacement." if outcome == "withdrawn"
                                 else "Operator verified the release and original workspace."))
        install.release_hold(job)
        sync_directory(install.state)
    else:
        # A later ordinary offer can exist only after this terminal job was
        # published and its hold cleared. Never modify that newer offer or hold.
        hold = install.state/"workspace-hold.json"
        check(not hold.exists() or json.loads(hold.read_text()).get("id") != job["id"],
              "The terminal job has a conflicting successor.")
    job = dict(job,phase=outcome)
    write_json(install.control/"same-schema.json", job, 0o600)
    return job


def preparing(install, job):
    if not install.manifest.exists():
        return False
    ordinary = json.loads(install.manifest.read_text())
    return ordinary["phase"] == "failed" and ordinary["id"] == job["id"]


def cancel(install, job):
    # The private phase stays 'certified' until both the ordinary sentinel and
    # workspace hold are durable. No images or services can have been replaced.
    with exclusive_workspace(install):
        if job["phase"] == "finalizing" and job["outcome"] == "withdrawn":
            return finalize(install, job)
        check(job["phase"] == "certified" and preparing(install, job),
              "Only interrupted preparation before service replacement can be canceled.")
        check(install.services() == [job["before"]]*2 and (install.root/"current").resolve() == install.release(BASE)
              and db_identity(install) == job["database"], "Original services or database identity differs.")
        hold = install.state/"workspace-hold.json"
        check(not hold.exists() or json.loads(hold.read_text()).get("id") == job["id"], "Another operation holds the workspace.")
        job = dict(job,phase="finalizing",outcome="withdrawn")
        write_json(install.control/"same-schema.json", job, 0o600)
        return finalize(install, job)


def cutover(install, job, rollback):
    old, new = validate_sources(install)
    qualified_images(install, job["before"], job["image"])
    check(job["version"] == 2 and job["base"] == BASE and job["target"] == TARGET,
          "The operator receipt was issued for a different pair.")
    check(not (install.inbox/job["id"]).exists(), "Unexpected web request for a host-only job.")
    hold = install.state/"workspace-hold.json"
    path = install.control/"same-schema.json"
    current = (install.root/"current").resolve()
    check(current in (old,new), "The current release is outside the qualified pair.")
    phase = job["phase"]
    terminal = "rolled_back" if rollback else "verified"
    if phase == "finalizing":
        with exclusive_workspace(install):
            return finalize(install, job)
    if phase == terminal:
        return job
    check(phase in ("certified","applying","rolling_back") and (rollback or phase != "rolling_back"),
          "This certificate is closed or a rollback must be completed.")
    check(not rollback or phase in ("applying","rolling_back"), "Only an interrupted operator migration can roll back.")
    if phase == "certified":
        if not preparing(install, job):
            ordinary_idle(install)
        check(current == old and install.services() == [job["before"]]*2, "Source release or installed image changed.")
    else:
        check(all(value in (job["before"], job["image"]) for value in install.services(resuming=True)),
              "Service identity changed during recovery.")
        if install.manifest.exists():
            last = json.loads(install.manifest.read_text())
            check(last["phase"] in TERMINAL or last["id"] == job["id"], "Another update is in progress.")
    check(not hold.exists() or json.loads(hold.read_text()).get("id") == job["id"], "Another operation holds the workspace.")
    revision, image, release = (BASE,job["before"],old) if rollback else (TARGET,job["image"],new)
    with exclusive_workspace(install):
        check(quiet(install), "Supervision, reservations or pending work require operator reconciliation.")
        check_snapshot(install, job)
        command("docker","image","tag",job["before"],install.project+"-qualified:"+BASE)
        command("docker","image","tag",job["image"],install.project+"-qualified:"+TARGET)
        job = dict(job,phase="rolling_back" if rollback else "applying")
        operator_notice(install, job, "Operator-controlled same-schema maintenance. Use the host recovery command if interrupted.")
        write_json(hold, {"id":job["id"]}, 0o644)
        write_json(path, job, 0o600)
        # Ordinary processing cannot acquire the host lock during this operation.
        # After an interruption it restores the actionable failed/host-only notice.
        write_json(install.state/"notice.json", dict(id=job["id"], target=TARGET, phase=job["phase"],
                   detail="The host operator is verifying and installing the qualified release."), 0o644)
        install.compose(old,"stop",*reversed(SERVICES))
        check(quiet(install), "Activity appeared during cutover. The maintenance hold remains.")
        check_snapshot(install, job)
        command("docker","image","tag",image,install.project+"-app")
        install.compose(release,"up","--no-deps","--no-build","--pull","never","-d","--wait","--wait-timeout","90",*SERVICES)
        health = status(install.project,install.port)
        check(install.services() == [image]*2 and health.get("ready") and health.get("live_enabled") is False
              and health.get("mode") == "shadow" and health["release"]["source_revision"] == revision,
              "Health, release identity or service images failed verification. The hold remains.")
        check(quiet(install), "Active work appeared during verification. The maintenance hold remains.")
        check_snapshot(install, job)
        link = install.root/(".current-"+job["id"])
        link.unlink(missing_ok=True)
        link.symlink_to(release)
        os.replace(link, install.root/"current")
        sync_directory(install.root)
        check((install.root/"current").resolve() == release, "The installed release link did not verify.")
        job = dict(job,phase="finalizing",outcome=terminal)
        write_json(path, job, 0o600)
        return finalize(install, job)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--port", type=int, required=True)
    sub = parser.add_subparsers(dest="action",required=True)
    cert = sub.add_parser("certify",help="Verify the exact source archive and rehearse both images on its restored copy.")
    cert.add_argument("archive",type=Path)
    cert.add_argument("--sha256",required=True)
    cert.add_argument("--target-image",required=True)
    for action in ("apply","rollback","cancel","status","reap"):
        sub.add_parser(action)
    args = parser.parse_args()
    check(os.geteuid() == 0, "Use a trusted Linux host operator session.")
    install = Installation(args.project,args.port)
    with install.lock():
        if args.action == "reap":
            reap_clone(install)
            print("Rehearsal cleanup complete.")
            return
        if args.action == "certify":
            job = certify(install,args.archive,args.sha256,args.target_image)
        else:
            path = install.control/"same-schema.json"
            check(path.is_file(), "No operator certificate exists for this installation.")
            job = json.loads(path.read_text())
            if args.action == "cancel":
                job = cancel(install,job)
            elif args.action != "status":
                job = cutover(install,job,args.action == "rollback")
        print(json.dumps({key:job[key] for key in ("id","phase","base","target","before","image",
                                                   "archive_sha256","source_dump","restore_dump","schema_dump")}, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, UpdateError, subprocess.SubprocessError) as error:
        sys.exit(str(error) if isinstance(error, UpdateError) else "Operator maintenance interrupted. Inspect its private receipt and retry.")
