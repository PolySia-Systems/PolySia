type Input = { query?: Record<string, string>; header?: Record<string, string>; body?: object }
type Operation<I, O> = {
  method: "GET" | "POST"
  path: string
  statuses: readonly number[]
  accepts: (x: unknown) => x is I
  valid: (x: unknown) => x is O
  failed: (x: unknown) => boolean
}
export class ReadError extends Error {
  constructor(message: string, status?: number) {
    super(message)
    this.status = status
  }
  status?: number
}
export function refused(error: unknown) {
  return (
    error instanceof ReadError &&
    error.status !== undefined &&
    error.status < 500 &&
    error.status !== 408
  )
}
export function connected() {
  if (!navigator.onLine) throw new ReadError("Offline. Nothing sent. Reconnect and try again.", 0)
}
export async function read<I extends Input, O>(
  operation: Operation<I, O>,
  input: NoInfer<I>,
  cancel?: AbortSignal
): Promise<O> {
  connected()
  if (!operation.accepts(input)) throw new ReadError("Check the requested values. Nothing sent.", 0)
  const timeout = AbortSignal.timeout(18000)
  const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout
  try {
    const response = await fetch(
      operation.path + (input.query ? "?" + new URLSearchParams(input.query) : ""),
      {
        method: operation.method,
        signal,
        cache: "no-store",
        redirect: "error",
        mode: "same-origin",
        headers: { ...input.header, ...(input.body ? { "Content-Type": "application/json" } : {}) },
        body: input.body && JSON.stringify(input.body),
      }
    )
    if (
      !response.headers
        .get("content-type")
        ?.split(";")[0]
        .trim()
        .toLowerCase()
        .match(/^application\/json$/)
    )
      throw new ReadError(
        response.status === 403
          ? "Access denied. The error response could not be verified."
          : "The response format could not be verified."
      )
    const data: unknown = await response.json()
    signal.throwIfAborted()
    if (response.status !== 200) {
      const status = response.status
      if (!operation.statuses.includes(status) || !operation.failed(data))
        throw new ReadError("The service returned an unverified response.")
      throw new ReadError(
        status === 403
          ? "Access denied. Check the private workspace connection."
          : status === 409
            ? "This record changed or expired. Review the current record before retrying."
            : status === 404
              ? "Record unavailable. Check the selected wallet."
              : status < 500
                ? "Request rejected. Check your inputs and try again."
                : "The source is unavailable. Try again shortly.",
        status
      )
    }
    if (!operation.valid(data)) throw new ReadError("The response could not be verified.")
    return data
  } catch (error) {
    if (error instanceof ReadError || cancel?.aborted) throw error
    throw new ReadError(
      timeout.aborted
        ? "Request timed out."
        : "Could not read the workspace response. Check the connection."
    )
  }
}
