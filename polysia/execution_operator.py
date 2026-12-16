"""Host-only intervention on an expressly delegated isolated exercise. No submission path."""
import argparse
import json
import sys
from uuid import UUID

import psycopg

from polysia import execution as orders
from polysia.account_access import lifetime
from polysia.errors import WorkspaceError
from polysia.foundation import connect, validate_mode


def supervise(target, operation, *, revision=None, installation=None, pause=False):
    validate_mode()
    with connect() as db:
        orders.intervention_lock(db)
        current = lifetime(db)
        rows = db.execute("""SELECT wallet,revision,policy,paused,generation,stopped
                            FROM execution_accounts WHERE lifetime=%s AND policy->>'reference'=%s
                            FOR UPDATE""",(current,target)).fetchall()
        orders.require(len(rows)==1,"Unknown or ambiguous authority")
        wallet,*state = rows[0]
        number,config,paused,generation,stopped = state
        grant = orders.Mandate.model_validate(config)
        def permitted():
            return grant.host_intervention and grant.wallet==wallet and grant.reference==target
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
        return dict(environment="isolated",lifetime=current,target=target,control=number,generation=generation,
                    paused=paused,stopped=stopped,operation=operation,receipt=receipt,**progress.model_dump())


def main():
    parser = argparse.ArgumentParser(description="Inspect or pause delegated isolated entries. No trading rights.")
    parser.add_argument("action", choices=["inspect","pause"])
    parser.add_argument("--target", type=UUID, required=True, help="Exercise reference from Wallets.")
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
        print("Isolated exercise | " + ("Stopped" if result["stopped"] else "Paused" if result["paused"]
                                        else "No pause recorded"))
        print(json.dumps(result,indent=2))
        if args.operation and not result["receipt"]:
            print("No matching control receipt. Outcome unconfirmed. Verify the target before intervening.")
        print("Reconcile outstanding orders in Wallets. Pausing never closes positions.")


if __name__=="__main__":
    try:
        main()
    except (ValueError,WorkspaceError,OSError,psycopg.Error):
        sys.exit("Control outcome unknown. Inspect the same operation on the verified host or contact its operator.")
