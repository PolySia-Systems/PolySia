import { createClient } from "@/generated/api/client"
import operations from "@/generated/operations.json"

type Checks = Record<string, (value: unknown) => boolean>
const entry = import.meta.glob<Checks>(
  "../../generated/checks/{workspace,exploreBoard,failures}.validator.js",
  { eager: true }
)
const checks = import.meta.glob<Checks>([
  "../../generated/checks/*.validator.js",
  "!../../generated/checks/{workspace,exploreBoard,failures}.validator.js",
])
const routes = new Map(Object.entries(operations).map(([id, op]) => [op.path, { ...op, id }]))

export class ReadError extends Error {
  status?: number
  definite: boolean
  reason?: import("@/generated/api/types.gen").Diagnostic["reason"]
  constructor(
    message: string,
    status?: number,
    definite = status === 0,
    reason?: ReadError["reason"]
  ) {
    super(message)
    this.status = status
    this.definite = definite
    this.reason = reason
  }
}

export function refused(error: unknown) {
  return error instanceof ReadError && error.definite
}

export function connected() {
  if (!navigator.onLine) throw new ReadError("Offline. Nothing sent. Reconnect and try again.", 0)
}

export function policy(cancel?: AbortSignal) {
  const timeout = AbortSignal.timeout(18000)
  const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout
  const client = createClient({
    cache: "no-store",
    redirect: "error",
    mode: "same-origin",
    signal,
    throwOnError: true,
  })
  let validate: Checks
  let operation: string
  let errors: Record<string, string>
  function responseCheck(status: number) {
    return Object.hasOwn(errors, status)
      ? entry["../../generated/checks/failures.validator.js"][errors[status]]
      : validate["status" + status]
  }
  client.interceptors.request.use(async (request, options) => {
    connected()
    const spec = routes.get(options.url)
    if (!spec || request.method !== spec.method)
      throw new ReadError("Unknown operation. Nothing sent.", 0)
    operation = spec.id
    errors = spec.errors
    const key = "../../generated/checks/" + spec.id + ".validator.js"
    validate = entry[key] ?? (await checks[key]())
    const header = Object.fromEntries(
      spec.headers.filter((h) => request.headers.has(h)).map((h) => [h, request.headers.get(h)])
    )
    const { body, query, serializedBody } = options
    if (
      !validate.request({
        ...(body !== undefined && { body }),
        ...(query && { query }),
        ...(spec.headers.length && { header }),
      })
    )
      throw new ReadError("Check the requested values. Nothing sent.", 0)
    if (
      typeof serializedBody === "string" &&
      new TextEncoder().encode(serializedBody).length > spec.limit
    )
      throw new ReadError("This request is too large. Shorten the text. Nothing sent.", 0)
    return request
  })
  client.interceptors.response.use((response) => {
    if (
      response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
        "application/json" ||
      !responseCheck(response.status) ||
      response.headers.get("content-length") === "0"
    )
      throw new ReadError(
        response.status === 403
          ? "Access denied. The error response could not be verified."
          : "The response format could not be verified."
      )
    return response
  })
  client.interceptors.error.use((error, response) => {
    if (error instanceof ReadError || cancel?.aborted) return error
    if (response && !response.ok && responseCheck(response.status)?.(error)) {
      const problem = error as import("@/generated/api/types.gen").Problem
      const reference = response.headers.get("X-PolySia-Reference")
      const status = response.status
      const { scope, reason } = problem.diagnostic
      const rejection =
        reason === "rejected" ||
        (status === 400 && operation === "draft" && reason === "preview_changed")
      if (
        reference !== problem.diagnostic.reference ||
        scope !== operation ||
        (status < 500 && (status === 408 ? reason !== "timeout" : !rejection))
      )
        return new ReadError("The service returned an unverified response.")
      const message =
        status === 400 && problem.diagnostic.reason === "preview_changed"
          ? "This preview is no longer current. Request a new preview and review it before saving."
          : status === 403
            ? "Access denied. Check the private workspace connection."
            : status === 409
              ? "This record changed or expired. Review the current record before retrying."
              : status === 404
                ? "Record unavailable. Check the selected wallet."
                : status < 500
                  ? "Request rejected. Check your inputs and try again."
                  : "The source is unavailable. Try again shortly."
      return new ReadError(
        message + " Reference " + problem.diagnostic.reference,
        status,
        problem.outcome === "refused" && status < 500 && rejection,
        problem.diagnostic.reason
      )
    }
    return new ReadError(
      timeout.aborted
        ? "Request timed out."
        : "Could not read the workspace response. Check the connection."
    )
  })
  return {
    client,
    signal,
    throwOnError: true as const,
    responseValidator: async (value: unknown) => {
      signal.throwIfAborted()
      if (!validate.status200(value)) throw new ReadError("The response could not be verified.")
    },
  }
}
