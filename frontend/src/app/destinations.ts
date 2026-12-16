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
  { id: "discovery", label: "Discovery", Icon: Compass },
  { id: "library", label: "Library", Icon: BookMarked },
  { id: "wallets", label: "Wallets", Icon: Wallet },
  { id: "builder", label: "Builder", Icon: DraftingCompass },
  { id: "independent", label: "Independent", Icon: Activity },
  { id: "shared", label: "Forward & Replay", Icon: Layers },
  { id: "operations", label: "Operations", Icon: Server },
  { id: "settings", label: "Settings", Icon: Settings2 },
] as const
export type Destination = (typeof destinations)[number]["id"]
