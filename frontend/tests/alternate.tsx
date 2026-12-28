import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useRef, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Alert } from "@/components/ui/alert"
import { amounts, policies } from "@/domain/strategy"
import { readBack } from "@/platform/workspace/query"
import { utc } from "@/platform/format/time"
import { defaultScope } from "@/features/discovery/model/scope"
import { inspect, saveObservation, type Observation } from "@/features/discovery/data/standing"
import { assess } from "@/platform/workspace/assessment"
import {
  describe,
  save,
  confirmed,
  receipt,
  type Assessment,
  type Proposal,
  type Saved,
} from "@/features/builder/data/requests"
import { account, type Account } from "@/features/shared/data/accounts"
import { cashChange, matchLabel } from "@/domain/run"
import { pairName, memberLabel } from "@/features/shared/model/decision"

function Evidence({ report }: { report: Account }) {
  const [basis, choose] = useState("record")
  const { state, config } = report
  const match = state.journal.findLast((row) => row.financial_effect === "match")
  if (!match || !("supervised" in state)) return <Alert>No verified Forward match.</Alert>
  return (
    <article className="grid gap-4">
      <h1>Shared Forward · Shadow</h1>
      <p>{pairName(config.members)}</p>
      <h2>{matchLabel(match.result, match.order)}</h2>
      <p>
        {memberLabel(match.member, config.members)} · {utc(match.booked_ms)}
      </p>
      <p>Available now · {report.shared_spendable_usd} simulated USD</p>
      <p>
        Cash change {cashChange(match.order.side, match)} simulated USD including {match.fee_usd}{" "}
        USD fee · {state.members[match.member].lots[match.order.asset].shares} shares held
      </p>
      <p>Monitoring {state.supervised ? "requested" : "off"} · Entry permissions are separate.</p>
      {Object.entries(state.members).map(([id, m]) => (
        <p key={id}>
          {memberLabel(id, config.members)} · Entries {m.paused ? "paused" : "allowed"}
        </p>
      ))}
      <p>Read only · No real funds</p>
      <ToggleGroup
        aria-label="Evidence"
        value={[basis]}
        onValueChange={(keys) => {
          if (keys[0]) choose(keys[0])
        }}
      >
        <ToggleGroupItem value="record">Activity</ToggleGroupItem>
        <ToggleGroupItem value="access">Access</ToggleGroupItem>
        <ToggleGroupItem value="unavailable" disabled>
          Live
        </ToggleGroupItem>
      </ToggleGroup>
      {basis === "access" && <p>No submission rights</p>}
      <Collapsible>
        <CollapsibleTrigger render={<Button variant="outline" />}>
          Record identity
        </CollapsibleTrigger>
        <CollapsibleContent>{report.shared_account_id}</CollapsibleContent>
      </Collapsible>
    </article>
  )
}

function Planner() {
  const client = useQueryClient()
  const [budget, setBudget] = useState("")
  const [wallet, setWallet] = useState("")
  const [peer, setPeer] = useState("")
  const [name, setName] = useState("")
  const [result, show] = useState<{ standing: Observation; assessment: Assessment }>()
  const [selected, select] = useState(false)
  const [proposal, review] = useState<Proposal>()
  const [record, open] = useState<Saved>()
  const [notice, announce] = useState("")
  const [waiting, wait] = useState(false)
  const [locked, lock] = useState(false)
  const epoch = useRef(0)
  const plan = amounts({ budget_usd: budget, entry_usd: "5.00", policy: "hold_to_resolution" })
  function invalidate() {
    epoch.current++
    show(undefined)
    select(false)
    review(undefined)
    wait(false)
    announce("")
  }
  async function assessWallet() {
    if (!plan) return
    const request = ++epoch.current
    wait(true)
    try {
      const standing = await inspect({ scope: defaultScope("week"), address: wallet })
      if (request !== epoch.current) return
      if (!standing.observation_id) throw Error()
      const assessment = await assess({ addresses: peer ? [wallet, peer] : [wallet], plan })
      const snapshot = await readBack(client)
      if (request === epoch.current) {
        select(
          snapshot.selections.some((s) => s.family === standing.family && s.address === wallet)
        )
        show({ standing, assessment })
      }
    } catch {
      if (request === epoch.current)
        announce("No verified wallet assessment. Check the address and try again.")
    } finally {
      if (request === epoch.current) wait(false)
    }
  }
  async function keep() {
    if (!result || waiting) return
    wait(true)
    const request = epoch.current
    try {
      await saveObservation(result.standing)
      if (request === epoch.current) select(true)
    } catch {
      if (request === epoch.current) announce("Selection unverified. Recheck the saved wallet.")
    } finally {
      if (request === epoch.current) wait(false)
    }
  }
  async function preview() {
    if (!result || !plan) return
    const request = ++epoch.current
    wait(true)
    try {
      const value = await describe({
        id: crypto.randomUUID(),
        revision: 0,
        address: result.standing.address,
        name: name.trim(),
        ...plan,
      })
      if (request === epoch.current) review(value)
    } catch {
      if (request === epoch.current) announce("Preview unavailable. Check your inputs.")
    } finally {
      if (request === epoch.current) wait(false)
    }
  }
  async function reopen(intent?: Proposal) {
    wait(true)
    try {
      const workspace = await readBack(client)
      const saved = workspace.drafts.find((d) => d.id === (intent?.input.id ?? record?.id))
      if (!saved || (intent && !confirmed(intent, saved))) throw Error()
      const proof = await receipt(saved.id, saved.revision)
      if (
        !proof?.same_lifetime ||
        proof.terms_id !== saved.terms_id ||
        (intent && proof.reference !== intent.save_reference) ||
        workspace.linked_runs?.some((r) => r.draft_id === saved.id)
      )
        throw Error()
      open(saved)
      announce("Inactive save verified · No simulation started")
    } catch {
      announce("Save unverified. Check the saved record before continuing.")
    } finally {
      wait(false)
    }
  }
  async function commit() {
    if (!proposal || locked) return
    lock(true)
    wait(true)
    try {
      await save(proposal)
    } catch {
      announce("Reply lost. Checking saved terms…")
    }
    await reopen(proposal)
  }
  const row = result?.assessment.results[0]
  if (record)
    return (
      <article className="grid gap-4">
        <h1>
          {record.name} · Revision {record.revision}
        </h1>
        <p role="status">{notice}</p>
        <p>{record.address}</p>
        <p>
          {record.budget_usd} USD total · {record.entry_usd} USD per entry ·{" "}
          {policies[record.policy]}
        </p>
        <p>{record.preview}</p>
        <p>Draft {record.id}</p>
        <Button variant="outline" disabled={waiting} onClick={() => void reopen()}>
          Reopen saved record
        </Button>
      </article>
    )
  return (
    <section className="grid gap-4">
      <h1>Plan a simulation</h1>
      <p>Shadow · Simulated USD only. Each entry allows 5.00 USD. Hold to resolution.</p>
      <Field>
        <FieldLabel stacked>
          Total budget · USD
          <Input
            name="budget-usd"
            inputMode="decimal"
            value={budget}
            disabled={locked}
            onChange={(e) => {
              invalidate()
              setBudget(e.target.value)
            }}
          />
        </FieldLabel>
      </Field>
      {plan && (
        <Field>
          <FieldLabel stacked>
            Public wallet · Predictions, all categories, week
            <Input
              name="wallet-address"
              value={wallet}
              disabled={locked}
              onChange={(e) => {
                invalidate()
                setWallet(e.target.value)
              }}
            />
          </FieldLabel>
        </Field>
      )}
      {plan && (
        <Field>
          <FieldLabel stacked>
            Comparison wallet · optional
            <Input
              name="comparison-wallet"
              value={peer}
              disabled={locked}
              onChange={(e) => {
                invalidate()
                setPeer(e.target.value)
              }}
            />
          </FieldLabel>
        </Field>
      )}
      {!result && (
        <Button disabled={waiting || !plan || !wallet} onClick={() => void assessWallet()}>
          Assess wallet
        </Button>
      )}
      {waiting && <p role="status">Reading evidence…</p>}
      {notice && <Alert>{notice}</Alert>}
      {result && row && (
        <article className="grid gap-3 border-t pt-4">
          <h2>
            {result.standing.rows[0]?.name} ·{" "}
            {row.status === "observed_fit" ? "Observed fit" : row.primary_reason}
          </h2>
          <p>
            {row.address} · {utc(result.standing.observed_at)}
          </p>
          {result.assessment.results.slice(1).map((other) => (
            <p key={other.address}>
              Compared with {other.address} · {other.primary_reason}
            </p>
          ))}
          <p>
            {row.reason} · {result.assessment.universe}
          </p>
          {row.sample && (
            <p>
              {row.sample.market} · {row.sample.shares} shares at {row.sample.price} USD ·{" "}
              {utc(row.sample.observed_at)} · Transaction {row.sample.transaction}
            </p>
          )}
          {row.entry_quote && (
            <p>
              {row.entry_quote.requested_shares} shares · {row.entry_quote.reserve_usd} USD reserved
              in the example, including {row.entry_quote.assumed_fee_usd} USD in fees
            </p>
          )}
          <p>A sample does not predict fills or profit. No funds are reserved.</p>
          {!selected && (
            <Button disabled={waiting} onClick={() => void keep()}>
              Save this wallet
            </Button>
          )}
          {selected && (
            <>
              <p>Saved wallet · {row.address}</p>
              <Field>
                <FieldLabel stacked>
                  Draft name
                  <Input
                    name="draft-name"
                    disabled={locked}
                    value={name}
                    onChange={(e) => {
                      epoch.current++
                      wait(false)
                      setName(e.target.value)
                      review(undefined)
                    }}
                  />
                </FieldLabel>
              </Field>
              {!proposal && (
                <Button
                  variant="outline"
                  disabled={waiting || !name.trim()}
                  onClick={() => void preview()}
                >
                  Preview terms
                </Button>
              )}
            </>
          )}
        </article>
      )}
      {proposal && (
        <section className="grid gap-3 border-t pt-4">
          <h2>Review inactive draft</h2>
          <p>{proposal.preview}</p>
          <p>Saving stores this plan only. No observation, activation or order.</p>
          <Button disabled={waiting} onClick={() => void (locked ? reopen(proposal) : commit())}>
            {locked ? "Check saved record" : "Save inactive draft"}
          </Button>
        </section>
      )}
    </section>
  )
}

export function App() {
  const [view, setView] = useState<"home" | "plan" | "report">("home")
  const [report, setReport] = useState<Account>()
  const client = useQueryClient()
  const [saved, showSaved] = useState<Saved[]>()
  const [error, setError] = useState(false)
  const id = new URLSearchParams(location.search).get("account")
  return (
    <main className="mx-auto max-w-2xl p-4 grid gap-6 wrap-anywhere">
      <nav aria-label="Workspace" className="flex items-center gap-2 flex-wrap border-b pb-3">
        <Button variant="outline" onClick={() => setView("home")}>
          Overview
        </Button>
        {!id && (
          <Button
            variant="outline"
            onClick={() => {
              setView("home")
              void readBack(client).then(
                (s) => showSaved(s.drafts),
                () => setError(true)
              )
            }}
          >
            Saved plans
          </Button>
        )}
        {id ? (
          <Button
            onClick={() => {
              setView("report")
              setError(false)
              void account(id).then(setReport, () => setError(true))
            }}
          >
            Execution record
          </Button>
        ) : (
          <Button onClick={() => setView("plan")}>Budget planner</Button>
        )}
      </nav>
      {view === "home" && (
        <>
          <h1>Shadow workspace</h1>
          <p>Simulations only · No real money</p>
        </>
      )}
      {view === "home" &&
        saved?.map((d) => (
          <article key={d.id} className="grid gap-3">
            <h2>
              {d.name} · Revision {d.revision}
            </h2>
            <p>{d.address}</p>
            <p>{d.preview}</p>
            <p>Draft {d.id}</p>
          </article>
        ))}
      {view === "plan" && <Planner />}
      {view === "report" &&
        (error ? (
          <Alert>Account evidence unavailable.</Alert>
        ) : report ? (
          <Evidence report={report} />
        ) : (
          <p role="status">Reading account…</p>
        ))}
    </main>
  )
}
