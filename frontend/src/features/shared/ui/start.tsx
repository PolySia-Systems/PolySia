import { FieldSet, FieldLegend } from "@/components/ui/field"
import { Field, FieldLabel } from "@/components/ui/field"
import { walletSet } from "@/domain/wallet"
import { MetricValue } from "@/financial/values"
import { formatDecimal } from "@/financial/decimal"
import { utc } from "@/platform/format/time"
import { Segments, ChoiceMenu, focusHeading, useReviewFocus } from "@/components/controls"
import { Card } from "@/components/ui/card"
import { allocationNote } from "../model/decision"
import { Exposure } from "./exposure"
import { useState, useLayoutEffect, useRef, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { ExactEvidence } from "@/financial/report"
import { Input, Textarea } from "@/components/ui/input"
import { Alert } from "@/components/ui/alert"
import { sizeLabel, exitLabel, needsSuppliedReplay, suppliedReplayReason } from "@/domain/strategy"
import replay from "@/generated/tape.json"
import { sameAmount, exact, dollars, unit, moneyGuidance } from "@/domain/amounts"
import {
  useReportOffline,
  type StartState,
  type Input as Request,
  type Pair,
} from "../state/use-accounts"

const modes = { forward: "Shared Forward", recorded: "Recorded window", tape: "Replay JSON" }
type Mode = keyof typeof modes
const targets = {
  cash: '[name="shared-cash-usd"]',
  cap: '[name="shared-cap-usd"]',
  member1: '[aria-label="Member 1"]',
  member2: '[aria-label="Member 2"]',
  source: '[name="replay-source"]',
  window: '[aria-label="Recorded window"]',
  start: '[name="start-ms"]',
  weight1: '[name="member-1-weight"]',
  weight2: '[name="member-2-weight"]',
}
type Target = keyof typeof targets

export function Start({
  s,
  open,
  builder,
}: {
  s: StartState
  open: (id: string) => void
  builder?: ReactNode
}) {
  const [mode, setMode] = useState<Mode>("forward")
  const [chosen, select] = useState(["", ""])
  const [cash, setCash] = useState("")
  const [weights, setWeights] = useState(["", ""])
  const [cap, setCap] = useState("")
  const [source, setSource] = useState("")
  const [window, choose] = useState("")
  const [tape, load] = useState("")
  const [start, time] = useState("")
  const [record, save] = useState<Awaited<ReturnType<typeof s.check.run>>>()
  const [issue, setIssue] = useState<{ field: Target; message: string }>()
  const fields = useRef<HTMLFieldSetElement>(null)
  // Focus only on a fresh review attempt, never on a background read or a mode change.
  useLayoutEffect(() => {
    if (!issue) return
    const input = fields.current?.querySelector<HTMLElement>(targets[issue.field])
    if (!input?.getClientRects().length) return
    input.focus({ preventScroll: true })
    input.scrollIntoView({ block: "center" })
  }, [issue])
  function warn(field: Target, message: string) {
    setIssue({ field, message })
  }
  function feedback(...group: Target[]) {
    return (
      issue &&
      group.includes(issue.field) && (
        <Alert className="mb-0 py-2 px-3" id="shared-correction">
          {issue.message}
        </Alert>
      )
    )
  }
  function invalid(field: Target) {
    return issue?.field === field
      ? { "aria-invalid": true, "aria-describedby": "shared-correction" }
      : {}
  }
  const drafts = s.drafts.data ?? []
  const draftsById = new Map(drafts.map((d) => [d.id, d]))
  const wallets = walletSet(drafts.map((d) => d.address))
  const unsupported = new Set(
    mode === "tape" ? [] : drafts.filter(needsSuppliedReplay).map((d) => d.id)
  )
  const windows = record?.run === source ? record : undefined
  const eligibleDrafts = drafts.filter(
    (d) => !unsupported.has(d.id) && (mode !== "forward" || d.policy === "exit_on_later_sale")
  )
  // Recorded comparisons need a pair following one wallet, even before a window is selected.
  const leaders = new Set(eligibleDrafts.map((d) => d.address))
  const eligible =
    mode !== "recorded"
      ? eligibleDrafts.length
      : windows
        ? eligibleDrafts.filter((d) => d.address === windows.leader).length
        : leaders.size === eligibleDrafts.length
          ? Math.min(leaders.size, 1)
          : eligibleDrafts.length
  const incompatible = chosen.some((id) => unsupported.has(id))
  const draftLabels = Object.fromEntries(
    drafts.map((d) => [
      d.id,
      (unsupported.has(d.id) ? "Replay JSON only · " : "") +
        d.name +
        " · " +
        wallets.short(d.address) +
        " · " +
        formatDecimal(d.entry_usd) +
        " USD · r" +
        d.revision +
        " · " +
        d.id,
    ])
  )
  const pair = chosen.map((id) => draftsById.get(id))
  const reviewed = s.proposal
  // A refresh may withdraw an eligible draft while the user is editing.
  // Never collapse their inputs, an existing review or a pending recovery.
  const started = !!(
    reviewed ||
    s.pending ||
    chosen.some(Boolean) ||
    weights.some(Boolean) ||
    cash ||
    cap ||
    tape ||
    start ||
    issue
  )
  const missingPair = !!s.drafts.data && !s.drafts.error && eligible < 2
  const offline = useReportOffline()
  const locked =
    offline || !!s.pending || s.commit.isPending || s.review.isPending || s.check.isPending
  const forward = mode === "forward"
  const stale =
    reviewed && pair.some((d) => !d || d.revision !== reviewed.review.members[d.id]?.revision)
  const tapeError = mode === "tape" && s.tapeError
  const focus = useReviewFocus(prepare, s.clear, "shared-start", !!stale)
  function prepare() {
    const [a, b] = pair
    if (!a || !b || a.id === b.id)
      return warn(!a ? "member1" : "member2", "Choose two different saved drafts.")
    if (incompatible)
      return warn(unsupported.has(a.id) ? "member1" : "member2", suppliedReplayReason)
    if (forward && (a.policy !== "exit_on_later_sale" || b.policy !== "exit_on_later_sale"))
      return warn(
        a.policy !== "exit_on_later_sale" ? "member1" : "member2",
        "Choose a draft that exits on a later sale for Shared Forward."
      )
    const pool = dollars(cash)
    if (!pool) return warn("cash", "Check shared cash. " + moneyGuidance)
    if (forward) {
      const ceiling = dollars(cap)
      const largest = exact(a.entry_usd) >= exact(b.entry_usd) ? a.entry_usd : b.entry_usd
      const minimum = formatDecimal(largest) + " USD"
      if (exact(largest) > pool.cents * (unit / 100n))
        return warn(
          "cash",
          "Shared cash must cover the largest entry of " +
            minimum +
            ". Set the per-outcome cap to at least " +
            minimum +
            " and no more than shared cash."
        )
      if (!ceiling) return warn("cap", "Check the per-outcome cap. " + moneyGuidance)
      if (exact(largest) > ceiling.cents * (unit / 100n))
        return warn(
          "cap",
          "Fit both entry amounts within the per-outcome cap. Set it to at least " +
            minimum +
            " and no more than shared cash."
        )
      if (ceiling.cents > pool.cents)
        return warn(
          "cap",
          "The per-outcome cap exceeds shared cash of " +
            formatDecimal(pool.value) +
            " USD. Lower the cap or increase shared cash."
        )
    }
    if (mode === "recorded") {
      if (!windows?.windows.length)
        return warn("source", "Inspect an independent run with a recorded window.")
      if (!window) return warn("window", "Choose a recorded window.")
      if (a.address !== windows.leader || b.address !== windows.leader)
        return warn(
          a.address !== windows.leader ? "member1" : "member2",
          "Choose a draft following the recorded wallet."
        )
    }
    if (mode === "tape" && (!Number.isSafeInteger(Number(start)) || Number(start) <= 0))
      return warn("start", "Use a positive start time in Unix milliseconds.")
    const weighted = mode !== "recorded" && weights.some(Boolean)
    if (weighted) {
      const [left, right] = weights.map((w) =>
        /^[0-9]{1,2}(?:\.[0-9]{1,6})?$/.test(w) ? exact(w) : 0n
      )
      if (a.address === b.address)
        return warn(
          "member2",
          "Choose two different leaders for weighted allocation or clear both weights."
        )
      if (!left || !right || left + right !== 100n * unit)
        return warn(
          !left ? "weight1" : "weight2",
          "Enter two positive weights totaling 100% or clear both weights."
        )
    }
    setIssue(undefined)
    const base = {
      shared_account_id: crypto.randomUUID(),
      drafts: [
        [a.id, a.revision],
        [b.id, b.revision],
      ] as Request["drafts"],
      cash,
    }
    const request: Request = forward
      ? {
          ...base,
          asset_cap_usd: cap,
          ...(weighted && { weights: { [a.id]: weights[0], [b.id]: weights[1] } }),
        }
      : mode === "recorded"
        ? { ...base, source, window }
        : {
            ...base,
            start_ms: Number(start),
            tape,
            ...(weighted && { weights: { [a.id]: weights[0], [b.id]: weights[1] } }),
          }
    void s.review.run({ request, pair: [a, b] as Pair })
  }
  return (
    <Card
      as="section"
      className="@container grid content-start gap-3 min-w-0 rounded-none! border-x-0 border-b-0 shadow-none @min-[58rem]:border-t-0 @min-[58rem]:border-s @min-[58rem]:ps-6"
    >
      <h2
        id="shared-start"
        tabIndex={-1}
        className="text-base scroll-mt-3 min-h-12 flex items-center border-b"
      >
        Create a shared simulation
      </h2>
      {s.drafts.error && (
        <div className="flex flex-wrap items-center gap-2">
          <Alert className="mb-0 flex-1">Saved drafts could not be verified.</Alert>
          <Button
            type="button"
            variant="outline"
            disabled={s.drafts.isFetching}
            onClick={() => s.drafts.refetch({ cancelRefetch: false })}
          >
            Retry drafts
          </Button>
        </div>
      )}
      <FieldSet
        ref={fields}
        disabled={locked || !!reviewed}
        className="grid gap-3 min-w-0"
        onChange={() => setIssue(undefined)}
      >
        <FieldLegend className="sr-only">Simulation and funding assumptions</FieldLegend>
        <Segments
          label="Simulation source"
          options={modes}
          value={mode}
          disabled={locked || !!reviewed}
          onChange={(key) => {
            setMode(key)
            setIssue(undefined)
          }}
        />
        <div className="border-s-2 border-primary ps-3 grid gap-1">
          <h3>
            {forward
              ? "Forward · Public trades"
              : mode === "recorded"
                ? "Replay · Independent history"
                : "Replay · Supplied trades"}
          </h3>
          <p className="text-muted-foreground">
            {forward
              ? "Review two exit-on-sale drafts and the shared cap. Monitoring is a separate action."
              : mode === "recorded"
                ? "Choose an observed window from one Independent run. Each step uses that recording."
                : "Supply a trade history and start time. Review the first scheduled decision before stepping through it."}
          </p>
          <p className="text-caption font-medium">Shared simulated USD · No funded orders</p>
        </div>
        {s.drafts.isPending && !started && <p role="status">Checking saved drafts…</p>}
        {missingPair && !reviewed && (
          <div className="grid gap-2 justify-items-start border-t py-4">
            <h3 className="text-base tabular-nums">{eligible} of 2 eligible drafts available</h3>
            <p className="text-body text-sm max-w-prose">
              {forward
                ? "Forward needs two drafts that exit on a later sale. Save or duplicate a draft with that holding policy in Builder."
                : mode === "recorded"
                  ? "Both drafts must follow the recording’s wallet. Save or duplicate a draft for that wallet in Builder."
                  : "Save two different drafts in Builder before supplying recorded trades."}
            </p>
            {builder}
          </div>
        )}
        {mode === "recorded" && (
          <>
            <Field>
              <FieldLabel stacked>
                Independent run ID
                <Input
                  name="replay-source"
                  {...invalid("source")}
                  value={source}
                  onChange={(e) => {
                    setSource(e.target.value)
                    choose("")
                  }}
                />
              </FieldLabel>
            </Field>
            <Button
              variant="outline"
              onClick={async () => {
                setIssue(undefined)
                choose("")
                save(await s.check.run(source))
              }}
            >
              Inspect recording
            </Button>
            {windows && (
              <>
                <p>
                  {windows.leader} · {windows.gaps} gaps · {windows.excluded} excluded ·{" "}
                  {windows.windows.length} windows
                </p>
                {!!windows.windows.length && (
                  <ChoiceMenu
                    label="Recorded window"
                    placeholder="Choose a window"
                    value={window}
                    disabled={locked || !!reviewed}
                    options={Object.fromEntries(
                      windows.windows.map((w) => [
                        w.digest,
                        w.count +
                          " observations · " +
                          utc(w.first_ms) +
                          " to " +
                          utc(w.last_ms) +
                          " · " +
                          w.coverage.scope +
                          " · " +
                          w.digest,
                      ])
                    )}
                    onChange={(digest) => {
                      choose(digest)
                      setIssue(undefined)
                    }}
                  />
                )}
              </>
            )}
          </>
        )}
        {feedback("source", "window")}
        {(started || (!!s.drafts.data && !missingPair && !s.drafts.error)) && (
          <>
            <div className="grid gap-3 @min-[26rem]:grid-cols-2 items-start">
              {[0, 1].map((i) => (
                <div key={i} className="grid gap-1 min-w-0">
                  <span className="font-medium">Member {i + 1}</span>
                  <ChoiceMenu
                    className="w-full"
                    label={"Member " + (i + 1)}
                    value={chosen[i]}
                    placeholder="Choose a saved draft"
                    disabled={locked || !!reviewed}
                    options={draftLabels}
                    unavailable={(id) =>
                      unsupported.has(id) ||
                      id === chosen[1 - i] ||
                      (forward && draftsById.get(id)?.policy !== "exit_on_later_sale")
                    }
                    onChange={(id) => {
                      select(chosen.map((value, k) => (k === i ? id : value)))
                      setIssue(undefined)
                    }}
                  />
                  {pair[i] && (
                    <p className="text-caption text-muted-foreground tabular-nums">
                      {pair[i].address} · {exitLabel(pair[i])} · {formatDecimal(pair[i].budget_usd)}{" "}
                      USD budget
                    </p>
                  )}
                </div>
              ))}
            </div>
            {feedback("member1", "member2")}
            {incompatible && !reviewed && <Alert>{suppliedReplayReason}</Alert>}
            {forward && !missingPair && (
              <p className="text-caption text-muted-foreground">
                {pair.every((d) => d?.policy === "exit_on_later_sale")
                  ? "Monitoring starts off."
                  : "Both drafts must exit on a later sale. Monitoring starts off."}
              </p>
            )}
            <div className="grid grid-cols-2 gap-3 @max-[25rem]:grid-cols-1 border-t pt-3">
              <Field>
                <FieldLabel stacked>
                  Shared cash · USD
                  <Input
                    {...invalid("cash")}
                    name="shared-cash-usd"
                    value={cash}
                    onDecimalChange={setCash}
                  />
                </FieldLabel>
              </Field>
              {forward && (
                <Field>
                  <FieldLabel stacked>
                    Per outcome · USD
                    <Input
                      {...invalid("cap")}
                      name="shared-cap-usd"
                      value={cap}
                      onDecimalChange={setCap}
                    />
                  </FieldLabel>
                </Field>
              )}
            </div>
            {feedback("cash", "cap")}
            {mode !== "recorded" && (
              <>
                <p className="border-t pt-3 text-caption text-muted-foreground">
                  Optional allocation · Two different leaders can split shared cash. Leave both
                  blank to compete for the same pool. Unused slices stay separate.
                </p>
                <div className="flex flex-wrap gap-3">
                  {weights.map((w, i) => (
                    <Field className="min-w-32 flex-1" key={i}>
                      <FieldLabel stacked>
                        Member {i + 1} weight · %
                        <Input
                          {...invalid(i ? "weight2" : "weight1")}
                          name={"member-" + (i + 1) + "-weight"}
                          value={w}
                          onDecimalChange={(value) =>
                            setWeights(weights.map((n, j) => (j === i ? value : n)))
                          }
                        />
                      </FieldLabel>
                    </Field>
                  ))}
                </div>
              </>
            )}
            {feedback("weight1", "weight2")}
            {mode === "tape" && (
              <>
                <Field>
                  <FieldLabel stacked>
                    Start · Unix milliseconds
                    <Input
                      {...invalid("start")}
                      name="start-ms"
                      inputMode="numeric"
                      value={start}
                      onChange={(e) => time(e.target.value)}
                    />
                  </FieldLabel>
                </Field>
                {feedback("start")}
                <Field>
                  <FieldLabel stacked>
                    Recorded JSON · up to {replay.maximum} observations, {replay.size}
                    <Textarea
                      name="recorded-json"
                      className="min-h-32 font-mono"
                      aria-invalid={tapeError}
                      aria-describedby={tapeError ? "shared-error" : undefined}
                      value={tape}
                      onChange={(e) => {
                        s.review.clear()
                        load(e.target.value)
                      }}
                    />
                  </FieldLabel>
                </Field>
                <p>
                  Use observations of the selected wallets. Later-sale policies require matching
                  market and depth evidence. Nothing is fetched to fill gaps.
                </p>
              </>
            )}
            <Button
              hidden={!!reviewed}
              disabled={incompatible}
              onClick={(event) => focus.review(event.currentTarget)}
            >
              {s.review.isPending ? "Checking terms…" : "Review shared simulation"}
            </Button>
          </>
        )}
      </FieldSet>
      {(s.check.error || s.review.error || s.commit.error) && (
        <Alert id="shared-error">
          {s.commit.error?.message || s.review.error?.message || s.check.error?.message}
        </Alert>
      )}
      {reviewed && (
        <Card className="p-4 grid gap-2 shadow-none">
          <h3 ref={focusHeading} tabIndex={-1}>
            {modes[mode]} · <MetricValue kind="amount" value={reviewed.review.cash} /> simulated USD
          </h3>
          <p>Account {reviewed.review.shared_account_id}</p>
          <p className="empty:hidden">
            {allocationNote(reviewed.review.members, reviewed.review.cash)}
          </p>
          <p>Keep this ID. After an interruption, open it before starting another simulation.</p>
          {Object.entries(reviewed.review.members).map(([id, m]) => (
            <p key={id}>
              {m.name} · revision {m.revision} · {sizeLabel(m.sizing)} · {exitLabel(m)} · Max{" "}
              {formatDecimal(m.entry_usd)} USD per entry · {id} · {m.leader}
              {m.allocation_usd && (
                <strong className="block">
                  {m.weight}% · {formatDecimal(m.allocation_usd)} USD allocated including costs
                </strong>
              )}
            </p>
          ))}
          <p>
            {reviewed.review.leaders === 1
              ? "Both members follow one wallet. They can compete for the same outcome."
              : "Different wallets can still share event risk."}{" "}
          </p>
          {reviewed.review.asset_cap_usd && (
            <p>
              Limit per outcome · {formatDecimal(reviewed.review.asset_cap_usd)} simulated USD.
              Separate outcomes in one event do not share this limit.
            </p>
          )}
          {!reviewed.review.existing && (
            <Exposure risk={reviewed.review.exposure} members={reviewed.review.members} />
          )}
          {reviewed.review.existing ? (
            <p>This ID already exists. Inspect the current account and its commitments.</p>
          ) : forward ? (
            <p>
              Both members start paused. Monitoring starts off. This account needs{" "}
              {reviewed.review.leaders} of 2 readers.{" "}
              {s.slots.data && !s.slots.error
                ? s.slots.data.occupied + " currently in use."
                : "Occupancy unknown."}{" "}
              The server checks availability when monitoring starts.
            </p>
          ) : (
            <>
              <p>{reviewed.review.replay?.events.length} observations · No automatic steps.</p>
              <ExactEvidence
                value={reviewed.review.replay}
                title="Reviewed observations and source"
              />
            </>
          )}
          {!reviewed.review.activation_available && !reviewed.review.existing && (
            <Alert>Matching unavailable. Check Operations before reviewing again.</Alert>
          )}
          {stale && <Alert>Saved drafts changed. Review the current revisions.</Alert>}
          <div className="flex gap-2 flex-wrap">
            {reviewed.review.existing ? (
              <Button onClick={() => open(reviewed.review.shared_account_id)}>
                Inspect existing account
              </Button>
            ) : s.found ? (
              <Button onClick={() => open(s.found!)}>Open verified account</Button>
            ) : (
              <Button
                disabled={
                  offline ||
                  s.commit.isPending ||
                  (!s.pending &&
                    (!reviewed.review.activation_available ||
                      !!stale ||
                      !sameAmount(cash, reviewed.review.cash)))
                }
                onClick={() => s.commit.run({ intent: reviewed, dispatch: !s.pending })}
              >
                {s.pending ? "Check account" : forward ? "Create simulation" : "Start Replay"}
              </Button>
            )}
            {s.pending && s.retryable && (
              <Button
                disabled={offline || s.commit.isPending || !!stale}
                onClick={() => s.commit.run({ intent: reviewed, dispatch: true })}
              >
                Retry identical start
              </Button>
            )}
            <Button
              variant="ghost"
              disabled={!!s.pending || s.commit.isPending}
              onClick={focus.cancel}
            >
              {s.found ? "Prepare another" : "Edit terms"}
            </Button>
          </div>
        </Card>
      )}
      {s.status && <p role="status">{s.status}</p>}
    </Card>
  )
}
