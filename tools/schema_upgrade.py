"""Rehearse and apply the installed f018c28 schema 1 to schema 2 Shadow migration."""

import argparse
import json
import os
from pathlib import Path
import pwd
import subprocess
import sys
from uuid import uuid4

import maintenance
import same_schema as rehearsal
from ops import ROOT, status
from release_update import Installation, SERVICES, UpdateError, check, command, write_json

BASE = "f018c28e1fb04c4d89899d9c7f8cc236c6c38edc"
RECEIPT = "schema-2.json"
NOTICE = "Host schema migration in progress. Resume with tools/schema_upgrade.py apply on the installation host."


def operator():
    check(os.geteuid() == 0, "Use an authenticated root or sudo operator session.")
    uid = int(Path("/proc/self/loginuid").read_text())
    check(uid != 4294967295, "Use a host login with an audited operator identity.")
    return dict(host=Path("/etc/machine-id").read_text().strip(), login=pwd.getpwuid(uid).pw_name, uid=uid)


def sources(install, target):
    old, new = install.release(BASE), install.release(target)
    check(old != new and ROOT.resolve() == new, "Run this command from the exact trusted target release archive.")
    for name in ("compose.yaml", "deploy/001-owner.sql", "polysia/update-contract.txt"):
        check((old/name).read_bytes() == (new/name).read_bytes(), "Deployment or workspace interlock contract changed.")
    check((new/"polysia/update-contract.txt").read_text().strip() == "1", "Unsupported workspace interlock.")
    return old, new


def health(install, revision, schema):
    result = status(install.project, install.port)
    check(result.get("ready") and result.get("mode") == "shadow" and result.get("live_enabled") is False
          and result.get("schema") == schema and result["release"]["source_revision"] == revision,
          "The installed Shadow service, schema or revision did not verify.")


def quiescent(install):
    value = install.compose(install.release(BASE), "exec", "-T", "--user", "nobody", "db",
                            *maintenance.PSQL, "-c", rehearsal.STRICT_QUIET)
    check(value == "t", "Pause supervision and reconcile pending work and reservations before maintenance.")


def check_socket_users(install):
    # Source-release CLI workers can share the socket without being either Compose service.
    users = command("docker", "container", "ls", "--all", "--filter", "volume="+install.project+"_socket",
                    "--format", "{{.Names}}").splitlines()
    services = {install.project+"-"+service+"-1" for service in ("db", *SERVICES)}
    extras = sorted(set(users) - services)
    check(not extras, "Close extra workspace database clients before migration: " + ", ".join(extras))


def schema_version(install):
    return install.compose(install.release(BASE), "exec", "-T", "--user", "nobody", "db", *maintenance.PSQL,
                           "-c", "SELECT string_agg(version::text, ',' ORDER BY version) FROM schema_migrations")


def business(project):
    return rehearsal.dump(project, rehearsal.FULL_KEY, business=True)


def receipt(install, job, **fields):
    job = dict(job, **fields)
    write_json(install.control/RECEIPT, job, 0o600)
    return job


def certify(install, args, identity):
    path = install.control/RECEIPT
    if path.exists():
        check(json.loads(path.read_text())["phase"] in ("certified", "withdrawn"), "Recover the open migration.")
    rehearsal.ordinary_idle(install)
    rehearsal.reap_clone(install)
    old, _ = sources(install, args.target)
    health(install, BASE, 1)
    images = install.services()
    check((install.root/"current").resolve() == old and images[0] == images[1]
          and install.image_revision(images[0]) == BASE and install.image_revision(args.image) == args.target,
          "Installed source or target artifact mismatch.")
    archive = maintenance.private_path(args.archive)
    key = rehearsal.archive_key(archive, args.sha256)
    with rehearsal.exclusive_workspace(install):
        quiescent(install)
        check(rehearsal.dump(install.project, key, archive=True) == args.sha256,
              "The archive differs from the current workspace. Create and certify a fresh backup.")
        database = rehearsal.db_identity(install, BASE)
        source = rehearsal.dump(install.project, rehearsal.FULL_KEY)
        schema = rehearsal.dump(install.project, rehearsal.FULL_KEY, schema=True)
        records = business(install.project)
    try:
        clone = maintenance.restore(archive, args.sha256,
                                    before_create=lambda name: rehearsal.remember_clone(install, name))["project"]
        check(rehearsal.dump(clone, rehearsal.FULL_KEY, schema=True) == schema, "Source catalog restore mismatch.")
        restored = business(clone)
        rehearsal.boot_clone(clone, images[0], BASE, schema=1)
        rehearsal.boot_clone(clone, args.image, args.target, schema=2)
        check(business(clone) == restored, "Rehearsed migration changed business data or sequence state.")
        target_schema = rehearsal.dump(clone, rehearsal.FULL_KEY, schema=True)
        check(target_schema != schema, "Expected schema change was absent.")
    finally:
        rehearsal.reap_clone(install)
    return receipt(install, dict(id=uuid4().hex, phase="certified", operator=identity, base=BASE, target=args.target,
                                 before=images[0], image=args.image, source=source, records=records, database=database,
                                 source_schema=schema, target_schema=target_schema, archive=str(archive), archive_sha256=args.sha256))


def finish(install, job):
    # This checkpoint follows verification under the exclusive lock. New legitimate
    # transactions may already have committed after the ordinary terminal publication.
    ordinary = json.loads(install.manifest.read_text())
    if ordinary["id"] == job["id"]:
        if job["outcome"] == "verified":
            check_socket_users(install)
        check(ordinary["phase"] in ("failed", job["outcome"]), "Unexpected ordinary release state.")
        if ordinary["phase"] == "failed":
            held = install.state/"workspace-hold.json"
            check(held.exists() and json.loads(held.read_text())["id"] == job["id"], "Migration hold changed.")
            migrated = job["outcome"] == "verified"
            revision, image = (job["target"], job["image"]) if migrated else (BASE, job["before"])
            check((install.root/"current").resolve() == install.release(revision) and install.services() == [image]*2
                  and rehearsal.db_identity(install, BASE) == job["database"], "Installation changed before publication.")
            health(install, revision, 2 if migrated else 1)
            if migrated:
                check(business(install.project) == job["records"] and
                      rehearsal.dump(install.project, rehearsal.FULL_KEY, schema=True) == job["target_schema"],
                      "Workspace changed before publication. Keep the hold and reconcile.")
            install.publish(dict(ordinary, phase=job["outcome"], detail="Host operator verified the installation."))
        install.release_hold(job)
        rehearsal.sync_directory(install.state)
    return receipt(install, job, phase=job["outcome"])


def apply(install, job, identity, *, cancel=False):
    check(job["operator"] == identity and job["base"] == BASE, "The certified host or login identity differs.")
    old, new = sources(install, job["target"])
    phase = job["phase"]
    if phase in ("verified", "withdrawn"):
        check(not cancel or phase == "withdrawn", "A migrated workspace requires forward recovery.")
        return job
    if phase == "finalizing":
        check(not cancel or job["outcome"] == "withdrawn", "A migrated workspace requires forward recovery.")
        with rehearsal.exclusive_workspace(install):
            return finish(install, job)
    check(phase in ("certified", "applying"), "Unknown migration phase.")
    check(rehearsal.db_identity(install, BASE) == job["database"], "The installed database identity differs.")
    check(install.image_revision(job["before"]) == BASE and install.image_revision(job["image"]) == job["target"],
          "The certified artifacts are unavailable.")
    hold = install.state/"workspace-hold.json"
    held = hold.exists()
    our_notice = rehearsal.preparing(install, job)
    check(not held or (our_notice and json.loads(hold.read_text())["id"] == job["id"]), "Another workspace hold exists.")
    check(not (install.inbox/job["id"]).exists(), "Unexpected browser request for a host migration.")
    current = (install.root/"current").resolve()
    if phase == "certified":
        if not our_notice:
            rehearsal.ordinary_idle(install)
        check(current == old and install.services() == [job["before"]]*2, "The starting installation changed.")
        if cancel and not our_notice:
            return receipt(install, job, phase="withdrawn")
    else:
        check(held and our_notice and current in (old, new), "The migration hold or release link changed.")
        check(all(value in (job["before"], job["image"]) for value in install.services(resuming=True)),
              "Unexpected service image during recovery.")
    with rehearsal.exclusive_workspace(install):
        versions = schema_version(install)
        if cancel:
            check(versions == "1" and current == old, "Schema 2 is forward-only. Resume apply on the original volume.")
            check(rehearsal.dump(install.project, rehearsal.FULL_KEY, schema=True) == job["source_schema"],
                  "Original catalog changed. Keep the hold and reconcile.")
        else:
            check_socket_users(install)
            rehearsal.archive_key(Path(job["archive"]), job["archive_sha256"])
            quiescent(install)
            check(business(install.project) == job["records"], "Business data changed. Preserve the workspace and investigate.")
            if versions == "1":
                check(rehearsal.dump(install.project, rehearsal.FULL_KEY) == job["source"], "The source fingerprint changed.")
            else:
                check(phase == "applying" and versions == "1,2" and
                      rehearsal.dump(install.project, rehearsal.FULL_KEY, schema=True) == job["target_schema"],
                      "The database differs from both rehearsed schemas.")
        if not our_notice:
            notice = {key: job[key] for key in ("id", "base", "target", "before", "image")}
            install.publish(dict(notice, phase="failed", detail=NOTICE))
        write_json(hold, {"id": job["id"]}, 0o644)
        if not cancel or phase == "applying":
            for key, revision in (("before", BASE), ("image", job["target"])):
                command("docker", "image", "tag", job[key], install.project+"-qualified:"+revision)
            job = receipt(install, job, phase="applying")
            install.compose(old, "stop", *reversed(SERVICES))
            revision, image, release = (BASE, job["before"], old) if cancel else (job["target"], job["image"], new)
            check(schema_version(install) == versions, "Schema changed while stopping services.")
            if not cancel:
                check(business(install.project) == job["records"], "Business state changed while stopping services.")
            command("docker", "image", "tag", image, install.project+"-app")
            install.compose(release, "up", "--no-deps", "--no-build", "--pull", "never", "-d", "--wait",
                            "--wait-timeout", "90", *SERVICES)
            health(install, revision, 1 if cancel else 2)
            check(install.services() == [image]*2 and rehearsal.db_identity(install, BASE) == job["database"],
                  "Installed services or database mount changed.")
        if not cancel:
            quiescent(install)
            check(rehearsal.dump(install.project, rehearsal.FULL_KEY, schema=True) == job["target_schema"]
                  and business(install.project) == job["records"], "Migrated catalog or business data differs.")
            link = install.root/(".current-"+job["id"])
            link.unlink(missing_ok=True)
            link.symlink_to(new)
            os.replace(link, install.root/"current")
            rehearsal.sync_directory(install.root)
        job = receipt(install, job, phase="finalizing", outcome="withdrawn" if cancel else "verified")
        return finish(install, job)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--port", required=True, type=int)
    sub = parser.add_subparsers(dest="action", required=True)
    certify_args = sub.add_parser("certify", help="Restore the exact backup and boot both immutable artifacts offline.")
    certify_args.add_argument("archive", type=Path)
    certify_args.add_argument("--sha256", required=True)
    certify_args.add_argument("--target", required=True)
    certify_args.add_argument("--image", required=True)
    for action in ("apply", "cancel", "status", "reap"):
        sub.add_parser(action)
    args = parser.parse_args()
    identity = operator()
    install = Installation(args.project, args.port)
    with install.lock():
        if args.action == "reap":
            rehearsal.reap_clone(install)
            return
        if args.action == "certify":
            job = certify(install, args, identity)
        else:
            job = json.loads((install.control/RECEIPT).read_text())
            if args.action != "status":
                job = apply(install, job, identity, cancel=args.action == "cancel")
        print(json.dumps({key: job[key] for key in ("id", "phase", "base", "target", "image", "archive_sha256")},
                         sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, UpdateError, subprocess.SubprocessError) as error:
        sys.exit(str(error) if isinstance(error, (ValueError, UpdateError)) else
                 "Migration interrupted. Inspect the private receipt, correct the fault and resume the same command.")
