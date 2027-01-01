import { useState } from "react"
import { HostEvidence } from "./ui/protection"
import { useHostObservation } from "./state/use-operations"

export function SystemHost() {
  const observation = useHostObservation()
  const [message, setMessage] = useState("")
  return (
    <>
      <HostEvidence
        observation={observation}
        copy={async (value) => {
          try {
            await navigator.clipboard.writeText(value)
            setMessage("Copied")
          } catch {
            setMessage("Select and copy the value manually.")
          }
        }}
      />
      <p role="status">{message}</p>
    </>
  )
}
