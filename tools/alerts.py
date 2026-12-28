"""Private, installation-bound Telegram notifications. No browser token or incoming commands."""
from datetime import datetime, timezone
from getpass import getpass
from http.client import HTTPSConnection, HTTPException
import json
import os
import re
import shutil
import stat
import sys
from time import time
from uuid import uuid4

import ops
import release_update as host
import workspace

ACTIONS = {
    "worker": "Check worker scans and provider coverage in Operations.",
    "backup": "Inspect the last protected recovery point before maintenance.",
    "application": "Check private access and application status.",
    "storage": "Check host free space and database status.",
    "orders": "Review unresolved orders. Do not retry.",
    "access": "Check account authorization before resuming.",
    "maintenance": "Read the maintenance receipt before retrying.",
    "test": "Confirm this private chat on the host.",
}


def deliver(destination, category, event, reference, at):
    """Only Telegram's acceptance of this message in the confirmed private chat counts."""
    if (category not in ACTIONS or event not in ("alert", "resolved", "test")
            or not re.fullmatch(r"[a-f0-9]{32}", reference)
            or not re.fullmatch(r"[A-Za-z0-9 -]{1,28}", destination["label"])
            or not re.fullmatch(r"[1-9][0-9]{4,15}", destination["chat"])
            or not re.fullmatch(r"[0-9]{5,16}:[a-zA-Z0-9_-]{30,60}", destination["token"])):
        raise ops.InstallError("Invalid private Telegram destination. Check the owner settings.")
    stamp = datetime.fromtimestamp(at, timezone.utc).isoformat(timespec="seconds")
    text = "\n".join([destination["label"], event.upper()+" / "+category, stamp, reference, ACTIONS[category]])
    http = HTTPSConnection("api.telegram.org", timeout=5)
    try:
        http.request("POST", "/bot"+destination["token"]+"/sendMessage",
                     json.dumps(dict(chat_id=int(destination["chat"]), text=text, protect_content=True)),
                     {"Content-Type": "application/json"})
        reply = http.getresponse()
        if reply.status in (400,401,403,404):
            return "failed"
        if reply.status != 200:
            return "unknown"
        data = json.loads(reply.read(16385))
        message = data["result"]
        if (data["ok"] is True and message["chat"]["type"]=="private"
                and str(message["chat"]["id"])==destination["chat"] and message["text"]==text
                and type(message["message_id"]) is int and message["message_id"]>0):
            return "accepted"
    except (OSError, HTTPException, TypeError, KeyError, ValueError, RecursionError):
        pass
    finally:
        http.close()
    return "unknown"


def progressing(container):
    """A running container with no recent completed scans cannot resolve an incident."""
    from time import monotonic
    import subprocess
    try:
        value = workspace.docker("exec",container["Id"],"cat","/dev/shm/polysia-scan")
        return value.isdecimal() and len(value)<=15 and 0 < int(value) and 0 <= monotonic()-int(value) < 90
    except (OSError,ValueError,subprocess.SubprocessError):
        return False


def missing_access(app, expected):
    if not expected:
        return False
    if not re.fullmatch("[a-f0-9]{64}",expected) or not app["State"]["Running"] or app["State"].get("Paused"):
        return True
    import subprocess
    try:
        actual = workspace.docker("exec",app["Id"],"cat","/tmp/polysia-owner/read-grants")
        return actual!=expected
    except (OSError,ValueError,subprocess.SubprocessError):
        return True


def observe(project, port, bound=None):
    """Only local, bounded observations. A failed read cannot clear a previous incident."""
    workspace.local_docker()
    containers = {}
    for service in ("app","shadow-worker","db"):
        info = workspace.inspect("container", project+"-"+service+"-1")
        labels = info["Config"]["Labels"]
        if (labels.get(workspace.PREFIX+"project")!=project
                or labels.get(workspace.PREFIX+"service")!=service):
            raise ops.InstallError("Unexpected service owner. No notification sent.")
        containers[service] = info
    db = containers["db"]
    if bound and db["Id"] != bound["database"]:
        raise ops.InstallError("Database replaced. Rebind alerts after verifying the installation.")
    running = {k:v["State"]["Running"] and not v["State"].get("Paused") for k,v in containers.items()}
    active = dict(worker=not running["shadow-worker"] or not running["db"] or not progressing(containers["shadow-worker"]),
                  application=not running["app"] or not ops.status(project,port,operational=True).get("ready"),
                  storage=not running["db"] or shutil.disk_usage(workspace.INSTALLATIONS/project).free < 512*1024**2)
    if not running["db"]:
        if not bound:
            raise ops.InstallError("Verify the running database before enrollment.")
        return bound,active
    facts = workspace.docker("exec","--user","nobody",db["Id"],"psql","-XqAt","-v","ON_ERROR_STOP=1",
        "-d","polysia","-c","""SELECT replace(instance_id::text,'-',''),
        EXISTS(SELECT FROM execution_intents WHERE status NOT IN ('closed','withheld','reserved')),
        EXISTS(SELECT FROM account_access WHERE NOT archived AND
            (evidence->>'status' IN ('changed','expired','revoking') OR
            (evidence->>'status'='readable' AND (evidence->>'expires')::timestamptz<=now()))),
        (SELECT encode(sha256(convert_to(string_agg(evidence->>'session',','
                ORDER BY (evidence->>'session') COLLATE "C"),'UTF8')),'hex')
         FROM account_access WHERE NOT archived AND actor='workspace-owner'
            AND lifetime=instance_id AND evidence->>'status'='readable')
        FROM schema_metadata""").split("|")
    if len(facts)!=4 or not re.fullmatch("[a-f0-9]{32}",facts[0]) or not set(facts[1:3]) <= {"t","f"}:
        raise ops.InstallError("Cannot verify alert scope.")
    identity = dict(database=db["Id"],installation=facts[0])
    if bound and identity!=bound:
        raise ops.InstallError("Installation changed. Rebind alerts after recovery.")
    active.update(orders=facts[1]=="t",access=facts[2]=="t" or missing_access(containers["app"],facts[3]))
    return identity,active


def advance(state, observations, now, persist):
    """One bounded slot per category. Persist uncertainty before every network attempt."""
    for category, failed in observations.items():
        record = state["incidents"].get(category)
        if not record or record["active"] != failed:
            if not failed and (not record or not record["reported"]):
                state["incidents"].pop(category, None)
                continue
            reference = uuid4().hex if failed else record["reference"]
            record = state["incidents"][category] = dict(reference=reference, active=failed,
                since=now, reported=False, acknowledged=False, result="pending", attempts=0)
        if record["reported"] or record["acknowledged"] or record["attempts"]>=3:
            continue
        if failed and category not in ("orders","access") and now-record["since"]<60:
            continue
        if record["attempts"] and now-record["attempted"] < 120*record["attempts"]:
            continue
        record.update(attempts=record["attempts"]+1, attempted=now, result="unknown", reported=True)
        persist()
        outcome = deliver(state["destination"], category, "alert" if failed else "resolved",
                          record["reference"], record["since"])
        # A lost reply can represent acceptance. Do not send that message twice.
        record.update(result=outcome, reported=outcome!="failed")
        persist()
    state["observed"]=now
    persist()


def summary(state):
    if not state:
        return {"mode":"off","events":[]}
    return dict(mode="enabled", destination=state["destination"]["chat"][-3:],
                observed=state["observed"], events=[dict(category=k, **{key:r[key] for key in
                ("active","since","reference","result","acknowledged")}) for k,r in state["incidents"].items()])


def timer(site):
    name = site.project+"-alerts"
    for suffix, content in {
        "service": f"""[Unit]
Description=Read local PolySia incidents for {site.project}
[Service]
Type=oneshot
TimeoutStartSec=75
UMask=0077
Environment=POLYSIA_PROJECT={site.project} POLYSIA_PORT={site.port}
ExecStart=/usr/bin/python3 -B {site.root}/current/tools/ops.py alerts check
""",
        "timer": """[Unit]
Description=Check PolySia notifications
[Timer]
OnBootSec=90
OnUnitInactiveSec=60
AccuracySec=5
[Install]
WantedBy=timers.target
""",
    }.items():
        host.install_file(host.UNIT_DIRECTORY/(name+"."+suffix),content.encode(),unit=True)
    host.command("systemctl","daemon-reload")
    host.command("systemctl","enable","--now",name+".timer")


def run(project, port, args):
    try:
        return operate(project, port, args)
    except host.UpdateError as error:
        raise ops.InstallError("Verify the host installation and notification timer.") from error


def operate(project, port, args):
    from fcntl import flock, LOCK_EX, LOCK_NB
    site = host.Installation(project, int(port))
    if os.geteuid()!=0 or (site.root/"current").resolve()!=ops.ROOT:
        raise ops.InstallError("Use the selected installation on the protected host.")
    with (site.control/"alerts.lock").open("a") as lock:
        flock(lock, LOCK_EX | LOCK_NB)
        path = site.control/"telegram.json"
        state = {}
        if path.exists():
            info = path.lstat()
            if (not stat.S_ISREG(info.st_mode) or info.st_uid or info.st_mode & 0o077
                    or info.st_nlink!=1 or info.st_size>16384):
                raise ops.InstallError("Inspect protected notification storage.")
            state = json.loads(path.read_bytes())
        if args.operation=="status":
            print(json.dumps(summary(state)))
            return
        if args.operation=="off":
            path.unlink(missing_ok=True)
            host.sync_directory(site.control)
            state = {}
        if not state and args.operation=="check":
            return
        site.prepare("enable")
        def persist():
            if state:
                host.write_json(path,state,0o600)
            host.write_json(site.state/"alerts.json",dict(summary(state),
                installation=state.get("binding",{}).get("installation")),0o644)
        if args.operation=="enroll":
            if state or not sys.stdin.isatty() or not sys.stderr.isatty():
                raise ops.InstallError("Disable the old destination first. Use a private terminal.")
            workspace.preflight(project,"prepare",port)
            binding,_ = observe(project,port)
            destination = dict(label=input("Non-private installation label: ").strip(),
                               chat=getpass("Private numeric Telegram chat ID: "),token=getpass("Bot token: "))
            if not re.fullmatch(r"[1-9][0-9]{4,15}",destination["chat"]):
                raise ops.InstallError("Use the numeric ID of your private chat.")
            if input("Type TEST to send one test to the private chat ending "+destination["chat"][-3:]+": ")!="TEST":
                raise ops.InstallError("Enrollment canceled.")
            reference = uuid4().hex
            if (deliver(destination,"test","test",reference,int(time()))!="accepted"
                    or input("Enter the last eight characters of the received reference: ")!=reference[-8:]):
                raise ops.InstallError("Test not confirmed. Notifications remain off.")
            observe(project,port,binding)
            timer(site)
            state = dict(destination=destination,binding=binding,observed=int(time()),incidents={})
        elif args.operation=="check":
            _, observed = observe(project,port,state["binding"])
            if site.manifest.exists():
                observed["maintenance"]=json.loads(site.manifest.read_bytes())["phase"] in ("failed","rollback_failed")
            if (site.control/"archive-failed").is_file():
                observed["backup"]=True
            elif (site.control/"recovery.json").is_file():
                observed["backup"]=False
            advance(state,observed,int(time()),persist)
        elif args.operation=="ack":
            for item in state.get("incidents",{}).values():
                if item["reference"]==args.reference and item["active"]:
                    item["acknowledged"]=True
                    break
            else:
                raise ops.InstallError("No matching active incident. Check alerts status.")
        persist()
        if args.operation!="check":
            print(json.dumps(summary(state)))
