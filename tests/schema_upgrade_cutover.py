"""Exercise a real, interrupted schema 2 migration on a disposable installed and certified pair."""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from unittest.mock import patch
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/"tools"))
import schema_upgrade as upgrade


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--interrupt", action="store_true")
    parser.add_argument("--interrupt-publication", action="store_true")
    args = parser.parse_args()
    if not re.fullmatch(r"polysia-s8-upgrade-qa(?:-[a-z0-9]{1,6})?", args.project):
        parser.error("Use a dedicated schema-upgrade QA installation.")
    install = upgrade.Installation(args.project, args.port)
    proof = install.control/upgrade.RECEIPT
    job = json.loads(proof.read_text())
    if args.interrupt_publication:
        with install.lock(), patch.object(upgrade, "finish", side_effect=lambda *_: os._exit(48)):
            upgrade.apply(install, job, upgrade.operator())
        raise AssertionError("The verified migration was never ready for publication.")
    if args.interrupt:
        # Interrupt after both real target services verify, before terminal publication.
        def interrupt(directory):
            if directory == install.root:
                os._exit(47)
            sync(directory)
        sync = upgrade.rehearsal.sync_directory
        with install.lock(), patch.object(upgrade.rehearsal, "sync_directory", interrupt):
            upgrade.apply(install, job, upgrade.operator())
        raise AssertionError("The durable migration boundary was never reached.")

    cmd = [sys.executable, str(ROOT/"tools/schema_upgrade.py"), "--project", args.project, "--port", str(args.port)]
    def invoke(action, expected=0, message=None):
        answer = subprocess.run(cmd+[action], capture_output=True, text=True, timeout=300)
        assert answer.returncode == expected, answer.stderr
        if message:
            assert message in answer.stderr, answer.stderr
        return answer.stdout

    ident = upgrade.rehearsal.db_identity(install, upgrade.BASE)
    if job["phase"] == "certified":
        old = install.release(upgrade.BASE)
        extra = install.compose(old, "run", "--rm", "--no-deps", "-d", "app",
                                "python", "-m", "polysia.shadow", "worker", "--serve")
        assert re.fullmatch(r"[a-f0-9]{64}", extra)
        try:
            invoke("apply", 1, "extra workspace database clients")
            assert json.loads(proof.read_text())["phase"] == "certified"
            assert upgrade.schema_version(install) == "1"
        finally:
            upgrade.command("docker", "stop", extra)
        crash = subprocess.run([sys.executable, __file__, *sys.argv[1:], "--interrupt"], timeout=300)
        assert crash.returncode == 47, crash.returncode
    assert json.loads(proof.read_text())["phase"] == "applying"
    assert upgrade.schema_version(install) == "1,2" and (install.state/"workspace-hold.json").exists()
    invoke("cancel", 1, "forward-only")
    release = install.release(job["target"])
    draft_id = str(uuid4())
    argv = ["exec", "-T", "app", "python", "-m", "polysia.foundation", "write-probe", draft_id]
    try:
        install.compose(release, *argv)
    except upgrade.UpdateError:
        pass
    else:
        raise AssertionError("The interrupted workspace accepted a write.")
    crash = subprocess.run([sys.executable, __file__, *sys.argv[1:], "--interrupt-publication"], timeout=300)
    assert crash.returncode == 48, crash.returncode
    preparing = proof.read_bytes()
    assert json.loads(preparing)["phase"] == "finalizing" and json.loads(preparing)["outcome"] == "verified"
    invoke("cancel", 1, "forward recovery")
    assert proof.read_bytes() == preparing and (install.state/"workspace-hold.json").exists()
    invoke("apply")
    assert not (install.state/"workspace-hold.json").exists()
    assert upgrade.business(args.project) == job["records"]
    write = """from polysia.discovery_schema import save_selection, save_draft, draft_definition
import sys
address = "0x" + "1"*40
save_selection(dict(address=address, name="Synthetic migration fixture"))
saved = save_draft(draft_definition(dict(id=sys.argv[1], revision=0, address=address,
                  name="Migrated policy", budget_usd="20", entry_usd="4", policy_version=3)))
assert saved["revision"] == 1 and saved["policy_version"] == 3"""
    install.compose(release, "exec", "-T", "app", "python", "-c", write, draft_id)
    newer = upgrade.business(args.project)
    assert newer != job["records"]
    invoke("cancel", 1, "forward recovery")
    invoke("apply")
    assert upgrade.business(args.project) == newer
    archive = install.control/("after-"+draft_id+".sql")
    backup = upgrade.maintenance.backup(args.project, archive)
    with install.lock():
        try:
            clone = upgrade.maintenance.restore(archive, backup["sha256"],
                        before_create=lambda name: upgrade.rehearsal.remember_clone(install, name))["project"]
            restored = upgrade.maintenance.db(clone, *upgrade.maintenance.PSQL, "-c",
                "SELECT revision,policy_version FROM discovery_drafts WHERE id='"+draft_id+"'", capture_output=False,
                stdout=subprocess.PIPE).stdout.strip()
            assert restored == b"1|3"
            assert upgrade.maintenance.db(clone, *upgrade.maintenance.PSQL, "-c",
                "SELECT count(*) FROM shadow_runs WHERE state->>'paused'='true' AND state->>'supervised'='false'",
                stdout=subprocess.PIPE).stdout.strip() != b"0"
            upgrade.rehearsal.boot_clone(clone, job["image"], job["target"], schema=2)
        finally:
            upgrade.rehearsal.reap_clone(install)
    assert upgrade.rehearsal.db_identity(install, upgrade.BASE) == ident == job["database"]
    assert install.services() == [job["image"]]*2 and (install.root/"current").resolve() == release
    print(json.dumps(dict(phase=json.loads(proof.read_text())["phase"], source=job["base"], target=job["target"],
        image=job["image"], schema=upgrade.schema_version(install), interrupted_exit=47, fenced_write=True,
        unchanged_volume=True, preserved_records=job["records"], new_records=newer,
        archive_sha256=job["archive_sha256"], new_archive_sha256=backup["sha256"],
        recovered_policy_version=3, restored_paused=True), sort_keys=True))


if __name__ == "__main__":
    main()
