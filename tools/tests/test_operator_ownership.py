"""Operator lifecycle, before any Docker effect or private SQL is allowed."""

from contextlib import redirect_stderr, redirect_stdout
import argparse
import hashlib
from io import BytesIO, StringIO
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import maintenance
import ops
import workspace
from polysia.storage_schema import SCHEMA_VERSION


PROJECT = "polysia-operator-qa"
REVISION = "a" * 40
IMAGE = "sha256:" + "b" * 64
DB_IMAGE = "sha256:" + "c" * 64
MAJOR = workspace.postgres_major(ops.ROOT)
INCOMPATIBLE_MAJOR = "999"
DB_REF = f"postgres:{MAJOR}.0-trixie@{DB_IMAGE}"
PGDATA = f"/var/lib/postgresql/{MAJOR}/docker"


def service(name, directory=ops.ROOT):
    db = name == "db"
    labels = {"project": PROJECT, "project.working_dir": str(directory), "service": name, "oneoff": "False"}
    mounts = []
    def volume(key, target, writable):
        mounts.append(dict(Destination=target, Type="volume", Name=PROJECT + "_" + key, RW=writable))
    volume("socket", "/var/run/postgresql", db)
    host = {}
    if db:
        host["NetworkMode"] = "none"
        volume("database", "/var/lib/postgresql", True)
        mounts.append(dict(Destination="/docker-entrypoint-initdb.d/001-owner.sql", Type="bind",
                           Source=str(directory / "deploy/001-owner.sql"), RW=False))
        env = ["PGDATA=" + PGDATA]
    else:
        host["NetworkMode"] = PROJECT + "_default"
        volume("update-state", "/run/polysia-update/state", False)
        volume("order-runtime", "/run/polysia-orders/writer", name=="shadow-worker")
        if name == "app":
            volume("update-inbox", "/run/polysia-update/inbox", True)
            host["PortBindings"] = {"8000/tcp": [dict(HostIp="127.0.0.1", HostPort="18765")]}
        env = ["PGHOST=/var/run/postgresql", "PGDATABASE=polysia", "PGUSER=nobody",
               "POLYSIA_ENVIRONMENT_NAME=" + PROJECT, "POLYSIA_EXECUTION_MODE=shadow", "POLYSIA_LIVE_ENABLED=false"]
    return dict(Name=f"/{PROJECT}-{name}-1", Id=name, Image=DB_IMAGE if db else IMAGE, State={"Running": True},
                Config=dict(Labels={workspace.PREFIX + k: v for k, v in labels.items()}, Env=env,
                            Image=DB_REF if db else PROJECT + "-app", Cmd=["postgres", "-c", "listen_addresses="]),
                HostConfig=host, Mounts=mounts)


class BatchInspection(unittest.TestCase):
    def test_only_the_same_project_can_share_its_install_lock(self):
        from uuid import uuid4
        project = "fixture-" + uuid4().hex
        with workspace.claim(project) as lock:
            with self.assertRaises(ops.InstallError):
                with workspace.claim("different", inherited=os.dup(lock.fileno())):
                    self.fail("Foreign project lock")
            with workspace.claim(project, inherited=os.dup(lock.fileno())):
                pass
            with self.assertRaises(ops.InstallError):
                with workspace.claim(project):
                    self.fail("Concurrent project operation")

    def test_verified_owner_setup_holds_before_recreation_without_a_rehearsal(self):
        from uuid import uuid4
        from contextlib import nullcontext
        from polysia.lifetime import OWNER_FILE, installation_binding

        instance = str(uuid4())
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (root/"polysia").mkdir()
        (root/"polysia/release.txt").write_text(REVISION)
        candidate = dict(image=IMAGE,revision=REVISION,receipt=DB_IMAGE,
                         setup=dict(instance=instance,installation=uuid4().hex))
        held = dict(ready=True,mode="shadow",live_enabled=False,release=dict(source_revision=REVISION))
        ready = dict(held,mode="live",live_enabled=True)
        self.enterContext(patch.dict(os.environ,{},clear=True))
        self.enterContext(patch.object(os,"geteuid",return_value=0))
        lstat = Path.lstat
        def metadata(path):
            info = lstat(path)
            return os.stat_result((*info[:4],0,*info[5:])) if path in (root,root/OWNER_FILE) else info
        self.enterContext(patch.object(Path,"lstat",metadata))
        self.enterContext(patch.object(ops,"maintenance_window",return_value=nullcontext(root)))
        def checked(project,action,port,*,observed=None,directory):
            self.assertEqual(directory,root)
            if observed is not None:
                observed.update({name:service(name) for name in ("app","shadow-worker","db")})
                observed["shadow-worker"]["HostConfig"]["NetworkMode"]=project+"_default"
            return IMAGE
        self.enterContext(patch.object(workspace,"preflight",side_effect=checked))
        self.enterContext(patch.object(ops,"compose",return_value=instance))
        launch = self.enterContext(patch.object(subprocess,"run"))
        with patch.object(ops,"status",return_value=held), patch.object(workspace,"docker") as query:
            with self.assertRaisesRegex(ops.InstallError,"provenance"):
                ops.select_profile("private","18765",["live"],directory=root,candidate=dict(candidate,setup=None))
            with self.assertRaisesRegex(ops.InstallError,"provenance"):
                ops.select_profile("private","18765",["live"],directory=root,
                                   candidate=dict(candidate,setup=dict(candidate["setup"],instance=str(uuid4()))))
            query.assert_not_called()
            launch.assert_not_called()
        binding = None
        with patch.object(ops,"status",return_value=held), \
                patch.object(workspace,"docker",side_effect=[instance,InterruptedError]) as query:
            with self.assertRaises(InterruptedError):
                ops.select_profile("polysia-dev","18765",["live"],directory=root,candidate=candidate)
            first_hold = query.call_args_list[0].args[-1]
            preparing = json.loads((root/OWNER_FILE).read_bytes())
            self.assertEqual(preparing["role"],"preparing")
            with self.assertRaises(ValueError):
                installation_binding(root,REVISION,{})
            self.assertEqual(preparing["installation"],candidate.pop("setup")["installation"])
            with self.assertRaises(ops.InstallError):
                ops.select_profile("polysia-dev","18765",["live"],directory=root,
                                   candidate=dict(candidate,receipt=IMAGE))
            self.assertEqual(query.call_count,2)
            launch.assert_not_called()
        for project in ("polysia-dev","private"):
            initial = binding is None
            with patch.object(ops,"status",side_effect=[held,ready]), \
                    patch.object(workspace,"docker",side_effect=[instance,"t"] if initial else ["t"]) as query:
                self.assertEqual(0,ops.select_profile(project,"18765",["live"],directory=root,candidate=candidate))
                if initial:
                    self.assertIn("AND send_state='halted' AND send_command=",query.call_args_list[0].args[-1])
                    self.assertEqual(first_hold,query.call_args_list[0].args[-1])
                    self.assertEqual(json.loads((root/OWNER_FILE).read_bytes()),dict(preparing,role="owner"))
                    binding = installation_binding(root,REVISION,{})
                self.assertIn("send_state FROM schema_metadata)='halted'",query.call_args.args[-1])
                self.assertEqual(launch.call_args.kwargs["env"]["POLYSIA_LIVE_BINDING"],binding)
        with self.assertRaises(ops.InstallError):
            ops.bind_owner(root,str(uuid4()),REVISION,IMAGE,DB_IMAGE)
        self.assertEqual(installation_binding(root,REVISION,{}),binding)

    def test_owner_binding_is_independent_of_the_compose_label(self):
        from polysia.lifetime import owner_binding
        from uuid import uuid4

        instance = str(uuid4())
        record = dict(role="owner", instance=instance, revision=REVISION, image=IMAGE,
                      receipt=DB_IMAGE, installation=uuid4().hex)
        expected = owner_binding(record, REVISION, {})
        for label in (None, "private", "polysia-r-" + "0"*30):
            with self.subTest(label=label), patch.dict(os.environ, {} if label is None else
                    {"POLYSIA_PROJECT": label}, clear=True), patch.object(sys, "argv", ["ops", "status"]), \
                    patch.object(ops, "dispatch") as dispatch:
                ops.main()
                _, project, port = dispatch.call_args.args
                self.assertEqual((project, port), (label or "polysia-dev", "18765"))
                self.assertEqual(owner_binding(record, REVISION, os.environ), expected)
                for role in ("restore", "ci", "fixture", "maintenance", "unknown"):
                    with self.assertRaises(ValueError):
                        owner_binding(dict(record, role=role), REVISION, os.environ)
                for flags in ({"CI": "1"}, {"POLYSIA_TEST_DATABASE": "1"}):
                    with self.assertRaises(ValueError):
                        owner_binding(record, REVISION, dict(os.environ, **flags))
                with self.assertRaises(ValueError):
                    owner_binding(record, "c"*40, os.environ)
                for change in (dict(installation=uuid4().hex), dict(instance=str(uuid4())), dict(image=DB_IMAGE)):
                    self.assertNotEqual(owner_binding(dict(record, **change), REVISION, os.environ), expected)

    def test_exact_identity_and_no_empty_inspection(self):
        for kind, field in (("volume", "Name"), ("container", "Id")):
            names = ["a" * 64, "b" * 64]
            records = [{field: name} for name in reversed(names)]
            run = Mock(return_value=json.dumps(records))
            self.assertEqual(workspace.inspect_many(kind, [], run=run), {})
            self.assertEqual(workspace.inspect_many(kind, names, run=run),
                             {item[field]: item for item in records})
            run.assert_called_once_with(kind, "inspect", *names)
            for invalid in ([], records[1:], records * 2, records + [{field: "c" * 64}],
                            [{}], [{field: None}], {}, [False]):
                run.return_value = json.dumps(invalid)
                with self.assertRaises(ops.InstallError):
                    workspace.inspect_many(kind, names, run=run)


class OperatorOwnership(unittest.TestCase):
    def setUp(self):
        def replace(target, **kwargs):
            manager = patch(target, **kwargs)
            self.addCleanup(manager.stop)
            return manager.start()
        self.services = {name: service(name) for name in ("db", "app", "shadow-worker")}
        self.volumes = {PROJECT + "_" + key: ("created", key) for key in workspace.VOLUMES}
        self.network = dict(Id="net", Containers={})
        self.image = IMAGE
        self.version = str(MAJOR)
        self.server = f"{MAJOR}|{PGDATA}"
        replace("workspace.inventory", side_effect=lambda project: (self.volumes, set(self.services), self.network))
        replace("workspace.inspect_many", side_effect=lambda kind, names: {n: self.services[n] for n in names})
        replace("workspace.inspect", return_value={"Id": DB_IMAGE})
        replace("workspace.small_file", side_effect=lambda cid, path: self.version if path.endswith("PG_VERSION") else REVISION)
        self.read = replace("workspace.docker", side_effect=self.docker)
        replace("workspace.compose", return_value=json.dumps({"services": {
            name: {"image": DB_REF if name == "db" else PROJECT + "-app"} for name in self.services}}))
        replace("workspace.claim")
        replace("ops.maintenance_window")
        replace("pathlib.Path.read_text", return_value=REVISION)
        replace("ops.check_install", return_value=REVISION)
        self.effects = replace("ops.compose")
        self.launch = replace("subprocess.run")
        self.monitor = replace("monitor.provision", return_value=(18766, "fixture"))

    def docker(self, *args):
        if args[:2] == ("context", "inspect"):
            return "unix:///var/run/docker.sock"
        if args[:2] == ("image", "ls"):
            return self.image
        if args[0] == "run":
            return "clear"
        if args[:2] == ("exec", "app"):
            return "clear"
        if args[0] == "exec":
            return self.server
        raise AssertionError(args)

    def rejected(self, *actions):
        for action in actions:
            with self.subTest(action=action), patch.dict(os.environ, {"POLYSIA_PROJECT": PROJECT}, clear=True), \
                    patch.object(sys, "argv", ["ops", action]), redirect_stderr(StringIO()) as err:
                if action == "install":
                    self.assertEqual(ops.main(), 1)
                    self.assertIn("Failed", err.getvalue())
                    self.assertNotIn("Ready", err.getvalue())
                else:
                    with self.assertRaises(ops.InstallError):
                        ops.main()
            self.effects.assert_not_called()
            self.launch.assert_not_called()
            self.monitor.assert_not_called()

    def test_return_to_shadow_requires_custody_and_settlement_before_recreation(self):
        import release_update
        shadow = dict(ready=True,mode="shadow",live_enabled=False)
        self.services["shadow-worker"]["State"]["Running"] = False
        with patch.dict(os.environ, {"POLYSIA_PROJECT":PROJECT},clear=True), \
                patch.object(sys.stdin,"isatty",return_value=True), patch.object(ops,"status",return_value=shadow):
            def guard(*args):
                if args[0]=="exec" and args[-2]=="-c" and "send_state" in args[-1]:
                    self.assertEqual(args[-1],release_update.QUIET+
                                     " AND (SELECT send_state FROM schema_metadata)='halted'")
                    return decision
                return self.docker(*args)
            self.read.side_effect = guard
            decision = "f"
            with self.assertRaisesRegex(ops.InstallError,"custody"):
                ops.select_profile(PROJECT,"18765",["shadow"])
            self.effects.assert_not_called()
            self.launch.assert_not_called()
            decision = "t"
            self.assertEqual(0,ops.select_profile(PROJECT,"18765",["shadow"]))
            self.effects.assert_called_once_with(PROJECT,"stop","shadow-worker","app")
            self.assertEqual(self.launch.call_args.kwargs["env"]["POLYSIA_LIVE_ENABLED"],"false")

    def test_unverified_profile_refused_and_stopped_runtime_can_only_reset_to_shadow(self):
        shadow = dict(ready=True,mode="shadow",live_enabled=False)
        with patch.dict(os.environ, {"POLYSIA_PROJECT":PROJECT},clear=True), \
                patch.object(sys.stdin,"isatty",return_value=True), patch.object(ops,"status",return_value=shadow):
            with self.assertRaisesRegex(ops.InstallError,"unavailable"):
                ops.select_profile(PROJECT,"18765",["live"])
            self.effects.assert_not_called()
            self.launch.assert_not_called()
            self.assertEqual(0,ops.select_profile(PROJECT,"18765",["shadow"]))
            self.effects.assert_not_called()
            self.launch.assert_not_called()
            for entry in self.services.values():
                entry["State"]["Running"] = False
            def start_database(_, *args):
                if args[0]=="up":
                    self.assertEqual(args[-1],"db")
                    self.services["db"]["State"]["Running"] = True
            self.effects.side_effect = start_database
            self.assertEqual(0,ops.select_profile(PROJECT,"18765",["shadow"]))
            self.effects.assert_called_with(PROJECT,"stop","shadow-worker")
            env = self.launch.call_args.kwargs["env"]
            self.assertEqual((env["POLYSIA_EXECUTION_MODE"],env["POLYSIA_LIVE_ENABLED"],
                              env["POLYSIA_LIVE_BINDING"]),("shadow","false",""))

    def test_connection_requires_same_verified_tunnel_and_current_worker(self):
        target = "a"*32
        request = f"connect {target} {REVISION}\n".encode()
        with patch.dict(os.environ,{},clear=True), patch("subprocess.Popen") as launch, \
                patch("subprocess.check_output") as pickup, patch("ops.status") as status:
            status.return_value = dict(ready=True,live_enabled=True,installation=target,
                                       release=dict(source_revision=REVISION))
            def submit(data):
                with patch.object(sys,"stdin") as source, redirect_stdout(StringIO()) as output:
                    source.buffer = BytesIO(data)
                    result = ops.connection_channel(PROJECT,"18765")
                    return result,output.getvalue()
            self.assertEqual(submit(b"invalid\n"),(1,""))
            self.assertEqual(submit(request),(0,"held\n"))
            for name in ("app","shadow-worker"):
                self.services[name]["Config"]["Env"][-2:] = ["POLYSIA_EXECUTION_MODE=live",
                    "POLYSIA_LIVE_ENABLED=true","POLYSIA_LIVE_BINDING="+"a"*36+"@"+"b"*64]
            self.assertEqual(submit(request.replace(target.encode(),b"d"*32)),(0,"held\n"))
            self.services["shadow-worker"]["HostConfig"]["NetworkMode"]="none"
            self.assertEqual(submit(request),(0,"held\n"))
            pickup.assert_not_called()
            launch.assert_not_called()
            self.services["shadow-worker"]["HostConfig"]["NetworkMode"]=PROJECT+"_default"
            pickup.side_effect = [b"{}\n", b"accepted\n", b"{}\n", subprocess.CalledProcessError(1,"revoked"),
                                  b"{}\n", b"different\n"]
            child = launch.return_value.__enter__.return_value
            child.stdout.readline.side_effect = [b"ready\n",b"review\n"]
            child.wait.return_value = 0
            self.assertEqual(submit(request+b"2"*64+b"\n"),(0,"ready\nreview\n"))
            self.assertEqual(launch.call_args.args[0],["docker","exec","-i","shadow-worker",
                "python","-m","polysia.execution_operator","connect"])
            self.assertEqual(child.stdin.write.call_count,2)
            self.assertEqual(pickup.call_args.args[0][6],"accept-input")
            for _ in range(2):
                child.reset_mock()
                child.stdout.readline.side_effect = [b"ready\n"]
                self.assertEqual(submit(request+b"2"*64+b"\n"),(0,"ready\nheld\n"))
                child.stdin.write.assert_called_once_with(b"{}\n")
            child.reset_mock()
            child.stdout.readline.side_effect = [b"ready\n",b"review\n"]
            read = f"read {target} {REVISION} abcdef12\n".encode()
            self.assertEqual(submit(read+b"2"*64+b"\n"),(0,"ready\nreview\n"))
            self.assertEqual(launch.call_args.args[0],["docker","exec","-i","app","python","-m",
                "polysia.api.owner","read-access",target,"abcdef12"])
            child.stdin.write.assert_called_once_with(b"2"*64+b"\n")

    def test_a_restarted_worker_cannot_resolve_without_recent_progress(self):
        import alerts
        worker = dict(Id="worker")
        with patch("time.monotonic",return_value=200),patch("workspace.docker",
                side_effect=["", "0", "110","201",subprocess.TimeoutExpired("cat",5),"199"]):
            self.assertEqual([alerts.progressing(worker) for _ in range(6)],[False]*5+[True])

    def test_process_loss_cannot_substitute_a_durable_grant_for_memory(self):
        import alerts
        app = dict(Id="app",State={"Running":True})
        with patch("workspace.docker", side_effect=["a"*64, "b"*64, subprocess.TimeoutExpired("cat",5)]) as read:
            self.assertFalse(alerts.missing_access(app,""))
            self.assertFalse(alerts.missing_access(app,"a"*64))
            self.assertTrue(alerts.missing_access(app,"a"*64))
            self.assertTrue(alerts.missing_access(app,"a"*64))
            self.assertEqual(read.call_count,3)

    def test_notification_restarts_do_not_duplicate_an_uncertain_attempt(self):
        import alerts
        state = dict(destination={"chat":"12345"},observed=0,incidents={})
        commits = []
        def persist():
            commits.append(json.dumps(state))
        with patch("alerts.deliver",side_effect=["unknown","accepted"]) as send:
            alerts.advance(state, {"worker":True}, 1, persist)
            self.assertFalse(send.called)
            alerts.advance(state, {"worker":True}, 61, persist)
            state = json.loads(commits[-1])
            alerts.advance(state, {"worker":True}, 200, persist)
            alerts.advance(state, {}, 230, persist)
            self.assertEqual(send.call_count,1)
            alerts.advance(state, {"worker":False}, 260, persist)
            self.assertEqual(send.call_count,2)
            onset,resolved = send.call_args_list
            self.assertEqual(onset.args[3], resolved.args[3])
            self.assertEqual((onset.args[2],resolved.args[2]), ("alert","resolved"))
            self.assertNotIn("12345",json.dumps(alerts.summary(state)))

    def test_notification_retry_is_bounded_and_access_does_not_depend_on_telemetry(self):
        import alerts
        state = dict(destination={},observed=0,incidents={})
        with patch("alerts.deliver",return_value="failed") as send:
            for t in (0,1,599,1200,2400):
                alerts.advance(state, {"orders":True}, t, lambda:None)
            self.assertEqual(send.call_count,3)
            self.assertEqual(state["incidents"]["orders"]["result"],"failed")

    def test_private_return_checks_stopped_marker_and_database_before_start(self):
        target = "a" * 32
        self.services["app"]["State"]["Running"] = False
        self.services["shadow-worker"]["State"]["Running"] = False
        with patch("workspace.small_file", side_effect=lambda cid, path:
                   target if path.endswith("installation") else self.version if cid == "db" else REVISION), \
                patch("ops.start") as start:
            with self.assertRaisesRegex(ops.InstallError, "saved installation"):
                ops.return_to_installation(PROJECT, "18765", "b" * 32)
            with self.assertRaisesRegex(ops.InstallError, "Database identity"):
                ops.return_to_installation(PROJECT, "18765", target)
            start.assert_not_called()
            self.effects.assert_not_called()
            self.read.side_effect = lambda *args: target if "instance_id" in args[-1] else self.docker(*args)
            ops.return_to_installation(PROJECT, "18765", target)
            start.assert_called_once_with(PROJECT, "18765", None)

    def test_stop_checks_the_hold_and_the_review_before_any_effect(self):
        target = "a"*32
        row = target+"|3|9|22"
        with patch("ops.status", return_value={"mode":"shadow","live_enabled":False}), \
                patch("workspace.preflight", side_effect=lambda *a,observed: observed.update(self.services)), \
                patch("workspace.docker", side_effect=["",row,row,row.replace("|3|","|4|"),row,row,row.replace("|9|","|10|"),target,"",row,row,row,
                                                        "exited","exited","exited"]), \
                patch("ops.present") as message:
            with self.assertRaisesRegex(ops.InstallError, "Halt Live"):
                ops.review_stop(PROJECT, "18765", None, None)
            self.assertFalse(ops.review_stop(PROJECT, "18765", None, None))
            token = message.call_args.args[1].split("--confirm ")[1].split(".")[0]
            with self.assertRaisesRegex(ops.InstallError, "review changed"):
                ops.review_stop(PROJECT, "18765", "unknown", None)
            with self.assertRaisesRegex(ops.InstallError, "review changed"):
                ops.review_stop(PROJECT, "18765", token, None)
            self.effects.assert_not_called()
            with self.assertRaisesRegex(ops.InstallError,"Original services restarted"):
                ops.review_stop(PROJECT,"18765",token,None)
            self.effects.assert_called_once_with(PROJECT,"stop","app","shadow-worker",quiet=False)
            self.effects.reset_mock()
            self.assertTrue(ops.review_stop(PROJECT, "18765", token, None))
            self.assertEqual(self.effects.call_count, 2)

    def test_partial_or_unowned_storage_precedes_build_and_start(self):
        self.services.clear()
        self.image = ""
        self.network = None
        for key in ("database", "socket", "update-state"):
            self.volumes = {PROJECT + "_" + key: ("created", key)}
            self.rejected("install", "setup", "start")
        self.volumes.clear()
        self.assertEqual(workspace.preflight(PROJECT, "setup"), "")

    def test_candidate_only_adopts_empty_unattached_product_volumes(self):
        self.services.clear()
        self.volumes = {PROJECT + "_database": ("created", "path")}
        with patch("workspace.verify_image"), patch("workspace.empty_install_volumes", return_value=True) as empty:
            self.assertEqual(workspace.preflight(PROJECT, "setup", candidate_image=IMAGE), IMAGE)
            empty.assert_called_once_with(IMAGE, self.volumes)
            empty.return_value = False
            with self.assertRaisesRegex(ops.InstallError, "Remaining storage is not empty"):
                workspace.preflight(PROJECT, "setup", candidate_image=IMAGE)
            empty.reset_mock()
            with self.assertRaisesRegex(ops.InstallError, "selected application image differs"):
                workspace.preflight(PROJECT, "setup", candidate_image="sha256:" + "d"*64)
            empty.assert_not_called()
        self.effects.assert_not_called()

    def test_candidate_created_database_checks_bootstrap_and_version_before_start(self):
        db = self.services["db"]
        db["State"] = {"Running": False, "Status": "created"}
        self.services = {"db": db}
        entrypoint = ["docker-entrypoint.sh"]
        test = ["CMD-SHELL", "fixture"]
        bootstrap = {"POSTGRES_DB":"polysia", "POSTGRES_PASSWORD_FILE":"/proc/sys/kernel/random/uuid",
                     "POSTGRES_INITDB_ARGS":"--auth-local=peer --auth-host=reject"}
        db["Config"].update(Entrypoint=entrypoint, Healthcheck={"Test":test},
                            Env=[f"PGDATA={PGDATA}", *(f"{name}={value}" for name,value in bootstrap.items())])
        pinned = {"Id": DB_IMAGE, "Config":{"Entrypoint":entrypoint,"Env":[f"PGDATA={PGDATA}"]}}
        config = {"services": {name:{"image": DB_REF if name=="db" else PROJECT+"-app"}
                                for name in ("db","app","shadow-worker")}}
        config["services"]["db"].update(environment=bootstrap,healthcheck={"test":test})
        with patch("workspace.compose", return_value=json.dumps(config)), \
                patch("workspace.inspect", return_value=pinned), patch("workspace.verify_image"), \
                patch("workspace.small_file", side_effect=subprocess.CalledProcessError(1, ["docker","cp"])) as marker, \
                patch("workspace.empty_install_volumes", return_value=True) as empty:
            self.assertEqual(workspace.preflight(PROJECT, "setup", candidate_image=IMAGE), IMAGE)
            empty.assert_called_once_with(IMAGE, {PROJECT+"_database"}, directories=True)
            empty.return_value = False
            with self.assertRaisesRegex(ops.InstallError, "Unverified or incomplete PostgreSQL"):
                workspace.preflight(PROJECT, "setup", candidate_image=IMAGE)
            marker.side_effect = None
            marker.return_value = INCOMPATIBLE_MAJOR
            with self.assertRaisesRegex(ops.InstallError, "PostgreSQL data directory or major"):
                workspace.preflight(PROJECT, "setup", candidate_image=IMAGE)
            marker.return_value = str(MAJOR)
            db["Config"]["Entrypoint"] = ["unexpected"]
            with self.assertRaisesRegex(ops.InstallError, "bootstrap configuration"):
                workspace.preflight(PROJECT, "setup", candidate_image=IMAGE)
        self.effects.assert_not_called()

    @patch.dict(os.environ, {"POLYSIA_PORT": "18765"})
    def test_stable_install_enables_from_selected_tools_then_checks_only_the_host_agent(self):
        root = workspace.INSTALLATIONS / PROJECT
        release = root / "releases" / REVISION
        with patch.object(ops, "ROOT", release), patch.object(os, "geteuid", create=True, return_value=0), \
                patch.object(Path, "resolve", return_value=release), patch.object(Path, "is_dir", return_value=True), \
                patch("ops.shutil.which", return_value="/usr/bin/gh"), patch("ops.install_entry") as install, \
                patch("ops.launcher_details", return_value="verified launcher") as handoff, redirect_stdout(StringIO()):
            install.return_value = 1
            self.assertEqual(ops.install_stable(PROJECT, "18765"), 1)
            self.launch.assert_not_called()
            install.return_value = 0
            self.assertEqual(ops.install_stable(PROJECT, "18765"), 0)
            handoff.assert_called_once_with(PROJECT, "18765", release)
            parser = argparse.ArgumentParser(allow_abbrev=False)
            parser.add_argument("script", type=Path)
            parser.add_argument("--project", required=True)
            parser.add_argument("--port", required=True)
            parser.add_argument("action")
            commands = []
            for call in self.launch.call_args_list:
                self.assertEqual((call.kwargs["stdout"], call.kwargs["stderr"]), (subprocess.DEVNULL, subprocess.DEVNULL))
                python, *args = call.args[0]
                self.assertEqual(python, sys.executable)
                while args and args[0] in ("-B", "-I", "-u"):
                    args.pop(0)
                command = parser.parse_args(args)
                commands.append((command.script, command.project, command.port, command.action))
            self.assertEqual(commands, [
                (release / "tools/release_update.py", PROJECT, "18765", "enable"),
                (root / "maintenance/agent/release_update.py", PROJECT, "18765", "stable")])
            with self.assertRaises(ops.InstallError):
                ops.install_stable("polysia-different", "18765")
            self.assertEqual(self.launch.call_count,2)

            for error, code in ((subprocess.CalledProcessError(-2, []), 130), (subprocess.TimeoutExpired([], 1200), 1)):
                self.launch.side_effect = [None, error]
                with redirect_stdout(StringIO()) as out, redirect_stderr(StringIO()) as err:
                    self.assertEqual(ops.install_stable(PROJECT, "18765"), code)
                    self.assertIn("Request feed check", err.getvalue())
                    self.assertIn("Interrupted" if code == 130 else "Partial", err.getvalue())
                    self.assertNotIn("/5", err.getvalue())
                    self.assertEqual(out.getvalue(), "")

    def test_repeat_install_rechecks_readiness_but_does_not_initialize_or_restart(self):
        state = dict(ready=True, release={"source_revision": REVISION}, schema=SCHEMA_VERSION,
                     core_ready=True, mode="shadow", live_enabled=False, installation="9"*32)
        with patch("ops.status", return_value=state) as status, patch("ops.application") as initialize, \
                patch("ops.start") as start, patch("ops.present"):
            self.effects.return_value = "nobody"
            with redirect_stderr(StringIO()) as log, redirect_stdout(StringIO()) as out:
                self.assertEqual(ops.install_entry(PROJECT, "18765"), 0)
            self.assertIn("5/5 verified", log.getvalue())
            self.assertIn("Ready", out.getvalue())
            self.monitor.assert_called_once()
            self.assertEqual(status.call_count, 3)
            initialize.assert_not_called()
            start.assert_not_called()
            self.effects.return_value = "unexpected"
            with self.assertRaisesRegex(ops.InstallError, "owner"):
                ops.install(PROJECT, "18765", None)
            self.effects.return_value = "nobody"
            self.services["shadow-worker"]["State"]["Running"] = False
            self.assertEqual(ops.setup(PROJECT, install=True), (REVISION, IMAGE, False))
            initialize.assert_not_called()

    def test_update_hold_stops_install_and_start_before_restarting_services(self):
        for running in (True, False):
            for name in ("app", "shadow-worker"):
                self.services[name]["State"]["Running"] = running
            with self.subTest(running=running), patch("workspace.docker", side_effect=lambda *args:
                    "held" if args[0] == "run" or args[:2] == ("exec", "app") else self.docker(*args)):
                for operation in (ops.install, ops.start):
                    with self.assertRaisesRegex(ops.InstallError, "hold"):
                        operation(PROJECT, "18765", None)
                with self.assertRaisesRegex(ops.InstallError, "hold"):
                    ops.setup(PROJECT)
                for uid in (0, 1000):
                    with (self.subTest(uid=uid), patch.object(os, "geteuid", create=True, return_value=uid),
                          patch("ops.interactive", return_value=True), patch("ops.application") as initialize,
                          redirect_stderr(StringIO()) as err, redirect_stdout(StringIO()) as out):
                        self.assertEqual(ops.install_entry(PROJECT, "18765"), 1)
                        self.assertIn("Check the update hold", " ".join(err.getvalue().split()))
                        self.assertEqual(out.getvalue(), "")
                        initialize.assert_not_called()
                self.effects.assert_not_called()
                self.monitor.assert_not_called()
        self.image = ""
        del self.services["app"], self.services["shadow-worker"]
        with patch("workspace.docker", side_effect=lambda *args:
                   "held" if args[0] == "run" else self.docker(*args)) as probe:
            with self.assertRaisesRegex(ops.InstallError, "hold"):
                ops.setup(PROJECT)
            self.assertIn(DB_IMAGE, probe.call_args.args)
        self.effects.assert_not_called()

    def test_cross_major_and_stopped_service_marker(self):
        self.services["db"]["Config"]["Image"] = DB_REF.replace(f":{MAJOR}.", f":{INCOMPATIBLE_MAJOR}.")
        self.rejected("install", "setup", "start")
        self.services["db"] = service("db")
        self.server = INCOMPATIBLE_MAJOR + "|" + PGDATA
        self.rejected("setup", "start", "shadow")
        self.services["db"]["State"]["Running"] = False
        self.version = INCOMPATIBLE_MAJOR
        self.rejected("setup", "start")
        self.version = str(MAJOR)
        self.assertEqual(workspace.preflight(PROJECT, "start", "18765"), IMAGE)

    def test_competing_writer_mount_or_wrong_checkout(self):
        self.services["writer"] = service("job")
        self.rejected("setup", "shadow")
        del self.services["writer"]
        self.services["db"]["Mounts"][0]["Name"] = "other_socket"
        self.rejected("install", "start")
        self.services["db"] = service("db")
        self.services["app"]["Config"]["Labels"][workspace.PREFIX + "project.working_dir"] = str(ops.ROOT.parent)
        self.rejected("start")

    def test_tag_drift_blocks_temporary_containers_even_with_matching_services(self):
        self.image = "sha256:" + "d" * 64
        self.rejected("setup", "shadow")
        with patch("maintenance.private_path", side_effect=lambda path: path), \
                patch("maintenance.tempfile.NamedTemporaryFile") as staging, self.assertRaises(ops.InstallError):
            maintenance.backup(PROJECT, Path("missing-backup"))
        staging.assert_not_called()
        self.image = IMAGE
        self.assertEqual(workspace.preflight(PROJECT, "backup", "18765"), IMAGE)

    def test_only_a_fresh_project_can_receive_a_clone(self):
        with self.assertRaises(ops.InstallError):
            workspace.preflight(PROJECT, "new-clone")
        self.services = {"db": service("db")}
        self.image = ""
        original = workspace.preflight(PROJECT, "clone")
        self.assertEqual(workspace.preflight(PROJECT, "setup"), "")
        self.services["db"]["Id"] = "changed"
        self.assertNotEqual(workspace.preflight(PROJECT, "clone"), original)


class MonitoringOwnership(unittest.TestCase):
    def test_interrupted_marker_can_be_republished_by_the_same_process(self):
        import monitor

        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        marker = folder / "monitoring.json"
        writer = monitor.MARKER_WRITER.replace("/state/", folder.as_posix() + "/")

        def publish(port):
            with patch.object(sys, "argv", ["marker", PROJECT, str(port)]):
                exec(writer, {})

        publish(18001)
        first = marker.stat()
        publish(18001)
        self.assertEqual(first.st_ino, marker.stat().st_ino)
        other = folder / ".monitoring-other"
        other.touch()
        with patch.object(os, "replace", side_effect=OSError("interrupted")), self.assertRaises(OSError):
            publish(18002)
        self.assertEqual(json.loads(marker.read_text())["port"], 18001)
        publish(18002)
        self.assertEqual(json.loads(marker.read_text()), {"project": PROJECT, "port": 18002})
        publish(0)
        publish(0)
        self.assertEqual(list(folder.iterdir()), [other])

    def test_monitoring_templates_publish_only_the_changed_file(self):
        import monitor

        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        def render(port):
            return monitor.render_configuration(folder, PROJECT, port)
        with patch.object(os, "replace", wraps=os.replace) as replace:
            render("18765")
            templates = {"dashboards/overview.json": "dashboards/overview.json",
                         "dashboards/trace.json": "dashboards/trace.json",
                         "alerting/workspace.yaml": "provisioning/alerting/workspace.yaml"}
            expected = {name: (monitor.DIRECTORY / path).read_text(encoding="utf-8")
                        .replace("${POLYSIA_PORT}", "18765").replace("${POLYSIA_PROJECT}", PROJECT)
                        for name, path in templates.items()}
            self.assertEqual({p.relative_to(folder).as_posix(): p.read_text(encoding="utf-8")
                              for p in folder.rglob("*") if p.is_file()}, expected)
            replace.reset_mock()
            render("18765")
            replace.assert_not_called()
            overview = folder / "dashboards" / "overview.json"
            overview.unlink()
            render("18765")
            self.assertEqual(replace.call_count, 1)
            self.assertEqual(replace.call_args.args[1], overview)
            self.assertEqual(overview.read_text(encoding="utf-8"), expected["dashboards/overview.json"])
            self.assertNotIn("${POLYSIA_PORT}", overview.read_text())
            overview.chmod(0o666)
            with self.assertRaises(ops.InstallError):
                render("18765")
            self.assertEqual(replace.call_count, 1)

    def test_grafana_build_requires_matching_inputs_platform_and_installed_identity(self):
        import monitor

        name = PROJECT + "-monitor"
        labels = {workspace.PREFIX + "project": name, workspace.PREFIX + "service": "grafana"}
        image = dict(Id=IMAGE, Os="linux", Architecture="amd64",
                     Config=dict(Labels={**labels, monitor.BUILD_LABEL: "current"}))
        installed = dict(Name=f"/{name}-grafana-1", Image=IMAGE, Config=dict(Labels=labels))
        def matches():
            with patch("workspace.inspect", side_effect=[image, installed]):
                return monitor.reusable_grafana(name, "current")
        self.assertTrue(matches())
        for data, changes in ((image, {"Architecture": "arm64"}), (installed, {"Image": DB_IMAGE}),
                              (image["Config"]["Labels"], {monitor.BUILD_LABEL: "old"})):
            with patch.dict(data, changes):
                self.assertFalse(matches())
        with patch.dict(labels, {workspace.PREFIX + "project": "other"}), self.assertRaises(ops.InstallError):
            matches()

    def test_monitoring_prepares_images_together_before_start_and_skips_warm_work(self):
        import monitor

        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        password = folder / "password"
        password.write_bytes(b"fixture")
        # Each real child waits for the other. A sequential implementation cannot pass.
        command = [sys.executable, "-c", """
from pathlib import Path
import sys, time
root, task, *args = sys.argv[1:]
root = Path(root)
if task == "up":
    assert (root / "pull.done").exists() and (root / "build.done").exists()
    (root / "started").touch()
else:
    if task == "pull":
        assert "--ignore-buildable" in args and args[args.index("--policy")+1] == "missing"
        other = "build"
    else:
        assert task == "build" and args == ["grafana"]
        other = "pull"
    (root / task).touch(exist_ok=False)
    deadline = time.monotonic() + 5
    while not (root / other).exists():
        assert time.monotonic() < deadline
        time.sleep(0.01)
    (root / (task + ".done")).touch()
""", str(folder)]
        with (patch("monitor.compose_args", return_value=command), patch("monitor.running_companions"),
              patch("monitor.credential", return_value=password), patch("monitor.set_marker") as marker,
              patch("monitor.render_configuration", return_value=(folder, folder)),
              patch("monitor.reusable_grafana", side_effect=[False, True, True, True]),
              patch("monitor.HTTPConnection") as http, patch.dict(os.environ, {"POLYSIA_MONITOR_PORT":"18766"})):
            response = http.return_value.getresponse.return_value
            response.status = 200
            response.read.return_value = b'{"status":"success","data":{"result":[{"value":[0,"1"]}]}}'
            for attempt in (1, 2):
                self.assertEqual(monitor.provision(PROJECT, "18765", IMAGE, quiet=True), (18766, password))
                self.assertEqual(marker.call_count, attempt)
                (folder / "started").unlink()

    def test_monitoring_never_starts_on_image_failure_timeout_or_interrupt(self):
        import monitor
        from unittest.mock import MagicMock

        for failure in ("pull", "build", "timeout", "interrupt"):
            jobs = [MagicMock(pid=i, args=[name, "PRIVATE-MARKER"]) for i, name in enumerate(("pull", "build"))]
            for job in jobs:
                job.__enter__.return_value = job
                job.returncode = 1 if job.args[0] == failure else None
                job.poll.return_value = job.returncode
            with (self.subTest(failure=failure), patch("monitor.running_companions"),
                  patch("monitor.credential", return_value=Path("fixture")),
                  patch("monitor.render_configuration", return_value=("dashboards", "alerts")),
                  patch("monitor.reusable_grafana", return_value=False), patch("monitor.set_marker") as marker,
                  patch("monitor.subprocess.Popen", side_effect=jobs), patch("monitor.subprocess.run") as up,
                  patch("monitor.monotonic", side_effect=[0, 601 if failure == "timeout" else 1]),
                  patch("monitor.signal.SIGKILL", 9, create=True),
                  patch("monitor.sleep", side_effect=KeyboardInterrupt), patch("monitor.os.killpg", create=True) as kill):
                with self.assertRaises(KeyboardInterrupt if failure == "interrupt" else ops.InstallError) as error:
                    monitor.provision(PROJECT, "18765", IMAGE, quiet=True)
                if failure != "interrupt":
                    message = str(error.exception)
                    self.assertIn("timed out" if failure == "timeout" else failure, message)
                    self.assertIn("registry access", message)
                    self.assertNotIn("PRIVATE-MARKER", message)
                up.assert_not_called()
                marker.assert_not_called()
                self.assertEqual([call.args[0] for call in kill.call_args_list],
                                 [job.pid for job in jobs if job.returncode is None])
                for job in jobs:
                    job.__exit__.assert_called_once()

    def test_stop_with_missing_credentials_checks_every_owner_before_effect(self):
        import monitor

        name = PROJECT + "-monitor"
        labels = {workspace.PREFIX + key: value for key, value in {
            "project": name, "service": "grafana", "oneoff": "False",
            "project.working_dir": str(monitor.DIRECTORY),
        }.items()}
        info = dict(Id="owned", Name=f"/{name}-grafana-1", Config=dict(Labels=labels), State=dict(Running=True))
        self.enterContext(patch("workspace.docker", return_value="owned"))
        self.enterContext(patch("workspace.inspect_many", return_value={"owned": info}))
        launch = self.enterContext(patch("monitor.subprocess.run"))
        marker = self.enterContext(patch("monitor.set_marker"))
        credentials = self.enterContext(patch("monitor.credential", side_effect=AssertionError))
        def stop():
            monitor.provision(PROJECT, "18765", IMAGE, stop=True)
        for key, value in (("project", "neighbor"), ("project.working_dir", str(ops.ROOT.parent))):
            with patch.dict(labels, {workspace.PREFIX + key: value}):
                for stopping in (True, False):
                    with self.subTest(key=key, stopping=stopping), self.assertRaises(ops.InstallError):
                        monitor.provision(PROJECT, "18765", IMAGE, stop=stopping)
        launch.assert_not_called()
        launch.side_effect = subprocess.CalledProcessError(1, ["docker"])
        with self.assertRaises(subprocess.CalledProcessError):
            stop()
        launch.side_effect = None
        with self.assertRaisesRegex(ops.InstallError, "shutdown"):
            stop()
        marker.assert_not_called()
        launch.reset_mock()
        launch.side_effect = lambda *a, **k: info["State"].update(Running=False)
        stop()
        stop()
        self.assertEqual(launch.call_count, 1)
        self.assertEqual(launch.call_args.args[0], ["docker", "container", "stop", "owned"])
        self.assertEqual(marker.call_count, 2)
        marker.assert_called_with(PROJECT, IMAGE, 0)
        credentials.assert_not_called()


class OperatorRecovery(unittest.TestCase):
    def test_capacity_guidance_reaches_the_operator_backup_parser(self):
        from polysia.backup_capacity import OPERATOR_BACKUP

        python, tool, action = OPERATOR_BACKUP.split()
        self.assertEqual((python, tool, action), ("python3", "tools/maintenance.py", "backup"))
        help_text = subprocess.run([sys.executable, "-B", tool, action, "--help"], cwd=ops.ROOT,
                                   check=True, capture_output=True, text=True, timeout=10)
        self.assertIn("--project", help_text.stdout)
        self.assertIn("archive", help_text.stdout)
        self.assertEqual(help_text.stderr, "")

    def test_backup_and_restore_commands_require_the_receipt_and_keep_identity_private(self):
        path, digest = Path("archive.sql"), "b" * 64
        receipt = dict(sha256=digest, bytes=123, backup=str(path), source=PROJECT)
        restored = dict(project="polysia-r-" + "c" * 30, entries_paused=True, supervised_runs=0)

        def invoke(*args):
            with patch.object(sys, "argv", ["maintenance.py", *args]), redirect_stdout(StringIO()) as out:
                maintenance.main()
            return json.loads(out.getvalue())

        with (patch.object(sys, "platform", "linux"),
              patch.dict(os.environ, POLYSIA_EXECUTION_MODE="shadow", POLYSIA_LIVE_ENABLED="false"),
              patch.object(maintenance, "terminal", return_value=None),
              patch.object(maintenance, "claim") as claim,
              patch.object(maintenance, "backup", return_value=receipt) as backup,
              patch.object(maintenance, "restore_with_identity", return_value=(restored, "private")) as restore):
            self.assertEqual(invoke("backup", str(path), "--project", PROJECT), receipt)
            claim.assert_called_once_with(PROJECT)
            backup.assert_called_once_with(PROJECT, path, None)
            with redirect_stderr(StringIO()), self.assertRaises(SystemExit) as missing:
                invoke("restore", str(path))
            self.assertEqual(missing.exception.code, 2)
            restore.assert_not_called()
            self.assertEqual(invoke("restore", str(path), "--sha256", digest), restored)
            restore.assert_called_once_with(path, digest, None, installation=False)
            self.assertEqual(invoke("restore", str(path), "--sha256", digest, "--installation"), restored)
            restore.assert_called_with(path, digest, None, installation=True)

    def test_no_sql_before_the_restore_session_confirms_its_version(self):
        with patch("maintenance.subprocess.Popen") as launch:
            client = launch.return_value.__enter__.return_value
            client.stdout = BytesIO()
            stream = BytesIO(b"private archive")
            with self.assertRaises(ValueError):
                maintenance.import_archive("exact-db", stream, "wrong")
            self.assertEqual(stream.tell(), 0)
            client.stdin.write.assert_not_called()
            command = launch.call_args.args[0]
            self.assertLess(command.index(maintenance.CHECK_SERVER), command.index("-f"))
            self.assertIn("exact-db", command)
            self.assertIn("nobody", command)

    def test_atomic_postcheck_and_fence_follow_complete_input(self):
        with patch("maintenance.subprocess.Popen") as launch:
            client = launch.return_value.__enter__.return_value
            client.stdout = BytesIO(b"verified\nrestored\n")
            client.wait.return_value = 0
            maintenance.import_archive("db", BytesIO(b"archive"), hashlib.sha256(b"archive").hexdigest())
            payload = b"".join(c.args[0] for c in client.stdin.write.call_args_list)
            self.assertTrue(payload.startswith(b"archive"))
            self.assertLess(payload.index(maintenance.CHECK.encode()), payload.index(maintenance.FENCE.encode()))
            self.assertLess(payload.index(maintenance.FENCE.encode()), payload.index(b"COMMIT;"))

    def test_restore_failure_cleans_only_the_acquired_identity(self):
        for changed in (False, True):
            identity = ("db", {"socket": "owned"}, "network")
            after = ("changed", {}, None) if changed else identity
            with self.subTest(changed=changed), patch("maintenance.claim"), redirect_stderr(StringIO()), \
                    patch("maintenance.preflight", side_effect=[None, identity, identity, after]), \
                    patch("maintenance.compose") as execute, \
                    patch("maintenance.import_archive", side_effect=KeyboardInterrupt), \
                    self.assertRaises(KeyboardInterrupt):
                maintenance.restore_project(PROJECT, BytesIO(), "")
            self.assertEqual([call.args[1] for call in execute.call_args_list],
                             ["create", "up"] + ([] if changed else ["down"]))

    def test_failed_acquisition_cannot_remove_an_unverified_project(self):
        with patch("maintenance.claim"), patch("maintenance.preflight", side_effect=[None, ops.InstallError()]), \
                patch("maintenance.compose") as execute, redirect_stderr(StringIO()), \
                self.assertRaises(ops.InstallError):
            maintenance.restore_project(PROJECT, BytesIO(), "")
        self.assertEqual([call.args[1] for call in execute.call_args_list], ["create"])

    def test_changed_stream_cannot_send_commit(self):
        with patch("maintenance.subprocess.Popen") as launch:
            client = launch.return_value.__enter__.return_value
            client.stdout = BytesIO(b"verified\n")
            client.poll.return_value = None
            with self.assertRaises(ValueError):
                maintenance.import_archive("db", BytesIO(b"changed"), "wrong")
            self.assertEqual([c.args[0] for c in client.stdin.write.call_args_list], [b"changed"])
            client.kill.assert_called_once()

    def test_temporary_operations_pin_exact_image_and_keep_stdin(self):
        for module in ("shadow", "backup", "initialize"):
            with workspace.one_off(PROJECT, IMAGE, module) as command:
                override = Path(command[command.index("--project-name") - 1])
                self.assertIn("image: " + IMAGE, override.read_text())
                self.assertIn("build: !reset null", override.read_text())
                self.assertIn("--no-deps", command)
                self.assertEqual(command[-1], "polysia." + module)
            self.assertFalse(override.exists())

    def test_copied_updater_needs_only_its_host_files(self):
        with tempfile.TemporaryDirectory() as directory:
            for name in ("ops.py", "workspace.py", "release_update.py", "release_supply.py"):
                (Path(directory) / name).write_bytes((ops.ROOT / "tools" / name).read_bytes())
            code = ("import sys; sys.modules['fcntl'] = object(); import release_update as agent; "
                    "assert callable(agent.status) and callable(agent.workspace.resources); "
                    "assert set(agent.AGENT_FILES) == {'ops.py', 'workspace.py', 'release_update.py', 'release_supply.py'}; "
                    "assert 'polysia' not in sys.modules")
            subprocess.run([sys.executable, "-B", "-S", "-c", code], cwd=directory, check=True, timeout=5)


class UpdaterOwnership(unittest.TestCase):
    target = "e" * 40
    candidate = "sha256:" + "f" * 64

    def setUp(self):
        with patch.dict(sys.modules, {"fcntl": object()}):
            import release_update as agent
        self.agent = agent
        self.enterContext(patch.object(agent, "fcntl", Mock()))
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.enterContext(patch.object(workspace, "INSTALLATIONS", root))
        self.enterContext(patch.object(sys.modules[__name__], "PROJECT", "polysia-r-" + "7" * 30))
        install = self.install = object.__new__(agent.Installation)
        install.project, install.port = PROJECT, 18765
        install.root = root / PROJECT
        install.root.mkdir()
        install.state, install.inbox = install.root / "update-state", install.root / "update-inbox"
        install.state.mkdir()
        install.inbox.mkdir()
        install.control = install.root / "maintenance"
        self.agent_dir = install.control / "agent"
        self.agent_dir.mkdir(parents=True)
        install.manifest = install.control / "approved.json"
        # The installed agent runs as root. The test runner owns its temporary
        # directory, so model just the privileged owner and retain real link metadata.
        self.lock_owner = 0
        lstat = Path.lstat
        def file_info(path):
            info = lstat(path)
            if path == self.agent_dir or path.parent in (self.agent_dir, self.units):
                return Mock(st_uid=0, st_mode=info.st_mode & ~0o077, st_nlink=info.st_nlink)
            if path == install.state / "offer.lock":
                return Mock(st_uid=self.lock_owner, st_mode=info.st_mode, st_nlink=info.st_nlink)
            return info
        self.units = root / "units"
        self.units.mkdir()
        self.enterContext(patch.object(agent, "UNIT_DIRECTORY", self.units))
        for path, content in install.units(self.agent_dir):
            path.write_bytes(content)
        self.enterContext(patch.object(Path, "lstat", file_info))
        self.old = install.root / "releases" / REVISION
        self.new = install.root / "releases" / self.target
        for directory in (self.old, self.new):
            for name in workspace.COMPATIBLE:
                path = directory / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes((ops.ROOT / name).read_bytes())
            (directory / "polysia/release.txt").write_text(directory.name)
            (directory / "polysia/update-contract.txt").write_bytes((ops.ROOT / "polysia/update-contract.txt").read_bytes())
        for name in agent.AGENT_FILES:
            (self.agent_dir / name).write_bytes((ops.ROOT / "tools" / name).read_bytes())
        for module in (agent, workspace, ops, agent.supply):
            self.enterContext(patch.object(module, "__file__", str(self.agent_dir / Path(module.__file__).name)))
        # No Windows symlink privilege is needed for this fixture.
        self.selected = self.old
        resolve = Path.resolve
        self.enterContext(patch.object(Path, "resolve", lambda path, **options: (
            self.selected if path == install.root / "current" else resolve(path,**options))))
        self.volumes = {PROJECT + "_" + n: ("created", str(install.root / n)) for n in workspace.VOLUMES}
        self.services = {name: service(name, self.old) for name in ("db", *agent.SERVICES)}
        self.tag, self.server = IMAGE, f"{MAJOR}|{PGDATA}"
        self.enterContext(patch.dict(os.environ, {"DOCKER_HOST": "unix:///var/run/docker.sock"}))
        self.enterContext(patch("workspace.inventory", side_effect=lambda project: (
            self.volumes, set(self.services), dict(Id="net", Containers={}))))
        self.enterContext(patch("workspace.inspect_many", side_effect=lambda kind, names: {
            n: self.services[n] for n in names}))
        self.enterContext(patch("workspace.inspect", return_value={"Id": DB_IMAGE}))
        self.enterContext(patch("workspace.small_file", side_effect=lambda cid, path: (
            str(MAJOR) if path.endswith("PG_VERSION") else
            Path(self.services[cid]["Config"]["Labels"][workspace.PREFIX + "project.working_dir"]).name)))
        self.enterContext(patch("workspace.docker", side_effect=lambda *args: {
            "context": "unix:///var/run/docker.sock", "image": self.tag, "exec": self.server}[args[0]]))
        self.enterContext(patch.object(install, "image_revision", side_effect={
            IMAGE: REVISION, self.candidate: self.target}.__getitem__))
        self.healthy = self.enterContext(patch.object(agent, "status", return_value={
            "ready": True, "live_enabled": False, "mode": "shadow", "release": {"source_revision": REVISION}}))
        self.loaded = "\n\n".join(
            f"Id={path.name}\nLoadState=loaded\nActiveState=active\nFragmentPath={path}\n"
            "DropInPaths=\nNeedDaemonReload=no"
            for path in sorted(self.units.iterdir()))
        self.host = self.enterContext(patch.object(agent, "command", return_value=self.loaded))
        self.publish = self.enterContext(patch.object(install, "publish"))
        self.hold = self.enterContext(patch.object(agent, "write_json"))
        self.chown = self.enterContext(patch.object(os, "chown", create=True))
        self.enterContext(patch.object(os, "chmod"))
        self.compose = self.enterContext(patch.object(install, "compose", side_effect=self.run_compose))
        self.readiness = self.enterContext(patch.object(install, "recovery_ready"))

    def test_an_explicit_stable_check_respects_restarts_and_failure_backoff(self):
        site = self.install
        (self.old/"polysia/version.txt").write_text("0.2.19")
        cache = site.control/"stable.json"
        cache.write_text(json.dumps(dict(next=30000, checked=1000, failures=0)))
        self.hold.side_effect=lambda path, value, mode:path.write_text(json.dumps(value))
        marker=site.inbox/"check-stable"
        with patch.object(self.agent.time,"time",return_value=1200) as now, patch.object(
                self.agent.supply,"latest",side_effect=[OSError(),dict(revision=REVISION,version="0.2.19")]) as latest:
            site.refresh()
            latest.assert_not_called()
            for at in (1200,1201,1319,1320):
                now.return_value=at
                marker.mkdir()
                site.refresh()
                self.assertFalse(marker.exists())
                self.assertEqual(latest.call_count,1 if at<1320 else 2)
            self.assertEqual(json.loads(cache.read_bytes())["status"],"current")
            self.publish.assert_not_called()

    def test_missing_recovery_and_wrong_private_target_precede_applying(self):
        job = self.stage()
        for message in ("independent SSH return","protected operator archive"):
            self.readiness.side_effect = self.agent.UpdateError(message)
            with self.assertRaisesRegex(self.agent.UpdateError,message):
                self.install.replace_services(job)
            self.assertFalse(any(c.args[1] in ("stop","up") for c in self.compose.call_args_list))
            self.hold.assert_not_called()
        ready = self.agent.Installation.recovery_ready
        with self.assertRaisesRegex(self.agent.UpdateError,"independent SSH return"):
            ready(self.install,job,self.old)
        if sys.platform=="linux":
            import time
            now = int(time.time())
            archive = self.install.control/"point"
            archive.write_bytes(b"synthetic recovery point")
            binding = dict(installation="c"*32, revision=job["base"])
            (self.install.control/"return.json").write_text(json.dumps(dict(binding,checked=now)))
            receipt = dict(binding,backup=str(archive),bytes=archive.stat().st_size,source=PROJECT,
                           cutoff=now,sha256=hashlib.sha256(archive.read_bytes()).hexdigest())
            (self.install.control/"recovery.json").write_text(json.dumps(receipt))
            self.compose.side_effect = None
            self.compose.return_value = binding["installation"]
            def private(info):
                return Mock(st_uid=0,st_mode=info.st_mode & ~0o077,st_nlink=info.st_nlink,
                            st_size=info.st_size,st_mtime_ns=info.st_mtime_ns)
            lstat,fstat = Path.lstat,os.fstat
            with patch.object(Path,"lstat",lambda p:private(lstat(p))),patch.object(os,"fstat",lambda fd:private(fstat(fd))):
                ready(self.install,job,self.old)
                self.compose.return_value = "b"*32
                with self.assertRaisesRegex(self.agent.UpdateError,"independent SSH return"):
                    ready(self.install,job,self.old)
                self.compose.return_value = binding["installation"]
                archive.write_bytes(b"changed")
                with self.assertRaisesRegex(self.agent.UpdateError,"operator archive"):
                    ready(self.install,job,self.old)

    def run_compose(self, directory, action, *args):
        if action == "config":
            return json.dumps({"services": {name: {"image": DB_REF if name == "db" else PROJECT + "-app"}
                                            for name in ("db", *self.agent.SERVICES)}})
        if action == "up":
            self.tag = self.candidate if directory == self.new else IMAGE
            self.healthy.return_value["release"]["source_revision"] = directory.name
            name = args[-1]
            self.assertIn(name, self.agent.SERVICES)
            self.services[name] = dict(service(name, directory), Image=self.tag)
        return "t"

    def stage(self):
        self.install.stage(self.target, self.candidate)
        job = self.publish.call_args.args[0]
        self.assertEqual(job["phase"], "staged")
        self.assertEqual(len([c for c in self.host.call_args_list if c.args[:3] == ("docker", "image", "tag")]), 2)
        for mock in (self.host, self.publish, self.compose, self.chown):
            mock.reset_mock()
        return job

    def no_effect(self):
        self.assertTrue(all(c.args[0] == "systemctl" for c in self.host.call_args_list))
        self.assertTrue(all(c.args[1] == "config" for c in self.compose.call_args_list))
        self.chown.assert_not_called()
        self.publish.assert_not_called()
        self.hold.assert_not_called()

    def test_protected_comparison_precedes_runtime_and_offer(self):
        self.assertEqual(set(workspace.COMPATIBLE), {
            "compose.yaml", "deploy/001-owner.sql", "deploy/monitoring/compose.yaml",
            ".dockerignore", "Dockerfile", "pyproject.toml", "uv.lock", "tools/sync.py",
            "tools/ops.py", "tools/maintenance.py", "tools/monitor.py", "tools/alerts.py", "tools/release_update.py", "tools/workspace.py",
            "tools/release_supply.py",
            *("polysia/" + name + ".py" for name in (
                "__init__", "initialize", "foundation", "storage_schema", "projections", "errors",
                "value_types", "lifetime", "operating", "clock", "search_contract", "wallet_models", "strategy_models",
                "draft_records", "drafts", "strategy_terms", "joint_identity", "joint_workspace", "discovery_models",
                "discovery_workspace", "explore", "discovery_data", "execution_report", "execution_operator",
                "public_sdk", "web", "backup_web", "api/accounts", "api/boundary", "api/models", "api/research",
                "api/read_controls", "api/runs", "api/shared",
                "wallet_bookmarks", "api/wallets", "api/__init__", "api/query_types", "discovery_schema", "discovery_search", "discovery_recording", "discovery_trials",
                "discovery_capture", "discovery_detail", "perps", "shadow_period", "discovery_copy", "discovery_cost", "discovery_history", "discovery_measures",
                "discovery_peers", "discovery_review", "discovery_sample",
                "public_identity", "public_books", "public_http", "public_transport", "pricing", "strategy_policy",
                "shadow_store", "shadow_evidence", "shadow_capacity", "shadow_cycle", "shadow_match",
                "shadow_match_worker", "shadow_public", "shadow_worker", "joint_shadow", "joint_tape",
                "joint_source", "joint_exposure", "joint_coverage", "joint_forward", "account_access", "execution",
                "read_limits", "read_operator", "release_request", "backup", "backup_contract", "backup_capacity",
                "read_recovery", "execution_recovery", "execution_statement", "execution_orders", "api/owner", "api/read_handoff",
                "execution_evidence", "execution_host", "execution_worker", "execution_session")),
        })
        self.server = INCOMPATIBLE_MAJOR + "|" + PGDATA
        for name in workspace.COMPATIBLE:
            path = self.new / name
            original = path.read_bytes()
            path.write_bytes(original + b"changed")
            with self.subTest(name=name), self.assertRaisesRegex(self.agent.UpdateError, "matching deployment"):
                self.stage()
            path.write_bytes(original)
        self.compose.assert_not_called()
        self.no_effect()

    def presentation_only(self, path):
        content = (ops.ROOT / path).read_bytes()
        (self.old / path).write_bytes(content)
        (self.new / path).write_bytes(content + b'\nDISPLAY_HINT = "Updated view"\n')
        self.stage()
        dependency = self.new / "polysia/strategy_policy.py"
        dependency.write_bytes(dependency.read_bytes() + b"\nPOLICY_CHANGE = True\n")
        with self.assertRaisesRegex(self.agent.UpdateError, "matching deployment"):
            self.stage()
        self.no_effect()

    def test_wallet_view_change_does_not_change_storage_under_the_installed_agent(self):
        self.presentation_only("polysia/watch_accounts.py")

    def test_preview_wording_is_independent_of_storage(self):
        self.presentation_only("polysia/preview.py")

    def test_channel_is_bound_to_the_host_repository_and_immutable_stable_assets(self):
        supply = self.agent.supply
        assets = [dict(name=name, size=1, state="uploaded", digest=self.candidate) for name in supply.LIMIT]
        info = dict(id=19, immutable=True, draft=False, prerelease=False, tag_name="v0.2.0",
                    target_commitish=self.target, assets=assets)
        run = Mock(return_value=json.dumps(info))
        head = supply.latest(run)
        self.assertEqual(head["version"], "0.2.0")
        self.assertIn("repos/PolySia-Systems/PolySia/releases/latest", run.call_args.args)
        for invalid in (dict(immutable=False),dict(draft=True),dict(prerelease=True),
                        dict(tag_name="v0.2.0-beta.1"),dict(target_commitish="main"),
                        dict(assets=assets[:-1]),dict(assets=assets+assets[:1]),dict(tag_name="v0.02.0")):
            run.return_value=json.dumps(dict(info, **invalid))
            with self.assertRaises(supply.Incompatible):
                supply.latest(run)
        (self.old/"polysia/version.txt").write_text("0.1.0")
        files = {key:dict(bytes=1,sha256="0"*64) for key in supply.LIMIT if key!="polysia.json"}
        package = dict(repository=supply.REPOSITORY,version="0.2.0",revision=self.target,
                       image=self.candidate,protocol=2,schema=16,impact="application-only",files=files)
        package["from"] = [REVISION]
        supply.validate(package,head,self.old)
        for invalid in (dict(repository="someone/PolySia"), {"from":[self.target]},dict(protocol=1),
                        dict(schema=14),dict(version="0.0.1"),dict(image="latest"),dict(files={})):
            with self.assertRaises(supply.Incompatible):
                supply.validate(dict(package,**invalid),head,self.old)
        self.no_effect()

    def test_stable_assets_from_the_bound_candidate_reach_one_host_offer(self):
        import shutil
        import tarfile
        from zipfile import ZipFile

        supply = self.agent.supply
        root = self.install.root
        (self.old/"polysia/version.txt").write_text("0.1.0")
        (self.new/"polysia/version.txt").write_text("0.2.0")
        for name in supply.INPUTS:
            path = self.new/name
            if not path.exists():
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes((ops.ROOT/name).read_bytes())
        with tarfile.open(root/"source.tar", "w") as archive:
            for path in sorted(self.new.iterdir()):
                archive.add(path, arcname=path.name)
        bundle, proof = root/"bundle.zip", root/"receipt.zip"
        with ZipFile(bundle,"w") as archive:
            archive.write(root/"source.tar","source.tar")
            archive.writestr("app.tar.zst", b"test image")
        receipt = dict(revision=self.target, image=self.candidate, tests=IMAGE, run="189-1",
                       inputs={path:supply.digest(self.new/path)["sha256"] for path in supply.INPUTS},
                       assets="7"*64, cases={k:"verified 1 "+"2"*64 for k in ("host","backend","detached")},
                       browsers={k:"9"*64 for k in ("controlled","research","shadow","execution")},
                       candidate=dict(id=14,tree="8"*40,digest="sha256:"+supply.digest(bundle)["sha256"]))
        with ZipFile(proof,"w") as archive:
            archive.writestr("release-receipt.json",json.dumps(receipt))
        assets = root/"stable"
        with self.assertRaises(supply.Incompatible):
            supply.prepare(bundle,proof,IMAGE,self.old,assets)
        self.assertFalse(assets.exists())
        supply.prepare(bundle,proof,"sha256:"+supply.digest(proof)["sha256"],self.old,assets)
        info = dict(id=19, immutable=True, draft=False, prerelease=False, tag_name="v0.2.0",
                    target_commitish=self.target, assets=[
                        dict(name=p.name,state="uploaded",size=p.stat().st_size,
                             digest="sha256:"+supply.digest(p)["sha256"]) for p in assets.iterdir()])
        verified, loaded = [], []

        def origin(*args, **kwargs):
            if args[:2] == ("gh","api"):
                return json.dumps(info)
            if args[:3] == ("docker","image","load"):
                self.assertEqual(set(verified),set(supply.LIMIT))
                loaded.append(Path(args[-1]).read_bytes())
                return
            self.assertIn(supply.ORIGIN,args)
            if args[2] == "download":
                shutil.copyfile(assets/args[-3],Path(args[-1])/args[-3])
            elif args[2] == "verify-asset":
                verified.append(Path(args[4]).name)
            else:
                self.assertEqual(args[2],"verify")

        head = supply.latest(origin)
        image = assets/"app.tar.zst"
        image.write_bytes(b"bad! image")
        with self.assertRaises(supply.Incompatible):
            supply.acquire(self.install,origin,head)
        self.assertFalse(loaded)
        self.no_effect()
        verified.clear()
        image.write_bytes(b"test image")
        supply.acquire(self.install,origin,head)
        self.assertEqual(loaded, [b"test image"])
        self.publish.assert_called_once()
        job = self.publish.call_args.args[0]
        self.assertEqual((job["phase"],job["stable"],job["image"]),("staged",head,self.candidate))
        self.assertEqual(list(self.install.inbox.iterdir()),[])

    def test_failed_release_attestation_never_reaches_docker_or_the_inbox(self):
        supply = self.agent.supply
        def verify(*args,**kwargs):
            if args[2]=="download":
                (Path(args[-1])/"polysia.json").write_bytes(b"{}")
            elif args[2]=="verify-asset":
                raise self.agent.UpdateError("unverified")
        run = Mock(side_effect=verify)
        head = dict(version="0.2.0", revision=self.target, sizes={"polysia.json":2})
        with self.assertRaisesRegex(self.agent.UpdateError,"unverified"):
            supply.acquire(self.install,run,head)
        self.assertEqual([call.args[2] for call in run.call_args_list],["verify","download","verify-asset"])
        self.assertTrue(all(call.args[0]=="gh" and supply.ORIGIN in call.args for call in run.call_args_list))
        self.assertEqual(list(self.install.inbox.iterdir()),[])
        self.no_effect()

    def test_generation_is_checked_even_when_both_archives_agree(self):
        for release in (self.new, self.old):
            (release / "polysia/update-contract.txt").write_bytes(b"1\n")
            with self.assertRaisesRegex(self.agent.UpdateError, "matching deployment"):
                self.stage()
            self.assertFalse(workspace.same_storage(self.old, self.new))
            self.no_effect()

    def test_repeated_enable_cannot_overwrite_a_different_agent_or_unit(self):
        for module in (self.agent, workspace, ops, self.agent.supply):
            self.enterContext(patch.object(module, "__file__", str(self.old / "tools" / Path(module.__file__).name)))
        self.install.enable()
        self.install.enable()
        self.assertEqual(self.host.call_count, 8)
        self.host.reset_mock()
        for path in (self.agent_dir / "workspace.py", self.units / (PROJECT + "-update.service")):
            original = path.read_bytes()
            path.write_bytes(b"other generation")
            with self.subTest(path=path), self.assertRaisesRegex(self.agent.UpdateError, "installed"):
                self.install.enable()
            self.assertEqual(path.read_bytes(), b"other generation")
            path.write_bytes(original)
            self.host.assert_not_called()
            self.no_effect()

    def test_stage_refuses_foreign_stale_or_inactive_systemd_units(self):
        for changed in (self.loaded.replace("DropInPaths=", "DropInPaths=/etc/override"),
                        self.loaded.replace("NeedDaemonReload=no", "NeedDaemonReload=yes"),
                        self.loaded.replace("ActiveState=active", "ActiveState=inactive"),
                        self.loaded.replace("FragmentPath=", "FragmentPath=/other"),
                        self.loaded.split("\n\n")[0], self.loaded + "\n\n" + self.loaded):
            self.host.return_value = changed
            with self.assertRaisesRegex(self.agent.UpdateError, "installed update units"):
                self.stage()
            self.no_effect()

    def test_installed_tooling_mismatch_blocks_staging_and_held_recovery(self):
        for name in self.agent.AGENT_FILES:
            installed = self.agent_dir / name
            original = installed.read_bytes()
            installed.write_bytes(original + b"# changed")
            with self.subTest(name=name), self.assertRaisesRegex(self.agent.UpdateError, "installed"):
                self.stage()
            self.no_effect()
            installed.write_bytes(original)
        with patch.object(self.agent, "__file__", str(self.old / "tools/release_update.py")), \
                self.assertRaisesRegex(self.agent.UpdateError, "installed"):
            self.stage()
        self.no_effect()
        job = dict(self.stage(), phase="applying")
        self.install.manifest.write_text(json.dumps(job))
        hold = self.install.state / "workspace-hold.json"
        hold.write_text(json.dumps({"id": job["id"]}))
        marker = self.install.inbox / job["id"]
        marker.mkdir()
        (self.agent_dir / "workspace.py").write_bytes(b"# stale agent")
        with self.assertRaisesRegex(self.agent.UpdateError, "installed"):
            self.install.process("process")
        self.no_effect()
        self.assertTrue(marker.exists() and hold.exists())

    def test_transitive_recovery_change_is_incompatible_even_with_unchanged_importer(self):
        path = self.new / "polysia/execution_recovery.py"
        original = path.read_bytes()
        altered = original.replace(b"route[\"blocked\"]", b"False")
        self.assertNotEqual(original, altered)
        path.write_bytes(altered)
        self.assertFalse(workspace.same_storage(self.old, self.new))
        with self.assertRaisesRegex(self.agent.UpdateError, "matching deployment"):
            self.stage()
        self.no_effect()

    def test_stage_rejects_mismatched_runtime_before_tags_or_offer(self):
        self.server = INCOMPATIBLE_MAJOR + "|" + PGDATA
        with self.assertRaisesRegex(self.agent.UpdateError, "running PostgreSQL"):
            self.stage()
        self.server = f"{MAJOR}|{PGDATA}"
        for item, replacement in ((self.services["db"], {"Image": IMAGE}),
                                  (self.services["db"]["Mounts"][0], {"Name": "foreign_socket"}),
                                  (self.services["app"]["Mounts"][0], {"Name": "foreign_socket"}),
                                  (self.services["shadow-worker"], {"Image": self.candidate})):
            with patch.dict(item, replacement), self.assertRaises(self.agent.UpdateError):
                self.stage()
        self.assertFalse((self.install.state / "offer.lock").exists())
        self.no_effect()

    def test_malformed_or_changed_admission_cannot_promote_an_image(self):
        for replies in ([""], ["true"], ["t", "f"], ["t", "unexpected"]):
            job = self.stage()
            sequence = iter(replies)
            def answer(directory, action, *args):
                if action == "exec":
                    self.assertEqual(args[-1], self.agent.QUIET)
                    return next(sequence)
                return self.run_compose(directory, action, *args)
            with patch.object(self.install, "compose", side_effect=answer) as commands, \
                    self.assertRaises(self.agent.UpdateError):
                self.install.replace_services(job)
            self.assertEqual(self.tag, IMAGE)
            self.assertFalse(any(c.args[:3] == ("docker", "image", "tag") for c in self.host.call_args_list))
            self.assertEqual([c.args[1] for c in commands.call_args_list if c.args[1] != "config"],
                             ["exec"] if len(replies) == 1 else ["exec", "stop", "exec", "start"])

    def test_recheck_on_apply_and_partial_recovery_preserves_hold(self):
        job = self.stage()
        hold = self.install.state / "workspace-hold.json"
        hold.write_text(json.dumps({"id": job["id"]}))
        for phase in ("staged", "applying", "failed", "rolling_back", "rollback_failed"):
            if phase == "applying":
                del self.services["shadow-worker"]
            if phase == "failed":
                del self.services["app"]
            for item, replacement in ((self.services["db"], {"Id": "replaced"}),
                                      (self.services["db"]["Mounts"][0], {"Name": "foreign_socket"}),
                                      (self.volumes, {PROJECT + "_database": ("changed", "different")}),
                                      (self.services["db"]["Config"], {"Image": f"postgres:{INCOMPATIBLE_MAJOR}"})):
                with self.subTest(phase=phase), patch.dict(item, replacement), self.assertRaises(self.agent.UpdateError):
                    self.install.replace_services(dict(job, phase=phase), rollback=phase != "staged")
                self.assertEqual(json.loads(hold.read_text()), {"id": job["id"]})
                self.no_effect()

    def test_process_never_republishes_or_clears_a_hold_on_changed_storage(self):
        job = self.stage()
        (self.install.inbox / job["id"]).mkdir()
        hold = self.install.state / "workspace-hold.json"
        hold.write_text(json.dumps({"id": job["id"]}))
        self.services["db"]["Mounts"][0]["Name"] = "foreign_socket"
        for phase, action in (("applying", "process"), ("failed", "rollback"), ("rolled_back", "process")):
            data = json.dumps(dict(job, phase=phase))
            self.install.manifest.write_text(data)
            (self.install.state / "notice.json").write_text(data)
            with self.subTest(phase=phase), patch.object(self.install, "apply", self.install.replace_services), \
                    self.assertRaisesRegex(self.agent.UpdateError, "Storage mounts"):
                self.install.process(action)
            self.assertTrue(hold.is_file())
            self.no_effect()

    def test_restored_installation_checks_checkout_before_update_and_rollback(self):
        root = self.install.root
        stat = Path.stat
        with (patch.object(workspace, "ROOT", self.old),
              patch.object(Path, "is_symlink", return_value=True),
              patch.object(Path, "stat", lambda p, **kw: Mock(st_uid=0, st_mode=0o40755)
                           if p == root else stat(p, **kw))):
            self.assertEqual(workspace.restore_installation(), PROJECT)
            self.selected = self.new
            with self.assertRaises(ops.InstallError):
                workspace.restore_installation()
            self.selected = self.old
            with patch.object(workspace, "ROOT", self.old.parent.parent.parent / "neighbor" / "releases" / REVISION):
                with self.assertRaises(ops.InstallError):
                    workspace.restore_installation()
        with patch.object(
                Path, "lstat", return_value=Mock(st_uid=0, st_mode=0o40755)):
            self.assertEqual(self.agent.Installation(PROJECT, 18765).root, root)
            with self.assertRaises(self.agent.UpdateError):
                self.agent.Installation(PROJECT + "0", 18765)
        job = self.stage()
        with patch.object(Path, "symlink_to"), patch.object(os, "replace"):
            self.install.replace_services(job)
            self.selected = self.new
            self.install.verify_job(dict(job, phase="verified"))
            self.install.replace_services(dict(job, phase="failed"), rollback=True)
            self.assertEqual(self.publish.call_args.args[0]["phase"], "rolled_back")
            self.assertEqual(self.tag, IMAGE)

    def test_worker_replacement_failure_retains_mixed_pair_until_operator_rollback(self):
        job = self.stage()
        def interrupted(directory, action, *args):
            if action == "up" and args[-1] == "shadow-worker":
                raise self.agent.UpdateError("worker unavailable")
            return self.run_compose(directory, action, *args)
        self.compose.side_effect = interrupted
        with self.assertRaisesRegex(self.agent.UpdateError, "worker unavailable"):
            self.install.replace_services(job)
        failed = self.publish.call_args.args[0]
        self.assertEqual(failed["phase"], "failed")
        self.assertEqual(self.services["app"]["Image"], self.candidate)
        self.assertEqual(self.services["shadow-worker"]["Image"], IMAGE)
        self.hold.assert_called_with(self.install.state / "workspace-hold.json", {"id":job["id"]}, 0o644)
        self.compose.side_effect = self.run_compose
        with patch.object(Path, "symlink_to"), patch.object(os, "replace"):
            self.install.replace_services(failed, rollback=True)
        self.assertEqual(self.publish.call_args.args[0]["phase"], "rolled_back")
        self.assertEqual({self.services[name]["Image"] for name in self.agent.SERVICES}, {IMAGE})

    def test_supported_update_then_partial_rollback_with_target_tag(self):
        job = self.stage()
        with patch.object(Path, "symlink_to"), patch.object(os, "replace"):
            self.install.replace_services(job)
            self.assertEqual(self.publish.call_args.args[0]["phase"], "verified")
            owner = dict(revision=REVISION,image=IMAGE)
            self.selected = self.new
            verified = self.publish.call_args.args[0]
            self.install.check_owner_return(verified,owner,self.target,self.candidate)
            for change in (dict(phase="failed"),dict(storage="wrong"),dict(before=self.candidate)):
                with self.assertRaises(self.agent.UpdateError):
                    self.install.check_owner_return(dict(verified,**change),owner,self.target,self.candidate)
            self.selected = self.old
            del self.services["app"]
            self.install.replace_services(dict(job, phase="failed"), rollback=True)
            self.assertEqual(self.publish.call_args.args[0]["phase"], "rolled_back")
            self.assertEqual(self.tag, IMAGE)
            for name in self.agent.SERVICES:
                del self.services[name]
            self.install.replace_services(dict(job, phase="applying"))
            self.assertEqual(self.publish.call_args.args[0]["phase"], "verified")

    def test_stage_refuses_foreign_offer_lock_before_image_or_publication_changes(self):
        self.lock_owner = 1001
        (self.install.state / "offer.lock").touch()
        with self.assertRaisesRegex(self.agent.UpdateError, "offer lock"):
            self.stage()
        self.no_effect()

    def test_idle_process_skips_only_a_missing_record(self):
        with patch.object(workspace, "inspect_many") as inspect:
            self.assertFalse(self.install.prepare("process"))
            with patch.object(Path, "lstat", side_effect=PermissionError), self.assertRaises(PermissionError):
                self.install.prepare("process")
            inspect.assert_not_called()
            with patch.object(Path, "lstat", return_value=Mock(st_uid=0, st_nlink=1, st_mode=0o100600)):
                self.assertTrue(self.install.prepare("process"))
                inspect.assert_called_once()

    def test_enable_and_withdraw_refuse_an_unverified_workspace(self):
        self.install.control = self.install.root / "maintenance"
        with patch.object(self.install, "offer_lock") as lock, patch.dict(
                self.services["db"], {"Image": self.candidate}), self.assertRaises(self.agent.UpdateError):
            self.install.enable()
        lock.assert_not_called()
        job = self.stage()
        self.install.manifest.write_text(json.dumps(job))
        notice = self.install.state / "notice.json"
        notice.write_text(json.dumps(job))
        with patch.object(self.agent, "fcntl", Mock()), patch.object(self.agent, "sync_directory"):
            key = PROJECT + "_update-inbox"
            with patch.dict(self.volumes, {key: ("different", self.volumes[key][1])}), \
                    self.assertRaisesRegex(self.agent.UpdateError, "storage identity"):
                self.install.withdraw()
            self.no_effect()
            self.assertTrue(notice.exists())
            self.publish.side_effect = OSError("interrupted publication")
            with self.assertRaises(OSError):
                self.install.withdraw()
            self.assertFalse(notice.exists())
        self.publish.side_effect = None
        self.install.process("process")
        repaired = self.publish.call_args.args[0]
        self.assertNotEqual(repaired["id"], job["id"])
        self.assertEqual(repaired, dict(job, id=repaired["id"]))

    def test_lost_storage_during_replacement_records_failure_only_on_host(self):
        job = self.stage()

        def replace_state(*args):
            key = PROJECT + "_update-state"
            self.volumes[key] = ("different", self.volumes[key][1])
            raise self.agent.UpdateError("interrupted")

        with patch.object(self.install, "rollout", side_effect=replace_state), \
                self.assertRaisesRegex(self.agent.UpdateError, "storage identity"):
            self.install.replace_services(job)
        self.publish.assert_not_called()
        self.hold.assert_called_once_with(self.install.manifest, dict(job, phase="failed", detail="interrupted"), 0o600)

    def test_next_offer_reconciles_the_prior_request_before_replacing_authority(self):
        job = dict(self.stage(), phase="rolled_back")
        self.install.manifest.write_text(json.dumps(job))
        marker = self.install.inbox / job["id"]
        marker.mkdir()
        foreign = self.install.inbox / "unknown"
        foreign.mkdir()
        with self.assertRaises(self.agent.UpdateError):
            self.install.stage(self.target, self.candidate)
        self.assertTrue(foreign.is_dir())
        self.publish.assert_not_called()
        foreign.rmdir()
        with patch.dict(self.services["db"], {"Id": "changed"}), self.assertRaises(self.agent.UpdateError):
            self.install.stage(self.target, self.candidate)
        self.assertTrue(marker.exists())
        self.assertEqual(json.loads(self.install.manifest.read_text()), job)
        notice = self.install.state / "notice.json"
        notice.write_text(json.dumps(dict(self.install.notice(job), phase="staged", target=REVISION)))
        for action in (lambda: self.install.stage(self.target, self.candidate), lambda: self.install.process("process")):
            with self.assertRaisesRegex(self.agent.UpdateError, "conflicting notice"):
                action()
            self.assertTrue(marker.exists())
            self.publish.assert_not_called()
        notice.unlink()
        self.install.stage(self.target, self.candidate)
        self.assertEqual(self.publish.call_args_list[0].args[0], job)
        self.assertFalse(marker.exists())
        self.assertNotEqual(self.publish.call_args.args[0]["id"], job["id"])

    def test_notice_disagreement_cannot_transfer_consent_to_a_different_target(self):
        job = self.stage()
        self.install.manifest.write_text(json.dumps(job))
        notice = self.install.state / "notice.json"
        visible = {key: job[key] for key in ("id", "target", "phase", "detail")}
        marker = self.install.inbox / job["id"]
        for wrong in (dict(visible, target=REVISION), dict(visible, detail="stale"), [], None, "lost"):
            with self.subTest(wrong=wrong), patch.object(self.install, "apply") as apply:
                if wrong == "lost":
                    notice.unlink()
                else:
                    notice.write_text(json.dumps(wrong))
                marker.mkdir()
                with self.assertRaises(self.agent.UpdateError):
                    self.install.process("process")
                apply.assert_not_called()
                self.publish.assert_not_called()
                marker.rmdir()
                self.install.process("process")
                repaired = self.publish.call_args.args[0]
                self.assertEqual(repaired["target"], self.target)
                self.assertEqual(repaired["detail"], job["detail"])
                self.assertNotEqual(repaired["id"], job["id"])
                self.publish.reset_mock()

    def test_terminal_restart_only_retires_its_verified_request(self):
        job = dict(self.stage(), phase="rolled_back")
        self.install.manifest.write_text(json.dumps(job))
        marker = self.install.inbox / job["id"]
        marker.mkdir()
        other = self.install.inbox / "unrelated"
        other.mkdir()
        with patch.dict(self.services["db"], {"Id": "different"}), self.assertRaises(self.agent.UpdateError):
            self.install.process("process")
        self.assertTrue(marker.exists())
        self.install.process("process")
        self.assertFalse(marker.exists())
        self.assertTrue(other.is_dir())
