"""Apply operator-qualified application images to one installed, nontrading Linux workspace."""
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

import ops
import release_supply as supply
from ops import InstallError, compose_args, status
import workspace
from workspace import AGENT_FILES


SHA = r"[a-f0-9]{40}"
IMAGE = r"sha256:[a-f0-9]{64}"
SERVICES = ("app", "shadow-worker")
UNIT_DIRECTORY = Path("/etc/systemd/system")
# The installed application issues the final receipt after replaying a flat wallet.
# Any later journal entry invalidates it. Match release_request.maintenance_holds.
IDLE = """SELECT NOT EXISTS(SELECT FROM shadow_runs WHERE state->>'supervised' = 'true'
OR state->>'pending' IS NOT NULL OR state->>'poll_token' IS NOT NULL)
AND NOT EXISTS(SELECT FROM shadow_shared_accounts WHERE state->>'pending' IS NOT NULL
OR state->>'supervised' = 'true' OR state->>'poll_token' IS NOT NULL)
AND NOT EXISTS(SELECT FROM execution_accounts WHERE NOT stopped OR NOT paused)
AND NOT EXISTS(SELECT FROM execution_intents WHERE status NOT IN ('closed','withheld') OR reserve<>0)
AND NOT EXISTS(SELECT FROM execution_accounts a WHERE a.policy->>'environment'='provider'
            AND NOT EXISTS(SELECT FROM execution_events e WHERE e.wallet=a.wallet
                AND e.intent IS NULL AND e.evidence->>'kind'='flat'
                AND e.evidence->>'mandate'=a.policy->>'reference'
                AND e.evidence->>'revision'=a.revision::text
                AND e.reference='flat:'||(e.evidence->>'after')
                AND e.seq=(SELECT max(seq) FROM execution_events WHERE wallet=a.wallet)))"""
QUIET = IDLE + """ AND NOT EXISTS(SELECT FROM account_access
    WHERE NOT archived AND (evidence->>'status') IS DISTINCT FROM 'revoked')"""


class UpdateError(Exception):
    pass


def check(ok, message):
    if not ok:
        raise UpdateError(message)


def command(*args, env=None, timeout=100):
    proc = subprocess.run(args, text=True, capture_output=True, timeout=timeout, env=env)
    check(proc.returncode == 0, "Host command failed: " + " ".join(args[:2]) + ". Inspect the local service.")
    return proc.stdout.strip()


def inspect(kind, name):
    return json.loads(command("docker", kind, "inspect", name))[0]


def sync_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def write_json(path, data, mode):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf-8", delete=False) as tmp:
        name = Path(tmp.name)
        os.fchmod(tmp.fileno(), mode)
        json.dump(data, tmp)
        tmp.flush()
        os.fsync(tmp.fileno())
    try:
        os.replace(name, path)
        sync_directory(path.parent)
    finally:
        name.unlink(missing_ok=True)


def verify_file(path, content):
    info = path.lstat()
    check(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_nlink == 1
          and not info.st_mode & 0o022, "Unexpected update file ownership or permissions.")
    check(path.read_bytes() == content, "The installed update agent or unit differs. Inspect the installation.")


def install_file(path, content, *, unit=False):
    try:
        verify_file(path, content)
        return
    except FileNotFoundError:
        pass
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as output:
        try:
            output.write(content)
            output.flush()
            os.fchmod(output.fileno(), 0o644 if unit else 0o600)
            os.fsync(output.fileno())
            os.replace(output.name, path)
            sync_directory(path.parent)
        finally:
            Path(output.name).unlink(missing_ok=True)


class Installation:
    def __init__(self, project, port):
        check(re.fullmatch(r"polysia-[a-z0-9-]{1,30}|" + workspace.RESTORED, project) and 1 <= port <= 65535,
              "Invalid installation name or loopback port.")
        self.project, self.port = project, port
        self.root = workspace.INSTALLATIONS / project
        check(self.root.is_dir() and self.root.resolve() == self.root, "Missing installation root.")
        self.control = self.root / "maintenance"
        self.control.mkdir(mode=0o700, exist_ok=True)
        for directory in (self.root, self.control):
            st = directory.lstat()
            check(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and not st.st_mode & 0o022,
                  "The installation and maintenance directories must be root-controlled.")
        self.manifest = self.control / "approved.json"

    def prepare(self, action):
        try:
            record = self.manifest.lstat()
        except FileNotFoundError:
            if action == "process":
                return False
        else:
            check(stat.S_ISREG(record.st_mode) and record.st_uid == 0 and record.st_nlink == 1
                  and not record.st_mode & 0o077, "Unsafe maintenance record.")
        names = [self.project + "_" + suffix for suffix in ("update-state", "update-inbox")]
        volumes = workspace.inspect_many("volume", names, run=lambda *args: command("docker", *args))
        for name, data in volumes.items():
            labels = data.get("Labels") or {}
            check(data["Driver"] == "local" and not data.get("Options")
                  and labels.get("com.docker.compose.project") == self.project
                  and labels.get("com.docker.compose.volume") == name[len(self.project)+1:],
                  "Unexpected maintenance volume.")
        self.state, self.inbox = (Path(volumes[name]["Mountpoint"]) for name in names)
        return True

    @contextmanager
    def lock(self):
        with (self.control / "lock").open("a") as stream:
            fcntl.flock(stream, fcntl.LOCK_EX)
            yield

    def release(self, revision):
        check(re.fullmatch(SHA, revision), "Expected a full source revision.")
        path = self.root / "releases" / revision
        check(path.is_dir() and path.resolve() == path, "The installed release directory is unavailable.")
        check((path/"polysia/release.txt").read_text().strip() == revision, "Source revision mismatch.")
        return path

    def compose(self, release, *args):
        env = dict(PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
                   POLYSIA_PROJECT=self.project, POLYSIA_PORT=str(self.port),
                   POLYSIA_EXECUTION_MODE="shadow", POLYSIA_LIVE_ENABLED="false", POLYSIA_LIVE_BINDING="")
        return command(*compose_args(self.project, release), *args, env=env, timeout=150)

    def image_revision(self, image):
        check(re.fullmatch(IMAGE, image), "Expected an exact local image ID.")
        check(inspect("image", image)["Id"] == image, "Qualified image unavailable.")
        return command("docker","run","--rm","--network","none","--read-only","--cap-drop","ALL",
                       "--entrypoint","cat",image,"/app/polysia/release.txt")

    def snapshot(self, releases, *, resuming=False, previous=None):
        """Bind the application pair to verified storage, including between Compose replacements."""
        current = (self.root / "current").resolve()
        check(current in releases or current == previous, "Another installation replaced this release.")
        try:
            workspace.local_docker()
            config = json.loads(self.compose(current, "config", "--format", "json"))
            tag, volumes, network, services = workspace.resources(
                self.project, "update", self.port, current, releases, config)
            check(network and set(volumes) == {self.project + "_" + name for name in workspace.VOLUMES}
                  and Path(volumes[self.project + "_update-state"][1]) == self.state
                  and Path(volumes[self.project + "_update-inbox"][1]) == self.inbox,
                  "Incomplete or changed workspace storage.")
            check(tag and (not any(releases.values()) or tag in releases.values()),
                  "The local application tag differs from the staged images.")
            for name in SERVICES:
                if resuming and name not in services:
                    continue
                info = services.get(name)
                check(info and (resuming or info["State"]["Running"]), "Missing or stopped application service.")
                directory = Path(info["Config"]["Labels"][workspace.PREFIX + "project.working_dir"])
                check(info["Image"] == (releases[directory] or tag)
                      and workspace.small_file(info["Id"], "/app/polysia/release.txt") == directory.name,
                      "The running application differs from the expected release.")
        except InstallError as exc:
            raise UpdateError(str(exc)) from exc
        identity = json.dumps([services["db"]["Id"], volumes, network["Id"]], sort_keys=True)
        return tag, hashlib.sha256(identity.encode()).hexdigest()

    def agent_directory(self):
        agent = self.control / "agent"
        info = agent.lstat()
        check(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o077,
              "Expected a private installed update agent directory.")
        return agent

    @staticmethod
    def check_origin(directory):
        check(all(Path(source).resolve().parent == directory for source in
                  (__file__, workspace.__file__, ops.__file__, supply.__file__)),
              "Use the selected checkout to enable and the installed update agent thereafter.")

    def compatible(self, old, target):
        check(workspace.same_storage(old, target),
              "Staged updates require matching deployment and storage definitions.")
        agent = self.agent_directory()
        self.check_origin(agent)
        for name in AGENT_FILES:
            verify_file(agent / name, (old / "tools" / name).read_bytes())
        for path, content in self.units(agent):
            verify_file(path, content)

    def verify_job(self, job):
        old, target = self.release(job["base"]), self.release(job["target"])
        self.compatible(old, target)
        resuming = job["phase"] in ("failed", "applying", "rolling_back", "rollback_failed")
        releases = {old: job["before"], target: job["image"]}
        if not resuming:
            expected = target if job["phase"] == "verified" else old
            releases = {expected: releases[expected]}
        _, identity = self.snapshot(releases, resuming=resuming)
        check(job.get("storage") == identity, "The staged workspace storage identity differs.")
        return old, target

    @staticmethod
    def notice(job):
        notice = {key: job[key] for key in ("id", "target", "phase", "detail")}
        if "stable" in job:
            notice["version"] = job["stable"]["version"]
        return notice

    def publish(self, job):
        write_json(self.manifest, job, 0o600)
        write_json(self.state/"notice.json", self.notice(job), 0o644)

    @contextmanager
    def admission(self):
        with (self.state / "offer.lock").open("rb") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield

    def withdraw(self):
        check(self.manifest.is_file(), "No release is staged.")
        with self.admission():
            job = json.loads(self.manifest.read_text())
            self.verify_job(job)
            check(job["phase"] == "staged" and not (self.inbox/job["id"]).exists(),
                  "Cannot withdraw an accepted release.")
            # Close admission before advancing the host record. If interrupted
            # first, process can republish the still-staged offer.
            (self.state / "notice.json").unlink(missing_ok=True)
            sync_directory(self.state)
            self.publish(dict(job, phase="withdrawn", detail="Offer withdrawn by operator."))

    def enable(self):
        selected = self.release((self.root / "current").resolve().name)
        self.snapshot({selected: None})
        self.check_origin(selected / "tools")
        check(workspace.generation(selected), "Use the matching release and update agent generation.")
        (self.control / "agent").mkdir(mode=0o700, exist_ok=True)
        agent = self.agent_directory()
        for name in AGENT_FILES:
            install_file(agent / name, (selected / "tools" / name).read_bytes())
        for path, content in self.units(agent):
            install_file(path, content, unit=True)
        self.offer_lock()
        unit = self.project + "-update"
        command("systemctl", "daemon-reload")
        self.loaded_units(active=False)
        command("systemctl", "enable", unit+".service", unit+".path", unit+".timer")
        command("systemctl", "start", unit+".path", unit+".timer")

    def units(self, agent):
        unit = self.project + "-update"
        definitions = {
            "service": f"""[Unit]
Description=Apply a staged PolySia release for {self.project}
After=docker.service
Requires=docker.service
[Service]
Type=oneshot
ExecStart=/usr/bin/python3 {agent}/release_update.py --project {self.project} --port {self.port} process
Restart=on-failure
RestartSec=10
TimeoutStartSec=480
UMask=0077
[Install]
WantedBy=multi-user.target
""",
            "timer": f"""[Unit]
Description=Recheck persisted owner update requests for {self.project}
[Timer]
OnBootSec=30s
OnUnitInactiveSec=30s
AccuracySec=2s
Unit={unit}.service
[Install]
WantedBy=timers.target
""",
            "path": f"""[Unit]
Description=Watch for an owner update request for {self.project}
After=docker.service
[Path]
PathChanged={self.inbox}
Unit={unit}.service
[Install]
WantedBy=multi-user.target
"""
        }
        for kind, body in definitions.items():
            yield UNIT_DIRECTORY / (unit + "." + kind), body.encode("utf-8")

    def offer_lock(self):
        lock = self.state/"offer.lock"
        if not lock.exists():
            lock.touch(exist_ok=False)
        info = lock.lstat()
        check(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_nlink == 1,
              "Unexpected offer lock.")
        if stat.S_IMODE(info.st_mode) != 0o644:
            lock.chmod(0o644)

    def loaded_units(self, *, active):
        # A local drop-in or a stale manager can run a different executable even
        # when the three unit files in /etc still match the installed agent.
        expected = {path.name: str(path) for path, _ in self.units(self.control / "agent")}
        result = command("systemctl", "show", "--all",
                         "--property=Id,LoadState,ActiveState,FragmentPath,DropInPaths,NeedDaemonReload",
                         *expected)
        problem = "Inspect the installed update units and their active definitions before retrying."
        for block in result.split("\n\n"):
            fields = dict(line.partition("=")[::2] for line in block.splitlines())
            name = fields.get("Id")
            check(name in expected and fields.get("LoadState") == "loaded"
                  and fields.get("FragmentPath") == expected.pop(name)
                  and fields.get("DropInPaths") == "" and fields.get("NeedDaemonReload") == "no"
                  and (not active or name.endswith(".service") or fields.get("ActiveState") == "active"),
                  problem)
        check(not expected, problem)

    def stage(self, revision, image, *, stable=None):
        self.loaded_units(active=True)
        last = None
        if self.manifest.exists():
            last = json.loads(self.manifest.read_text())
            check(last["phase"] in ("verified", "rolled_back", "withdrawn"),
                  "Finish or recover the existing staged release before offering another.")
        health = status(self.project,self.port)
        check(health.get("ready") and ops.nontrading_status(health),
              "Verify the current installation is healthy with Live disabled.")
        previous = health.get("release",{}).get("source_revision") or ""
        old, target = self.release(previous), self.release(revision)
        check(previous != revision and (self.root/"current").resolve() == old, "Current release mismatch.")
        self.compatible(old, target)
        before, storage = self.snapshot({old: None})
        check(self.image_revision(before) == previous and self.image_revision(image) == revision,
              "Installed or qualified image identity differs.")
        self.offer_lock()
        with self.admission():
            # The timer may not have run after the previous terminal publication.
            allowed = {last["id"]} if last else set()
            check(all(p.name in allowed or p.name=="check-stable" for p in self.inbox.iterdir()), "Inspect unrelated update requests.")
            if last:
                self.verify_job(last)
                self.reconcile_notice(last, verified=True)
                self.finish(last)
            check(not (self.state / "workspace-hold.json").exists(), "Recover the existing workspace hold first.")
            self.offer(previous, revision, before, image, storage, stable=stable)

    def check_owner_return(self, job, record, revision, image):
        """Recheck a finished switch under the installer claim. Never enable orders here."""
        old, selected = self.release(record["revision"]), self.release(revision)
        check(job["phase"] == "verified" and (job["base"],job["before"]) == (old.name,record["image"])
              and (job["target"],job["image"]) == (revision,image)
              and (self.root/"current").resolve() == selected and workspace.same_storage(old,selected)
              and not (self.state/"workspace-hold.json").exists(),
              "Verify the completed installation switch and previous owner record.")
        check(self.snapshot({selected:image}) == (image,job["storage"]),
              "Verify the selected application image and original storage.")

    def offer(self, previous, revision, before, image, storage, *, stable=None):
        # Keep both exact images reachable during a partially completed rollout.
        command("docker","image","tag",before,self.project+"-qualified:"+previous)
        command("docker","image","tag",image,self.project+"-qualified:"+revision)
        os.chown(self.inbox, 65534, 65534)
        os.chmod(self.inbox, 0o700)
        job = dict(id=uuid4().hex, phase="staged", detail="", base=previous, target=revision,
                   before=before, image=image, storage=storage)
        if stable:
            job.update(stable=stable, detail="Verified stable release. Application and worker restart. "
                       "No storage migration. Sign in again and recheck local access.")
        self.publish(job)

    def apply(self, job, *, rollback=False):
        fd = os.open(self.state, os.O_RDONLY | os.O_DIRECTORY)
        try:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise UpdateError("A workspace operation is still in progress. Retry once it completes.")
            self.replace_services(job,rollback=rollback)
        finally:
            os.close(fd)

    def replace_services(self, job, *, rollback=False):
        old, target = self.verify_job(job)
        hold = self.state / "workspace-hold.json"
        check(not hold.exists() or json.loads(hold.read_text()).get("id") == job["id"],
              "Another operation holds this workspace.")
        # Never publish even a failure notice into storage that failed identity checks.
        try:
            self.rollout(job, old, target, rollback)
        except (UpdateError, OSError, subprocess.SubprocessError) as error:
            detail = str(error) if isinstance(error, UpdateError) else "Host operation interrupted. Inspect and retry."
            failed = dict(job, phase="rollback_failed" if rollback else "failed", detail=detail)
            try:
                self.verify_job(failed)
            except (UpdateError, OSError, ValueError, subprocess.SubprocessError):
                write_json(self.manifest, failed, 0o600)
                raise
            self.publish(failed)
            raise

    def recovery_ready(self, job, old):
        """Check the exact protected export and a recent independent private return."""
        def read(name, reason):
            path = self.control / name
            try:
                info = path.lstat()
                check(stat.S_ISREG(info.st_mode) and info.st_uid==0 and info.st_nlink==1
                      and not info.st_mode & 0o077 and info.st_size<=8192, reason)
                data = json.loads(path.read_bytes())
                check(isinstance(data,dict) and data.get("revision")==job["base"], reason)
                return data
            except (OSError,ValueError):
                raise UpdateError(reason) from None

        reason = "Verify independent SSH return with the private launcher before updating."
        access = read("return.json",reason)
        now = int(time.time())
        check(type(access.get("checked")) is int and 0<=now-access["checked"]<=900,reason)
        current = self.compose(old,"exec","-T","--user","nobody","db","psql","-XqAt",
            "-v","ON_ERROR_STOP=1","-d","polysia","-c",
            "SELECT replace(instance_id::text,'-','') FROM schema_metadata")
        check(re.fullmatch("[a-f0-9]{32}",current) and current==access.get("installation"), reason)
        reason = "Create and retain a current protected operator archive before updating."
        receipt = read("recovery.json",reason)
        check(current==receipt.get("installation") and receipt.get("source")==self.project
              and type(receipt.get("cutoff")) is int and 0<=now-receipt["cutoff"]<=86400
              and type(receipt.get("bytes")) is int and receipt["bytes"]>0,reason)
        try:
            path = Path(receipt["backup"])
            check(path.is_absolute() and path.resolve()==path,reason)
            with os.fdopen(os.open(path,os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK),"rb") as stream:
                info = os.fstat(stream.fileno())
                check(stat.S_ISREG(info.st_mode) and info.st_uid==0 and info.st_nlink==1
                      and not info.st_mode & 0o077 and info.st_size==receipt["bytes"],reason)
                digest = hashlib.sha256()
                for block in iter(lambda:stream.read(1024*1024),b""):
                    digest.update(block)
                check(digest.hexdigest()==receipt.get("sha256")
                      and os.fstat(stream.fileno()).st_mtime_ns==info.st_mtime_ns,reason)
        except (OSError,KeyError,ValueError,TypeError):
            raise UpdateError(reason) from None

    def rollout(self, job, old, target, rollback):
        destination, image, revision = (old, job["before"], job["base"]) if rollback else (target, job["image"], job["target"])
        check(self.image_revision(image) == revision, "Recovery image identity mismatch.")
        if not rollback and not (self.state/"workspace-hold.json").exists():
            self.recovery_ready(job,old)
        self.publish(dict(job,phase="rolling_back" if rollback else "applying",detail=""))
        if self.compose(old,"exec","-T","--user","nobody","db","psql","-XqAt","-v","ON_ERROR_STOP=1",
                        "-d","polysia","-c",QUIET) != "t":
            raise UpdateError("Keep services running. Check supervision, account custody, orders and settlements before retrying.")
        # The workspace is offline during the second check, which fences API and worker writes.
        write_json(self.state/"workspace-hold.json", {"id":job["id"]}, 0o644)
        self.compose(old,"stop",*reversed(SERVICES))
        if self.compose(old,"exec","-T","--user","nobody","db","psql","-XqAt","-v","ON_ERROR_STOP=1",
                        "-d","polysia","-c",QUIET) != "t":
            check(job["phase"] == "staged", "Activity changed during recovery. Inspect the held workspace.")
            self.compose(old,"start",*SERVICES)
            self.verify_job(job)
            self.release_hold(job)
            raise UpdateError("Activity changed during update. Previous services were restarted.")
        command("docker","image","tag",image,self.project+"-app")
        # A replacement is never atomic across the pair. Keep the durable hold and
        # both prior images until the app has passed health and its worker is present.
        for service in SERVICES:
            self.compose(destination,"up","--no-deps","--no-build","--pull","never","-d","--wait",
                         "--wait-timeout","90",service)
        health = status(self.project,self.port)
        _, identity = self.snapshot({destination: image}, previous=target if rollback else old)
        check(identity == job["storage"] and health.get("ready") and health.get("live_enabled") is False
              and health.get("release",{}).get("source_revision") == revision,
              "The updated services have not verified the target image and revision.")
        link = self.root/(".current-"+job["id"])
        link.unlink(missing_ok=True)
        link.symlink_to(destination)
        os.replace(link,self.root/"current")
        self.publish(dict(job,phase="rolled_back" if rollback else "verified",
                          detail=("Restored "+revision) if rollback else ""))

    def reconcile_notice(self, job, *, verified=False):
        """Under admission, restore the public record without reusing ambiguous consent."""
        try:
            published = json.loads((self.state / "notice.json").read_text())
        except FileNotFoundError:
            published = None
        except (ValueError, RecursionError):
            published = {}
        if published == self.notice(job):
            return job
        if not verified:
            self.verify_job(job)
        if job["phase"] == "staged":
            check(not any(p.name!="check-stable" for p in self.inbox.iterdir()), "Accepted request and release notice disagree. Inspect the installation.")
            # A lost notice cannot prove which target a delayed request saw.
            job = dict(job, id=uuid4().hex)
        elif published is not None and (self.inbox / job["id"]).exists():
            check(isinstance(published, dict) and published.get("id") == job["id"]
                  and published.get("target") == job["target"],
                  "Inspect the conflicting notice before recovering the accepted request.")
        self.publish(job)
        return job

    def refresh(self):
        """Check the fixed channel only after a host bootstrap, outside the workspace fence."""
        self.check_origin(self.agent_directory())
        self.loaded_units(active=True)
        cache = self.control / "stable.json"
        previous = json.loads(cache.read_text()) if cache.exists() else {}
        if not previous:
            # Bootstrap browser checks only when the host enables the stable channel.
            os.chown(self.inbox, 65534, 65534)
            os.chmod(self.inbox, 0o700)
        now = int(time.time())
        manual = False
        try:
            # Empty, fixed-name directory only. Never accept a URL, ref or asset from a browser.
            (self.inbox/"check-stable").rmdir()
            manual = True
        except FileNotFoundError:
            pass
        cooldown = min(60 * 2**previous.get("failures",0), 900)
        due = previous.get("checked",0) + cooldown if manual else previous.get("next",0)
        if due > now:
            return
        job = json.loads(self.manifest.read_text()) if self.manifest.exists() else {}
        if job.get("phase") not in (None, "verified", "rolled_back", "withdrawn", "staged"):
            return
        if job.get("phase") == "staged" and ("stable" not in job or (self.inbox/job["id"]).exists()):
            return
        failures = min(previous.get("failures", 0) + 1, 6)
        record = dict(checked=now, status="unavailable", failures=failures, next=now+min(600*2**failures, 21600))
        write_json(cache, record, 0o600)
        try:
            head = supply.latest(command)
            current = (self.root/"current").resolve(strict=True)
            check(current == self.release(current.name), "Verify the current installation before updating.")
            version = supply.version((current/"polysia/version.txt").read_text().strip())
            if job.get("phase") == "staged":
                if head != job["stable"]:
                    self.withdraw()
                    state = "withdrawn"
                else:
                    state = "available"
            elif head["revision"] == current.name and supply.version(head["version"]) == version:
                state = "current"
            elif supply.version(head["version"]) <= version:
                state = "incompatible"
            elif job.get("phase") in ("rolled_back", "withdrawn") and head["revision"] == job["target"]:
                state = job["phase"]
            else:
                supply.acquire(self, command, head)
                state = "available"
            record.update(status=state, failures=0, next=now+21600)
        except supply.Incompatible:
            record.update(status="incompatible")
        except (UpdateError, OSError, KeyError, TypeError, AttributeError, ValueError, subprocess.SubprocessError):
            pass
        write_json(cache, record, 0o600)
        write_json(self.state / "channel.json", dict(checked=now, status=record["status"]), 0o644)

    def process(self, action):
        if not self.manifest.exists():
            return
        job = json.loads(self.manifest.read_text())
        with self.admission():
            job = self.reconcile_notice(job)
            marker = self.inbox / job["id"]
            if job["phase"] in ("verified", "rolled_back", "withdrawn"):
                if (self.state / "workspace-hold.json").exists() or marker.exists():
                    self.verify_job(job)
                    self.finish(job)
                return
            if job["phase"] == "staged" and not marker.exists():
                check(action == "process", "No accepted release is ready for recovery.")
                return
        if action == "rollback":
            check(job["phase"] in ("applying","failed","rollback_failed","rolling_back"),
                  "An operator rollback requires an interrupted application-only update.")
        if job["phase"] in ("failed","rollback_failed") and action == "process":
            return
        rollback = action == "rollback" or job["phase"] in ("rolling_back","rollback_failed")
        check(stat.S_ISDIR(marker.lstat().st_mode), "Invalid release request marker.")
        if "stable" in job and not rollback:
            self.verify_job(job)
            try:
                current = supply.latest(command)
            except (UpdateError, OSError, KeyError, TypeError, AttributeError, ValueError, subprocess.SubprocessError):
                current = None
            if current != job["stable"]:
                with self.admission():
                    self.publish(dict(job,phase="failed", detail="Stable release unavailable or withdrawn. "
                                      "Check the original installation before recovery."))
                return
        self.apply(job,rollback=rollback)
        self.release_hold(job)
        marker.rmdir()

    def finish(self, job):
        marker = self.inbox / job["id"]
        hold = self.state / "workspace-hold.json"
        check(not hold.exists() or json.loads(hold.read_text()).get("id") == job["id"],
              "Another operation holds this workspace.")
        if marker.exists():
            check(job["phase"] != "withdrawn" and stat.S_ISDIR(marker.lstat().st_mode)
                  and not any(marker.iterdir()), "Inspect the previous release request.")
        self.release_hold(job)
        if marker.exists():
            marker.rmdir()

    def release_hold(self, job):
        hold = self.state/"workspace-hold.json"
        if hold.is_file() and json.loads(hold.read_text()).get("id") == job["id"]:
            hold.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project",required=True)
    parser.add_argument("--port",type=int,required=True)
    actions = parser.add_subparsers(dest="action",required=True)
    stage = actions.add_parser("stage",help="Offer one operator-qualified immutable local image.")
    stage.add_argument("revision")
    stage.add_argument("image")
    for action in ("enable","stable","withdraw","process","retry","rollback","status"):
        actions.add_parser(action)
    args = parser.parse_args()
    check(os.geteuid() == 0, "Run this host operator command with installation privileges.")
    install = Installation(args.project,args.port)
    human = sys.stdout.isatty() and sys.stderr.isatty() and args.action != "process"
    with install.lock(), workspace.claim(install.project):
        channel = install.control / "stable.json"
        if not install.prepare("stable" if args.action == "process" and channel.exists() else args.action):
            return
        if args.action == "enable":
            install.enable()
            if human:
                print(f"Update service enabled for {install.project}. Use the installed agent's stable command to check for verified updates.", file=sys.stderr)
            return
        if args.action == "stable":
            install.refresh()
        elif args.action == "stage":
            install.stage(args.revision,args.image)
        elif args.action == "withdraw":
            install.withdraw()
        elif args.action != "status":
            install.process(args.action)
            if args.action == "process" and channel.exists():
                install.refresh()
        if args.action != "process" and install.manifest.exists():
            job = json.loads(install.manifest.read_text())
            if human:
                actions = {
                    "staged": "Read the staged target at /api/release-status. The owner can request it through /api/release-request.",
                    "applying": "Read status again after service replacement. The update hold fences writes.",
                    "verified": "Read /health for the installed release and readiness; confirm service identity with the host status command.",
                    "failed": "Inspect the recorded detail and service state before choosing retry or rollback.",
                    "rolling_back": "Read status after the prior image is verified.",
                    "rolled_back": "Inspect restored service identity and reconcile retained obligations.",
                    "rollback_failed": "Inspect the failure and current service state before retrying recovery.",
                    "withdrawn": "The offer is closed. Review and stage a qualified image for a new offer.",
                }
                phase = job["phase"]
                if phase in actions:
                    print(f"{install.project}  /  recorded update phase: {phase}\n{actions[phase]}", file=sys.stderr)
            print(json.dumps(job,sort_keys=True))
        elif human and args.action == "status":
            print(f"{install.project}  /  No staged release record.", file=sys.stderr)


if __name__ == "__main__":
    try:
        main()
    except (UpdateError, InstallError, OSError, ValueError, subprocess.SubprocessError) as exc:
        sys.exit(str(exc) if isinstance(exc,(UpdateError, InstallError)) else "Release operation interrupted. Inspect local status.")
