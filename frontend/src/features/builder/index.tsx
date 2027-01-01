import { useState } from "react"
import { Button, Title, Panel, Field, Modal, Feedback, Pair } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import { policies, sizes, type Sizing } from "@/domain/strategy"
import type { Target } from "@/domain/target"
import { useBuilder } from "./state/use-builder"
import { useSaveHistory, type Saved } from "./state/use-save-history"
import { useActivation } from "./state/use-activation"
import { RulesEditor } from "./ui/rules"
import { Allocation } from "./ui/allocation"
export { Allocation }
function History({ draft }: { draft: Saved }) {
  const h = useSaveHistory(draft)
  return (
    <details>
      <summary>Check a revision receipt</summary>
      <Field
        label="Saved revision"
        value={h.revision}
        onChange={(e) => {
          h.choose(e.target.value)
          h.show(undefined)
        }}
      />
      <Button
        disabled={
          !/^[1-9]\d*$/.test(h.revision) || Number(h.revision) > draft.revision || h.check.isPending
        }
        onClick={() => void h.check.run(Number(h.revision))}
      >
        Check saved revision
      </Button>
      <Feedback error={h.check.error} busy={h.check.isPending} />
      {h.proof && <Evidence title="Saved revision receipt" value={h.proof} />}
    </details>
  )
}
type Props = {
  masked: boolean
  active: boolean
  zone: string
  target?: Target
  discover: () => void
  independent: (id: string) => void
  shared: () => void
}
export function Builder({ masked, active, zone, target, discover, independent, shared }: Props) {
  const a = useActivation()
  const s = a.stage
  const b = useBuilder(zone, target, !!s, discover, active)
  const { input, proposal } = b
  const [fund, set] = useState(false)
  const saved = b.current
  const validSaved = saved && !b.different && !b.dirty && !b.uncertain && !b.readError && !b.busy
  const stale =
    s &&
    !b.drafts.some(
      (d) =>
        d.id === s.intent.saved.id &&
        d.revision === s.intent.saved.revision &&
        d.terms_id === s.intent.saved.terms_id
    )
  return (
    <>
      <Title
        tools={
          <>
            <Button icon="plus" disabled={b.locked} onClick={() => b.open()}>
              New draft
            </Button>
            <Button onClick={shared}>Forward &amp; Replay</Button>
          </>
        }
      >
        Builder
      </Title>
      {target && (
        <Panel
          title={target.origin}
          tools={
            target.search ? (
              <Button disabled={b.locked || b.dirty || b.uncertain} onClick={b.importSearch}>
                Use budget search
              </Button>
            ) : undefined
          }
        >
          {target.picks.map((p) => (
            <div key={p.address} className="wrow">
              <div className="wstack">
                <code>{p.address}</code>
                <small>
                  {p.source} · {p.observed_at}
                </small>
              </div>
              <Button
                disabled={b.locked || !b.byAddress.has(p.address)}
                onClick={() => b.change({ address: p.address })}
              >
                {b.byAddress.has(p.address) ? "Use this trader" : "Save standing first"}
              </Button>
            </div>
          ))}
        </Panel>
      )}
      <div className="dataGrid">
        <Panel
          title={input.revision ? "Edit revision " + input.revision : "New strategy"}
          tools={<span className="wtag">{b.dirty ? "Unsaved changes" : "Inactive draft"}</span>}
        >
          <code>{input.id}</code>
          <fieldset className="draftFields" disabled={b.locked} aria-label="Strategy terms">
            <Field
              label="Strategy name"
              value={input.name}
              maxLength={80}
              {...b.text.field((name) => b.change({ name }))}
            />
            <label className="wstack">
              Saved Predictions trader
              <select
                className="wselect"
                value={input.address}
                onChange={(e) => b.change({ address: e.target.value })}
              >
                <option value="">Choose a saved trader</option>
                {b.wallets.map((w) => (
                  <option value={w.address} key={w.address}>
                    {w.name} · {w.address}
                  </option>
                ))}
              </select>
            </label>
            {b.selected ? (
              <code>{input.address}</code>
            ) : (
              <Button onClick={discover}>Find and save a trader</Button>
            )}
            <div className="wflex">
              <Field
                label="Debit limit"
                unit="USD"
                inputMode="decimal"
                value={input.budget_usd}
                onChange={(e) => b.change({ budget_usd: e.target.value })}
              />
              <Field
                label="Per entry"
                unit="USD"
                inputMode="decimal"
                value={input.entry_usd}
                onChange={(e) => b.change({ entry_usd: e.target.value })}
              />
            </div>
            <div className="wflex">
              <label>
                Size{" "}
                <select
                  className="wselect"
                  value={input.sizing?.mode ?? "fixed"}
                  onChange={(e) => {
                    const mode = e.target.value as Sizing["mode"]
                    b.change({
                      sizing:
                        mode === "fixed"
                          ? undefined
                          : mode === "percentage"
                            ? { mode, percent: b.percentage }
                            : { mode },
                    })
                  }}
                >
                  {Object.entries(sizes).map(([v, t]) => (
                    <option key={v} value={v}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Exit{" "}
                <select
                  className="wselect"
                  value={input.policy}
                  onChange={(e) => b.change({ policy: e.target.value as typeof input.policy })}
                >
                  {Object.entries(policies).map(([v, t]) => (
                    <option key={v} value={v}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {input.sizing?.mode === "percentage" && (
              <Field
                label="Trader shares"
                unit="%"
                value={b.percentage}
                onChange={(e) =>
                  b.change({ sizing: { mode: "percentage", percent: e.target.value } })
                }
              />
            )}
          </fieldset>
          <Feedback error={b.readError || b.previewError || b.effects.error} busy={b.busy}>
            {b.text.warning ||
              b.amounts.budget ||
              b.amounts.entry ||
              (!b.validSize
                ? "Check the share percentage."
                : b.different
                  ? "Saved terms changed. Reopen this revision."
                  : b.message)}
          </Feedback>
          <div className="wflex">
            <Button
              className="btn primary"
              disabled={
                !b.selected ||
                !input.name.trim() ||
                !b.plan ||
                b.locked ||
                !b.validSize ||
                !b.validRules ||
                b.different ||
                !!proposal ||
                b.uncertain
              }
              onClick={() => void b.preview()}
            >
              Preview
            </Button>
            <Button
              onClick={() => void b.assess()}
              disabled={!b.fixed || !b.addresses.length || !b.plan || b.locked || b.different}
            >
              Check budget
            </Button>
            <Button onClick={() => b.showExample(!b.exampleVisible)}>Entry illustration</Button>
          </div>
          <fieldset className="draftFields" disabled={b.locked} aria-label="Strategy rules">
            <RulesEditor builder={b} />
          </fieldset>
          {b.exampleVisible && (
            <>
              <Feedback
                busy={b.example.isFetching}
                error={b.example.error}
                retry={() => void b.example.refetch()}
              />
              {b.example.data && (
                <Evidence title="Illustrative entry · No order" value={b.example.data} />
              )}
            </>
          )}
        </Panel>
        <div>
          <Panel title="Review and save">
            <p>Preview grants zero debit. Saving does not start monitoring.</p>
            {proposal && (
              <>
                <Pair label="Trader">{proposal.input.address}</Pair>
                <Pair label="Budget">{proposal.input.budget_usd} USD</Pair>
                <Pair label="Per entry">{proposal.input.entry_usd} USD</Pair>
                <Pair label="Exit policy">{policies[proposal.input.policy]}</Pair>
                {"preview" in proposal && <p>{proposal.preview}</p>}
                <Evidence title="Exact draft terms" value={proposal.input} />
                {"timing" in proposal && <Evidence title="Timing" value={proposal.timing} />}
                {proposal.review !== undefined && (
                  <Button disabled={!b.canSave} onClick={() => void b.submit()}>
                    Save inactive draft
                  </Button>
                )}
              </>
            )}
            {b.effects.resolution && <p role="status">{b.effects.resolution.message}</p>}
            {b.effects.open.map((record) => (
              <div key={record.intent.input.id} role="alert">
                Save unconfirmed · {record.intent.input.id}
                <Button disabled={b.busy} onClick={() => void b.effects.recheck(record)}>
                  Check saved draft
                </Button>
              </div>
            ))}
            {b.receipt && (
              <Pair label="Verified revision">
                {b.receipt.revision} · {b.receipt.id}
              </Pair>
            )}
            <Feedback error={b.assessError || b.decisions.error || a.error} busy={a.busy} />
            {b.assessment && (
              <Pair label="Checked budget">
                {b.assessment.budget_usd} USD · {b.assessment.entry_usd} USD per entry
              </Pair>
            )}
            {b.assessment?.results.map((row) => (
              <div key={row.address} className="wrow">
                <div className="wstack">
                  <code>{row.address}</code>
                  <b>{row.reason}</b>
                  {b.decisions.status?.value.address === row.address &&
                    b.decisions.status.value.assessment === b.assessment && (
                      <p role="status">{b.decisions.status.message}</p>
                    )}
                  <Evidence value={row} />
                </div>
                {b.byAddress.has(row.address) && (
                  <Button
                    disabled={
                      !!b.retained(row.address) ||
                      b.locked ||
                      !!b.assessError ||
                      !row.observation_id ||
                      b.decisions.blocked(row.address)
                    }
                    onClick={() => void b.retain(row.address)}
                  >
                    Save decision
                  </Button>
                )}
              </div>
            ))}
            {b.decisions.pending.map((p) => (
              <div key={p.value.address} role="alert">
                Unconfirmed decision for {p.value.address} · {p.value.assessment.budget_usd} USD
                <Button disabled={b.decisions.busy} onClick={() => void b.decisions.check(p)}>
                  Check original decision
                </Button>
                {p.retry && !p.conflict && (
                  <Button disabled={b.decisions.busy} onClick={() => void b.decisions.retry(p)}>
                    Retry same decision
                  </Button>
                )}
              </div>
            ))}
            {validSaved && (
              <>
                <div className="wflex">
                  <Button onClick={() => void a.review(saved)}>Review Shadow</Button>
                  <Button disabled={masked} onClick={() => void a.review(saved, true)}>
                    Review Live eligibility
                  </Button>
                  <Button disabled={masked} onClick={() => set(!fund)}>
                    Copy budget
                  </Button>
                </div>
                {b.links[saved.id]?.map((l) => (
                  <Button key={l.run_id} onClick={() => independent(l.run_id)}>
                    Open {l.run_id}
                  </Button>
                ))}
              </>
            )}
          </Panel>
          <Panel title="Saved strategies">
            {!b.drafts.length && <p>No saved strategies.</p>}
            {b.drafts.map((d) => (
              <div className="wrow" key={d.id}>
                <div className="wstack">
                  <b>
                    {d.name} · Revision {d.revision}
                  </b>
                  <code>{d.id}</code>
                  <code>{d.address}</code>
                  <small>
                    {d.budget_usd} USD · {d.entry_usd} USD per entry
                  </small>
                  <History draft={d} />
                </div>
                <div className="wflex">
                  <Button disabled={b.locked} onClick={() => b.open(d)}>
                    Edit
                  </Button>
                  <Button disabled={b.locked} onClick={() => b.open(d, true)}>
                    Duplicate
                  </Button>
                </div>
              </div>
            ))}
          </Panel>
        </div>
      </div>
      {active && !masked && fund && validSaved && (
        <Allocation
          key={saved.id + ":" + saved.revision}
          saved={saved}
          drafts={b.drafts}
          suggested={a.funding}
        />
      )}
      {active && b.discard && (
        <Modal
          title="Discard unsaved draft?"
          close={b.keep}
          actions={
            <>
              <Button onClick={b.keep}>Keep editing</Button>
              <Button onClick={b.discardChanges}>Discard changes</Button>
            </>
          }
        >
          You are editing {input.name || input.id}.
        </Modal>
      )}
      {active && s && (!masked || s.kind !== "live") && (
        <Modal
          title={s.kind === "live" ? "Live eligibility" : "Independent Shadow"}
          close={() => {
            if (!a.busy) a.close()
          }}
          wide
        >
          <Pair label="Draft">
            {s.intent.saved.id} · Revision {s.intent.saved.revision}
          </Pair>
          <Pair label="Leader">{s.intent.saved.address}</Pair>
          <Pair label="Simulated budget">{s.intent.saved.budget_usd} USD</Pair>
          <Pair label="Per entry">{s.intent.saved.entry_usd} USD</Pair>
          <p>Creating or finding a run does not start monitoring. No real funds are used.</p>
          <Feedback error={a.error} busy={a.busy}>
            {stale ? "This revision changed. Reopen the current draft." : ""}
          </Feedback>
          {s.kind === "live" && (
            <>
              <Evidence title="Account and current holds" value={s.intent.preview} />
              <Button
                disabled={stale}
                onClick={() => {
                  a.selectFunding(s.intent.existingWallet)
                  set(true)
                  a.close()
                }}
              >
                Review account budget
              </Button>
              <Button onClick={a.tryShadow}>Review Shadow instead</Button>
            </>
          )}
          {s.kind === "review" && (
            <Button disabled={stale || a.busy} onClick={() => void a.proceed()}>
              Create or find Shadow run
            </Button>
          )}
          {s.kind === "unknown" && (
            <p role="alert">
              Creation unconfirmed.{" "}
              <Button onClick={() => void a.proceed()}>Check original run</Button>
            </p>
          )}
          {s.kind === "found" && (
            <>
              <p>
                {s.interrupted
                  ? "Matching run found. Request attribution unknown."
                  : "Verified Shadow run."}
              </p>
              <code>{s.report.run}</code>
              <Button
                onClick={() => {
                  a.close()
                  independent(s.report.run)
                }}
              >
                Open Independent
              </Button>
            </>
          )}
        </Modal>
      )}
    </>
  )
}
