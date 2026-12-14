import type {
  InitialCapacity,
  ResolveWalletResponse,
  RunsResponse,
} from "@/generated/api/types.gen"

export const initial: InitialCapacity = {
  basis: "initial_budget",
  remaining_approvals: 64,
  hold: null,
  spendable_usd: "50.00",
  entry_usd: "5.00",
  cash_allowances: 10,
  full_allowance_entries: 10,
}
// @ts-expect-error A running balance cannot define an initial budget.
export const running: InitialCapacity = { ...initial, basis: "running_account" }
// @ts-expect-error The initial limit is exact.
export const depleted: InitialCapacity = { ...initial, remaining_approvals: 63 }
// @ts-expect-error Missing is distinct from a required null.
export const absent: InitialCapacity = { ...initial, hold: undefined }
// @ts-expect-error Unexpected fields are not a capacity.
export const extra: InitialCapacity = { ...initial, authority: true }
export const ambiguous: ResolveWalletResponse["wallet_type"] = null
export const directory = (page: RunsResponse) =>
  page.runs.map(({ id, last_poll_ms }) => [id, last_poll_ms])
