"""Prepare one worker scope or exercise a delegated pause. No submission path."""
import argparse
import json
import sys
import socket
from uuid import UUID

import psycopg

from polysia import execution as orders
from polysia.errors import WorkspaceError
from polysia.foundation import connect, database_instance, order_capability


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


def preflight(selections):
    """Check the whole public selection before reading any signing material."""
    from polysia import public_books, public_http, public_sdk

    async def resolve():
        instruments, sources = [], {}
        async with public_sdk.public_client() as client:
            for item in selections:
                label = f"{item.slug} outcome {item.outcome+1}"
                try:
                    market = await public_books.immediate_market(
                        client, item.slug, item.outcome, getattr(item, "asset", None), sources,
                        bool(getattr(item,"when_open",False)))
                except public_sdk.PolymarketError, TimeoutError, WorkspaceError, AttributeError:
                    sys.exit(f"{label} · Market data unavailable. Retry the whole selection later.")
                except ValueError as error:
                    sys.exit(f"{label} · {error}. Refresh the selection or choose another market.")
                instruments.append(dict(slug=item.slug, outcome=item.outcome, asset=market["asset"]))
        try:
            restriction = await public_http.restriction(None)
        except public_sdk.PolymarketError, TimeoutError, WorkspaceError:
            sys.exit("Route evidence unavailable. Retry the whole selection later.")
        if restriction["blocked"]:
            sys.exit("Restricted execution route. Use read-only access.")
        return instruments

    return public_sdk.protected_read(resolve())


def connect_owner():
    """Forward one verified request and a single protected input over the supervisor channel."""
    from polysia import execution_host as host, execution_session as session
    message = sys.stdin.buffer.readline(8193)
    orders.require(message.endswith(b"\n") and len(message)<=8100,"Invalid connection")
    request = host.SigningRequest.model_validate_json(message)
    request.scope.check()
    with connect() as db:
        orders.require(request.lifetime==database_instance(db) and order_capability(db),
                       "Check the installation")
    scope = request.scope
    preflight([] if isinstance(scope,host.FutureScope) else [scope,*scope.additional])
    session.stage_signing(request)
    with socket.socket(socket.AF_UNIX) as channel:
        channel.settimeout(45)
        channel.connect(host.control_address(request.writer))
        channel.sendall(b"connect "+message)
        with channel.makefile("rb") as stream:
            orders.require(stream.readline(16)==b"ready\n","Request refused")
            print("ready",flush=True)
            data = sys.stdin.buffer.readline(69)
            orders.require(data.endswith(b"\n") and len(data)<=68,"Invalid input")
            channel.sendall(data)
            del data
            orders.require(stream.readline(16)==b"review\n","Check the owner Deposit Wallet and permission")
            print("review",flush=True)


def main():
    if sys.argv[1:]==["connect"]:
        return connect_owner()
    if sys.argv[1:]==["profile"]:
        with connect() as db:
            orders.require(not db.execute("""SELECT 1 FROM execution_accounts WHERE NOT stopped
                UNION ALL SELECT 1 FROM execution_intents WHERE status NOT IN ('closed','withheld')
                OR reserve<>0 LIMIT 1""").fetchone(),"Stop and reconcile the earlier account first")
            print(database_instance(db))
        return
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
    except (ValueError,WorkspaceError,OSError,psycopg.Error,EOFError):
        sys.exit("Control outcome unknown. Inspect the same operation on the verified host or contact its operator.")
