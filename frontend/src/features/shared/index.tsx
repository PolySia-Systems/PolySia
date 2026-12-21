import { Field, FieldLabel } from "@/components/ui/field"
import { memberLabel, pairName } from "./model/decision"
import { WalletReference } from "@/financial/identity"
import { walletSet } from "@/domain/wallet"
import { utc } from "@/platform/format/time"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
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
    [row.id, ...Object.values(row.members).flatMap((member) => [member.name, member.leader])].some(
      (value) => value.toLowerCase().includes(lookup)
    )
  )
  const state = useStart(active && !id)
  const steps = useStepHistory()
  return (
    <div hidden={!active} className="max-w-6xl mx-auto wrap-anywhere">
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
          <Button variant="ghost" className="mb-4" onClick={back}>
            Back to {origin ?? "shared accounts"}
          </Button>
          <Account key={id} id={id} steps={steps} verifiedStart={state.found === id} />
        </>
      )}
      <div hidden={!!id}>
        <h1 className="mb-6">Forward & Replay</h1>
        <div className="grid gap-8 grid-cols-2 items-start @max-[58rem]:grid-cols-1">
          <section className="grid gap-3 content-start text-sm min-w-0">
            <h2>Shared accounts</h2>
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
              <Field className="grow">
                <FieldLabel stacked>
                  Shared account ID or name on this page · Wallet
                  <Input
                    ref={filterInput}
                    name="account-reference"
                    required
                    autoComplete="off"
                    placeholder="Filter by name or enter the full ID"
                    value={reference}
                    onChange={(e) => paging.filter(e.target.value)}
                  />
                </FieldLabel>
              </Field>
              <Button type="submit" variant="outline" disabled={!exact}>
                Open account
              </Button>
            </form>
            <Button
              className="justify-self-start"
              variant="ghost"
              onClick={() => document.getElementById("shared-start")?.focus()}
            >
              New simulation
            </Button>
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
              className="text-muted-foreground empty:hidden"
            >
              {list.isPending
                ? "Reading accounts…"
                : list.data
                  ? `Page ${paging.page} · ${matches?.length} matching accounts`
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
                Choose two saved drafts to review a simulation.
              </EmptyPage>
            )}
            {!!matches?.length && (
              <ItemGroup>
                {matches.map((row) => (
                  <Item key={row.id}>
                    <Button
                      variant="record"
                      className="w-full"
                      id={"row-" + row.id}
                      onClick={() => open(row.id)}
                    >
                      <strong>
                        {row.mode === "joint_shadow_forward" ? "Forward" : "Replay"} ·{" "}
                        {pairName(row.members)}
                      </strong>
                      <span>
                        Shadow · {utc(row.start_ms)} ·{" "}
                        {row.restore_hold
                          ? "Restore hold"
                          : row.supervised === null
                            ? "Manual steps"
                            : row.supervised
                              ? "Monitoring requested"
                              : "Monitoring off"}
                      </span>
                      {Object.entries(row.members).map(([key, member]) => (
                        <span key={key}>
                          {memberLabel(key, row.members)} ·{" "}
                          <WalletReference wallets={wallets} address={member.leader} abbreviate /> ·{" "}
                          {row.paused[key]
                            ? "Entries paused"
                            : row.interrupted?.[key] !== undefined
                              ? "Entries held"
                              : "Entries allowed"}
                          {row.interrupted?.[key] !== undefined && " · Read interrupted"}
                        </span>
                      ))}
                      <span className="text-caption text-muted-foreground">{row.id}</span>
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
          <Start s={state} open={open} />
        </div>
      </div>
    </div>
  )
}
