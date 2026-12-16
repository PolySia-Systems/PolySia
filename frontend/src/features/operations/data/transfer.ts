import { prepareBackup } from "@/generated/api/sdk.gen"
import { policy } from "@/platform/transport/client"

export async function transfer(signal: AbortSignal) {
  const { response } = await prepareBackup({ ...policy(signal, 120000), parseAs: "stream" })
  const headers = response.headers
  const sha = headers.get("X-Backup-SHA256") ?? ""
  const size = Number(headers.get("Content-Length"))
  const name = "polysia-" + sha + ".sql"
  const reference = headers.get("X-PolySia-Reference") ?? ""
  const stream = response.body
  if (
    !stream ||
    response.status !== 200 ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size >= 268435456 ||
    headers.get("Content-Length") !== String(size) ||
    headers.get("Cache-Control") !== "private, no-store" ||
    !/^[a-f0-9]{64}$/.test(sha) ||
    !/^[a-f0-9]{32}$/.test(reference) ||
    headers.get("Content-Disposition") !== 'attachment; filename="' + name + '"' ||
    headers.has("Content-Encoding")
  ) {
    await stream?.cancel()
    throw Error("The backup headers could not be verified. No download offered.")
  }
  const bytes = new Uint8Array(size)
  const reader = stream.getReader()
  let offset = 0
  try {
    while (true) {
      const part = await reader.read()
      if (part.done) break
      if (offset + part.value.byteLength > size)
        throw Error("The backup exceeded its verified length.")
      bytes.set(part.value, offset)
      offset += part.value.byteLength
    }
  } finally {
    await reader.cancel()
  }
  if (offset !== size) throw Error("The transfer was incomplete.")
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (n) =>
    n.toString(16).padStart(2, "0")
  ).join("")
  signal.throwIfAborted()
  if (digest !== sha) throw Error("The file failed verification. No download offered.")
  const file = new Blob([bytes], { type: "application/octet-stream" })
  return {
    file,
    name,
    sha,
    size,
    reference,
    warning: headers.has("X-Backup-Capacity-Warning"),
    received: new Date().toISOString(),
  }
}
