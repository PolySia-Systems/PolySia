import { scaled } from "@/domain/strategy"

export const canScale = (value: string) => /^-?\d{1,512}(?:\.\d{1,256})?$/.test(value)

export const signedScale = (value: string) =>
  value.startsWith("-") ? -scaled(value.slice(1)) : scaled(value)

export function differenceText(diff: bigint) {
  const text = (diff < 0n ? -diff : diff).toString().padStart(257, "0")
  return (
    (diff < 0n ? "-" : "") + text.slice(0, -256) + "." + text.slice(-256).replace(/0{1,254}$/, "")
  )
}
