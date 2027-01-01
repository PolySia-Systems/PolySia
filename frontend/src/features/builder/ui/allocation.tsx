import { useState } from "react"
import { Button, Field, Feedback, Pair, Panel } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import { useAllocation, type Saved } from "../state/use-allocation"

export function Allocation({
  saved,
  drafts,
  suggested,
}: {
  saved?: Saved
  drafts: Saved[]
  suggested?: string
}) {
  const a = useAllocation(saved, drafts, suggested)
  const receipt = a.evidence?.receipt
  const [accepted, approve] = useState<typeof receipt>()
  return (
    <Panel title={saved ? "Copy budget" : "Account mandate"}>
      <p>
        Review grants zero debit. A mandate never clears an installation hold. Stopping new entries
        does not close positions.
      </p>
      <Feedback
        busy={a.directory.isFetching}
        error={a.directory.error}
        retry={() => void a.directory.refetch()}
      />
      <label>
        Trading wallet{" "}
        <select className="wselect" value={a.wallet} onChange={(e) => a.choose(e.target.value)}>
          <option value="">Select verified account</option>
          {a.choices.map((row) => (
            <option key={row.wallet} value={row.wallet}>
              {row.label} · {row.wallet}
            </option>
          ))}
        </select>
      </label>
      {!a.row ? (
        <p className="notice">Connect or renew account access in Accounts.</p>
      ) : (
        <>
          <Pair label="Wallet">{a.row.wallet}</Pair>
          <Pair label="Signer">{a.row.signer}</Pair>
          <Pair label="Installation">{a.restriction ?? "Unverified"}</Pair>
          <Pair label="Mode">{a.live ? "Live" : "Disconnected"}</Pair>
          {a.capable && (
            <label className="tick">
              <input
                type="checkbox"
                checked={a.live}
                onChange={(e) => a.selectLive(e.target.checked)}
              />
              Review Live permission for this wallet
            </label>
          )}
          {saved ? (
            <>
              {drafts.map((d) => {
                const item = a.picks.find((p) => p.saved.id === d.id)
                return (
                  <div key={d.id} className="wrow">
                    <div className="wstack">
                      <label className="tick">
                        <input
                          type="checkbox"
                          checked={!!item}
                          onChange={(e) =>
                            a.update(
                              e.target.checked
                                ? [...a.picks, { saved: d, weight: "" }]
                                : a.picks.filter((p) => p !== item)
                            )
                          }
                        />
                        {d.name} · Revision {d.revision}
                      </label>
                      <code>
                        {d.id} · {d.address}
                      </code>
                      <small>
                        {d.budget_usd} USD · {d.entry_usd} USD per entry
                      </small>
                    </div>
                    {item && (
                      <Field
                        label="Weight"
                        unit="%"
                        value={item.weight}
                        onChange={(e) =>
                          a.update(
                            a.picks.map((p) => (p === item ? { ...p, weight: e.target.value } : p))
                          )
                        }
                      />
                    )}
                    {item && a.automatic && a.picks[0] !== item && (
                      <label className="tick">
                        <input
                          type="checkbox"
                          checked={!!item.separate}
                          onChange={(e) =>
                            a.update(
                              a.picks.map((p) =>
                                p === item ? { ...p, separate: e.target.checked } : p
                              )
                            )
                          }
                        />
                        Separate group
                      </label>
                    )}
                  </div>
                )
              })}
              <label className="tick">
                <input
                  type="checkbox"
                  checked={a.automatic}
                  onChange={(e) => a.monitor(e.target.checked)}
                />
                Automatic copy within reviewed limits
              </label>
            </>
          ) : (
            <label className="tick">
              <input
                type="checkbox"
                checked={a.manualSales}
                onChange={(e) => a.allowSales(e.target.checked)}
              />
              Allow manual sales
            </label>
          )}
          <div className="wflex">
            <Field
              label="Joint debit limit"
              unit="pUSD"
              value={a.cap}
              onChange={(e) => a.limit(e.target.value)}
            />
            <Field
              label="Fee limit"
              unit="pUSD"
              value={a.fees}
              onChange={(e) => a.charge(e.target.value)}
            />
          </div>
          {a.canReduce && (
            <label className="tick">
              <input
                type="checkbox"
                checked={a.corrective}
                onChange={(e) => a.exitOnly(e.target.checked)}
              />
              Exit-only decision
            </label>
          )}
          {a.corrective && (
            <Field
              label="Exit turnover"
              unit="pUSD"
              value={a.turnover}
              onChange={(e) => a.changeTurnover(e.target.value)}
            />
          )}
          <Feedback
            error={a.result.error || a.resolve.error || a.confirm.error}
            busy={a.reading || a.confirm.isPending || a.resolve.isPending}
          >
            {a.reason ||
              (a.failed
                ? "Review unavailable. Verify account and retry."
                : a.stale
                  ? "Review expired. Check current terms again."
                  : "")}
          </Feedback>
          {a.unresolved ? (
            <div role="alert">
              Unknown mandate result. No second confirmation is available.{" "}
              <Button disabled={a.resolve.isPending} onClick={() => void a.resolve.run(undefined)}>
                Check original mandate
              </Button>
            </div>
          ) : (
            <Button disabled={!a.plan || a.reading || a.confirm.isPending} onClick={a.check}>
              Review exact terms
            </Button>
          )}
          {receipt && (
            <>
              <Pair label="Decision">{receipt.decision}</Pair>
              {receipt.plan.members.map((b) => (
                <div key={b.draft} className="wrow">
                  <b>
                    {b.draft} · Revision {b.revision}
                  </b>
                  <span>
                    {b.weight}% · {receipt.budgets[b.draft]} pUSD
                  </span>
                  <code>{b.leader}</code>
                </div>
              ))}
              <Pair label="Unallocated">{receipt.residue} pUSD</Pair>
              <Evidence title="Cash, open commitments and coverage" value={a.evidence?.cash} />
              <Evidence title="Complete plan" value={receipt.plan} />
              {receipt.permission && (
                <>
                  <Pair label="Execution">
                    {receipt.permission.live ? "Live" : "Isolated · No real funds"}
                  </Pair>
                  <Pair label="Authority">
                    {receipt.permission.automatic ? "Automatic copy" : "No automatic copy"} ·{" "}
                    {receipt.permission.manual ? "Manual orders" : "Copy only"}
                  </Pair>
                  <Pair label="Asset">
                    {receipt.permission.asset ??
                      (receipt.permission.future
                        ? "Eligible future instruments"
                        : "See restricted markets")}
                  </Pair>
                  {receipt.permission.market && (
                    <Evidence title="Market and outcome" value={receipt.permission.market} />
                  )}
                  {receipt.permission.additional?.map((m) => (
                    <Pair key={m.asset} label={m.slug}>
                      {m.asset} · Outcome {m.outcome}
                    </Pair>
                  ))}
                  <Pair label="Joint ceiling">
                    {receipt.plan.maximum} pUSD · includes up to {receipt.plan.fees} pUSD fees
                  </Pair>
                  {receipt.replaces && (
                    <div role="alert">
                      This replaces mandate {receipt.replaces.mandate} · revision{" "}
                      {receipt.replaces.revision}. Prior charges remain.{" "}
                      <Evidence title="Carried positions" value={receipt.replaces.lots} />
                    </div>
                  )}
                  <Pair label="Worker">{receipt.permission.writer}</Pair>
                  <Pair label="Order count">{receipt.permission.entries}</Pair>
                  <Pair label="Per order">{receipt.permission.per_order} pUSD</Pair>
                  <Pair label="Expires">
                    {new Date(receipt.permission.expires_ms).toISOString()}
                  </Pair>
                  <Pair label="Sales">
                    {receipt.plan.reductions ? "Allowed within reviewed limits" : "Not authorized"}
                  </Pair>
                  <Pair label="Future outcomes">
                    {receipt.plan.future ? "Allowed within scope" : "Not authorized"}
                  </Pair>
                  <label className="tick">
                    <input
                      type="checkbox"
                      checked={accepted === receipt}
                      disabled={!a.canConfirm}
                      onChange={(e) => approve(e.target.checked ? receipt : undefined)}
                    />
                    I reviewed this wallet, worker, scope, expiry and all limits.
                  </label>
                  <Button
                    disabled={!a.canConfirm || accepted !== receipt || a.confirm.isPending}
                    onClick={() => void a.confirm.run(receipt)}
                  >
                    Confirm {a.live ? "Live" : "disconnected"} mandate
                  </Button>
                </>
              )}
            </>
          )}
          {a.receipt && (
            <>
              <Pair label="Current control">{a.receipt.control}</Pair>
              {a.receipt.accepted && (
                <>
                  <Pair label="Recorded generation">
                    {a.receipt.accepted.review.permission?.generation ?? "Unknown"}
                  </Pair>
                  <Pair label="Recorded mandate">
                    {a.receipt.accepted.review.permission?.mandate ?? "Unverified"}
                  </Pair>
                  <Pair label="Recorded scope">
                    {a.receipt.accepted.review.plan.automatic
                      ? "Automatic copy"
                      : "No automatic copy"}{" "}
                    · {a.receipt.accepted.review.plan.maximum} pUSD
                  </Pair>
                </>
              )}
              {a.receipt.accepted && (
                <>
                  <Pair label="Previous or current fee limit">
                    {a.receipt.accepted.review.plan.fees} pUSD
                  </Pair>
                  <Pair label="Recorded rights">
                    {a.receipt.accepted.review.permission?.manual ? "Manual" : "Copy"} ·{" "}
                    {a.receipt.accepted.review.plan.reductions
                      ? "Sales allowed within limits"
                      : "No sales"}
                  </Pair>
                  {a.receipt.accepted.review.permission && (
                    <Pair label="Recorded expiry">
                      {new Date(a.receipt.accepted.review.permission.expires_ms).toISOString()}
                    </Pair>
                  )}
                  {a.receipt.accepted.review.plan.members.map((m) => (
                    <Pair key={m.draft} label={m.draft}>
                      {m.weight}% · {a.receipt!.accepted!.review.budgets[m.draft]} pUSD
                    </Pair>
                  ))}
                </>
              )}
              <Evidence title="Mandate readback" value={a.receipt} />
            </>
          )}
          {a.outcome && <Pair label="Original decision">{a.outcome.status}</Pair>}
        </>
      )}
    </Panel>
  )
}
