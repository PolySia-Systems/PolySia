import { useRules, type Identity } from "./state/market"
import { Feedback, Modal } from "@/components/controls"
import { Evidence } from "@/components/evidence"

export function Market({
  identity,
  outcome,
  close,
}: {
  identity: Identity
  outcome: string
  close: () => void
}) {
  const rules = useRules(identity, outcome)
  return (
    <Modal title="Market rules" close={close}>
      <b>
        {identity.slug} · {outcome}
      </b>
      <code>{identity.asset_id}</code>
      <Feedback busy={rules.isFetching} error={rules.error} retry={() => void rules.refetch()} />
      {rules.data && !rules.error && (
        <Evidence title="Source and resolution criteria" value={rules.data} />
      )}
    </Modal>
  )
}
