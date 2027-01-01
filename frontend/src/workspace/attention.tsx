import { useOverview } from "@/platform/preferences/attention"
import { Button, Modal, Pair } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import { Icon } from "@/components/icons"

export function Attention({
  masked,
  show,
  open,
  close,
  accounts,
  operations,
}: {
  masked: boolean
  show: boolean
  open: () => void
  close: () => void
  accounts: () => void
  operations: () => void
}) {
  const a = useOverview()
  const state = a.record?.snapshot
  const pending = state?.priority
  const restriction = state?.restriction ?? a.fallback?.state
  const warning = !!pending || a.pendingUnverified || a.readEnding || !!state?.blocked
  const message = pending
    ? "Order requires attention"
    : a.pendingUnverified
      ? "Unverified order"
      : a.readEnding
        ? "Access expiring"
        : state?.blocked
          ? "Accounts blocked"
          : "Account alerts"
  return (
    <>
      <button
        className={"hit" + (warning ? " alertLine" : "")}
        aria-label={message}
        title={message}
        onClick={open}
      >
        <Icon name={warning ? "triangle-alert" : "bell"} />
      </button>
      {show && (
        <Modal
          title="Account alerts"
          close={close}
          actions={
            <>
              <Button onClick={operations}>Command Center</Button>
              <Button onClick={accounts}>Accounts</Button>
            </>
          }
        >
          <Pair label="Send control">{restriction ?? "Unknown"}</Pair>
          {pending ? (
            <div role="alert">
              <b>{pending.status}</b>
              {!masked && (
                <>
                  <p>{pending.wallet}</p>
                  <Pair label="Outstanding">
                    {pending.sale_shares
                      ? pending.sale_shares + " shares"
                      : pending.reserve + " pUSD"}
                  </Pair>
                </>
              )}
              <p>Reconcile this order before retrying.</p>
            </div>
          ) : a.pendingUnverified || !state ? (
            <p role="alert">Order status unverified. Check Accounts.</p>
          ) : (
            <p>No pending order reported at {state.observed}.</p>
          )}
          {a.readEnding && <p role="alert">Read access expires soon.</p>}
          <Pair label="Blocked accounts">{state?.blocked ?? "Unknown"}</Pair>
          {!masked && (
            <>
              <Evidence title="Workers and leader coverage" value={state?.work} />
              <Evidence title="Notifications" value={a.alerts} />
            </>
          )}
          <Button disabled={a.checking} onClick={() => void a.refresh()}>
            Refresh status
          </Button>
        </Modal>
      )}
    </>
  )
}
