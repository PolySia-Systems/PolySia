"""Exercise operator-only transaction boundaries on a disposable installed pair.

Run as host operator after creating this rehearsal's private backup and certificate.
"""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT / "tools"))
import same_schema as ss


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--crash", choices=["during-rehearsal","before-hold","before-images","before-terminal"])
    args = parser.parse_args()
    if not re.fullmatch(r"polysia-sameschema-qa(?:-[a-z0-9]{1,6})?",args.project):
        parser.error("Use a dedicated polysia-sameschema-qa installation.")
    install = ss.Installation(args.project,args.port)
    project = install.project
    proof_path = install.control/"same-schema.json"
    job = json.loads(proof_path.read_text())
    old = install.release(ss.BASE)
    if args.crash:
        with install.lock():
            if args.crash == "during-rehearsal":
                command = ss.command
                def stop_after_worker(*argv, **kw):
                    result = command(*argv, **kw)
                    if argv[:2] == ("docker","run") and argv[-2:] == ("worker","--serve"):
                        assert ss.inspect("container",result)["State"]["Running"]
                        os._exit(47)
                    return result
                with patch.object(ss,"command",stop_after_worker):
                    ss.certify(install,Path(job["archive"]),job["archive_sha256"],job["image"])
            elif args.crash == "before-hold":
                write_json = ss.write_json
                def before_hold(path, data, mode):
                    if path == install.state/"workspace-hold.json":
                        os._exit(47)
                    return write_json(path,data,mode)
                with patch.object(ss,"write_json",before_hold):
                    ss.cutover(install,job,False)
            elif args.crash == "before-images":
                command = ss.command
                def interrupt(*argv, **kw):
                    if argv == ("docker","image","tag",job["image"],project+"-app"):
                        os._exit(47)
                    return command(*argv, **kw)
                with patch.object(ss,"command",interrupt):
                    ss.cutover(install,job,False)
            else:
                with patch.object(ss,"finalize",lambda *_: os._exit(47)):
                    ss.cutover(install,job,False)
        raise AssertionError("The persistent boundary was not reached.")

    cmd = [sys.executable,str(ROOT/"tools/same_schema.py"),"--project",project,"--port",str(args.port)]
    ordinary = [sys.executable,str(old/"tools/release_update.py"),"--project",project,"--port",str(args.port)]
    def invoke(argv, *, success=True, needle=None, wanted=None):
        answer = subprocess.run(argv,capture_output=True,text=True,timeout=480)
        assert (answer.returncode == 0) == success, answer.stderr[-300:]
        if needle:
            assert needle in answer.stderr, answer.stderr[-300:]
        if wanted is not None:
            assert answer.returncode == wanted, answer.returncode
        return answer.stdout
    def sql(statement):
        return install.compose(old,"exec","-T","--user","nobody","db","psql","-XqAt",
                               "-v","ON_ERROR_STOP=1","-d","polysia","-c",statement)
    def is_fenced():
        marker = json.loads((install.state/"workspace-hold.json").read_text())
        assert marker["id"] == json.loads(proof_path.read_text())["id"]
        assert not (install.inbox/marker["id"]).exists()
        try:
            install.compose(old,"run","--rm","--no-deps","-T","app","python","-c",
                            "from polysia.foundation import connect; connect()")
        except ss.UpdateError:
            pass
        else:
            raise AssertionError("An ordinary CLI obtained the fenced workspace.")

    assert job["phase"] == "certified"
    assert ss.db_identity(install) == job["database"]
    assert sql("SELECT count(*) FROM shadow_runs") == "1"
    initial = ss.dump(project,ss.FULL_KEY)
    assert job["source_dump"] == initial
    relaunch = [sys.executable,__file__,"--project",project,"--port",str(args.port),"--crash"]
    invoke(relaunch+["during-rehearsal"],success=False,wanted=47)
    attempt = install.control/"rehearsal.json"
    clone = json.loads(attempt.read_text())["clone"]
    probes = ["docker","container","ls","-aq","--filter",f"label={ss.REHEARSAL_LABEL}={clone}"]
    assert len(ss.command(*probes).splitlines()) == 2
    assert ss.inspect("container",clone+"-db-1")["State"]["Running"]
    invoke(cmd+["reap"])
    invoke(cmd+["reap"])
    assert not attempt.exists() and not ss.command(*probes)
    for kind in ("container","volume","network"):
        assert not ss.command("docker",kind,"ls",*(["-a"] if kind == "container" else []),"-q",
                              "--filter","label=com.docker.compose.project="+clone)
    assert ss.db_identity(install) == job["database"] and ss.dump(project,ss.FULL_KEY) == initial
    cert_args = cmd+["certify",job["archive"],"--sha256",job["archive_sha256"],"--target-image"]
    sql("CREATE SEQUENCE qualification_extra_sequence")
    try:
        invoke(cert_args+[job["image"]],success=False,needle="full source schema")
    finally:
        sql("DROP SEQUENCE qualification_extra_sequence")
    # A release marker alone cannot qualify an image with a broken default entrypoint.
    temporary = ss.command("docker","create","--network","none",job["image"])
    try:
        broken = ss.command("docker","commit","--change",'CMD ["false"]',temporary)
        try:
            invoke(cert_args+[broken],success=False,needle="Restored application startup failed")
        finally:
            ss.command("docker","image","rm",broken)
    finally:
        ss.command("docker","rm",temporary)
    assert json.loads(proof_path.read_text()) == job and not attempt.exists()
    invoke(ordinary + ["stage",ss.TARGET,job["image"]],success=False,needle="changes deployment or storage definitions")
    # Positive reservation with no pending ID is deliberately inconsistent; the operator must defer.
    sql("""UPDATE shadow_runs SET state=jsonb_set(state,'{reserved}','"1"'::jsonb)""")
    try:
        invoke(cmd+["apply"],success=False,needle="reservations")
    finally:
        sql("""UPDATE shadow_runs SET state=jsonb_set(state,'{reserved}','"0"'::jsonb)""")
    assert json.loads(proof_path.read_text())["phase"] == "certified"
    # Changes after the archive, including a sequence-only change, invalidate qualification.
    sql("SELECT setval('shadow_journal_seq_seq', 99, true)")
    try:
        invoke(cmd+["apply"],success=False,needle="differs")
    finally:
        sql("SELECT setval('shadow_journal_seq_seq', (SELECT max(seq) FROM shadow_journal), true)")
    assert ss.dump(project,ss.FULL_KEY) == initial
    invoke(relaunch+["before-hold"],success=False,wanted=47)
    assert not (install.state/"workspace-hold.json").exists()
    record = """from polysia.watch_accounts import save_wallet
save_wallet({"address":"0x"+"7"*40, "label":"Accepted during interrupted preparation"})"""
    install.compose(old,"run","--rm","--no-deps","-T","app","python","-c",record)
    invoke(cmd+["apply"],success=False,needle="differs")
    invoke(cmd+["cancel"])
    assert json.loads(proof_path.read_text())["phase"] == "withdrawn"
    assert sql("SELECT count(*) FROM watched_wallets WHERE label='Accepted during interrupted preparation'") == "1"
    new_archive = Path(job["archive"]).with_name("after-prepare-"+ss.uuid4().hex+".sql")
    receipt = ss.maintenance.backup(project,new_archive)
    invoke(cmd+["certify",str(new_archive),"--sha256",receipt["sha256"],"--target-image",job["image"]])
    job = json.loads(proof_path.read_text())
    initial = job["source_dump"]
    invoke(relaunch+["before-images"],success=False,wanted=47)
    is_fenced()
    invoke(ordinary+["process"])
    assert json.loads((install.state/"notice.json").read_text())["phase"] == "failed"
    for action in ("withdraw","retry","rollback"):
        invoke(ordinary+[action],success=False)
    invoke(ordinary+["stage",ss.TARGET,job["image"]],success=False,needle="existing staged release")
    # Changing the untouched DB while fenced (test-only admin) must also prevent rollback.
    sql("UPDATE discovery_settings SET revision=revision+1")
    try:
        invoke(cmd+["rollback"],success=False,needle="differs")
        is_fenced()
    finally:
        sql("UPDATE discovery_settings SET revision=revision-1")
    invoke(cmd+["rollback"])
    restored = json.loads(proof_path.read_text())
    assert restored["phase"] == "rolled_back" and install.services() == [job["before"]]*2
    assert (install.root/"current").resolve() == old and ss.dump(project,ss.FULL_KEY) == initial
    assert not (install.state/"workspace-hold.json").exists()
    invoke(cmd+["certify",job["archive"],"--sha256",job["archive_sha256"],"--target-image",job["image"]])
    invoke(relaunch+["before-terminal"],success=False,wanted=47)
    is_fenced()
    assert json.loads(proof_path.read_text())["phase"] == "finalizing"
    invoke(ordinary+["process"])
    invoke(cmd+["apply"])
    invoke(cmd+["apply"])
    final = json.loads(proof_path.read_text())
    assert final["phase"] == "verified" and install.services() == [job["image"]]*2
    assert (install.root/"current").resolve() == install.release(ss.TARGET)
    assert not (install.state/"workspace-hold.json").exists()
    assert ss.db_identity(install) == job["database"] and ss.dump(project,ss.FULL_KEY) == initial
    print(json.dumps(dict(phase=final["phase"],source=ss.BASE,target=ss.TARGET,prior=job["before"],
                          image=job["image"],source_dump=initial,restore_dump=final["restore_dump"],
                          archive_sha256=job["archive_sha256"],quiet_refusals=True,unchanged_volume=True,
                          unchanged_database=True,interrupted_rehearsal_reaped=True,broken_boot_rejected=True,
                          incomplete_schema_rejected=True,prehold_write_preserved=True,
                          interrupted_before_images=True,restored_previous=True,
                          interrupted_before_terminal=True,retry_verified=True)))


if __name__ == "__main__":
    main()
