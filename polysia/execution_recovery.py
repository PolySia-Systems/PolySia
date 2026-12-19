"""Private stopped-source receipts. Only the operator's recovery transaction imports them."""
from collections import defaultdict
from decimal import Decimal as D

from psycopg.types.json import Jsonb

from polysia import execution as orders, read_limits
from polysia.account_access import Subject
from polysia.execution import require
from polysia.preview import terms_id


def ledger(db):
    accounts = [row for row, in db.execute(
        "SELECT to_jsonb(a) FROM execution_accounts a ORDER BY wallet FOR UPDATE")]
    intents = [row for row, in db.execute("""
        SELECT to_jsonb(i) || jsonb_build_object('reserve',reserve::text)
        FROM execution_intents i ORDER BY id FOR UPDATE""")]
    events = [row for row, in db.execute("SELECT to_jsonb(e) FROM execution_events e ORDER BY seq")]
    return dict(accounts=accounts, intents=intents, events=events)


def commitment(row, events, venues):
    """Derive the balance from the dispatch and absolute venue evidence, never the saved status."""
    approval = row["approved"]
    order = approval["order"]
    key = row["id"]
    dispatched = native = latest = conflict = None
    fills = {}
    for entry in events:
        kind = entry["kind"]
        if kind == "withheld":
            require(len(events) == 1 and entry["reason"], "Only unsent orders can be withheld.")
            return "withheld", D(0), {}
        if kind == "dispatch":
            route = entry["route_check"]
            require(not dispatched and entry["generation"] == approval["generation"]
                    and D(entry["quantity"]) == D(order["size"]) and D(entry["price"]) == D(order["limit"])
                    and not route["blocked"] and route["route"] == approval["venue"]["route"],
                    "Dispatch differs from the original order.")
            dispatched = entry
            continue
        require(dispatched, "Missing dispatch.")
        if kind == "native":
            result = entry["result"]
            require(native is None and result["events"].count("OrderSubmitted") == 1
                    and entry["cancelled"] == ("OrderCanceled" in result["events"])
                    and result["events"].count("OrderFilled") == len(result["fills"]),
                    "Missing or conflicting native receipt.")
            native = {f["trade_id"]: (D(f["size"]), D(f["price"]), D(f["fee"])) for f in result["fills"]}
            require(len(native) == len(result["fills"]) and sum(f[0] for f in native.values()) <= D(order["size"])
                    and sum(f[2] for f in native.values()) <= D(approval["max_fee"]),
                    "Inconsistent native fills.")
            for quantity, price, fee in native.values():
                orders.trade_cost(order, quantity, price, fee)
        elif kind in ("fill", "settled", "void"):
            trade = entry["trade"]
            if kind == "fill":
                fill = orders.MatchedTrade.model_validate(entry)
                values = D(fill.quantity), D(fill.price), D(fill.fee)
                require(trade not in fills and fill.side == order["side"]
                        and orders.trade_cost(order, *values) == D(fill.cost), "Invalid posting.")
            else:
                require(fills.get(trade) == dict(entry, kind="fill"), "Missing or repeated trade.")
            fills[trade] = entry
        elif kind == "order":
            venue = entry["venue_order"]
            require(venues.setdefault(venue, key) == key and type(entry["terminal"]) is bool
                    and (not latest or latest["venue_order"] == venue and (not latest["terminal"]
                        or entry["terminal"] and D(latest["cumulative"]) == D(entry["cumulative"])))
                    and D(entry["cumulative"]) == sum(D(f["quantity"]) for f in fills.values()),
                    "Inconsistent absolute order coverage.")
            latest = entry
        elif kind == "conflict":
            conflict = entry["reference"]
        elif kind == "resolution":
            require(conflict and conflict == entry["conflict"], "Unknown dispute resolution.")
            conflict = None
        else:
            require(kind in ("leader_sale", "reconcile"), "Unexpected execution evidence.")
    require(native is not None and (latest or not fills), "Missing native or order receipt.")
    terminal = latest and latest["terminal"]
    require((not terminal or native.keys() == fills.keys())
            and all(f["venue_order"] == latest["venue_order"]
                    and native.get(trade) == (D(f["quantity"]), D(f["price"]), D(f["fee"]))
                    for trade, f in fills.items())
            and (not latest or D(latest["cumulative"]) == sum(D(f["quantity"]) for f in fills.values())),
            "Posted trades differ from native or order evidence.")
    cost = sum((D(f["cost"]) for f in fills.values()), D(0))
    require(order["side"] == "SELL" or cost <= D(approval["reserve"]), "Excess cost.")
    status, balance = orders.readback_balance(approval, cost, terminal, fills,
                                             any(f["kind"] == "fill" for f in fills.values()))
    return "disputed" if conflict else status, balance, fills


def verify_account(account, events, intents, receipts, grants, depth):
    wallet, policy = account["wallet"], account["policy"]
    grant = orders.Mandate.model_validate(policy)
    require(account["stopped"] and account["paused"] and grant.wallet == wallet and events,
            "Stop every execution account before sealing.")
    first = events[0]
    provision = first["evidence"]
    actor, access = grants.get(provision.get("grant_revision"), (None, None))
    require(first["intent"] is None and provision["kind"] == "provision" and first["reference"] == grant.reference
            and actor == account["owner_ref"] and access and access["wallet"] == wallet
            and access["signer"] == grant.signer and access["session"] == grant.session
            and access["status"] in ("expired", "revoked"), "Original account grant unavailable.")
    revision, generation, maximum = 1, grant.generation, provision["maximum"]
    stopped = paused = False
    pending = set()
    history = {}
    for row in events[1:]:
        key, entry = row["intent"], row["evidence"]
        kind = entry["kind"]
        if kind == "control":
            request = entry["request"]
            require(key is None and request["revision"] == revision and entry["revision"] == revision + 1
                    and request["session"] == grant.session and entry["withheld"] == sorted(pending),
                    "Financial control gap.")
            for withheld in pending:
                history[withheld].append(dict(kind="withheld", reason=request["action"]))
            pending.clear()
            revision += 1
            if request["action"] == "tighten":
                require(0 < D(request["maximum"]) <= D(maximum), "Recovery cannot widen limits.")
                maximum = request["maximum"]
            else:
                require(request["action"] in ("stop", "handover", "pause"), "Unverified execution control.")
                paused = True
                if request["action"] != "pause":
                    stopped = True
                    generation += 1
            require((entry["paused"], entry["stopped"]) == (paused, stopped), "Unverified shutdown.")
        elif kind == "approved":
            require(key in intents and key not in history and not stopped, "Missing or repeated original approval.")
            intent = intents[key]
            a, draft = intent["approved"], intent["draft"]
            subject = Subject.model_validate(a["subject"])
            require((subject.lifetime, subject.wallet, subject.session) == (account["lifetime"], wallet, grant.session)
                    and subject.revision <= access["revision"] and a["grant_revision"] == access["operation"]
                    and a["mandate"] == grant.reference and a["control"] == entry["control"] == revision
                    and a["generation"] == generation and a["wallet"] == wallet and a["order"]["id"] == key
                    and a["source_action"] == intent["source_action"] == a["venue"]["signal"]["id"]
                    and draft == a["draft"] == a["terms"]["id"] and a["revision"] == a["terms"]["revision"]
                    and a["terms_id"] == grant.strategies.get(draft) == terms_id(a["terms"])
                    and receipts.get((draft, a["revision"])) == a["terms_id"]
                    and entry.get("review") == orders.approval_stamp(subject.lifetime, a),
                    "Missing or changed original approval or reviewed terms.")
            history[key] = []
            pending.add(key)
        else:
            require(key in history, "Execution event without approval.")
            if kind in ("dispatch", "withheld"):
                require(key in pending and not stopped, "Claim no longer available.")
                pending.remove(key)
            history[key].append(entry)
    require(not pending and history.keys() == intents.keys(), "Unresolved or missing claims.")
    require(stopped and (maximum, revision, generation + depth) ==
            (grant.maximum, account["revision"], account["generation"]), "Incomplete financial restrictions.")
    venues, postings, entries = {}, {}, []
    for key, row in intents.items():
        status, reserve, fills = commitment(row, history[key], venues)
        require((row["status"], D(row["reserve"])) == (status, reserve), "Unexplained change in commitments.")
        postings.update({(key, trade): fill for trade, fill in fills.items()})
        entries.append((key, row["draft"], status, reserve, row["approved"]))
    orders.inventory_by_opening(entries, postings)


def verify(db, evidence, origin, depth, grants):
    accounts = {a["wallet"]: a for a in evidence["accounts"]}
    events, intents = defaultdict(list), defaultdict(dict)
    previous = 0
    for row in evidence["events"]:
        require(row["wallet"] in accounts and row["seq"] > previous, "Unattributed or unordered event.")
        events[row["wallet"]].append(row)
        previous = row["seq"]
    drafts = set()
    for row in evidence["intents"]:
        require(row["wallet"] in accounts and row["id"] not in intents[row["wallet"]], "Unattributed intent.")
        intents[row["wallet"]][row["id"]] = row
        drafts.add(row["draft"])
    receipts = {(draft, revision): digest for draft, revision, digest in db.execute(
        "SELECT draft_id::text,revision,terms_id FROM draft_receipts WHERE draft_id=ANY(%s::uuid[])",
        (sorted(drafts),))} if drafts else {}
    for wallet, account in accounts.items():
        require(account["lifetime"] == origin, "Unrelated execution lifetime.")
        verify_account(account, events[wallet], intents[wallet], receipts, grants, depth)


def capture(db, origin, depth, grants):
    evidence = ledger(db)
    verify(db, evidence, origin, depth, grants)
    return evidence


def restore(db, origin, depth, grants, final):
    """Require the sealed ledger to extend this exact backup, preserving the original posting prefix."""
    old = ledger(db)
    offset = len(old["events"])
    require(final and final["events"][:offset] == old["events"], "Missing or conflicting execution history.")
    verify(db, final, origin, depth, grants)
    prior = {row["wallet"]: row for row in old["accounts"]}
    for account in final["accounts"]:
        wallet = account["wallet"]
        before = prior.pop(wallet, None)
        require(before and account["owner_ref"] == before["owner_ref"] and before["lifetime"] == origin
                and before["stopped"] and before["paused"] and before["revision"] <= account["revision"]
                and before["generation"] <= account["generation"] + 1
                and dict(before["policy"], maximum=account["policy"]["maximum"]) == account["policy"]
                and D(before["policy"]["maximum"]) >= D(account["policy"]["maximum"]),
                "Account ownership or shutdown unverified.")
        if account["revision"] != before["revision"]:
            db.execute("""UPDATE execution_accounts SET policy=%s,revision=%s,generation=%s
                          WHERE wallet=%s""", (Jsonb(account["policy"]), account["revision"],
                                                account["generation"] + 1, wallet))
    require(not prior, "Missing account restrictions.")
    intents = {row["id"]: row for row in old["intents"]}
    for row in final["intents"]:
        key, approved = row["id"], row["approved"]
        previous = intents.pop(key, None)
        require(not previous or dict(previous, status=row["status"], reserve=row["reserve"]) == row,
                "The approved intent changed.")
        if previous != row:
            db.execute("""INSERT INTO execution_intents VALUES (%s,%s,%s,%s,%s,%s,%s)
                          ON CONFLICT(id) DO UPDATE SET status=EXCLUDED.status,reserve=EXCLUDED.reserve""",
                       (key, row["wallet"], row["draft"], row["source_action"], row["status"],
                        row["reserve"], Jsonb(approved)))
    require(not intents, "Missing execution obligations.")
    for row in final["events"][offset:]:
        db.execute("""INSERT INTO execution_events(seq,wallet,intent,reference,booked_at,evidence)
            OVERRIDING SYSTEM VALUE VALUES (%s,%s,%s,%s,%s,%s)""",
            (row["seq"], row["wallet"], row["intent"], row["reference"], row["booked_at"], Jsonb(row["evidence"])))
    if len(final["events"]) > offset:
        # RESTART is transactional, including when the final ownership check fails.
        following = int(final["events"][-1]["seq"]) + 1
        db.execute(f"ALTER TABLE execution_events ALTER COLUMN seq RESTART WITH {following}")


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
