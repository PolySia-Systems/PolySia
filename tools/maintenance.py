"""Back up an installed Shadow workspace or restore it in a fresh database-only project."""

import argparse
import hashlib
import json
import os
import shutil
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
from threading import Timer
from uuid import uuid4

from ops import ROOT, InstallError, compose_args, nontrading_environment, phase, progress, terminal
from workspace import claim, one_off, preflight, restore_installation


sys.path.insert(0, str(ROOT))
from polysia.backup_capacity import MIB, OPERATOR_MAX_BYTES, capacity_warning
from polysia.backup_contract import CHECK, CHECK_SERVER, HEADER

PSQL = ["psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-d", "polysia"]

# Commit the restore interlock and its audit evidence with the recovered records.
# Deliberately retain pending intent, reservation, cash, exposure and source timestamps.
FENCE = """
UPDATE public.read_policy SET held=true,
    traffic=traffic || jsonb_build_object('restored_from',(SELECT instance_id FROM public.schema_metadata));
UPDATE public.schema_metadata SET instance_id = pg_catalog.gen_random_uuid(),
    send_state='halted', send_revision=send_revision+1, send_command=NULL,
    send_since=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
UPDATE public.discovery_searches SET phase='stopped', reason='restored', generation=generation+1,
    lease_ms=0, checkpoint='[]' WHERE phase IN ('ready','running','paused');
DELETE FROM public.discovery_pages p WHERE NOT EXISTS (
    SELECT FROM public.discovery_searches s WHERE s.published ? p.id OR s.checkpoint ? p.id)
    AND p.id NOT IN (SELECT unnest(parts) FROM public.discovery_history);
UPDATE public.execution_accounts SET paused=true, stopped=true, generation=generation+1;
WITH fenced AS (
  UPDATE public.shadow_runs SET state = state || jsonb_build_object(
    'supervised', false, 'paused', true, 'gap', true, 'poll_token', NULL::text,
    'last_attempt_ms', NULL::bigint, 'generation', coalesce((state->>'generation')::bigint, 0) + 1
  ) RETURNING id, state
)
INSERT INTO public.shadow_journal(run_id, kind, occurred_ms, evidence)
SELECT id, 'restored_paused', (extract(epoch FROM statement_timestamp()) * 1000)::bigint,
       jsonb_build_object('generation', state->'generation', 'pending', state->'pending')
FROM fenced;
UPDATE public.shadow_shared_accounts SET state = state || jsonb_build_object(
    'restore_hold', true) ||
  CASE WHEN config->>'mode' = 'joint_shadow_forward' THEN jsonb_build_object(
    'supervised', false, 'poll_token', NULL::text, 'last_attempt_ms', NULL::bigint,
    'generation', (state->>'generation')::bigint + 1,
    'members', (SELECT jsonb_object_agg(key, value || '{"paused":true,"gap":true}'::jsonb)
                FROM jsonb_each(state->'members')))
  ELSE '{}'::jsonb END;
"""


def compose(project, *args, **kwargs):
    command = [*compose_args(project, ROOT), *args]
    return subprocess.run(command, cwd=ROOT, timeout=300, check=True, **kwargs)


def import_archive(container, stream, expected):
    # Handshake with this exact unprivileged session before sending any bytes.
    # An interrupted input stream must roll back, even at a valid SQL boundary.
    command = ["docker", "exec", "-i", "--user", "nobody", container, *PSQL,
               "-c", "BEGIN", "-c", CHECK_SERVER, "-c", "SELECT 'verified'",
               "-c", r"\o /dev/null", "-f", "-"]
    with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL) as client:
        deadline = Timer(300, client.kill)
        deadline.start()
        try:
            if client.stdout.readline(32) != b"verified\n":
                raise ValueError("Restore session failed its PostgreSQL version check.")
            actual = hashlib.sha256()
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                actual.update(chunk)
                client.stdin.write(chunk)
            if actual.hexdigest() != expected:
                raise ValueError("The archive changed during restore. Retrieve the verified owner copy.")
            client.stdin.write(f"\n{CHECK}\n{FENCE}\nCOMMIT;\n\\o\nSELECT 'restored';\n".encode())
            client.stdin.close()
            if client.stdout.readline(32) != b"restored\n" or client.wait() != 0:
                raise ValueError("Archive import failed. Verify the trusted archive and storage contract.")
        finally:
            deadline.cancel()
            if client.poll() is None:
                client.kill()


def private_path(path):
    parent = path.parent.resolve(strict=True)
    metadata = parent.stat()
    if (parent.is_relative_to(ROOT) or metadata.st_uid != os.geteuid()
            or metadata.st_mode & 0o077):
        raise ValueError("Choose an owner-only directory outside the checkout (chmod 700).")
    return parent / path.name


def digest(stream):
    stream.seek(0)
    value = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        value.update(chunk)
    return value.hexdigest()


def limit_dump_size():
    import resource

    _, hard = resource.getrlimit(resource.RLIMIT_FSIZE)
    bounded = OPERATOR_MAX_BYTES if hard == resource.RLIM_INFINITY else min(OPERATOR_MAX_BYTES, hard)
    resource.setrlimit(resource.RLIMIT_FSIZE, (bounded, hard))


def backup(project, path, view=None):
    from workspace import INSTALLATIONS
    if ROOT.parent != INSTALLATIONS/project/"releases":
        return export_archive(project,path,view)
    from release_update import Installation, write_json
    site = Installation(project,int(os.getenv("POLYSIA_PORT","18765")))
    if (site.root/"current").resolve()!=ROOT:
        raise ValueError("Use the selected installation for protected recovery.")
    failure = site.control/"archive-failed"
    failure.touch(mode=0o600)
    receipt = dict(export_archive(project,path,view),revision=ROOT.name)
    write_json(site.control/"recovery.json",receipt,0o600)
    failure.unlink()
    return receipt


def export_archive(project, path, view=None):
    path = private_path(path)
    if os.path.lexists(path):
        raise ValueError("The destination exists. Choose a new backup filename.")
    image = preflight(project, "backup")
    if shutil.disk_usage(path.parent).free <= OPERATOR_MAX_BYTES:
        raise ValueError("Insufficient space for the operator archive. Keep the previous recovery point.")
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".backup-", mode="w+b") as staging:
        with phase(view, "Take a consistent PostgreSQL snapshot"), one_off(
                project, image, "backup", "--receipt") as command, tempfile.TemporaryFile(dir=path.parent) as errors:
            subprocess.run(command, cwd=ROOT, timeout=300, check=True,
                           stdout=staging, stderr=errors, preexec_fn=limit_dump_size)
            errors.seek(0)
            diagnostics = errors.read(16385)
        size = os.fstat(staging.fileno()).st_size
        if not len(HEADER) < size < OPERATOR_MAX_BYTES:
            raise ValueError(f"Archive size outside the supported {OPERATOR_MAX_BYTES // MIB} MiB limit.")
        staging.seek(0)
        if staging.read(len(HEADER)) != HEADER:
            raise ValueError("Unexpected archive header. Check the producer and matching release.")
        checksum = digest(staging)
        # Compose may add progress lines on stderr. Require one exact producer receipt.
        receipts = [line for line in diagnostics.splitlines() if line.startswith(b"PolySia-Backup ")]
        matched = len(receipts)==1 and re.fullmatch(
            f"PolySia-Backup {size} {checksum} ([a-f0-9]{{32}}) ([1-9][0-9]{{8,11}})".encode(),receipts[0])
        if len(diagnostics) > 16384 or not matched:
            raise ValueError("Backup producer receipt missing or mismatched. Verify the release and retry.")
        os.fsync(staging.fileno())
        os.link(staging.name, path)
        directory = os.open(path.parent, os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    warning = capacity_warning(size, operator=True)
    if warning:
        print(warning, file=sys.stderr, flush=True)
    return dict(backup=str(path), sha256=checksum, bytes=size, source=project,
                installation=matched[1].decode(),cutoff=int(matched[2]))


def restore(path, expected, view=None, *, installation=False):
    return restore_with_identity(path, expected, view, installation=installation)[0]


def restore_with_identity(path, expected, view=None, *, installation=False):
    """Keep the acquired resource identity separate from the public receipt."""
    path = private_path(path)
    if not re.fullmatch(r"[a-fA-F0-9]{64}", expected):
        raise ValueError("Supply the SHA-256 from the original backup receipt.")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        metadata = os.fstat(fd)
        if (not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != os.geteuid()
                or metadata.st_mode & 0o077 or not len(HEADER) < metadata.st_size < OPERATOR_MAX_BYTES):
            raise ValueError(f"Use an owner-only regular archive (chmod 600), smaller than {OPERATOR_MAX_BYTES // MIB} MiB.")
        with phase(view, "Verify archive header and SHA-256"):
            if stream.readline(len(HEADER) + 1) != HEADER or digest(stream) != expected.lower():
                raise ValueError("Backup integrity check failed. Retrieve the verified owner copy and original receipt.")
        stream.seek(0)
        project = restore_installation() if installation else "polysia-r-" + uuid4().hex[:30]
        if view:
            view.project = project
        identity = restore_project(project, stream, expected.lower(), view)
    return dict(project=project, sha256=expected.lower(), services=["db"], mode="shadow",
                entries_paused=True, supervised_runs=0), identity


def restore_project(project, stream, expected, view=None):
    with claim(project):
        preflight(project, "new-clone")
        progress(f"Creating isolated database {project}. Application and worker stay stopped.")
        identity = None
        try:
            # Capture resources before starting PostgreSQL. A failed initialization
            # can still be cleaned up without trusting an unready server.
            compose(project, "create", "--no-build", "--no-recreate", "db", stdout=sys.stderr)
            identity = preflight(project, "acquired")
            compose(project, "up", "-d", "--no-recreate", "--wait", "--wait-timeout", "90",
                    "--pull", "never", "--no-deps", "db", stdout=sys.stderr)
            if preflight(project, "clone") != identity:
                raise InstallError("The restore project changed. Inspect its resources before retrying.")
            with phase(view, "Restore records and pause entries in one transaction"):
                import_archive(identity[0], stream, expected)
            return identity
        except (OSError, ValueError, InstallError, subprocess.SubprocessError, KeyboardInterrupt):
            if identity is None or preflight(project, "acquired") != identity:
                progress(f"Ownership unconfirmed. Inspect {project} before cleanup.")
            else:
                progress(f"Restore interrupted or rejected. Removing its verified project {project}.")
                compose(project, "down", "--volumes", stdout=sys.stderr)
            raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    take = commands.add_parser("backup", help="Write one new private PostgreSQL archive.")
    take.add_argument("archive", type=Path, help="New file in a private directory outside the checkout.")
    take.add_argument("--project", default=os.environ.get("POLYSIA_PROJECT", "polysia-dev"),
                      help="Existing running source Compose project (defaults to POLYSIA_PROJECT or polysia-dev).")
    recover = commands.add_parser("restore", help="Restore an owner-created backup into a generated project.")
    recover.add_argument("archive", type=Path)
    recover.add_argument("--installation", action="store_true",
                         help="Use this fresh recovery installation’s selected archive. Existing resources are refused.")
    recover.add_argument("--sha256", required=True, help="Original SHA-256 from the protected receipt.")
    args = parser.parse_args()
    if sys.platform != "linux":
        parser.error("Use this command on the supported Linux Docker Compose host.")
    if not nontrading_environment(os.environ):
        parser.error("Maintenance requires a nontrading deployment. Remove mode overrides and disable Live.")
    view = terminal(getattr(args, "project", None))
    if args.action == "backup":
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,40}", args.project):
            parser.error("Choose a lowercase Compose project name of up to 41 characters.")
        with claim(args.project):
            result = backup(args.project, args.archive, view)
        if view:
            view.report("Backup written", "Keep the archive and its original receipt in protected storage.",
                        [("Bytes", str(result["bytes"])), ("SHA-256", result["sha256"])], stream=sys.stderr)
    else:
        result = restore(args.archive, args.sha256, view, installation=args.installation)
        if view:
            view.report("Database restored", "Inspect recovered obligations before starting the workspace.",
                        [("Services", "PostgreSQL only"), ("Entries", "Paused / no supervisors")], stream=sys.stderr)
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
    except (ValueError, InstallError) as exc:
        sys.exit(str(exc))
    except (OSError, subprocess.SubprocessError) as exc:
        sys.exit(f"Maintenance failed ({type(exc).__name__}). Check the archive permissions, database "
                 f"readiness, free disk space and the {OPERATOR_MAX_BYTES // MIB} MiB operator limit.")
