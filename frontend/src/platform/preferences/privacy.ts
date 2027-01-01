import { useState } from "react"

export const delays = { "0": "Off", "1": "1 minute", "5": "5 minutes", "15": "15 minutes" } as const
type Delay = keyof typeof delays
export type Options = { idle: Delay; onReturn: boolean; masked: boolean }
const defaults: Options = { idle: "0", onReturn: false, masked: false }

function readOptions(key: string): Options {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null")
    if (
      saved &&
      typeof saved.idle === "string" &&
      Object.hasOwn(delays, saved.idle) &&
      typeof saved.onReturn === "boolean" &&
      typeof saved.masked === "boolean"
    )
      return { idle: saved.idle, onReturn: saved.onReturn, masked: saved.masked || saved.onReturn }
  } catch {
    // A preference is not an authentication credential.
  }
  return defaults
}

export function useScreenOptions(active: boolean, target?: string) {
  const key = "polysia.screen." + target
  const [options, set] = useState(() => (active ? readOptions(key) : defaults))
  const [saved, persisted] = useState(true)
  function update(patch: Partial<Options>) {
    const value = { ...options, ...patch }
    set(value)
    try {
      sessionStorage.setItem(key, JSON.stringify(value))
      persisted(true)
    } catch {
      persisted(false)
    }
  }
  return { options, update, saved }
}
