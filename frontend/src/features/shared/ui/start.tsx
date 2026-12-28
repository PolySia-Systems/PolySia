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
import { useState, type ReactNode } from "react"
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
  const [issue, warn] = useState("")
  const drafts = s.drafts.data ?? []
  const draftsById = new Map(drafts.map((d) => [d.id, d]))
  const wallets = walletSet(drafts.map((d) => d.address))
  const unsupported = new Set(
    mode === "tape" ? [] : drafts.filter(needsSuppliedReplay).map((d) => d.id)
  )
  const eligible = drafts.filter(
    (d) => !unsupported.has(d.id) && (mode !== "forward" || d.policy === "exit_on_later_sale")
  ).length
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
  const windows = record?.run === source ? record : undefined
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
    if (!a || !b || a.id === b.id) return warn("Choose two different saved drafts.")
    if (incompatible) return warn(suppliedReplayReason)
    const pool = dollars(cash)
    if (!pool) return warn("Check shared cash. " + moneyGuidance)
    const ceiling = forward ? dollars(cap) : undefined
    if (
      forward &&
      (!ceiling ||
        ceiling.cents > pool.cents ||
        [a, b].some(
          (d) =>
            exact(d.entry_usd) > ceiling.cents * (unit / 100n) || d.policy !== "exit_on_later_sale"
        ))
    )
      return warn(
        "Both drafts must exit on a later sale. Fit both entry amounts within the per-outcome cap and the cap within shared cash."
      )
    if (
      mode === "recorded" &&
      (!window || !windows || [a, b].some((d) => d.address !== windows.leader))
    )
      return warn("Choose a recorded window and two drafts following its wallet.")
    if (mode === "tape" && (!Number.isSafeInteger(Number(start)) || Number(start) <= 0))
      return warn("Use a positive start time in Unix milliseconds.")
    const weighted = mode !== "recorded" && weights.some(Boolean)
    if (weighted) {
      const [left, right] = weights.map((w) =>
        /^[0-9]{1,2}(?:\.[0-9]{1,6})?$/.test(w) ? exact(w) : 0n
      )
      if (a.address === b.address || !left || !right || left + right !== 100n * unit)
        return warn("Choose distinct leaders and two positive weights totaling 100%.")
    }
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
      className="@container grid gap-3 min-w-0 p-4 bg-surface shadow-none @max-[24rem]:p-3"
    >
      <h2 id="shared-start" tabIndex={-1} className="text-base scroll-mt-3">
        Create a shared simulation
      </h2>
      <p className="text-caption text-muted-foreground">
        Two saved drafts draw from one pool of simulated USD. Separate independent runs are
        excluded.
      </p>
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
        disabled={locked || !!reviewed}
        className="grid gap-3 min-w-0"
        onChange={() => warn("")}
      >
        <FieldLegend className="sr-only">Simulation and funding assumptions</FieldLegend>
        <Segments
          label="Simulation source"
          options={modes}
          value={mode}
          disabled={locked || !!reviewed}
          onChange={(key) => {
            setMode(key)
            warn("")
          }}
        />
        {!s.drafts.error && !reviewed && s.drafts.data && eligible < 2 && builder ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-caption">
            <span>{eligible} of 2 eligible drafts available</span>
            {builder}
          </div>
        ) : null}
        <div className="grid gap-3 @min-[28rem]:grid-cols-2">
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
                  warn("")
                }}
              />
              {pair[i] && (
                <p className="text-caption text-muted-foreground tabular-nums">
                  {pair[i].address} · {exitLabel(pair[i])} · {formatDecimal(pair[i].budget_usd)} USD
                  budget
                </p>
              )}
            </div>
          ))}
        </div>
        {incompatible && !reviewed && <Alert>{suppliedReplayReason}</Alert>}
        {forward && (
          <p className="text-caption text-muted-foreground">
            Forward needs two later-sale drafts. Create or duplicate drafts in Builder.
          </p>
        )}
        <div className="grid grid-cols-2 gap-3 @max-[25rem]:grid-cols-1 border-t pt-3">
          <Field>
            <FieldLabel stacked>
              Shared cash · USD
              <Input name="shared-cash-usd" value={cash} onDecimalChange={setCash} />
            </FieldLabel>
          </Field>
          {forward && (
            <Field>
              <FieldLabel stacked>
                Per outcome · USD
                <Input name="shared-cap-usd" value={cap} onDecimalChange={setCap} />
              </FieldLabel>
            </Field>
          )}
        </div>
        {mode === "recorded" && (
          <>
            <Field>
              <FieldLabel stacked>
                Independent run ID
                <Input
                  name="replay-source"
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
                      warn("")
                    }}
                  />
                )}
              </>
            )}
          </>
        )}
        {mode !== "recorded" && (
          <>
            <p className="border-t pt-3 text-caption text-muted-foreground">
              Optional allocation · Two different leaders can split shared cash. Leave both blank to
              compete for the same pool. Unused slices stay separate.
            </p>
            <div className="flex flex-wrap gap-3">
              {weights.map((w, i) => (
                <Field className="min-w-32 flex-1" key={i}>
                  <FieldLabel stacked>
                    Member {i + 1} weight · %
                    <Input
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
        {mode === "tape" && (
          <>
            <Field>
              <FieldLabel stacked>
                Start · Unix milliseconds
                <Input
                  name="start-ms"
                  inputMode="numeric"
                  value={start}
                  onChange={(e) => time(e.target.value)}
                />
              </FieldLabel>
            </Field>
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
              Use observations of the selected wallets. Later-sale policies require matching market
              and depth evidence. Nothing is fetched to fill gaps.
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
      </FieldSet>
      {(issue || s.check.error || s.review.error || s.commit.error) && (
        <Alert id="shared-error">
          {issue || s.commit.error?.message || s.review.error?.message || s.check.error?.message}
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
