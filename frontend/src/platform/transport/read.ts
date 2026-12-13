export class ReadError extends Error {
  constructor(message: string, status?: number) {
    super(message)
    this.status = status
  }
  status?: number
}

export async function read<T>(path: string, guard: (x: unknown) => x is T, cancel: AbortSignal) {
  const timeout = AbortSignal.timeout(18000)
  try {
    const response = await fetch(path, {
      signal: AbortSignal.any([cancel, timeout]),
      cache: "no-store",
      redirect: "error",
      mode: "same-origin",
    })
    if (response.status !== 200) {
      const status = response.status
      throw new ReadError(
        status === 403
          ? "Access denied. Check the private workspace connection."
          : "The source is unavailable. Try again shortly.",
        status
      )
    }
    if (!response.headers.get("content-type")?.startsWith("application/json"))
      throw new ReadError("The response format could not be verified.")
    const data: unknown = await response.json()
    if (!guard(data)) throw new ReadError("The response could not be verified.")
    return data
  } catch (error) {
    if (error instanceof ReadError || cancel.aborted) throw error
    throw new ReadError(
      timeout.aborted
        ? "Request timed out. Try again."
        : "Could not read the workspace response. Check the connection and retry."
    )
  }
}
