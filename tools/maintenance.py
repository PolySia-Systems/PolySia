"""Back up an installed Shadow workspace or restore it in a fresh database-only project."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
from uuid import uuid4

from ops import ROOT, phase, progress, terminal


sys.path.insert(0, str(ROOT))
from polysia.backup_capacity import capacity_warning
from polysia.backup_contract import CHECK, HEADER, MAX_BYTES

PSQL = ["psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-d", "polysia"]

# Commit the restore interlock and its audit evidence with the recovered records.
# Deliberately retain pending intent, reservation, cash, exposure and source timestamps.
FENCE = """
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
UPDATE public.shadow_shared_accounts SET state = state || '{"restore_hold":true}'::jsonb ||
  CASE WHEN config->>'mode' = 'joint_shadow_forward' THEN jsonb_build_object(
    'supervised', false, 'poll_token', NULL::text, 'last_attempt_ms', NULL::bigint,
    'generation', (state->>'generation')::bigint + 1,
    'members', (SELECT jsonb_object_agg(key, value || '{"paused":true,"gap":true}'::jsonb)
                FROM jsonb_each(state->'members')))
  ELSE '{}'::jsonb END;
"""


def compose(project, *args, **kwargs):
    command = ["docker", "compose", "--ansi", "never", "--env-file", "/dev/null",
               "-f", str(ROOT / "compose.yaml"), "--project-name", project, *args]
    return subprocess.run(command, cwd=ROOT, timeout=300, check=True, **kwargs)


def db(project, *args, **kwargs):
    # Query errors can include the contents of a private record.
    return compose(project, "exec", "-T", "--user", "nobody", "db", *args,
                   stderr=subprocess.DEVNULL, **kwargs)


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
    bounded = MAX_BYTES if hard == resource.RLIM_INFINITY else min(MAX_BYTES, hard)
    resource.setrlimit(resource.RLIMIT_FSIZE, (bounded, hard))


def backup(project, path, view=None):
    path = private_path(path)
    if os.path.lexists(path):
        raise ValueError("The destination exists. Choose a new backup filename.")
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".backup-", mode="w+b") as staging:
        with phase(view, "Take a consistent PostgreSQL snapshot"):
            compose(project, "run", "--rm", "--no-deps", "-T", "app", "python", "-m", "polysia.backup",
                    stdout=staging, preexec_fn=limit_dump_size)
        size = os.fstat(staging.fileno()).st_size
        if not len(HEADER) < size < MAX_BYTES:
            raise ValueError("Archive size outside the supported 256 MiB limit.")
        checksum = digest(staging)
        os.fsync(staging.fileno())
        os.link(staging.name, path)
        directory = os.open(path.parent, os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    warning = capacity_warning(size)
    if warning:
        print(warning, file=sys.stderr, flush=True)
    return dict(backup=str(path), sha256=checksum, bytes=size, source=project)


def restore(path, expected, view=None):
    path = private_path(path)
    if not re.fullmatch(r"[a-fA-F0-9]{64}", expected):
        raise ValueError("Supply the SHA-256 from the original backup receipt.")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        metadata = os.fstat(fd)
        if (not stat.S_ISREG(metadata.st_mode) or metadata.st_uid != os.geteuid()
                or metadata.st_mode & 0o077 or not len(HEADER) < metadata.st_size < MAX_BYTES):
            raise ValueError("Use an owner-only regular archive (chmod 600), smaller than 256 MiB.")
        with phase(view, "Verify archive header and SHA-256"):
            if stream.readline(len(HEADER) + 1) != HEADER or digest(stream) != expected.lower():
                raise ValueError("Backup integrity check failed. Retrieve the verified owner copy and original receipt.")
        stream.seek(0)
        project = "polysia-r-" + uuid4().hex[:30]
        if view:
            view.project = project
        progress(f"Creating isolated database {project}. Application and worker stay stopped.")
        try:
            compose(project, "up", "-d", "--wait", "--wait-timeout", "90", "--no-deps", "db",
                    stdout=sys.stderr)
            with phase(view, "Restore records and pause entries in one transaction"):
                db(project, *PSQL, "--single-transaction", "-f", "-", "-c", CHECK, "-c", FENCE,
                   stdin=stream, stdout=subprocess.DEVNULL)
        except (OSError, subprocess.SubprocessError, KeyboardInterrupt):
            progress(f"Restore interrupted or rejected. Removing only its generated project {project}.")
            compose(project, "down", "--volumes", stdout=sys.stderr)
            raise
    return dict(project=project, sha256=expected.lower(), services=["db"], mode="shadow",
                entries_paused=True, supervised_runs=0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    take = commands.add_parser("backup", help="Write one new private PostgreSQL archive.")
    take.add_argument("archive", type=Path, help="New file in a private directory outside the checkout.")
    take.add_argument("--project", default=os.environ.get("POLYSIA_PROJECT", "polysia-dev"),
                      help="Existing running source Compose project (defaults to POLYSIA_PROJECT or polysia-dev).")
    recover = commands.add_parser("restore", help="Restore an owner-created backup into a generated project.")
    recover.add_argument("archive", type=Path)
    recover.add_argument("--sha256", required=True, help="Original SHA-256 from the protected receipt.")
    args = parser.parse_args()
    if sys.platform != "linux":
        parser.error("Use this command on the supported Linux Docker Compose host.")
    if (os.getenv("POLYSIA_EXECUTION_MODE", "shadow") != "shadow"
            or os.getenv("POLYSIA_LIVE_ENABLED", "false").lower() != "false"):
        parser.error("Maintenance requires shadow mode and POLYSIA_LIVE_ENABLED=false.")
    view = terminal(getattr(args, "project", None))
    if args.action == "backup":
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,40}", args.project):
            parser.error("Choose a lowercase Compose project name of up to 41 characters.")
        result = backup(args.project, args.archive, view)
        if view:
            view.report("Backup written", "Keep the archive and its original receipt in protected storage.",
                        [("Bytes", str(result["bytes"])), ("SHA-256", result["sha256"])], stream=sys.stderr)
    else:
        result = restore(args.archive, args.sha256, view)
        if view:
            view.report("Database restored", "Inspect recovered obligations before starting the workspace.",
                        [("Services", "PostgreSQL only"), ("Entries", "Paused / no supervisors")], stream=sys.stderr)
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
    except ValueError as exc:
        sys.exit(str(exc))
    except (OSError, subprocess.SubprocessError) as exc:
        sys.exit(f"Maintenance failed ({type(exc).__name__}). Check the archive permissions, database "
                 "readiness, supported schema and free disk space, then retry with a verified copy.")
