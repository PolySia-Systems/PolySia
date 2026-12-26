"""CLI for a finite joint Shadow account replay with operator-selected starting cash."""

import sys
from polysia.errors import decode
from uuid import UUID

from polysia import joint_forward, joint_shadow
from polysia.joint_tape import PRIORITY
from polysia.shadow_evidence import MAX_TAPE_BYTES, MAX_EVENTS


def arguments(commands):
    group = commands.add_parser("joint", help=__doc__, description=__doc__, epilog=PRIORITY)
    actions = group.add_subparsers(dest="joint_action", required=True)
    for name, summary in (
        ("start", "Freeze two saved Predictions drafts, one shared cash budget and a JSON observation array from stdin."),
        ("forward", "Create a paused public Shadow account for two saved later-sale drafts."),
        ("supervise", "Start public observation. Resume each strategy's entries explicitly."),
        ("unsupervise", "Remove public observation and pause both strategies' entries."),
        ("step", "Commit one decision or reconcile the previously approved simulated IOC."),
        ("run", "Advance the frozen replay to the end or the first unresolved error."),
        ("export", "Export inputs, execution order, attributed positions, fills, fees and shared cash as JSON."),
        ("pause", "Pause one member's entries and suppress its unsent BUY."),
        ("resume", "Resume one paused member from the current replay clock."),
        ("release", "Allow explicit progression of an inspected, restored shared account."),
    ):
        parser = actions.add_parser(name, help=summary, description=summary)
        parser.add_argument("shared_account_id", type=UUID, help="Operator-chosen idempotent shared account UUID.")
        if name not in ("start", "forward", "export"):
            parser.add_argument("--version", required=True, help="Observed version from the shared account export.")
        if name == "export":
            parser.add_argument("--from", dest="first", help="First UTC day, inclusive.")
            parser.add_argument("--through", help="Last UTC day, inclusive.")
        if name in ("start", "forward"):
            confirmation = parser.add_mutually_exclusive_group(required=True)
            confirmation.add_argument("--preview", action="store_true", help="Inspect without creating an account.")
            confirmation.add_argument("--review", help="Use the proof from the same preview.")
            parser.add_argument("--draft", nargs=2, action="append", required=True, metavar=("UUID", "REVISION"),
                                help="Repeat for the two distinct current saved revisions.")
            parser.add_argument("--cash", required=True, help="Single shared starting balance in simulated USD.")
            if name == "start":
                parser.add_argument("--start-ms", type=int, required=True, help="Replay start in Unix epoch milliseconds.")
            else:
                parser.add_argument("--asset-cap-usd", required=True, help="Maximum shared entry cost per outcome.")
        if name in ("pause", "resume"):
            parser.add_argument("member", type=UUID, help="Saved draft UUID for this member.")


def execute(args):
    run = args.shared_account_id
    action = args.joint_action
    if action == "forward":
        drafts = [(key, int(rev)) for key, rev in args.draft]
        result = joint_forward.create(run, drafts, args.cash, args.asset_cap_usd,
                                      review=joint_shadow.PREVIEW if args.preview else args.review)
        if args.preview:
            return result
        return joint_shadow.report(run)
    if action in ("supervise", "unsupervise"):
        return joint_forward.subscribe(run, action == "supervise", expected=args.version)
    if action == "start":
        payload = sys.stdin.buffer.read(MAX_TAPE_BYTES + 1)
        if len(payload) > MAX_TAPE_BYTES:
            raise ValueError(f"Joint tape exceeds {MAX_TAPE_BYTES // 1024} KiB")
        drafts = [(key, int(rev)) for key, rev in args.draft]
        result = joint_shadow.create(run, drafts, args.cash, args.start_ms, decode(payload.decode("utf-8")),
                                     review=joint_shadow.PREVIEW if args.preview else args.review)
        if args.preview:
            return result
        config = joint_shadow.report(run)["config"]
        return dict(shared_account_id=str(run), mode=config["mode"], starting_cash_usd=args.cash, priority=config["priority"])
    if action == "export":
        if args.first is not None or args.through is not None:
            from polysia.joint_period import report
            return report(run, args.first, args.through)
        return joint_shadow.report(run)
    if action == "step":
        return dict(shared_account_id=str(run), decision=joint_shadow.advance(run, expected=args.version))
    if action == "run":
        version = args.version
        for _ in range(MAX_EVENTS * 4 + 1):
            decision, version = joint_shadow.advance(run, expected=version, receipt=True)
            if decision == "finished":
                break
        else:
            raise RuntimeError("Bounded joint replay did not finish")
        return joint_shadow.report(run)
    return joint_shadow.control(run, action, getattr(args, "member", None), expected=args.version)
