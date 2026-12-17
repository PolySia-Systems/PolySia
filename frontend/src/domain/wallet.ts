export const isWalletAddress = (input: string) => /^0x[a-f0-9]{40}$/i.test(input)
export function shortAddress(address: string) {
  return address.slice(0, 6) + "…" + address.slice(-4)
}

export type WalletIdentity = { address: string; name: string }
export function nameOf(row: WalletIdentity) {
  return !row.name.trim() || row.name === row.address ? shortAddress(row.address) : row.name
}

// Compare canonical wallets before a view filters, abbreviates or reorders them.
export function walletSet(values: Iterable<string>) {
  const groups = new Map<string, Set<string>>()
  for (const address of values) {
    const wallet = address.toLowerCase()
    const label = shortAddress(wallet)
    const group = groups.get(label) ?? new Set<string>()
    group.add(wallet)
    groups.set(label, group)
  }
  const differing = new Map<string, Set<number>>()
  for (const [label, addresses] of groups) {
    if (addresses.size < 2) continue
    const marks = new Set<number>()
    const [first, ...rest] = addresses
    for (let i = 2; i < first.length; i += 4)
      if (rest.some((a) => a.slice(i, i + 4) !== first.slice(i, i + 4))) marks.add(i)
    differing.set(label, marks)
  }
  const marks = (address: string) => differing.get(shortAddress(address.toLowerCase()))
  return {
    marks,
    short: (address: string) => (marks(address) ? address : shortAddress(address)),
    name: (row: WalletIdentity) => nameOf(row) + (marks(row.address) ? " · " + row.address : ""),
  }
}
export type WalletSet = ReturnType<typeof walletSet>
