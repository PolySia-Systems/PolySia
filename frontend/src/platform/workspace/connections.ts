import {
  accountSection,
  activityPeriod,
  connections,
  orderAttention,
  sendControl,
  changeConnection,
  connectAccount,
  requestLiveConnection,
  cancelLiveConnection,
  finishLiveConnection,
} from "@/generated/api/sdk.gen"
import type {
  AccountSectionData,
  Decision,
  Access,
  ConnectionPlan,
  ConnectionTicket,
} from "@/generated/api/types.gen"
import { policy, ReadError, UnverifiedScope } from "@/platform/transport/client"
import { snapshot } from "@/platform/transport/session"
import { instant, displayDeadline, validFillClock } from "@/domain/instant"
import { scaled, sourceUnit, signedScale } from "@/domain/amounts"

export type { Access, Decision, ConnectionPlan, ConnectionTicket }
export type Query = AccountSectionData["body"]

// The installed owner authenticates the normalized database instance. Echoing a
// foreign subject consistently across several endpoints does not prove that binding.
function verifyInstallation(lifetime?: string) {
  const session = snapshot()
  if (session.active) verify(!!session.target && lifetime?.replaceAll("-", "") === session.target)
}

function verifyLegs(
  trades: NonNullable<import("@/generated/api/types.gen").AccountSection["trades"]>
) {
  verify(new Set(trades.map((t) => JSON.stringify([t.trade, t.order]))).size === trades.length)
  for (const leg of trades) {
    if (leg.outside)
      verify(
        leg.outside === "resting_maker" &&
          leg.role === "MAKER" &&
          leg.state === "CONFIRMED" &&
          leg.transaction &&
          leg.condition &&
          !leg.receipt
      )
    if (leg.receipt) {
      verify(
        leg.state === "CONFIRMED" &&
          (leg.receipt.execution === "live" || leg.receipt.execution === "isolated") &&
          leg.role === "TAKER" &&
          (leg.side === "BUY" ||
            (!!leg.receipt.run &&
              !!leg.receipt.opening &&
              leg.receipt.opening !== leg.receipt.intent)) &&
          scaled(leg.receipt.fee) >= 0n
      )
    }
    const start = instant(leg.matched),
      finish = instant(leg.updated)
    verify(start !== undefined && finish !== undefined && start <= finish)
    verify(scaled(leg.shares) > 0n && scaled(leg.price) > 0n && scaled(leg.price) < sourceUnit)
  }
}

export async function period(
  body: import("@/generated/api/types.gen").PeriodSelection,
  signal: AbortSignal,
  row: Access
) {
  const started = performance.now()
  verifyInstallation(body.lifetime)
  const { data } = await activityPeriod({ ...policy(signal), body })
  signal.throwIfAborted()
  verifyInstallation(data.lifetime)
  const report = data.report
  const { interval, entries } = report
  const observed = instant(report.observed),
    verified = instant(data.verified_at),
    expires = instant(row.expires)
  const through = instant(report.through)
  verify(
    data.lifetime === body.lifetime &&
      data.wallet === row.wallet &&
      data.signer === row.signer &&
      data.revision === row.revision &&
      data.session === row.session &&
      interval.operation === row.operation
  )
  verifyContent(
    interval.snapshot === body.interval.snapshot &&
      interval.start === body.interval.start &&
      interval.end === body.interval.end &&
      interval.search === body.interval.search &&
      observed !== undefined &&
      verified !== undefined &&
      expires !== undefined &&
      through !== undefined &&
      through <= observed &&
      BigInt(interval.end - 1) * 1000000000n <= through &&
      report.complete === (report.reason === "terminal") &&
      entries.length === report.records + report.corrections &&
      report.totals.reduce((n, t) => n + t.records, 0) === report.records
  )
  const signer = instant(data.signer_observed)
  verifyContent(signer !== undefined && signer <= verified && signer >= observed)
  verifyLegs(data.trades)
  const cash = report.cash
  if (cash) {
    verifyContent(
      report.complete &&
        !interval.search.trim() &&
        data.signer_covered &&
        !data.trades.length &&
        cash.basis === "reported_cash_only" &&
        cash.opening_records > 0 &&
        scaled(cash.closing_usdc) - scaled(cash.opening_usdc) === signedScale(cash.change_usdc) &&
        signedScale(cash.change_usdc) - signedScale(cash.external_usdc) === scaled(cash.income_usdc)
    )
  }
  const valuation = report.valuation
  if (valuation) {
    const v = valuation
    verifyContent(
      !cash &&
        report.complete &&
        !report.corrections &&
        !interval.search.trim() &&
        data.signer_covered &&
        data.trades.every((leg) => leg.state === "CONFIRMED" && leg.side === "BUY") &&
        BigInt(interval.end - 1) * 1000000000n === through &&
        v.basis === "unchanged_open_inventory" &&
        v.opening_records > v.holdings.length &&
        v.holdings.length > 0 &&
        v.holdings.length <= 4 &&
        new Set(v.holdings.map((h) => h.asset)).size === v.holdings.length
    )
    let opening = scaled(v.opening_cash_usdc) * sourceUnit
    let closing = scaled(v.closing_cash_usdc) * sourceUnit
    for (const h of v.holdings) {
      const shares = scaled(h.shares)
      verifyContent(
        shares > 0n &&
          scaled(h.entry_cost_usdc) > 0n &&
          scaled(h.entry_fees_usdc) >= 0n &&
          scaled(h.opening_price) <= sourceUnit &&
          scaled(h.closing_price) <= sourceUnit
      )
      opening += shares * scaled(h.opening_price)
      closing += shares * scaled(h.closing_price)
    }
    let external = 0n
    let income = 0n
    for (const { event } of entries) {
      verifyContent(event.amount_usdc !== null && !event.side && !event.asset && !event.condition)
      const amount = scaled(event.amount_usdc)
      if (event.kind === "DEPOSIT") external += amount
      else if (event.kind === "WITHDRAWAL") external -= amount
      else income += amount
    }
    verifyContent(
      external === signedScale(v.external_usdc) &&
        income === scaled(v.income_usdc) &&
        scaled(v.closing_cash_usdc) - scaled(v.opening_cash_usdc) === external + income &&
        opening === scaled(v.opening_usdc) * sourceUnit &&
        closing === scaled(v.closing_usdc) * sourceUnit &&
        closing - opening === (external + signedScale(v.net_usdc)) * sourceUnit &&
        signedScale(v.net_usdc) === income + signedScale(v.unrealized_change_usdc)
    )
  }
  const versions = new Map<string, number>()
  const totals = new Map<string, { records: number; amount: bigint | null }>()
  for (const entry of entries) {
    const stamp = instant(entry.event.occurred),
      at = instant(entry.observed)
    verifyContent(
      stamp !== undefined &&
        stamp >= BigInt(interval.start) * 1000000000n &&
        stamp < BigInt(interval.end) * 1000000000n &&
        at !== undefined &&
        at <= observed
    )
    const { reference, kind, side, amount_usdc: amount } = entry.event
    const newer = versions.get(reference)
    verifyContent(
      entry.current === (newer === undefined) &&
        (newer === undefined || entry.version === newer - 1)
    )
    versions.set(reference, entry.version)
    if (entry.current) {
      const key = JSON.stringify([kind, side])
      const total = totals.get(key) ?? { records: 0, amount: 0n }
      total.records++
      total.amount =
        amount === null || total.amount === null ? null : total.amount + signedScale(amount)
      totals.set(key, total)
    }
  }
  for (const { kind, side, records, amount_usdc } of report.totals) {
    const key = JSON.stringify([kind, side])
    const total = totals.get(key)
    verifyContent(
      total &&
        total.records === records &&
        total.amount === (amount_usdc === null ? null : signedScale(amount_usdc))
    )
    totals.delete(key)
  }
  const until = displayDeadline(started, verified, expires, observed)
  verifyContent(
    versions.size === report.records &&
      [...versions.values()].every((version) => version === 1) &&
      !totals.size &&
      performance.now() < until
  )
  return { data, until }
}

export async function readControl(signal: AbortSignal) {
  const started = performance.now()
  const { data } = await sendControl(policy(signal))
  // Allow the longest Operations refresh (60 s) and one request timeout.
  return { ...data, validUntil: started + 75000 }
}

export async function outstanding(signal: AbortSignal) {
  const started = performance.now()
  const { data } = await orderAttention(policy(signal))
  verifyInstallation(data.snapshot?.lifetime)
  verify(!data.snapshot || data.pending === !!data.snapshot.priority)
  const sale = data.snapshot?.priority?.sale_shares
  if (sale !== undefined)
    verify(scaled(sale) > 0n && scaled(data.snapshot!.priority!.reserve) === 0n)
  const work = data.snapshot?.work ?? []
  verify(new Set(work.map((row) => row.wallet)).size === work.length)
  for (const row of work) {
    verify(
      row.status !== "current" ||
        (row.through_ms !== null && row.strategies !== null && row.leaders !== null)
    )
    const sample = row.recent
    if (sample)
      verify(
        validFillClock(sample) &&
          Number.isFinite(Date.parse(sample.first)) &&
          sample.accepted_us <= sample.terminal_us &&
          (sample.count !== 1 || Number(sample.median_us) === sample.accepted_us) &&
          Date.parse(sample.latest) >= Date.parse(sample.first) &&
          sample.count >= 20 === (sample.p95_us !== null) &&
          /^[0-9]+(?:[.]5)?$/.test(sample.median_us) &&
          (sample.prior_dispatches !== null || sample.count === 1) &&
          (sample.observation_ms === null || sample.observation_ms >= 0) &&
          (sample.admission_ms === null ||
            (sample.observation_ms !== null && sample.admission_ms >= sample.observation_ms))
      )
  }
  const expiry = data.snapshot?.read_expires
  const observed = instant(data.snapshot?.observed ?? "")
  const end = instant(expiry ?? "")
  // Optional reminders must never obscure a pending order or extend a read grant.
  const readDeadline =
    observed !== undefined && end !== undefined && end > observed
      ? displayDeadline(started, observed, end)
      : undefined
  return { ...data, readDeadline, validUntil: started + 30000 }
}

export async function requestSigner(body: ConnectionPlan) {
  verifyInstallation(body.lifetime)
  const { data } = await requestLiveConnection({ ...policy(), body })
  verify(data.operation === body.operation && data.request && data.expires_ms > 0)
  return data
}

export async function cancelSigner(body: ConnectionTicket) {
  const { data } = await cancelLiveConnection({ ...policy(), body })
  verify(data.operation === body.operation && data.request === body.request)
}

export async function finishSigner(body: ConnectionTicket) {
  const { data } = await finishLiveConnection({ ...policy(undefined, 32000), body })
  verify(
    data.account.operation === body.operation &&
      data.account.status === "readable" &&
      !data.account.delegation &&
      !data.account.paused &&
      instant(data.observed) !== undefined
  )
  return data.account
}

export async function connect(
  lifetime: string,
  operation: string,
  replace?: Access,
  delegated = false,
  hours = 1
) {
  const { data } = await connectAccount({
    ...policy(undefined, 115000),
    body: {
      lifetime,
      operation,
      delegated,
      ...(hours !== 1 ? { hours } : {}),
      ...(replace
        ? {
            replace: {
              lifetime,
              session: replace.session,
              wallet: replace.wallet,
              revision: replace.revision,
            },
          }
        : {}),
    },
  })
  verify(
    data.account.operation === operation &&
      !!data.account.delegation === delegated &&
      data.account.status === "readable" &&
      (!replace ||
        (data.account.wallet === replace.wallet && data.account.revision > replace.revision)) &&
      instant(data.observed) !== undefined
  )
  return data.account
}

export function pageConflict(error: unknown) {
  return error instanceof ReadError && error.status === 409
}

export function duplicate(error: unknown) {
  return error instanceof ReadError ? error.existingConnection : undefined
}

export function scopeLost(error: unknown) {
  return (
    error instanceof UnverifiedScope ||
    (error instanceof ReadError && (error.status === 403 || error.status === 409))
  )
}
function verify(ok: unknown): asserts ok {
  if (!ok) throw new UnverifiedScope("Account evidence changed. Check access again.")
}
// A different report for the same verified owner invalidates the file,
// without by itself revoking permission to view the account.
function verifyContent(ok: unknown): asserts ok {
  if (!ok) throw new ReadError("Statement changed. Review the current evidence.")
}
export async function offers(signal: AbortSignal) {
  const started = performance.now()
  const { data } = await connections(policy(signal))
  verifyInstallation(data.lifetime)
  verify(new Set(data.accounts.map((a) => a.wallet)).size === data.accounts.length)
  if (data.outstanding || data.more_outstanding !== undefined) {
    verify(data.mode === "provider" && data.outstanding && data.more_outstanding !== undefined)
    verify(new Set(data.outstanding.map((r) => r.intent)).size === data.outstanding.length)
    verify(!data.more_outstanding || data.outstanding.length === 64)
    for (const order of data.outstanding)
      if (order.sale_shares !== undefined)
        verify(scaled(order.sale_shares) > 0n && scaled(order.reserve) === 0n)
  }
  const verified = instant(data.verified_at)
  verify(verified !== undefined)
  const accounts = data.accounts.map((account) => {
    const end = instant(account.expires)
    verify(end !== undefined)
    if (account.delegation || account.upstream_expiry) {
      const deadline = account.upstream_expiry && instant(account.upstream_expiry)
      verify(account.delegation && deadline && deadline >= end)
    }
    if (account.status === "readable")
      verify(account.operation && account.revision > 0 && end > verified)
    return {
      ...account,
      label: account.nickname ?? account.label,
      deadline: displayDeadline(started, verified, end),
    }
  })
  const signing = (data.signing ?? []).map((proof) => {
    const row = accounts.find((a) => a.wallet === proof.wallet && a.session === proof.session)
    verify(
      data.execution === "live" &&
        row?.status === "readable" &&
        !row.delegation &&
        !row.paused &&
        proof.expires_ms <= Date.parse(row.expires) &&
        (!proof.future || (proof.automatic && !proof.manual)) &&
        scaled(proof.maximum) >= scaled(proof.per_order) &&
        scaled(proof.maximum) >= scaled(proof.fees)
    )
    return {
      ...proof,
      deadline: displayDeadline(started, verified, BigInt(proof.expires_ms) * 1000000n),
    }
  })
  verify(new Set(signing.map((s) => s.wallet)).size === signing.length)
  return { ...data, accounts, signing }
}

export async function decide(body: Decision) {
  const { data } = await changeConnection({ ...policy(), body })
  verify(
    data.operation === body.operation &&
      data.wallet === body.wallet &&
      data.session === body.session &&
      data.revision > body.revision &&
      (body.action !== "rename" || data.nickname === body.label)
  )
  return data
}
export async function section(query: Query, signal: AbortSignal, expires: string) {
  const started = performance.now()
  verifyInstallation(query.lifetime)
  const { data } = await accountSection({ ...policy(signal), body: query })
  verifyInstallation(data.lifetime)
  verify(
    data.wallet === query.wallet &&
      data.lifetime === query.lifetime &&
      data.revision === query.revision &&
      data.session === query.session &&
      data.section === query.section
  )
  const { source, balance, available, coverage } = data
  if (data.allowances)
    verify(
      data.section === "funds" &&
        balance !== null &&
        data.allowances.covering_cash <= data.allowances.reported &&
        (scaled(balance) > 0n || data.allowances.covering_cash === 0)
    )
  const next = data.next_pages ?? []
  verify(new Set(next.map((link) => link.feed)).size === next.length)
  verify(
    next.every(
      (link) =>
        link.index === (query.more?.index ?? 0) + 1 &&
        (query.more
          ? link.feed === query.more.feed && link.token !== query.more.token
          : link.feed === "trades"
            ? query.section === "history"
            : query.section === "positions")
    )
  )
  if (query.more) {
    const { feed, token, index } = query.more
    verify(
      data.resumed?.token === token &&
        data.resumed.index === index &&
        data.resumed.feed === feed &&
        coverage === "partial" &&
        data.reached_end !== undefined &&
        (!data.reached_end || !next.length) &&
        (feed === "trades"
          ? data.trades && data.movements?.length === 0
          : data.positions?.every((row) => row.state === feed))
    )
  } else verify(!data.resumed && data.reached_end === undefined)
  // Age and permission come from one server clock. Charge the entire round trip.
  const observed = instant(data.observed),
    verified = instant(data.verified_at),
    end = instant(expires)
  verify(observed !== undefined && verified !== undefined && end !== undefined && end > verified)
  const age = verified - observed
  if (coverage === "complete") verify(age >= 0n && age < 30000000000n)
  const validUntil = displayDeadline(started, verified, end, observed)
  verify(new Set(data.holdings.map((h) => h.asset)).size === data.holdings.length)
  verify((data.section === "positions" && coverage === "complete") || data.holdings.length === 0)
  verify((data.section === "history" && coverage === "complete") === (data.history_count !== null))
  if (data.movements || data.trades || data.signer_covered !== undefined) {
    const { movements, trades, signer_covered } = data
    verify(data.section === "history" && movements && trades && signer_covered !== undefined)
    verify(new Set(movements.map((m) => m.reference)).size === movements.length)
    if (!data.activity_window)
      verify(
        !query.page && (data.history_count === null || movements.length === data.history_count)
      )
    verify(movements.every((m) => instant(m.occurred) !== undefined))
    if (data.activity_window) {
      const { through, reason, changes, index, records, corrections, snapshot } =
        data.activity_window
      const count = (total: number) => Math.min(100, Math.max(0, total - index * 100))
      verify(
        index === (query.page?.index ?? 0) &&
          (!query.page || snapshot === query.page.snapshot) &&
          movements.length === count(records) &&
          changes.length === count(corrections) &&
          (data.history_count === null || records === data.history_count)
      )
      const cutoff = instant(through)
      verify(cutoff !== undefined && cutoff <= verified)
      verify((reason === "terminal") === (coverage === "complete"))
      verify(
        changes.every(
          ({ observed, prior, current }) =>
            instant(observed) !== undefined &&
            prior.reference === current.reference &&
            prior.transaction === current.transaction &&
            prior.occurred === current.occurred &&
            prior.asset === current.asset &&
            prior.side === current.side &&
            prior.kind === current.kind
        )
      )
    }
    verifyLegs(trades)
  }
  if (
    data.positions ||
    data.closed_covered !== undefined ||
    data.redeemable_covered !== undefined ||
    data.portfolio_usdc !== undefined
  ) {
    const { positions } = data
    verify(data.section === "positions" && positions && data.closed_covered !== undefined)
    verify(new Set(positions.map((r) => r.state + "/" + r.asset)).size === positions.length)
    verify(positions.every((p) => p.state === "CLOSED" || scaled(p.shares) >= 0n))
    if (!query.more) {
      verify(
        !next.some((link) =>
          link.feed === "OPEN"
            ? coverage === "complete"
            : link.feed === "REDEEMABLE"
              ? data.redeemable_covered
              : data.closed_covered
        )
      )
      if (coverage === "complete" || data.redeemable_covered)
        verify(new Set(positions.map((r) => r.asset)).size === positions.length)
    }
    if (coverage === "complete") {
      const open = positions.filter((r) => r.state === "OPEN")
      verify(
        open.length === data.holdings.length &&
          open.every(
            (r, i) => r.asset === data.holdings[i].asset && r.shares === data.holdings[i].shares
          )
      )
    }
  }
  const capacity = data.order_limits
  if (capacity) {
    verify(
      data.section === "funds" &&
        data.closed_only === false &&
        data.allowances?.reported === 4 &&
        data.allowances.covering_cash === 4 &&
        source &&
        data.orders &&
        coverage !== "missing" &&
        scaled(capacity.available) + scaled(capacity.unposted) + scaled(source.reserved) ===
          scaled(source.cash) &&
        scaled(capacity.debit_limit) <= scaled(capacity.available) &&
        ((capacity.instructions_left > 0 && capacity.restriction === "open") ||
          scaled(capacity.debit_limit) === 0n) &&
        new Set(capacity.uncommitted_shares.map((r) => r.asset)).size ===
          capacity.uncommitted_shares.length &&
        capacity.uncommitted_shares.every((r) => scaled(r.shares) >= 0n)
    )
  }
  if (query.section === "funds" && coverage !== "missing" && source) {
    verify(
      source &&
        source.wallet === query.wallet &&
        source.session === query.session &&
        source.observed === data.observed &&
        source.cash === balance
    )
    if (coverage === "complete" || (data.closed_only !== undefined && data.orders !== null)) {
      verify(data.orders !== null && data.sell_commitments !== null)
      const sells = new Map<string, bigint>()
      let total = 0n
      for (const order of data.orders) {
        if (order.outside)
          verify(
            order.outside === "resting_order" && ["GTC", "GTD"].includes(order.terms?.kind ?? "")
          )
        const price = scaled(order.price),
          remaining = scaled(order.original) - scaled(order.matched)
        verify(price > 0n && price < sourceUnit && remaining > 0n)
        if (order.terms) {
          const terms = order.terms
          const created = instant(terms.created)
          const end = terms.expires === null ? null : instant(terms.expires)
          verify(created !== undefined && (end === null || (end !== undefined && end > created)))
          verify(remaining === scaled(terms.remaining))
          verify(
            order.side === "BUY"
              ? terms.unit === "pUSD" && scaled(terms.committed) * sourceUnit === price * remaining
              : terms.unit === "shares" && scaled(terms.committed) === remaining
          )
        }
        if (order.side === "BUY") total += price * remaining
        else sells.set(order.asset, (sells.get(order.asset) ?? 0n) + remaining)
      }
      verify(Object.keys(data.sell_commitments).length === sells.size)
      for (const [asset, value] of Object.entries(data.sell_commitments))
        verify(sells.get(asset) === scaled(value))
      const reserved = scaled(source.reserved)
      verify(total === reserved * sourceUnit)
      if (data.closed_only !== undefined) {
        verify(
          available === null ||
            (data.closed_only !== null &&
              scaled(available) === 0n &&
              (data.closed_only || scaled(source.cash) === 0n)) ||
            (data.closed_only === false &&
              data.coverage === "complete" &&
              data.allowances?.reported === 4 &&
              data.allowances.covering_cash === 4 &&
              data.orders.every((order) => !!order.terms) &&
              scaled(available) + reserved === scaled(source.cash))
        )
        verify(
          data.orders.every((order) => order.order_id) &&
            new Set(data.orders.map((o) => o.order_id)).size === data.orders.length
        )
      } else verify(available !== null && scaled(available) + reserved === scaled(source.cash))
    } else verify(available === null && data.orders === null && data.sell_commitments === null)
  } else if (data.section === "funds" && !source && data.balance !== null) {
    verify(
      coverage === "partial" &&
        data.available === null &&
        data.orders === null &&
        data.sell_commitments === null
    )
  } else
    verify(
      data.sell_commitments === null &&
        data.orders === null &&
        (query.section !== "funds" || coverage === "missing") &&
        source === null &&
        balance === null &&
        available === null
    )
  return { ...data, validUntil }
}

// Reopen just the reviewed page. Generated continuation tokens and verification
// timestamps can change, while the statement, cutoff and attribution must agree.
type Reading = Awaited<ReturnType<typeof section>>
function evidence(reading: Reading, part: "funds" | "positions" | "trades" | "activity") {
  const links = reading.next_pages?.map(({ feed, index }) => [feed, index])
  if (part === "activity")
    return [reading.coverage, reading.history_count, reading.activity_window, reading.movements]
  if (part === "trades") return [reading.signer_covered, reading.trades, reading.reached_end, links]
  if (part === "positions")
    return [
      reading.coverage,
      reading.holdings,
      reading.positions,
      reading.closed_covered,
      reading.redeemable_covered,
      reading.portfolio_usdc,
      reading.reached_end,
      links,
    ]
  return [
    reading.coverage,
    reading.balance,
    reading.source?.cash,
    reading.source?.reserved,
    reading.available,
    reading.closed_only,
    reading.allowances,
    reading.order_limits,
    reading.orders,
    reading.sell_commitments,
  ]
}

export async function pageEvidence(
  installation: string,
  row: Access,
  current: Reading,
  part: "positions" | "trades" | "activity",
  cash: Reading | undefined,
  attribution: Reading | undefined,
  signal: AbortSignal
) {
  const { lifetime, wallet, revision, session } = current
  const subject = { lifetime, wallet, revision, session }
  verify(
    lifetime === installation &&
      row.operation &&
      row.wallet === wallet &&
      row.revision === revision &&
      row.session === session &&
      !row.paused &&
      row.status === "readable"
  )
  const until: number[] = []
  async function check(prior: Reading, kind: Parameters<typeof evidence>[1]) {
    const { section: name, resumed, activity_window: window } = prior
    verify(
      prior.lifetime === lifetime &&
        prior.session === session &&
        prior.revision === revision &&
        prior.wallet === wallet &&
        prior.validUntil > performance.now()
    )
    const query: Query = { ...subject, section: name }
    if (resumed) query.more = resumed
    else if (window) query.page = { snapshot: window.snapshot, index: window.index }
    const latest = await section(query, signal, row.expires)
    signal.throwIfAborted()
    verifyContent(JSON.stringify(evidence(latest, kind)) === JSON.stringify(evidence(prior, kind)))
    until.push(prior.validUntil, latest.validUntil)
  }
  await check(current, part)
  if (attribution) await check(attribution, "trades")
  if (cash) await check(cash, "funds")
  return { until: Math.min(...until) }
}

export function grantDeadline(
  lifetime: string,
  row: Access,
  directory: Awaited<ReturnType<typeof offers>> | undefined
) {
  verify(directory)
  const owner = directory.accounts.find((entry) => entry.wallet === row.wallet)
  verify(
    directory.mode === "provider" &&
      directory.lifetime === lifetime &&
      row.operation &&
      owner?.status === "readable" &&
      !owner.paused &&
      owner.operation === row.operation &&
      owner.session === row.session &&
      owner.signer === row.signer &&
      owner.revision === row.revision &&
      owner.expires === row.expires
  )
  return owner.deadline
}

export function unsupported(error: unknown) {
  return (
    error instanceof ReadError &&
    error.definite &&
    error.status === 403 &&
    error.reason === "account_unsupported"
  )
}
