import { Exposure } from "./exposure"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { ExactEvidence } from "@/financial/report"
import { Input } from "@/components/ui/input"
import { Alert } from "@/components/ui/alert"
import { policies, sameAmount, exact } from "@/domain/strategy"
import type { StartState, Input as Request, Pair } from "../state/use-accounts"

const modes = { forward: "Shared Forward", recorded: "Recorded window", tape: "Replay JSON" }
type Mode = keyof typeof modes
export function Start({ s, open }: { s: StartState; open: (id: string) => void }) {
  const [mode, setMode] = useState<Mode>("forward")
  const [chosen, select] = useState(["", ""])
  const [cash, setCash] = useState("")
  const [cap, setCap] = useState("")
  const [source, setSource] = useState("")
  const [window, choose] = useState("")
  const [tape, load] = useState("")
  const [start, time] = useState("")
  const [record, save] = useState<Awaited<ReturnType<typeof s.check.run>>>()
  const [issue, warn] = useState("")
  const drafts = s.drafts.data ?? []
  const pair = chosen.map((id) => drafts.find((d) => d.id === id))
  const reviewed = s.proposal
  const windows = record?.run === source ? record : undefined
  const locked = !!s.pending || s.commit.isPending || s.review.isPending || s.check.isPending
  const forward = mode === "forward"
  const stale =
    reviewed && pair.some((d) => !d || d.revision !== reviewed.review.members[d.id]?.revision)
  function prepare() {
    const [a, b] = pair
    if (!a || !b || a.id === b.id) return warn("Choose two different saved drafts.")
    if (!/^\d{1,7}(\.\d{1,2})?$/.test(cash) || exact(cash) <= 0n)
      return warn("Choose positive shared cash with up to two decimals.")
    if (
      forward &&
      (!/^\d{1,7}(\.\d{1,2})?$/.test(cap) ||
        exact(cap) > exact(cash) ||
        [a, b].some((d) => exact(d.entry_usd) > exact(cap) || d.policy !== "exit_on_later_sale"))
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
    const base = {
      shared_account_id: crypto.randomUUID(),
      drafts: [
        [a.id, a.revision],
        [b.id, b.revision],
      ] as Request["drafts"],
      cash,
    }
    const request: Request = forward
      ? { ...base, asset_cap_usd: cap }
      : mode === "recorded"
        ? { ...base, source, window }
        : { ...base, start_ms: Number(start), tape }
    void s.review.run({ request, pair: [a, b] as Pair })
  }
  return (
    <section className="grid gap-4 text-sm min-w-0">
      <h2 id="shared-start" tabIndex={-1}>
        Start a shared simulation
      </h2>
      <p>
        Two saved drafts draw from one pool of simulated USD. Separate independent runs are
        excluded.
      </p>
      <fieldset
        disabled={locked || !!reviewed}
        className="grid gap-4 min-w-0"
        onChange={() => warn("")}
      >
        <div className="flex flex-wrap gap-2">
          {(Object.keys(modes) as Mode[]).map((key) => (
            <Button
              variant={mode === key ? "default" : "outline"}
              aria-pressed={mode === key}
              key={key}
              onClick={() => {
                setMode(key)
                warn("")
              }}
            >
              {modes[key]}
            </Button>
          ))}
        </div>
        {[0, 1].map((i) => (
          <div key={i} className="grid gap-1 min-w-0">
            <label>
              Member {i + 1}
              <select
                className="block border rounded-lg bg-surface min-h-target px-3 w-full"
                value={chosen[i]}
                onChange={(e) =>
                  select(chosen.map((value, k) => (k === i ? e.target.value : value)))
                }
              >
                <option value="">Choose a saved draft</option>
                {drafts.map((d) => (
                  <option
                    key={d.id}
                    value={d.id}
                    disabled={
                      d.id === chosen[1 - i] || (forward && d.policy !== "exit_on_later_sale")
                    }
                  >
                    {d.name} · {d.entry_usd} USD · r{d.revision} · {d.id}
                  </option>
                ))}
              </select>
            </label>
            {pair[i] && (
              <p>
                {pair[i].address} · {policies[pair[i].policy]} · {pair[i].budget_usd} USD budget
              </p>
            )}
          </div>
        ))}
        {forward && (
          <p>Forward needs two later-sale drafts. Create or duplicate drafts in Builder.</p>
        )}
        <div className="grid grid-cols-2 gap-3 @max-[32rem]:grid-cols-1">
          <label>
            Shared cash · USD
            <Input inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} />
          </label>
          {forward && (
            <label>
              Per outcome · USD
              <Input inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />
            </label>
          )}
        </div>
        {mode === "recorded" && (
          <>
            <label>
              Independent run ID
              <Input
                value={source}
                onChange={(e) => {
                  setSource(e.target.value)
                  choose("")
                }}
              />
            </label>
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
                {windows.windows.map((w) => (
                  <label key={w.digest} className="block py-2">
                    <input
                      type="radio"
                      name="window"
                      checked={window === w.digest}
                      onChange={() => choose(w.digest)}
                    />{" "}
                    {w.count} observations · {new Date(w.first_ms).toISOString()} to{" "}
                    {new Date(w.last_ms).toISOString()} · {w.coverage.scope} · {w.digest}
                  </label>
                ))}
              </>
            )}
          </>
        )}
        {mode === "tape" && (
          <>
            <label>
              Start · Unix milliseconds
              <Input inputMode="numeric" value={start} onChange={(e) => time(e.target.value)} />
            </label>
            <label>
              Recorded JSON · up to 64 observations, 256 KiB
              <textarea
                className="rounded-lg border min-h-32 p-3 w-full font-mono"
                value={tape}
                onChange={(e) => load(e.target.value)}
              />
            </label>
            <p>
              Use observations of the selected wallets. Later-sale policies require matching market
              and depth evidence. Nothing is fetched to fill gaps.
            </p>
          </>
        )}
        {!reviewed && (
          <Button onClick={prepare}>
            {s.review.isPending ? "Checking terms…" : "Review shared simulation"}
          </Button>
        )}
      </fieldset>
      {(issue || s.check.error || s.review.error || s.commit.error) && (
        <Alert>
          {issue || s.commit.error?.message || s.review.error?.message || s.check.error?.message}
        </Alert>
      )}
      {reviewed && (
        <div className="rounded-panel p-4 border bg-surface grid gap-2">
          <h3>
            {modes[mode]} · {reviewed.review.cash} simulated USD
          </h3>
          <p>Account {reviewed.review.shared_account_id}</p>
          <p>Keep this ID. After an interruption, open it before starting another simulation.</p>
          {Object.entries(reviewed.review.members).map(([id, m]) => (
            <p key={id}>
              {m.name} · revision {m.revision} · {m.entry_usd} USD per entry · {id} · {m.leader}
            </p>
          ))}
          <p>
            {reviewed.review.leaders === 1
              ? "Both members follow one wallet. They can compete for the same outcome."
              : "Different wallets can still share event risk."}{" "}
          </p>
          {reviewed.review.asset_cap_usd && (
            <p>
              Limit per outcome · {reviewed.review.asset_cap_usd} simulated USD. Separate outcomes
              in one event do not share this limit.
            </p>
          )}
          {!reviewed.review.existing && <Exposure risk={reviewed.review.exposure} />}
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
                  s.commit.isPending ||
                  (!s.pending && (!!stale || !sameAmount(cash, reviewed.review.cash)))
                }
                onClick={() => s.commit.run({ intent: reviewed, dispatch: !s.pending })}
              >
                {s.pending ? "Check account" : "Start " + (forward ? "Forward" : "Replay")}
              </Button>
            )}
            {s.pending && s.retryable && (
              <Button
                disabled={s.commit.isPending || !!stale}
                onClick={() => s.commit.run({ intent: reviewed, dispatch: true })}
              >
                Retry identical start
              </Button>
            )}
            <Button variant="ghost" disabled={locked} onClick={s.clear}>
              {s.found ? "Prepare another" : "Edit terms"}
            </Button>
          </div>
        </div>
      )}
      {s.status && <p role="status">{s.status}</p>}
    </section>
  )
}
