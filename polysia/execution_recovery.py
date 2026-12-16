"""Private stopped-source receipts. Only the operator's recovery transaction imports them."""
from decimal import Decimal as D

from psycopg.types.json import Jsonb

from polysia import execution as orders, read_limits
from polysia.account_access import Subject
from polysia.execution import require


def ledger(db):
    accounts = [row for row, in db.execute(
        "SELECT to_jsonb(a) FROM execution_accounts a ORDER BY wallet FOR UPDATE")]
    intents = [row for row, in db.execute("""
        SELECT to_jsonb(i) || jsonb_build_object('reserve',reserve::text)
        FROM execution_intents i ORDER BY id FOR UPDATE""")]
    events = [row for row, in db.execute("SELECT to_jsonb(e) FROM execution_events e ORDER BY seq")]
    return dict(accounts=accounts,intents=intents,events=events)


def capture(db,source):
    evidence = ledger(db)
    require(all(a["lifetime"]==source and a["paused"] and a["stopped"] for a in evidence["accounts"]),
            "Stop every execution account before sealing.")
    require(all(i["status"]!="reserved" for i in evidence["intents"]), "Unsent claims require a decision.")
    return evidence


def restore(db,source,final):
    """Require the sealed ledger to extend this exact backup, preserving the original posting prefix."""
    old = ledger(db)
    require(final and final["events"][:len(old["events"])]==old["events"],
            "Missing or conflicting execution history.")
    prior = {row["wallet"]:row for row in old["accounts"]}
    for account in final["accounts"]:
        wallet = account["wallet"]
        before = prior.pop(wallet,None)
        require(before and account["owner_ref"]==before["owner_ref"] and account["lifetime"]==source
                and before["lifetime"]==source and before["stopped"] and before["paused"]
                and account["stopped"] and account["paused"], "Account ownership or shutdown unverified.")
        policy = before["policy"].copy()
        revision = before["revision"]
        generation = before["generation"]-1  # The clone fence advanced it once.
        for event in final["events"][len(old["events"]):]:
            entry = event["evidence"]
            if event["wallet"]!=wallet or entry["kind"]!="control":
                continue
            request = entry["request"]
            require(request["revision"]==revision and entry["revision"]==revision+1
                    and request["session"]==policy["session"], "Financial control gap.")
            revision += 1
            if request["action"]=="tighten":
                require(0<D(request["maximum"])<=D(policy["maximum"]),"Recovery cannot widen limits.")
                policy["maximum"] = request["maximum"]
            elif request["action"] in ("stop","handover"):
                generation += 1
            else:
                require(request["action"]=="pause","Unverified execution control.")
        require((policy,revision,generation)==(account["policy"],account["revision"],account["generation"])
                and generation>policy["generation"],"Incomplete financial restrictions.")
        db.execute("""UPDATE execution_accounts SET policy=%s,revision=%s,generation=%s
                      WHERE wallet=%s""",(Jsonb(policy),revision,generation+1,wallet))
    require(not prior,"Missing account restrictions.")
    intents = {row["id"]:row for row in old["intents"]}
    for row in final["intents"]:
        key,approved = row["id"],row["approved"]
        previous = intents.pop(key,None)
        require(not previous or dict(previous,status=row["status"],reserve=row["reserve"])==row,
                "The approved intent changed.")
        require(approved["subject"]["lifetime"]==source and approved["wallet"]==row["wallet"]
                and approved["order"]["id"]==key and row["draft"]==approved["draft"]
                and approved["source_action"]==row["source_action"] and row["status"]!="reserved"
                and db.execute("SELECT terms_id FROM draft_receipts WHERE draft_id=%s AND revision=%s",
                    (row["draft"],approved["revision"])).fetchone()==(approved["terms_id"],),
                "Missing original reviewed terms.")
        db.execute("""INSERT INTO execution_intents VALUES (%s,%s,%s,%s,%s,%s,%s)
                      ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status,reserve=EXCLUDED.reserve""",
                   (key,row["wallet"],row["draft"],row["source_action"],row["status"],row["reserve"],Jsonb(approved)))
    require(not intents,"Missing execution obligations.")
    for row in final["events"][len(old["events"]):]:
        db.execute("""INSERT INTO execution_events(seq,wallet,intent,reference,booked_at,evidence)
            OVERRIDING SYSTEM VALUE VALUES (%s,%s,%s,%s,%s,%s)""",
            (row["seq"],row["wallet"],row["intent"],row["reference"],row["booked_at"],Jsonb(row["evidence"])))
    if final["events"]:
        db.execute("SELECT setval(pg_get_serial_sequence('execution_events','seq'),%s)",(final["events"][-1]["seq"],))
    for account in final["accounts"]:
        wallet = account["wallet"]
        rows,fills = orders.usage(db,wallet)
        orders.inventory_by_opening(rows,fills)
        for key,_,status,reserve,a in rows:
            cost = sum(D(v["cost"]) for (i,_),v in fills.items() if i==key)
            if a["order"]["side"]=="SELL":
                require(not reserve and a.get("opening"),"Unattributed reduction.")
                continue
            require(status in ("closed","settling","disputed") and not reserve or reserve+cost==D(a["reserve"]),
                    "Unexplained change in commitments.")


def late(target, digest, evidence, authorize):
    """A distinct reconciliation grant can post evidence but cannot restore a session or send."""
    reply = orders.Readback.model_validate(evidence)
    with read_limits.locked(write=True) as (db,lifetime,_,_,traffic,held,_):
        require(not held and target==lifetime and traffic.get("private_held") and traffic.get("recovered")==digest
                and authorize(target,digest,reply.wallet,reply.identity),"Recovery authority unavailable.")
        account = db.execute("""SELECT lifetime::text,policy FROM execution_accounts
            WHERE wallet=%s AND paused AND stopped FOR UPDATE""",(reply.wallet,)).fetchone()
        require(account and account[0]!=target and account[1]["session"]==reply.session,"Wrong recovery subject.")
        row = db.execute("""SELECT approved FROM execution_intents WHERE wallet=%s AND id=%s
                          AND status NOT IN ('reserved','withheld') FOR UPDATE""",(reply.wallet,reply.identity)).fetchone()
        require(row,"No dispatched intent.")
        subject = Subject.model_validate(row[0]["subject"])
        result = orders.post_readback(db,subject,reply.identity,row[0],reply)
        entries,fills = orders.usage(db,reply.wallet)
        used = sum((orders.commitment(i,r,fills) for i,_,_,r,_ in entries),D(0))
        require(authorize(target,digest,reply.wallet,reply.identity),"Reconciliation authority expired.")
    if isinstance(result,orders.Withheld):
        raise result
    return dict(result,committed=orders.stamp(used),
                    remaining=orders.stamp(max(D(0),D(account[1]["maximum"])-used)))
