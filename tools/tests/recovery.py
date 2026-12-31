"""Exercise restart, backup and held restore on a fresh isolated QA installation.

Run python3 -B tools/tests/recovery.py from its trusted archive. Keep the DB running
and both app and shadow-worker stopped. Set POLYSIA_PROJECT and POLYSIA_TEST_PROJECT
to the same polysia-recovery-qa-<12 lower hex>, POLYSIA_PORT to its loopback port,
POLYSIA_TEST_REVISION, POLYSIA_TEST_IMAGE and POLYSIA_TEST_DB_ID to the independently
recorded commit, image digest and full database container ID. Set POLYSIA_RECOVERY_TEST_DB=1.
Only the generated clones are removed. Keep source writers stopped until the disposable
installation is retired. The fixture includes a supervised public Shadow subscription.
"""

from datetime import datetime, UTC
from decimal import Decimal
import errno
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from time import monotonic, sleep
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import maintenance
import workspace as ws
from workspace import ROOT, InstallError, require


def target():
    env = os.environ
    project = env.get("POLYSIA_TEST_PROJECT", "")
    revision = env.get("POLYSIA_TEST_REVISION", "")
    image = env.get("POLYSIA_TEST_IMAGE", "")
    db = env.get("POLYSIA_TEST_DB_ID", "")
    port = env.get("POLYSIA_PORT", "")
    require(env.get("POLYSIA_RECOVERY_TEST_DB") == "1"
            and re.fullmatch("polysia-recovery-qa-[a-f0-9]{12}", project)
            and project == env.get("POLYSIA_PROJECT")
            and re.fullmatch("[0-9]{4,5}", port) and 1024 <= int(port) <= 65535
            and env.get("POLYSIA_EXECUTION_MODE", "shadow") == "shadow"
            and env.get("POLYSIA_LIVE_ENABLED", "false") == "false"
            and not env.get("POLYSIA_LIVE_BINDING")
            and re.fullmatch(ws.IMAGE, image) and re.fullmatch("[a-f0-9]{64}", db)
            and re.fullmatch(ws.REVISION, revision)
            and (ROOT / "polysia/release.txt").read_text().strip() == revision,
            "Select the exact credential-free disposable recovery installation.")
    return project, revision, image, db


def idle(db):
    # Docker schedules pg_isready after the previous run completes. Wait for
    # a recorded completion instead of guessing when a delayed probe will finish.
    # This schedules the one strict client check. Never resample a refusal.
    deadline = monotonic() + 5
    while True:
        health = ws.inspect("container", db)["State"].get("Health", {})
        if not health.get("Log"):
            break
        age = (datetime.now(UTC) - datetime.fromisoformat(health["Log"][-1]["End"])).total_seconds()
        if 0 <= age < 1:
            break
        require(monotonic() < deadline, "Cannot verify the latest database health probe.")
        sleep(0.15)
    result = ws.docker("exec", "--user", "postgres", db, "psql", "-XqAt", "-d", "polysia", "-c",
                       "SELECT count(*) FROM pg_stat_activity WHERE backend_type='client backend' "
                       "AND pid <> pg_backend_pid()")
    require(result == "0", "Another database client is active.")


def source():
    project, _, image, db = target()
    volumes, ids, network = ws.inventory(project)
    require(db in ids and len(ids) == 3 and network and not network.get("Containers")
            and set(volumes) == {project + "_" + name for name in ws.VOLUMES},
            "Require one isolated DB and both stopped services.")
    require(ws.preflight(project, "shadow") == image, "Unexpected application image.")
    for cid in ids:
        info = ws.inspect("container", cid)
        config = info["Config"]
        service = config["Labels"][ws.PREFIX + "service"]
        require((service == "db") == (cid == db) and info["State"]["Running"] == (cid == db),
                "Unexpected database or active writer.")
        allowed = set(ws.inspect("image", info["Image"])["Config"]["Env"])
        if cid == db:
            allowed.update(("POSTGRES_DB=polysia", "POSTGRES_PASSWORD_FILE=/proc/sys/kernel/random/uuid",
                            "POSTGRES_INITDB_ARGS=--auth-local=peer --auth-host=reject"))
        else:
            require("POLYSIA_FIXTURE=true" in config["Env"], "Require a disposable application and worker.")
            allowed.update(("POLYSIA_FIXTURE=true", "PGHOST=/var/run/postgresql", "PGDATABASE=polysia", "PGUSER=nobody",
                            "POLYSIA_ENVIRONMENT_NAME=" + project, "POLYSIA_EXECUTION_MODE=shadow",
                            "POLYSIA_LIVE_ENABLED=false", "POLYSIA_LIVE_BINDING="))
        require(set(config["Env"]) <= allowed and not any(
            re.search("SIGNER|SIGNING|PRIVATE_KEY|SECRET|TOKEN|API_KEY|MNEMONIC|PASSWORD=", value.partition("=")[0] + "=")
            for value in config["Env"]), "Unexpected credentials or environment.")
    idle(db)
    return ids, volumes, network["Id"]


def clone_identity(project, acquired, original):
    require(re.fullmatch("polysia-r-[a-f0-9]{30}", project) and acquired
            and acquired[0] not in original[0] and acquired[2] != original[2]
            and {project + "_database", project + "_socket"} <= set(acquired[1])
            and len({v[1] for v in acquired[1].values()}) == len(acquired[1])
            and not ({v[1] for v in acquired[1].values()} & {v[1] for v in original[1].values()})
            and ws.preflight(project, "clone") == acquired, "Restore acquisition differs.")
    idle(acquired[0])


def cleanup(project, acquired):
    """Allow a subset only after the verified DB has already been removed."""
    require(re.fullmatch("polysia-r-[a-f0-9]{30}", project) and acquired[0] != target()[3],
            "Unexpected cleanup target.")
    with ws.claim(project):
        volumes, ids, network = ws.inventory(project)
        require(not ids and not ws.docker("image", "ls", "-q", project + "-app")
                and all(acquired[1].get(key) == value for key, value in volumes.items())
                and (not network or network["Id"] == acquired[2] and not network.get("Containers")),
                "Remaining clone resources differ.")
        if network:
            ws.docker("network", "rm", acquired[2])
        for name in volumes:
            ws.docker("volume", "rm", name)
        ws.preflight(project, "new-clone")


def compare(before, restored):
    require(before["receipts"] == restored["receipts"] and len(before["receipts"]) ==
            sum(d["revision"] for d in before["workspace"]["drafts"]), "Draft save evidence differs.")
    old_drafts = before["workspace"]["drafts"]
    drafts = restored["workspace"]["drafts"]
    require(len(old_drafts) == len(drafts) and all(a["edit_base"] != b["edit_base"]
            for a, b in zip(old_drafts, drafts)), "Restore reused a draft edit precondition.")
    expected = dict(before["workspace"], drafts=[dict(row, edit_base=next_row["edit_base"])
                                                 for row, next_row in zip(old_drafts, drafts)])
    require(expected == restored["workspace"] and before["workspace"]["period"] == "month"
            and len(before["watched"]) == 1 and before["watched"] == restored["watched"]
            and len(before["runs"]) == len(restored["runs"]) == 2, "Workspace recovery differs.")
    for old, new in zip(before["runs"], restored["runs"], strict=True):
        state = old["state"]
        expected = dict(state, supervised=False, paused=True, gap=True, poll_token=None,
                        last_attempt_ms=None, generation=state["generation"] + 1)
        audit = new["journal"][-1]
        decision = {key: audit[key] for key in ("kind", "occurred_ms", "evidence")}
        capacity = dict(old["entry_capacity"], hold="pending" if state["pending"] else "gap",
                        full_allowance_entries=0)
        require(old["control_version"] != new["control_version"], "Restore reused a control version.")
        require(audit["kind"] == "restored_paused" and audit["evidence"] == {
                    "pending": state["pending"], "generation": expected["generation"]}
                and new == dict(old, state=expected, journal=[*old["journal"], audit],
                                latest_decision=decision, entry_capacity=capacity, control_version=new["control_version"]), "Restored run differs.")
    replay = next(r for r in restored["runs"] if r["config"]["source"] == "replay")
    state = replay["state"]
    require(any(r["state"]["supervised"] for r in before["runs"]) and state["pending"]
            and Decimal(state["reserved"]) > 0 and Decimal(replay["pending_settlement_usd"]) > 0
            and Decimal(state["lots"]["YES01"]["size"]) > 0, "Missing recovery obligations.")
    pending = before["joint"]
    require(pending["state"]["pending"] and Decimal(pending["reserved_usd"]) > 0
            and pending["state"]["restore_hold"] is False
            and restored["joint"]["version"] != pending["version"]
            and restored["joint"] == dict(pending, version=restored["joint"]["version"],
                                         state=dict(pending["state"], restore_hold=True)),
            "Restored joint reservation or hold differs.")


def drill():
    project, revision, image, db = target()
    marker = str(uuid4())
    # Check the local daemon and mounts before inventory. Stop preflight never creates a container.
    ws.preflight(project, "stop")
    original = source()

    def verify():
        require(source() == original, "Source ownership changed.")

    def invoke(*args, restored=False, blocked=False, record=None, archive=None):
        verify()
        name = clone if restored else project
        if restored:
            clone_identity(clone, acquired, original)
        env = ["PGHOST=/var/run/postgresql", "PGDATABASE=polysia", "PGUSER=nobody",
               "POLYSIA_ENVIRONMENT_NAME=" + name, "POLYSIA_EXECUTION_MODE=shadow", "POLYSIA_LIVE_ENABLED=false",
               "POLYSIA_RECOVERY_TEST_DB=1", "POLYSIA_TEST_REVISION=" + revision,
               "POLYSIA_TEST_PROJECT=" + project, "POLYSIA_RECOVERY_CLONE=" + (name if restored else "")]
        state = "/run/polysia-update/state"
        mount = ["--tmpfs", state] if restored else ["-v", f"{project}_update-state:{state}:ro"]
        command = ["docker", "run", "--rm", "--pull", "never", "--network", "none", "--log-driver", "none",
                   "--read-only", "--tmpfs", "/tmp", *mount, "-v", f"{name}_socket:/var/run/postgresql:ro",
                   "-v", f"{ROOT / 'tests'}:/app/tests:ro", *[x for item in env for x in ("-e", item)],
                   image, "python", *args]
        if record is not None:
            command.insert(2, "-i")
        if archive is not None:
            # The restored DB has no project image tag. Use the same verified immutable
            # application and the operator archive module on the isolated clone socket.
            result = subprocess.run(command, stdout=archive, stderr=subprocess.PIPE,
                                    preexec_fn=maintenance.limit_dump_size, timeout=120)
            require(result.returncode == 0, "Follow-up operator archive failed.")
            return
        result = subprocess.run(command, input=json.dumps(record).encode() if record is not None else None,
                                capture_output=True, timeout=120)
        if blocked:
            require(result.returncode == 1 and b"Restored joint replay is held" in result.stderr,
                    "The restored replay did not reject progression.")
            return
        action = args[-2]
        require(result.returncode == 0, f"Private fixture {action} failed ({result.returncode}).")
        return json.loads(result.stdout)

    def capture(action, *, measure=False):
        return invoke("-c", "import json,sys; from tests.recovery_fixture import capture; "
                      f"print(json.dumps(capture(*sys.argv[1:], measure={measure})))",
                      action, marker, restored=action == "restored")

    def controls(previous):
        return invoke("-c", "import json,sys; from tests.recovery_fixture import restored_controls; "
                      "print(json.dumps(restored_controls(sys.argv[1],json.loads(sys.argv[2]))))",
                      marker, json.dumps(previous), restored=True)

    def retire_database():
        verify()
        clone_identity(clone, acquired, original)
        ws.docker("stop", acquired[0])
        ws.docker("container", "rm", acquired[0])

    from release_update import QUIET
    require(invoke("-c", "import json,sys; from tests.recovery_fixture import maintenance_matrix; "
                   "print(json.dumps(maintenance_matrix(sys.argv[2])))", "admission", QUIET) is True,
            "The host and application maintenance decisions differ.")
    before = capture("seed", measure=True)
    history = before.pop("history")

    def restored_snapshot():
        snapshot = capture("restored", measure=True)
        require(snapshot.pop("history") == history, "Restored observations or journal differ.")
        return snapshot
    verify()
    ws.docker("restart", db)
    for _ in range(60):
        if ws.inspect("container", db)["State"]["Health"]["Status"] == "healthy":
            break
        sleep(1)
    else:
        raise InstallError("The restarted database did not recover.")
    require(before == capture("source"), "Pending workspace changed across restart.")
    verify()
    with tempfile.TemporaryDirectory() as private:
        from polysia.backup_contract import MAX_BYTES

        path = Path(private) / "workspace.sql"
        require(invoke("-c", "import json; from tests.recovery_fixture import web_refusal; "
                       "print(json.dumps(web_refusal()))", "web", marker) is True,
                "Oversized web transfer was not refused.")
        require(invoke("-c", "import json; from tests.recovery_fixture import grant; "
                       "print(json.dumps(grant()))", "grant", marker) is True,
                "The synthetic grant was not observed.")
        started = monotonic()
        receipt = maintenance.backup(project, path)
        export_seconds = round(monotonic() - started, 3)
        require(MAX_BYTES < receipt["bytes"] < maintenance.OPERATOR_MAX_BYTES,
                "The drill must exceed the web limit and fit the operator channel.")
        record = invoke("-c", "import json; from tests.recovery_fixture import restrict; "
                        "print(json.dumps(restrict()))", "restrict", marker)
        started = monotonic()
        first, acquired = maintenance.restore_with_identity(path, receipt["sha256"])
        restore_seconds = round(monotonic() - started, 3)
        clone = first["project"]
        with ws.claim(clone):
            compare(before, restored_snapshot())
            issued = controls(None)
            require(invoke("-c", "import json,sys; from tests.recovery_fixture import split_recovery; "
                           "print(json.dumps(split_recovery(json.load(sys.stdin))))",
                           "split", marker, restored=True, record=record) is True,
                    "Split settlement or replay failed on the independent clone.")
            retire_database()
        cleanup(clone, acquired)
        require(capture("source") == before, "First restore changed source evidence.")
        restored, acquired = maintenance.restore_with_identity(path, receipt["sha256"])
    clone = restored["project"]
    require(clone != first["project"], "Independent restore reused a project.")
    with ws.claim(clone):
        snapshot = restored_snapshot()
        compare(before, snapshot)
        current = controls(issued)
        require(issued.keys() == current.keys() and set(issued.values()).isdisjoint(current.values()),
                "Independent restores shared a control version.")

        def joint(action, version=None, **options):
            constraint = ("--version", version) if version else ()
            return invoke("-m", "polysia.shadow", "joint", action, marker, *constraint, **options)
        held = joint("export", restored=True)
        joint("run", held["version"], restored=True, blocked=True)
        require(joint("export", restored=True) == held == snapshot["joint"],
                "Held state changed.")
        released = joint("release", held["version"], restored=True)
        final = joint("run", joint("export")["version"])
        recovered = joint("run", released["version"], restored=True)
        source_version = final.pop("version")
        require(recovered.pop("version") != source_version, "Restore reused a replay version.")
        require(recovered["state"].pop("last_released_cursor") == before["joint"]["state"]["cursor"]
                and final == recovered and final["finished"]
                and Decimal(final["shared_spendable_usd"]) == Decimal("1.515")
                and Decimal(final["state"]["fees_usd"]) == Decimal("0.025")
                and sum(row["kind"] == "matched" for row in final["state"]["journal"]) == 2,
                "Shared replay outcomes differ.")
        final["version"] = source_version
        require(invoke("-c", "import json,sys; from tests.recovery_fixture import restrictions; "
                       "print(json.dumps(restrictions(json.load(sys.stdin))))",
                       "restrictions", marker, restored=True, record=record) is True,
                "Post-snapshot restrictions were lost.")
        parent, parent_identity = clone, acquired
        with tempfile.TemporaryDirectory() as private:
            successor = Path(private) / "successor.sql"
            with successor.open("x+b") as output:
                os.fchmod(output.fileno(), 0o600)
                invoke("-m", "polysia.backup", restored=True, archive=output)
                checksum = maintenance.digest(output)
            subsequent = invoke("-c", "import json,sys; from tests.recovery_fixture import reseal; "
                                "print(json.dumps(reseal(json.load(sys.stdin))))",
                                "reseal", marker, restored=True, record=record)
            child, child_identity = maintenance.restore_with_identity(successor, checksum)
        retire_database()
    # Deliberately drop the claim mid-teardown. Recheck remaining resources on re-entry.
    for _ in range(2):
        verify()
        cleanup(parent, parent_identity)
        require(capture("source") == dict(before, joint=final), "Source changed during clone cleanup.")
    clone, acquired = child["project"], child_identity
    require(clone not in (first["project"], parent) and acquired[0] != parent_identity[0],
            "Chained recovery reused a resource.")
    with ws.claim(clone):
        require(invoke("-c", "import json,sys; from tests.recovery_fixture import restrictions; "
                       "print(json.dumps(restrictions(json.load(sys.stdin))))",
                       "restrictions", marker, restored=True, record=subsequent) is True,
                "Chained recovery lost financial obligations or access restrictions.")
        retire_database()
    cleanup(clone, acquired)
    print(json.dumps(dict(project=project, revision=revision, image=image, database=db,
                          clone=parent, removed=parent_identity[0], backup_sha256=receipt["sha256"],
                          bytes=receipt["bytes"], export_seconds=export_seconds, restore_seconds=restore_seconds,
                          web_refused=True, repeated_history=history,
                          successor=clone, successor_removed=acquired[0], successor_sha256=checksum,
                          chained_restores=2, verified_partial_and_terminal=True, recovery_io=record["io"],
                          pending_survived_restart=True, history_preserved=True, restored_interlock=True,
                          recovered_equals_source=True, cleanup_repeated=True, independent_restores=2,
                          cross_restore_controls_rejected=True, reused_draft_revision_rejected=True,
                          restored_restrictions=True, private_held=True,
                          spendable=final["shared_spendable_usd"], spent_fees=final["state"]["fees_usd"])))


def main():
    project = target()[0]
    with ws.claim(project):
        try:
            with ws.claim(project):
                raise AssertionError("A competing recovery process could acquire the same installation.")
        except InstallError as exc:
            if not isinstance(exc.__cause__, OSError) or exc.__cause__.errno != errno.EADDRINUSE:
                raise
        drill()


if __name__ == "__main__":
    try:
        main()
    except InstallError as exc:
        sys.exit(str(exc))
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as exc:
        sys.exit(f"Recovery drill failed ({type(exc).__name__}). Inspect isolated resources before retrying.")
