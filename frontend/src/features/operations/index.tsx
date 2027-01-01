import { useState } from "react"
import { Host, Software, Timing } from "./ui/monitoring"
import { Button, Field, Feedback, Panel, Pair, Title, Modal } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import { Export } from "@/financial/reports"
import { download } from "@/platform/format/download"
import { useOperations, type OperationsState } from "./state/use-operations"
import { fields } from "./state/use-limits"

function Limits({ l }: { l: OperationsState["limits"] }) {
  return (
    <Panel
      title="Read limits"
      tools={<Button onClick={() => void l.status.refetch()}>Refresh limits</Button>}
    >
      <Feedback
        error={l.status.error || l.submit.error || l.check.error}
        busy={l.submit.isPending || l.check.isPending}
      >
        {l.notice}
      </Feedback>
      <p>
        Only the operator on the verified host can grant this tab five minutes to change
        installation-wide public read limits. This grants no spending permission.
      </p>
      {l.fingerprint ? (
        <>
          <Pair label="Public tab fingerprint">
            <code>{l.fingerprint}</code>
          </Pair>
          <p>On the matching host, run the following command and refresh limits.</p>
          <code>python3 tools/ops.py reads authorize --fingerprint {l.fingerprint}</code>
        </>
      ) : (
        <p role="alert">Tab fingerprint unavailable. Check the trusted connection.</p>
      )}
      <Pair label="Tab access">
        {!l.state
          ? "Unverified"
          : l.state.permitted
            ? "Authorized"
            : "Authorization required or expired"}
      </Pair>
      <Timing state={l.state} />
      {l.state && (
        <>
          <Pair label="Revision">{l.state.revision}</Pair>
          <Pair label="Public read status">
            {l.state.held ? "Held" : "Available"} · {l.state.reason}
          </Pair>
          <Pair label="Worker revision">{l.state.applied ?? "Unverified"}</Pair>
          <p>
            Leave a field empty to use its default. Maximum {l.state.maximum.concurrency} concurrent
            reads and {l.state.maximum.budget} units per {l.state.window_ms / 1000} seconds.
          </p>
          <Pair label="Current limits">
            {l.state.effective.concurrency} concurrent · {l.state.effective.budget} units
          </Pair>
          <Evidence title="Actual use and outstanding reads" value={l.state} />
        </>
      )}
      {l.draft && (
        <div className="wflex">
          {fields.map((k) => (
            <Field
              key={k}
              label={k === "budget" ? "Budget" : "Concurrency"}
              unit={k === "budget" ? "units" : "reads"}
              placeholder="Default"
              value={l.draft!.values[k]}
              disabled={!l.allowed || !!l.unknown || l.submit.isPending || l.check.isPending}
              aria-invalid={l.invalid(k)}
              onChange={(e) => l.update(k, e.target.value)}
            />
          ))}
        </div>
      )}
      {l.stale && !l.unknown && (
        <p role="alert">Limits changed. Discard this edit and review the current revision.</p>
      )}
      {l.unknown ? (
        <div className="wstack">
          <Pair label="Unresolved request">
            <code>{l.unknown.request.reference}</code>
          </Pair>
          <Pair label="Original revision">{l.unknown.request.revision}</Pair>
          <Pair label="Reviewed change">
            Concurrency {l.unknown.after.concurrency ?? "Default"} · Budget{" "}
            {l.unknown.after.budget ?? "Default"}
          </Pair>
          {!l.canCheck && (
            <p role="alert">
              Verify the original installation, restore tab authorization and refresh limits before
              checking this change.
            </p>
          )}
          <div className="wflex">
            <Button
              disabled={!l.canCheck || l.check.isPending || l.submit.isPending}
              onClick={() => void l.check.run(false)}
            >
              Check original change
            </Button>
            {l.repeat && l.allowed && (
              <Button
                disabled={!l.canCheck || l.check.isPending || l.submit.isPending}
                onClick={() => void l.check.run(true)}
              >
                Retry identical limit change
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="wflex">
          <Button onClick={l.discard} disabled={!l.edit || l.submit.isPending}>
            Discard
          </Button>
          <Button
            disabled={
              !l.edit ||
              fields.some(l.invalid) ||
              l.stale ||
              l.submit.isPending ||
              !l.allowed ||
              l.status.isFetching
            }
            onClick={() => void l.submit.run(!!l.review)}
          >
            {l.review ? "Apply reviewed limits" : "Preview limits"}
          </Button>
        </div>
      )}
      {l.review && (
        <>
          <Pair label="Reviewed change">
            Concurrency {l.review.after.concurrency ?? "Default"} · Budget{" "}
            {l.review.after.budget ?? "Default"} · Revision {l.review.resulting_revision}
          </Pair>
          <Pair label="Request">{l.review.request.reference}</Pair>
          <Evidence title="Proposed limits and effective change" value={l.review} />
        </>
      )}
    </Panel>
  )
}
type Change = Parameters<OperationsState["protect"]["run"]>[0]
function transition(from: Change["from"], to: Change["state"]) {
  if (to === "halted")
    return {
      label: "Halt sends",
      confirm: "Confirm halted",
      effect:
        from === "entries_paused"
          ? "Block sales as well as buys. Existing orders and positions remain outstanding."
          : "Block buys and sales. Existing orders and positions remain outstanding.",
    }
  if (to === "entries_paused")
    return from === "halted"
      ? {
          label: "Resume sales only",
          confirm: "Confirm sales only",
          effect:
            "Previously authorized sales can resume across all eligible wallets. Buys stay blocked.",
        }
      : {
          label: "Pause entries",
          confirm: "Confirm pause entries",
          effect:
            "Block new buys. Previously authorized sales can continue across all eligible wallets.",
        }
  return from === "halted"
    ? {
        label: "Resume buys and sales",
        confirm: "Confirm buys and sales",
        effect: "Previously authorized buys and sales can resume across all eligible wallets.",
      }
    : {
        label: "Resume buys",
        confirm: "Confirm resume buys",
        effect:
          "Previously authorized buys can resume across all eligible wallets. Sales remain enabled.",
      }
}
export function Operations({
  active,
  reduced,
  masked,
  installed,
}: {
  active: boolean
  reduced: boolean
  masked: boolean
  installed: boolean
}) {
  const o = useOperations(active, reduced, installed)
  const [change, stage] = useState<Change>()
  const [action, select] = useState<"release" | "archive">()
  const control = o.currentControl
  const review = change && transition(change.from, change.state)
  const confirmed =
    control &&
    o.attempted &&
    control.revision === o.attempted.revision + 1 &&
    o.attempted.command === control.command &&
    o.attempted.state === control.state
  const notice = o.notice.data
  const offer =
    notice &&
    "id" in notice &&
    notice.phase === "staged" &&
    !notice.holds.length &&
    !o.notice.error &&
    !o.moved
      ? notice
      : undefined
  const [reviewed, identify] = useState<typeof offer>()
  const close = () => {
    stage(undefined)
    select(undefined)
  }
  if (!active) {
    if (change || action) close()
    if (reviewed) identify(undefined)
    return null
  }
  return (
    <>
      <Title tools={<Export data={o.summary} name="operations" />}>Command Center</Title>
      <div className="dataGrid">
        <div>
          <Panel
            title="Installation"
            tools={<Button onClick={() => void o.health.refetch()}>Refresh status</Button>}
          >
            <Feedback error={o.health.error} busy={o.health.isFetching} />
            <Pair label="Workspace">{o.summary.workspace ?? "Unverified"}</Pair>
            <Pair label="Application">{o.ready ? "Ready" : "Not verified"}</Pair>
            <Pair label="Revision">{o.summary.revision ?? "Unavailable"}</Pair>
            <Pair label="Send control">{control?.state ?? "Unknown"}</Pair>
            <p className="notice">
              Installation-wide control affects all eligible wallets. A halt leaves existing orders
              and positions outstanding.
            </p>
            {control && (
              <div className="wflex">
                {(["halted", "entries_paused", "open"] as const).map((v) => (
                  <Button
                    key={v}
                    disabled={
                      o.protect.isPending || !o.canChange(control.state, v, control.revision)
                    }
                    onClick={() =>
                      stage({
                        from: control.state,
                        command: crypto.randomUUID(),
                        revision: control.revision,
                        state: v,
                      })
                    }
                  >
                    {control.state === v
                      ? {
                          halted: "Halt sends",
                          entries_paused: "Entries paused",
                          open: "Sends open",
                        }[v]
                      : transition(control.state, v).label}
                  </Button>
                ))}
              </div>
            )}
            <Feedback error={o.control.error || o.protect.error} busy={o.protect.isPending} />
            {o.attempted && !o.protect.isPending && !o.protect.error && (
              <Feedback>
                {confirmed
                  ? o.attempted.lostReply
                    ? "Original change verified by readback after an unconfirmed reply."
                    : "Verified installation change."
                  : "Change unconfirmed. Verify the current restriction before retrying. " +
                    (o.attempted.lostReply ?? "")}
              </Feedback>
            )}
            <Button disabled={!installed} onClick={() => void o.control.refetch()}>
              Check restriction
            </Button>
            <Software release={o.software} />
            <Evidence title="Runtime, health and diagnostics" value={o.software && o.health.data} />
          </Panel>
          <Panel title="Monitoring">
            <Pair label="Reader slots in use">{o.holderList?.occupied ?? "Unavailable"}</Pair>
            <Evidence title="Reader activity" value={o.holderList?.holders} />
            <Button disabled={masked || o.host.isFetching} onClick={() => void o.host.refetch()}>
              Inspect host
            </Button>
            {!masked && (
              <>
                <Feedback error={o.host.error} busy={o.host.isFetching}>
                  {o.host.expired && "Host observation expired. Reconnect privately to refresh it."}
                  {o.host.unavailable &&
                    "Host observation unavailable. Reconnect privately to refresh it."}
                </Feedback>
                <Host host={o.host} />
              </>
            )}
            <Button onClick={o.recheck}>Recheck access region</Button>
            <Feedback error={o.geo.error} busy={o.geo.isFetching} />
            {o.geo.data && (
              <Evidence
                title={o.fresh ? "Current access check" : "Earlier access check"}
                value={o.geo.data}
              />
            )}
            <Button onClick={() => void o.history.refetch()}>Check recent events</Button>
            <Evidence title="Recent events" value={o.recentHistory} />
          </Panel>
        </div>
        <div>
          <Limits l={o.limits} />
          <Panel title="Maintenance">
            <p>
              Changes apply to this installation. Check active work and recovery requirements first.
            </p>
            <Feedback error={o.notice.error || o.submit.error || o.checkStable.error}>
              {o.result || o.discovery}
            </Feedback>
            {notice && "holds" in notice && notice.holds.length > 0 && (
              <p role="alert">
                Maintenance on hold. Review {notice.holds.join(" and ")} activity before requesting
                an update.
              </p>
            )}
            {notice && <Evidence title="Release status" value={notice} />}
            <div className="wflex">
              <Button
                disabled={!installed || !o.ready || o.checkStable.isPending}
                onClick={() => void o.checkStable.run(undefined)}
              >
                Check stable release
              </Button>
              {offer && (
                <Button
                  disabled={!o.ready || o.submit.isPending}
                  onClick={() => {
                    identify(offer)
                    select("release")
                  }}
                >
                  Review staged update
                </Button>
              )}
            </div>
            <div className="wrow">
              <Button
                disabled={masked || !installed || !o.ready || o.archive.isPending}
                onClick={() => select("archive")}
              >
                Review recovery download
              </Button>
              {o.archive.isPending && <Button onClick={o.cancel}>Cancel download</Button>}
            </div>
            <Feedback error={o.archive.error}>{o.message}</Feedback>
            {!masked && o.copy && (
              <>
                <Pair label="Verified SHA-256">{o.copy.sha}</Pair>
                {o.copy.warning && <p role="alert">Check remaining capacity on the host.</p>}
                <Button onClick={() => o.copy && download(o.copy.file, o.copy.name)}>
                  Save recovery file
                </Button>
                <Button onClick={o.discard}>Discard file</Button>
              </>
            )}
          </Panel>
        </div>
      </div>
      {active && change && review && (
        <Modal
          title={review.label + " across this installation?"}
          close={close}
          actions={
            <Button
              disabled={
                !o.canChange(change.from, change.state, change.revision) || o.protect.isPending
              }
              onClick={() => {
                close()
                void o.protect.run(change)
              }}
            >
              {review.confirm}
            </Button>
          }
        >
          <Pair label="Installation">{o.summary.workspace}</Pair>
          <Pair label="Reviewed restriction">
            {change.from.replaceAll("_", " ")} · Revision {change.revision}
          </Pair>
          <Pair label="Requested">{change.state.replaceAll("_", " ")}</Pair>
          <p>{review.effect}</p>
          <p>This changes the installation restriction only. It grants no new wallet permission.</p>
          {!control || control.revision !== change.revision || control.state !== change.from ? (
            <p role="alert">Restriction changed or unavailable. Close and review again.</p>
          ) : (
            !o.canChange(change.from, change.state, change.revision) && (
              <p role="alert">Verify installation readiness before resuming orders.</p>
            )
          )}
        </Modal>
      )}
      {active && action && (!masked || action !== "archive") && (
        <Modal
          title={action === "release" ? "Request staged update" : "Recovery download"}
          close={close}
          actions={
            <Button
              disabled={!o.ready || (action === "release" && (!offer || offer !== reviewed))}
              onClick={() => {
                if (action === "archive") void o.archive.run(undefined)
                else if (offer && offer === reviewed) void o.submit.run(offer)
                close()
              }}
            >
              Confirm {action === "release" ? "update request" : "download"}
            </Button>
          }
        >
          <p>
            {o.summary.workspace} · {o.summary.revision}
          </p>
          {action === "release" ? (
            <p>Request {reviewed?.target}. Verify completion and service identity on the host.</p>
          ) : (
            <p>The archive contains private installation data. Store the verified file securely.</p>
          )}
        </Modal>
      )}
    </>
  )
}
