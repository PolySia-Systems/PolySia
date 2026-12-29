import type { VisitLink } from "@/workspace/navigation"
import { PageHeading } from "@/workspace/page-tools"
import { ArrowLeft, ChevronRight, Plus, Layers } from "lucide-react"
import { memberSummary } from "@/domain/run"
import { Field, FieldLabel } from "@/components/ui/field"
import { memberLabel, pairName } from "./model/decision"
import { WalletReference } from "@/financial/identity"
import { walletSet } from "@/domain/wallet"
import { utc } from "@/platform/format/time"
import { Input } from "@/components/ui/input"
import { Button, buttonVariants } from "@/components/ui/button"
import { useRef } from "react"
import { ItemGroup, Item } from "@/components/ui/item"
import { ReadFailure, EmptyPage, Pages } from "@/components/controls"
import { ControlNotices } from "@/workspace/control-notices"
import { WorkspaceNotice } from "@/workspace/shell"
import { Alert } from "@/components/ui/alert"
import { OfflineReport } from "@/financial/report"
import {
  usePage,
  type Browse,
  useReportOffline,
  useStart,
  useAccount,
  useList,
  useStepHistory,
  type Steps,
} from "./state/use-accounts"
import { Start } from "./ui/start"
import { Detail } from "./ui/detail"

function Account({
  id,
  steps,
  verifiedStart,
}: {
  id: string
  steps: Steps
  verifiedStart: boolean
}) {
  const query = useAccount(id, verifiedStart)
  const offline = useReportOffline() || query.isPaused
  return (
    <>
      {offline ? (
        <OfflineReport />
      ) : (
        query.isPending && <p role="status">Reading shared account…</p>
      )}
      {query.error && (
        <ReadFailure
          error={query.error}
          retained={!!query.data}
          pending={query.isFetching}
          retry={() => query.refetch({ cancelRefetch: false })}
        />
      )}
      {query.data && (
        <Detail
          run={query.data}
          steps={steps}
          blocked={offline || !!query.error || query.isFetching}
          refresh={() => query.refetch()}
        />
      )}
    </>
  )
}
export default function Shared({
  builder,
  id,
  open,
  back,
  origin,
  active,
  visit,
  directory,
  remember,
  resume,
}: Browse & {
  builder?: VisitLink
  id?: string
  open: (id: string) => void
  back: () => void
  origin?: string
  active: boolean
  visit: string
  resume: () => void
}) {
  const filterInput = useRef<HTMLInputElement>(null)
  const paging = usePage({ directory, remember }, active && !id ? visit : undefined)
  const { text: reference, lookup, exactId: exact } = paging
  const offline = useReportOffline()
  const list = useList(paging.cursor, active && !id)
  const wallets = walletSet(
    list.data?.accounts.flatMap((r) => Object.values(r.members).map((m) => m.leader)) ?? []
  )
  const matches = list.data?.accounts.filter((row) =>
    [
      row.id,
      row.mode === "joint_shadow_forward" ? "forward" : "replay",
      ...Object.values(row.members).flatMap((member) => [member.name, member.leader]),
    ].some((value) => value.toLowerCase().includes(lookup))
  )
  const state = useStart(active && !id)
  const steps = useStepHistory()
  return (
    <div hidden={!active} className="wrap-anywhere">
      <ControlNotices activity={steps.activity} mode="Shared" visible={id} open={open} />
      {state.pending && (!active || id) && !state.commit.isPending && (
        <WorkspaceNotice>
          <Alert>
            Shared start unconfirmed · {state.pending.request.shared_account_id}
            <Button onClick={resume}>Review shared start</Button>
          </Alert>
        </WorkspaceNotice>
      )}
      {Object.values(steps.unconfirmed).map(
        (command) =>
          (!active || command.shared_account_id !== id) && (
            <WorkspaceNotice key={command.step_id}>
              <Alert>
                Replay step unconfirmed · {command.step_id} · Account {command.shared_account_id}
                <Button onClick={() => open(command.shared_account_id)}>Review Replay step</Button>
              </Alert>
            </WorkspaceNotice>
          )
      )}
      {active && id && (
        <>
          <Button variant="ghost" className="mb-3" onClick={back}>
            <ArrowLeft aria-hidden className="rtl:-scale-x-100" />
            Back to {origin ?? "shared accounts"}
          </Button>
          <Account key={id} id={id} steps={steps} verifiedStart={state.found === id} />
        </>
      )}
      <div hidden={!!id}>
        <div className="mb-3">
          <PageHeading title="Forward & Replay" count={matches?.length} />
          <p className="mt-1 text-caption text-muted-foreground">
            Shadow simulations · Two strategies share one cash balance. Independent runs stay
            separate.
          </p>
        </div>
        <div className="grid gap-6 grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] items-start @max-[58rem]:grid-cols-1">
          <section className="@container grid gap-2 content-start min-w-0 text-sm">
            <h2 className="flex items-center gap-2 min-h-12 text-base border-b">
              <Layers aria-hidden className="size-4 text-primary" />
              Shared accounts
            </h2>
            {active && !id && offline && (
              <Alert>
                Offline. Account states may be out of date. Reconnect to verify accounts and saved
                drafts.
              </Alert>
            )}
            {!offline && list.data && (list.isFetching || list.isPaused || list.error) && (
              <p role="status">
                Last verified account states. Open a report to check current permissions.
              </p>
            )}
            <form
              className="flex items-end gap-2 flex-wrap"
              onSubmit={(e) => {
                e.preventDefault()
                if (exact) open(lookup)
              }}
            >
              <Field className="min-w-[min(100%,13rem)] flex-1">
                <FieldLabel stacked>
                  Shared account ID, name or wallet
                  <Input
                    ref={filterInput}
                    name="account-reference"
                    required
                    spellCheck={false}
                    autoComplete="off"
                    placeholder="Try Forward or Replay…"
                    value={reference}
                    onChange={(e) => paging.filter(e.target.value)}
                  />
                </FieldLabel>
              </Field>
              <Button type="submit" variant="outline" disabled={!exact}>
                Open account
              </Button>
              {(!!list.data?.accounts.length || !!list.data?.next_cursor) && (
                <Button
                  type="button"
                  className="text-primary px-2"
                  variant="ghost"
                  onClick={() => document.getElementById("shared-start")?.focus()}
                >
                  <Plus aria-hidden /> New simulation
                </Button>
              )}
            </form>
            {list.error && (
              <ReadFailure
                error={list.error}
                resultsId="shared-results"
                retained={!!list.data}
                pending={list.isFetching}
                retry={() => list.refetch({ cancelRefetch: false })}
              />
            )}
            <p
              id="shared-results"
              role="status"
              tabIndex={-1}
              className="bg-muted px-3 py-2 text-caption text-muted-foreground font-medium tabular-nums empty:hidden"
            >
              {list.isPending
                ? "Reading accounts…"
                : list.data
                  ? `Page ${paging.page} · ${matches?.length} matching ${matches?.length === 1 ? "account" : "accounts"}`
                  : "Accounts unavailable"}
            </p>
            {list.data && !list.error && !list.isFetching && !matches?.length && (
              <EmptyPage
                records={list.data.accounts.length}
                page={paging.page}
                next={list.data.next_cursor}
                clear={() => {
                  paging.filter("")
                  filterInput.current?.focus()
                }}
                title="No shared accounts yet"
              >
                New Forward and Replay accounts will appear here.
              </EmptyPage>
            )}
            {!!matches?.length && (
              <ItemGroup className="gap-0 divide-y border-y">
                {matches.map((row) => (
                  <Item key={row.id}>
                    <Button
                      variant="plain"
                      className="w-full grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1.5 px-3 py-3 hover:bg-surface text-start font-normal focus-visible:-outline-offset-2"
                      id={active && !id ? "row-" + row.id : undefined}
                      onClick={() => open(row.id)}
                    >
                      <strong className="text-sm font-semibold">
                        <span className="text-primary">
                          {row.mode === "joint_shadow_forward" ? "Forward" : "Replay"}
                        </span>{" "}
                        · {pairName(row.members)}
                      </strong>
                      <ChevronRight className="text-primary rtl:-scale-x-100" aria-hidden />
                      <span className="col-span-full text-caption text-muted-foreground tabular-nums">
                        {row.mode === "joint_shadow_forward" ? "Public trades" : "Recorded trades"}{" "}
                        · Started {utc(row.start_ms)} ·{" "}
                        {row.restore_hold
                          ? "Restore hold"
                          : row.supervised === null
                            ? "Manual steps"
                            : row.supervised
                              ? "Monitoring requested"
                              : "Monitoring off"}
                      </span>
                      {Object.entries(row.members).map(([key, member]) => (
                        <span
                          key={key}
                          className="col-span-full grid gap-x-2 gap-y-1 @min-[26rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] text-caption text-body"
                        >
                          <span>
                            {memberLabel(key, row.members)} ·{" "}
                            <WalletReference wallets={wallets} address={member.leader} abbreviate />
                          </span>
                          <span
                            className={
                              "@min-[26rem]:text-end " +
                              (row.interrupted?.[key] !== undefined || row.restore_hold
                                ? "text-warning"
                                : "")
                            }
                          >
                            {memberSummary(row, key)}
                          </span>
                        </span>
                      ))}
                      <span className="col-span-full font-mono text-xs text-muted-foreground">
                        {row.id}
                      </span>
                    </Button>
                  </Item>
                ))}
              </ItemGroup>
            )}
            <Pages
              resultsId="shared-results"
              paging={paging}
              next={list.data?.next_cursor}
              labels={["Previous page", "Next page"]}
            />
          </section>
          <Start
            s={state}
            open={open}
            builder={
              builder && (
                <a {...builder} className={buttonVariants()}>
                  Open Builder
                </a>
              )
            }
          />
        </div>
      </div>
    </div>
  )
}
