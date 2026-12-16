export const isWalletAddress = (input: string) => /^0x[a-f0-9]{40}$/i.test(input)
export function shortAddress(address: string) {
  return address.slice(0, 6) + "…" + address.slice(-4)
}

export type WalletIdentity = { address: string; name: string }
export function nameOf(row: WalletIdentity) {
  return !row.name.trim() || row.name === row.address ? shortAddress(row.address) : row.name
}
