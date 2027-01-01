export const destinations = [
  "discovery",
  "library",
  "wallets",
  "builder",
  "independent",
  "shared",
  "operations",
  "settings",
] as const
export type Destination = (typeof destinations)[number]
export const home: Destination = "discovery"

export function destinationUrl(tool: Destination, search = "") {
  const params = new URLSearchParams(search)
  if (tool === home) params.delete("tool")
  else params.set("tool", tool)
  return params.size ? "/?" + params.toString() : "/"
}
