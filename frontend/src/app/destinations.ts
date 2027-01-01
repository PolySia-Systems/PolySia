import {
  Compass,
  DraftingCompass,
  BookMarked,
  Activity,
  Server,
  Layers,
  Settings2,
  Wallet,
} from "lucide-react"
export const destinations = [
  { id: "discovery", group: "Research", label: "Discovery", Icon: Compass },
  { id: "library", group: "Research", label: "Library", Icon: BookMarked },
  { id: "wallets", group: "Research", label: "Accounts", Icon: Wallet },
  { id: "builder", group: "Strategies", label: "Builder", Icon: DraftingCompass },
  { id: "independent", group: "Strategies", label: "Independent", Icon: Activity },
  { id: "shared", group: "Strategies", label: "Forward & Replay", Icon: Layers },
  { id: "operations", group: "Workspace", label: "Operations", Icon: Server },
  { id: "settings", group: "Workspace", label: "Settings", Icon: Settings2 },
] as const
export type Destination = (typeof destinations)[number]["id"]
export const home: Destination = "discovery"

export function destinationUrl(tool: Destination, search = "") {
  const params = new URLSearchParams(search)
  if (tool === home) params.delete("tool")
  else params.set("tool", tool)
  return params.size ? "/?" + params.toString() : "/"
}
