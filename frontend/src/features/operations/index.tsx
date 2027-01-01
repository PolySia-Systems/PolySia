import { useState } from "react"
import { utc } from "@/platform/format/time"
import { Address, Button, Field, Feedback, Panel, Pair, Title, Modal } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import { Export } from "@/financial/reports"
import { download } from "@/platform/format/download"
import { useOperations, type OperationsState } from "./state/use-operations"
import { fields } from "./state/use-limits"

function Host({ host }: { host: OperationsState["host"] }) {
  const data = host.data
  if (!data || !data.observed) return null
  const { ipv4, ipv6, observed, ...capacity } = data
  return (
    <>
      <p>Observed {utc(observed * 1000)}. Addresses do not establish installation identity.</p>
      {(
        [
          ["IPv4", ipv4],
          ["IPv6", ipv6],
        ] as const
      ).map(([label, address]) => (
        <div className="wrow" key={label}>
          <b>{label}</b>
          {address ? (
            <Address key={address} label={label} value={address} deadline={data.validUntil} />
          ) : (
            "Unavailable"
          )}
        </div>
      ))}
      <Evidence title="Host capacity and worker" value={capacity} />
    </>
  )
}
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
  const confirmed =
    control && o.attempted?.command === control.command && o.attempted?.state === control.state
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
                {(["halted", "entries_paused", "open"] as const).map((v, i) => (
                  <Button
                    key={v}
                    disabled={
                      o.protect.isPending || control.state === v || (v === "open" && !o.ready)
                    }
                    onClick={() =>
                      stage({ command: crypto.randomUUID(), revision: control.revision, state: v })
                    }
                  >
                    {["Halt sends", "Pause entries", "Review resume"][i]}
                  </Button>
                ))}
              </div>
            )}
            <Feedback error={o.control.error || o.protect.error} busy={o.protect.isPending}>
              {o.attempted &&
                (confirmed
                  ? "Verified installation change."
                  : "Change unconfirmed. Verify the current restriction before retrying.")}
            </Feedback>
            <Button disabled={!installed} onClick={() => void o.control.refetch()}>
              Check restriction
            </Button>
            <Evidence title="Runtime, health and diagnostics" value={o.health.data} />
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
      {active && change && (
        <Modal
          title="Installation-wide control"
          close={close}
          actions={
            <Button
              disabled={!control || control.revision !== change.revision || o.protect.isPending}
              onClick={() => {
                close()
                void o.protect.run(change)
              }}
            >
              Confirm {change.state.replaceAll("_", " ")}
            </Button>
          }
        >
          <Pair label="Installation">{o.summary.workspace}</Pair>
          <Pair label="Current">{control?.state ?? "Unknown"}</Pair>
          <Pair label="Requested">{change.state}</Pair>
          <p>
            {change.state === "halted"
              ? "Block further sends. This cannot cancel or unwind previous effects."
              : "This can allow new orders across all eligible wallets, including existing mandates. Review outstanding orders first."}
          </p>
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
