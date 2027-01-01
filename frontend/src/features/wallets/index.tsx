import { useState, useCallback, type ReactNode } from "react"
import { Button, Feedback, Field, Modal, Pair, Panel, Title } from "@/components/controls"
import { Icon } from "@/components/icons"
import { useAccessHandoff, useConnections, useLocalName, useCurrent } from "./state/use-connections"
import { Watchlist } from "./ui/public"
import { Private, Launcher } from "./ui/private"

type Receipt = { wallet: string; intent: string; lifetime: string }
export function useAccountSelection() {
  const [id, choose] = useState<string | null>("")
  const [request, find] = useState<Receipt>()
  const select = useCallback((wallet: string | null) => {
    choose(wallet)
    if (wallet !== null) find(undefined)
  }, [])
  return {
    id,
    select,
    dismiss: useCallback(() => {
      find(undefined)
      choose(null)
    }, []),
    handoff: useAccessHandoff(id),
    request,
    locate: (target: Receipt) => {
      choose(target.wallet)
      find(target)
    },
  }
}
type Selection = ReturnType<typeof useAccountSelection>
type Props = {
  selection: Selection
  connect: boolean
  close: () => void
  accounts: () => void
  allocate: (wallet: string) => ReactNode
}
type Access = ReturnType<typeof useConnections>
function Enrollment({
  access: a,
  close,
  accounts,
  replace = false,
}: {
  access: Access
  close: () => void
  accounts: () => void
  replace?: boolean
}) {
  const [hours, setHours] = useState("1"),
    [delegated, delegate] = useState(false)
  const provider = a.scope?.mode === "provider"
  return (
    <Modal
      title={replace ? "Renew read access" : "Connect account"}
      close={close}
      actions={
        <>
          <Button onClick={close}>Close</Button>
          {provider ? (
            <Button
              icon="wallet"
              className="btn primary"
              disabled={
                a.busy || !!a.readCode || !!a.ticket || !/^(?:[1-9]|1\d|2[0-4])$/.test(hours)
              }
              onClick={() => void a.enroll(replace, delegated, Number(hours))}
            >
              Request read access
            </Button>
          ) : (
            <Button icon="wallet" className="btn primary" onClick={accounts}>
              Accounts
            </Button>
          )}
        </>
      }
    >
      <div className="wpanel">
        <div className="wflex">
          <Icon name="shield-check" />
          <div className="wstack">
            <b>Read only</b>
            <small>No trading permission</small>
          </div>
        </div>
      </div>
      <p className="notice">
        Verify the intended wallet in the private launcher. Keep signing keys out of this page. A
        separate bounded approval is required for spending.
      </p>
      <Feedback
        error={a.records.error}
        busy={a.records.isFetching}
        retry={() => void a.records.refetch()}
      />
      {a.scope && (
        <>
          <Pair label="Existing accounts">{a.scope.accounts.length}</Pair>
          {provider ? (
            <>
              <Field
                label="Access for"
                unit="hours"
                type="number"
                min={1}
                max={24}
                value={hours}
                onChange={(e) => setHours(e.target.value)}
              />
              <label className="tick">
                <input
                  type="checkbox"
                  checked={delegated}
                  onChange={(e) => delegate(e.target.checked)}
                />
                Use delegated CLOB read access
              </label>
            </>
          ) : (
            <p className="notice">Provider access is unavailable in this installation.</p>
          )}
        </>
      )}
      {a.readCode && <Pair label="Launcher request">{a.readCode}</Pair>}
      <Feedback error={a.issue ? new Error(a.issue) : null}>{a.notice}</Feedback>
      {a.row && (
        <p>
          {a.duplicate ? "Already connected · " : ""}
          {a.row.wallet} · {a.row.status} <Button onClick={accounts}>View account</Button>
        </p>
      )}
    </Modal>
  )
}
function AccessControls({
  a,
  row,
  open,
}: {
  a: Access
  row: NonNullable<Access["row"]>
  open: () => void
}) {
  const [confirm, review] = useState<Parameters<Access["change"]>[0]>()
  const [name, edit] = useState(row.nickname ?? "")
  const text = useLocalName()
  const isolated = a.scope?.mode === "isolated",
    readable = row.status === "readable"
  const busy = a.busy || !!a.ticket
  return (
    <Panel title={row.nickname || row.label}>
      <code>{row.wallet}</code>
      <Pair label="Signer">{row.signer}</Pair>
      <Pair label="Access">
        {row.status}
        {row.paused ? " · Paused" : ""}
      </Pair>
      <Pair label="Network">{row.network}</Pair>
      <Pair label="Expires">{row.expires}</Pair>
      <Pair label="Scope">
        {row.delegation ?? "Owner"} · {a.scope?.mode}
      </Pair>
      <div className="wflex">
        {isolated &&
          (["available", "revoked", "rejected"].includes(row.status) ||
            (row.status === "changed" && !row.operation)) && (
            <Button disabled={busy} onClick={() => review("connect")}>
              Connect isolated account
            </Button>
          )}
        {isolated && ["pending", "revoking"].includes(row.status) && (
          <Button disabled={busy} onClick={() => void a.change("reconcile")}>
            Check original request
          </Button>
        )}
        {readable && (
          <Button disabled={busy} onClick={() => review(row.paused ? "resume" : "pause")}>
            {row.paused ? "Resume access" : "Pause access"}
          </Button>
        )}
        {isolated && row.operation && (readable || row.status === "changed") && (
          <Button disabled={busy} onClick={() => review("revoke")}>
            Revoke access
          </Button>
        )}
        {!isolated && (
          <>
            <Button disabled={busy} onClick={open}>
              Renew read access
            </Button>
            {row.status !== "revoked" && (
              <Button disabled={busy} onClick={() => review("disconnect")}>
                Disconnect
              </Button>
            )}
            <Button disabled={busy} onClick={() => review("remove")}>
              Remove account
            </Button>
          </>
        )}
      </div>
      {!isolated && readable && (
        <>
          <Field label="Private label" value={name} {...text.field(edit)} />
          <Feedback>{text.warning}</Feedback>
          <Button
            disabled={busy || !!text.warning || !name.trim() || name.trim() === row.nickname}
            onClick={() => void a.change("rename", name.trim())}
          >
            Save label
          </Button>
        </>
      )}
      {confirm && (
        <Modal
          title={"Confirm " + confirm}
          close={() => review(undefined)}
          actions={
            <Button
              disabled={busy}
              onClick={() => {
                void a.change(confirm)
                review(undefined)
              }}
            >
              Confirm {confirm}
            </Button>
          }
        >
          <code>{row.wallet}</code>
          <Pair label="Signer">{row.signer}</Pair>
          <Pair label="Revision">{row.revision}</Pair>
          {confirm === "remove" && (
            <p role="alert">
              This removes the account and its private activity history. Financial receipts are
              retained.
            </p>
          )}
          <p>
            {confirm === "connect"
              ? "Isolated read access only."
              : confirm === "resume"
                ? "Resume reads. This cannot restart a stopped strategy."
                : "This can interrupt account access. Open orders can still fill. Verify remaining positions and permissions at the venue."}
          </p>
        </Modal>
      )}
    </Panel>
  )
}
type Directory = NonNullable<Access["scope"]>
type PendingOrder = NonNullable<Directory["outstanding"]>[number]
type Listing = { scope: Directory; busy: boolean; locate: Selection["locate"] }

function Obligation({ order, scope, busy, locate }: Listing & { order: PendingOrder }) {
  const account = scope.accounts.find((a) => a.wallet === order.wallet)
  const fresh = useCurrent(account?.deadline)
  const eligible =
    fresh &&
    account?.status === "readable" &&
    !account.paused &&
    scope.order_reviews?.includes(order.wallet)
  return (
    <div className="wrow">
      <div className="wstack">
        <b>
          {order.status} ·{" "}
          {order.sale_shares ? order.sale_shares + " shares" : order.reserve + " pUSD"}
        </b>
        <code>{order.wallet}</code>
        <code>{order.intent}</code>
      </div>
      {eligible ? (
        <Button
          disabled={busy}
          onClick={() =>
            locate({ wallet: order.wallet, intent: order.intent, lifetime: scope.lifetime })
          }
        >
          Find original receipt
        </Button>
      ) : (
        <span>Receipt inaccessible. Verify the same wallet in the private launcher.</span>
      )}
    </div>
  )
}

function Outstanding(props: Listing) {
  const [shown, show] = useState(false)
  return (
    <Panel title="Outstanding orders">
      <p role="alert">Do not resend. Verify the original receipt before another decision.</p>
      <Button aria-expanded={shown} onClick={() => show(!shown)}>
        {shown ? "Hide outstanding details" : "Show outstanding details"}
      </Button>
      {shown &&
        props.scope.outstanding?.map((order) => (
          <Obligation key={order.intent} order={order} {...props} />
        ))}
      {props.scope.more_outstanding && (
        <p>More orders require attention. Recheck after settlement.</p>
      )}
    </Panel>
  )
}

export function Accounts({
  selection: { id, select, dismiss, handoff, request, locate },
  connect,
  close,
  accounts,
  allocate,
}: Props) {
  const a = useConnections(id, select, handoff)
  const [panel, set] = useState<"public" | "read" | "renew" | "live" | "mandate">()
  const { scope, row } = a
  const receipt =
    request && request.lifetime === scope?.lifetime && request.wallet === row?.wallet
      ? request
      : undefined
  const mayReadOrders =
    !!row && row.status === "readable" && !row.paused && scope?.order_reviews?.includes(row.wallet)
  const key =
    scope && row
      ? [
          scope.lifetime,
          row.wallet,
          row.session,
          row.revision,
          row.status,
          row.paused,
          row.operation,
          row.signer,
        ].join("-")
      : ""
  const show = () => {
    set(undefined)
    accounts()
  }
  if (connect) return <Enrollment access={a} close={close} accounts={show} />
  return (
    <>
      <Title
        tools={
          <>
            <Button
              icon="star"
              aria-pressed={panel === "public"}
              onClick={() => set(panel === "public" ? undefined : "public")}
            >
              Public wallets
            </Button>
            <Button
              icon="refresh-cw"
              disabled={a.busy || a.records.isFetching}
              onClick={() => void a.records.refetch()}
            >
              Check account access
            </Button>
            {scope?.mode === "provider" && (
              <Button disabled={a.busy} onClick={() => set("read")}>
                Connect read access
              </Button>
            )}
          </>
        }
      >
        Accounts
      </Title>
      {panel === "public" && <Watchlist />}
      {a.readCode && panel !== "read" && panel !== "renew" && (
        <Pair label="Read request pending in private launcher">{a.readCode}</Pair>
      )}
      <Feedback
        error={a.records.error || a.failed}
        busy={a.records.isFetching || a.busy}
        retry={() => {
          a.clear()
          void a.records.refetch()
        }}
      >
        {!a.present ? "Offline. Private information hidden." : a.issue || a.notice}
      </Feedback>
      {!scope && (a.records.error || !a.present) && (
        <p role="alert">Outstanding orders unverified. Check access before retrying.</p>
      )}
      {scope && (
        <>
          {!!scope.outstanding?.length && (
            <Outstanding
              key={JSON.stringify([
                key,
                scope.lifetime,
                scope.outstanding,
                scope.accounts.map((row) => [row.session, row.revision, row.status, row.paused]),
              ])}
              scope={scope}
              busy={a.busy || !!a.ticket}
              locate={(target) => {
                set(undefined)
                locate(target)
              }}
            />
          )}
          {request && (!receipt || !mayReadOrders) && (
            <p role="alert">
              Original receipt unavailable for this access. Verify the same wallet in the private
              launcher. Do not resend.
            </p>
          )}
          <div className="dataGrid accountDirectory">
            <Panel
              title={scope.mode === "isolated" ? "Isolated accounts" : "Connections"}
              tools={
                scope.execution === "live" && (
                  <Button disabled={a.busy} onClick={() => set("live")}>
                    Connect for Live
                  </Button>
                )
              }
            >
              {scope.accounts.map((r) => (
                <div key={r.wallet} className="wrow">
                  <div className="wstack">
                    <b>{r.nickname || r.label}</b>
                    <code>{r.wallet}</code>
                  </div>
                  <div className="wflex">
                    {r.status}
                    {r.paused ? " · Paused" : ""}
                    <Button
                      disabled={a.busy || !!a.ticket}
                      aria-pressed={row?.wallet === r.wallet}
                      onClick={() => {
                        a.clear()
                        select(r.wallet)
                        set(undefined)
                      }}
                    >
                      Select account
                    </Button>
                  </div>
                </div>
              ))}
              {!scope.accounts.length && (
                <p>No verified account. Public research remains available.</p>
              )}
              {row && (
                <Button
                  disabled={a.busy || !!a.ticket}
                  onClick={() => {
                    dismiss()
                    set(undefined)
                  }}
                >
                  Clear selection
                </Button>
              )}
            </Panel>
            {row && (
              <AccessControls key={"access-" + key} a={a} row={row} open={() => set("renew")} />
            )}
          </div>
          {row && row.status === "readable" && !row.paused ? (
            <div key={"statement-" + key}>
              <Private access={a} row={row} lifetime={scope.lifetime} receipt={receipt} />
              <Button onClick={() => set("mandate")}>Review manual orders without a leader</Button>
              {panel === "mandate" && allocate(row.wallet)}
            </div>
          ) : null}
          {(panel === "read" || (panel === "renew" && row)) && (
            <Enrollment
              key={"enroll-" + key}
              access={a}
              replace={panel === "renew"}
              close={() => set(undefined)}
              accounts={show}
            />
          )}
        </>
      )}
      {(a.ticket || (panel === "live" && scope?.execution === "live")) && (
        <Launcher key={key} access={a} />
      )}
    </>
  )
}
