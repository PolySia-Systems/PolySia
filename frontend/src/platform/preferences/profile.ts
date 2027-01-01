import { useState } from "react"
import { usePublicText, possibleSecret } from "@/platform/workspace/action"
export { usePublicText }

export const fields = {
  first: ["First name", 36, "First name"],
  last: ["Last name", 36, "Last name"],
  display: ["Display name", 40, "Use full name"],
  handle: ["Username", 25, "Choose a handle"],
  space: ["Workspace name", 28, "Workspace"],
  server: ["Server name", 32, "This installation"],
} as const
export const portraits = ["Alpine", "Lagoon", "Dusk", "Orchard", "Initials"] as const
export type Profile = Record<keyof typeof fields, string> & { portrait: number; photo: string }
const empty: Profile = {
  first: "",
  last: "",
  display: "",
  handle: "",
  space: "Workspace",
  server: "",
  portrait: 0,
  photo: "",
}

export const profileTitle = (p: Profile) =>
  p.display.trim() || [p.first.trim(), p.last.trim()].filter(Boolean).join(" ") || "Workspace owner"

function valid(p: Profile) {
  return (
    p &&
    (Object.keys(fields) as (keyof typeof fields)[]).every(
      (k) =>
        typeof p[k] === "string" &&
        p[k].length <= fields[k][1] &&
        !possibleSecret(p[k]) &&
        !/[\p{Cc}\p{Bidi_Control}]/u.test(p[k])
    ) &&
    (!p.handle || /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(p.handle)) &&
    Number.isInteger(p.portrait) &&
    p.portrait >= 0 &&
    p.portrait < portraits.length &&
    typeof p.photo === "string" &&
    p.photo.length < 180000 &&
    (!p.photo || /^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(p.photo))
  )
}

// A tab-local display preference. Never sent to a wallet, identity service or export.
export function useProfile(installation?: string) {
  const key = "polysia.profile." + (installation ?? "preview")
  const [profile, commit] = useState<Profile>(() => {
    try {
      const data = JSON.parse(sessionStorage.getItem(key) ?? "null")
      if (valid(data)) return data
    } catch {
      /* Storage may be unavailable in private browsing. */
    }
    return empty
  })
  const [draft, setDraft] = useState(profile)
  const dirty = JSON.stringify(draft) !== JSON.stringify(profile)
  return {
    profile,
    personalized: profile !== empty,
    draft,
    setDraft,
    dirty,
    save: (next: Profile) => {
      if (!valid(next)) return "Check the name fields and username."
      try {
        sessionStorage.setItem(key, JSON.stringify(next))
      } catch {
        return "This tab cannot store the profile. Check browser storage and try again."
      }
      commit(next)
      return ""
    },
  }
}

export async function thumbnail(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024)
    throw new Error()
  const image = await createImageBitmap(file)
  try {
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = 144
    const side = Math.min(image.width, image.height)
    const context = canvas.getContext("2d")
    if (!context || !side) throw new Error()
    context.drawImage(
      image,
      (image.width - side) / 2,
      (image.height - side) / 2,
      side,
      side,
      0,
      0,
      144,
      144
    )
    return canvas.toDataURL("image/png")
  } finally {
    image.close()
  }
}
