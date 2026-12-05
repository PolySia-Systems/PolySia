"""Run a private operator/restart/restore drill inside a dedicated Helsinki Compose namespace."""

import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from uuid import uuid4


ROOT = Path(__file__).resolve().parents[1]
PROJECT = os.environ.get("POLYSIA_PROJECT", "")
if not PROJECT.startswith("polysia-joint-qa"):
    sys.exit("Use a dedicated polysia-joint-qa Compose namespace.")
REPLAY = str(uuid4())
DRAFTS = sorted([str(uuid4()), str(uuid4())])
LEADER = "0x" + "1" * 40


def command(*args, stdin=None, project=PROJECT, timeout=100, check=True):
    if args[:2] == ("docker", "compose"):
        args = (*args[:2], "--env-file", "/dev/null", "--file", str(ROOT / "compose.yaml"),
                "--project-name", project, *args[2:])
    return subprocess.run(list(args), input=stdin, env=dict(os.environ, POLYSIA_PROJECT=project,
                                                            COMPOSE_PROJECT_NAME=project), cwd=ROOT,
                          text=True, capture_output=True, timeout=timeout, check=check)


def database_id(project):
    identity = command("docker", "compose", "ps", "-q", "db", project=project).stdout.strip()
    if not identity:
        raise RuntimeError("Dedicated database is unavailable")
    info = json.loads(command("docker", "inspect", identity).stdout)[0]
    labels = info["Config"]["Labels"]
    if labels.get("com.docker.compose.project") != project or labels.get("com.docker.compose.service") != "db":
        raise RuntimeError("Database ownership differs from the intended Compose project")
    return info["Id"]


def cli(action, *args, **kwargs):
    return command(sys.executable, "tools/ops.py", "shadow", "joint", action, REPLAY, *args, **kwargs)


def run():
    seeder = """from tests.research_fixture import save_selection
from polysia.discovery_schema import save_draft
import sys
leader,*keys=sys.argv[1:]
save_selection(dict(address=leader,name="Joint recovery fixture"))
for key in keys:
    save_draft(dict(id=key,revision=0,address=leader,name="Joint recovery fixture",budget_usd="20",entry_usd="2.02",policy='hold_to_resolution'))
"""
    command("docker", "compose", "run", "--rm", "--no-deps", "-T", "-v", f"{ROOT / 'tests'}:/app/tests:ro", "app",
            "python", "-c", seeder, LEADER, *DRAFTS)
    tape = json.loads((ROOT / "tests/fixtures/shadow-cycle.json").read_text())[:1]
    tape[0].update(price="0.50")
    tape[0]["book"].update(ask="0.50", ask_size="5")
    args = ["--draft", DRAFTS[0], "1", "--draft", DRAFTS[1], "1", "--cash", "4.04",
            "--start-ms", "1800000000000"]
    cli("start", *args, stdin=json.dumps(tape))
    cli("step")
    pending = json.loads(cli("export").stdout)
    source_db = database_id(PROJECT)
    command("docker", "compose", "restart", "db")
    command("docker", "compose", "up", "-d", "--wait", "db")
    assert pending == json.loads(cli("export").stdout)
    assert pending["state"]["pending"] and pending["reserved_usd"] != "0"
    with tempfile.TemporaryDirectory() as private:
        archive = str(Path(private) / "joint.sql")
        receipt = json.loads(command(sys.executable, "tools/maintenance.py", "backup", archive).stdout)
        restored = json.loads(command(sys.executable, "tools/maintenance.py", "restore", archive,
                                      "--sha256", receipt["sha256"]).stdout)["project"]
        if not re.fullmatch(r"polysia-r-[a-f0-9]{30}", restored) or restored == PROJECT:
            raise RuntimeError("Invalid generated restore project")
        clone_db = database_id(restored)
        if clone_db == source_db:
            raise RuntimeError("Restore clone unexpectedly shares the source database")
        try:
            # The restored project has no application image. Run the exact source image under its namespace.
            command("docker", "image", "tag", PROJECT + "-app", restored + "-app")
            exported = json.loads(cli("export", project=restored).stdout)
            assert exported["state"].pop("restore_hold") and not pending["state"]["restore_hold"]
            assert exported["state"] == {k:v for k,v in pending["state"].items() if k != "restore_hold"}
            blocked = cli("run", project=restored, check=False)
            assert blocked.returncode and "Restored joint replay is held" in blocked.stderr
            cli("release", project=restored)
            source = json.loads(cli("run").stdout)
            recovered = json.loads(cli("run", project=restored).stdout)
            assert recovered["state"].pop("last_released_cursor") == pending["state"]["cursor"]
            assert source == recovered
            assert len([j for j in source["state"]["journal"] if j["kind"] == "matched"]) == 2
            print(json.dumps(dict(shared_account_id=REPLAY, pending_survived_restart=True,
                                  restored_interlock=True, recovered_equals_source=True,
                                  spent_fees=source["state"]["fees_usd"], spendable=source["shared_spendable_usd"],
                                  archive_sha256=receipt["sha256"]), sort_keys=True))
        finally:
            if database_id(PROJECT) != source_db or database_id(restored) != clone_db:
                raise RuntimeError("Database ownership changed; inspect the dedicated QA projects manually")
            command("docker", "compose", "down", "--volumes", project=restored)
            command("docker", "image", "rm", restored + "-app", check=False)
        for resource in ("container", "volume"):
            leftovers = command("docker", resource, "ls", "-q", "--filter",
                                "label=com.docker.compose.project=" + restored).stdout.strip()
            if leftovers:
                raise RuntimeError("Generated recovery clone retained " + resource)
        if json.loads(cli("export").stdout) != source:
            raise RuntimeError("Original joint replay changed during clone cleanup")


if __name__ == "__main__":
    try:
        run()
    except subprocess.CalledProcessError as exc:
        sys.exit(f"Qualification command failed ({exc.returncode}): {exc.stderr}")
