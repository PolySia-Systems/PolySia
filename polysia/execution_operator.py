"""Prepare one worker scope or exercise a delegated pause. No submission path."""
import argparse
import json
import sys
import socket
from uuid import UUID

import psycopg

from polysia import execution as orders
from polysia.errors import WorkspaceError
from polysia.foundation import connect, database_instance, live_profile, order_capability


def supervise(target, operation, *, revision=None, installation=None, pause=False):
    with connect() as db:
        orders.intervention_lock(db)
        current = database_instance(db)
        rows = db.execute("""SELECT wallet,owner_ref,revision,policy,paused,generation,stopped
                            FROM execution_accounts WHERE lifetime=%s AND policy->>'reference'=%s
                            FOR UPDATE""",(current,target)).fetchall()
        orders.require(len(rows)==1,"Unknown or ambiguous authority")
        wallet,actor,*state = rows[0]
        number,config,paused,generation,stopped = state
        model = orders.ImmediateMandate if config.get("environment")=="provider" else orders.Mandate
        grant = model.model_validate(config)
        # Host intervention is a separate, one-way delegation. It does not depend
        # on a running browser, a responsive receiver or a readable account.
        original = db.execute("""SELECT a.evidence FROM execution_events e JOIN account_access a
            ON a.wallet=e.wallet AND a.operation::text=e.evidence->>'grant_revision'
            WHERE e.wallet=%s AND e.reference=%s AND e.evidence->>'kind'='provision'
            AND a.lifetime=%s AND a.actor=%s AND NOT a.archived
            AND a.operation::text=a.evidence->>'operation' FOR SHARE OF a""",
            (wallet,target,current,actor)).fetchone()
        orders.require(original,"Original delegated account unavailable")
        entry = orders.access.Access.model_validate(original[0])
        def permitted():
            return (grant.host_intervention and grant.wallet==entry.wallet==wallet and grant.reference==target
                    and grant.signer==entry.signer and grant.session==entry.session)
        orders.require(permitted(),"No delegated host control")
        if pause:
            orders.require(installation==current and operation and revision,"Paused target unverified")
            result = orders.intervene(db,wallet,state,operation,revision,"pause",None,"host",permitted)
            number,paused,stopped = max(number,result["revision"]),True,stopped or result["stopped"]
        receipt = None
        if operation:
            evidence = db.execute("""SELECT evidence FROM execution_events
                WHERE wallet=%s AND reference=%s AND evidence->>'kind'='control'""",
                (wallet,operation)).fetchone()
            if evidence:
                event = evidence[0]
                receipt = dict(action=event["request"]["action"],revision=event["revision"],
                               withheld=len(event["withheld"]),source="host" if event.get("operator")=="host"
                               else "account" if event.get("operator") else "unknown")
        progress = orders.progress(db,wallet,*orders.usage(db,wallet))
        return dict(environment=grant.environment,lifetime=current,target=target,control=number,generation=generation,
                    paused=paused,stopped=stopped,operation=operation,receipt=receipt,**progress.model_dump())


def prepare(options):
    """Keep signing material inside the worker. A local offer cannot itself cause any submission."""
    import getpass
    import warnings
    from polysia import execution_host as host
    scope = host.Scope.model_validate(options)
    scope.check()
    with connect() as db:
        orders.require(order_capability(db)==live_profile(),"Check the installed execution profile")
    writer = host.writer_session(host.WRITER)
    orders.require(sys.stdin.isatty() and writer, "A protected worker terminal is required")
    print("LIVE · Orders can spend real funds." if live_profile() else "ISOLATED · No external orders.")
    print("Private signing key controls funds. Existing owner only. No provider permission will be created.")
    print("The worker forgets the key on expiry or shutdown. An independent owner review is still required.")
    print(scope.model_dump_json())
    if input("Type the wallet suffix to prepare this scope: ").strip()!=scope.wallet[-8:]:
        sys.exit("Cancelled. No signing material requested.")
    with socket.socket(socket.AF_UNIX) as channel:
        channel.settimeout(45)
        channel.connect(host.control_address(writer))
        with warnings.catch_warnings():
            warnings.simplefilter("error",getpass.GetPassWarning)
            key = getpass.getpass("Polymarket account private key: ")
        try:
            channel.sendall(scope.model_dump_json().encode()+b"\n"+key.encode("ascii")+b"\n")
        finally:
            del key
        if channel.recv(16)!=b"prepared":
            sys.exit("No verified offer. Inspect the worker and current account before trying again.")
    print("Scope prepared. Review the matching account and limits in Builder. No order has been approved.")


def main():
    if sys.argv[1:]==["profile"]:
        with connect() as db:
            orders.require(not db.execute("""SELECT 1 FROM execution_accounts WHERE NOT stopped
                UNION ALL SELECT 1 FROM execution_intents WHERE status NOT IN ('closed','withheld')
                OR reserve<>0 LIMIT 1""").fetchone(),"Stop and reconcile the earlier account first")
            print(database_instance(db))
        return
    if sys.argv[1:2]==["prepare"]:
        parser = argparse.ArgumentParser(description="Prepare one short-lived owner signing scope in the worker.")
        for field in ("wallet","slug","asset","maximum","fees","per_order"):
            parser.add_argument("--"+field.replace("_","-"),required=True)
        for field in ("outcome","entries","minutes"):
            parser.add_argument("--"+field,type=int,required=True)
        for field in ("manual","automatic","reductions"):
            parser.add_argument("--"+field,action="store_true")
        parser.add_argument("--also",nargs=3,action="append",default=[],metavar=("SLUG","OUTCOME","ASSET"),
                            help="Include another exact outcome under the same wallet ceilings. Up to seven.")
        values = vars(parser.parse_args(sys.argv[2:]))
        values["additional"] = [dict(slug=slug,outcome=int(outcome),asset=asset)
                                for slug,outcome,asset in values.pop("also")]
        return prepare(values)
    parser = argparse.ArgumentParser(description="Inspect or pause delegated entries. No trading rights.")
    parser.add_argument("action", choices=["inspect","pause"])
    parser.add_argument("--target", type=UUID, required=True, help="Mandate reference from Accounts.")
    parser.add_argument("--operation", type=UUID, help="Original control UUID to inspect or fresh pause UUID.")
    parser.add_argument("--lifetime", type=UUID, help="Installation from inspect.")
    parser.add_argument("--revision", type=int, help="Control revision from inspect.")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    pause = args.action=="pause"
    if not pause and (args.lifetime or args.revision is not None):
        parser.error("Use --lifetime and --revision only with pause.")
    result = supervise(str(args.target),str(args.operation) if args.operation else None,
                       revision=args.revision,installation=str(args.lifetime),pause=pause)
    if args.json:
        print(json.dumps(result,sort_keys=True))
    else:
        print("Order mandate | " + ("Stopped" if result["stopped"] else "Paused" if result["paused"]
                                        else "No pause recorded"))
        print(json.dumps(result,indent=2))
        if args.operation and not result["receipt"]:
            print("No matching control receipt. Outcome unconfirmed. Verify the target before intervening.")
        print("Reconcile outstanding orders in Accounts. Pausing never closes positions.")


if __name__=="__main__":
    try:
        main()
    except (ValueError,WorkspaceError,OSError,psycopg.Error):
        sys.exit("Control outcome unknown. Inspect the same operation on the verified host or contact its operator.")
