import { createClient } from "@/generated/api/client"
import { authorize, lock, sessionSignal, snapshot } from "./session"
import tape from "@/generated/tape.json"
import errorMaps from "@/generated/errors.json"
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
import { operationIndex } from "./operations"
const lookup = operationIndex(operations)

type Diagnostic = import("@/generated/api/types.gen").Diagnostic
export class UnreadyWorkspace extends Error {
  readonly state: import("@/generated/api/types.gen").Unready
  constructor(state: import("@/generated/api/types.gen").Unready) {
    super("Workspace not ready.")
    this.state = state
  }
}

export function possibleSecret(value: string) {
  return /(?:0x)?[0-9a-f]{64}|(?:private[_ -]?key|passphrase|api[_ -]?secret)\s*[:=]/i.test(value)
}

export class ReadError extends Error {
  orderHold?: string
  diagnostic?: Diagnostic
  existingConnection?: string
  status?: number
  field?: "tape"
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

// A raw denial or conflict can conceal a private view. It never establishes
// a verified command refusal, provider decision or other effect.
export class UnverifiedScope extends ReadError {}

// Only reviewed, account-independent denial messages can be displayed.
const orderHolds = new Map([
  [
    "Keep an instruction for each planned exit.",
    "Leave at least one instruction for each planned sale.",
  ],
  [
    "The planned exit exceeds the per-order share limit.",
    "Reduce the purchase so the planned sale fits the per-order share limit.",
  ],
  [
    "The turnover limit cannot cover this buy and the planned exits.",
    "Remaining turnover cannot cover this purchase and the planned sales.",
  ],
  [
    "The fee allowance cannot cover this buy and the planned exits.",
    "Remaining fees cannot cover this purchase and the planned sales.",
  ],
  [
    "The expected purchase is below the minimum sale size.",
    "The expected purchase is too small to sell at the current bid.",
  ],
  [
    "Verify outcome inventory and sale approval",
    "Check outcome shares and sell approval for this market.",
  ],
  ["Missing pUSD purchase approval", "Check the pUSD purchase approval for this account."],
  [
    "Token sale evidence unavailable. Check again with a fresh observation.",
    "Sale evidence unavailable for this token. Check it again before trading.",
  ],
  [
    "The remaining quantity is below sale precision or minimum.",
    "Check the remaining shares and the market minimum before adding exposure.",
  ],
  ["Unverified position", "Outcome holdings or open sales differ from the account ledger."],
])

export function refused(error: unknown) {
  return error instanceof ReadError && error.definite
}

export function connected() {
  if (!navigator.onLine) throw new ReadError("Offline. Nothing sent. Reconnect and try again.", 0)
}

export function policy(cancel?: AbortSignal, deadline = 18000) {
  const timeout = AbortSignal.timeout(deadline)
  const signal = AbortSignal.any([sessionSignal(), timeout, ...(cancel ? [cancel] : [])])
  const client = createClient({
    cache: "no-store",
    redirect: "error",
    mode: "same-origin",
    signal,
    throwOnError: true,
  })
  // Only an opaque transport reference can help with an unreadable body.
  // Never attach diagnostic authority, refusal semantics or arbitrary server text.
  let hint = ""
  let validate: Checks
  let operation: string
  let privateRead = false
  let errors: Record<string, string>
  function responseCheck(status: number) {
    return Object.hasOwn(errors, status)
      ? entry["../../generated/checks/failures.validator.js"][errors[status]]
      : validate["status" + status]
  }
  client.interceptors.request.use(async (request, options) => {
    connected()
    const spec = lookup(request.method, options.url)
    if (!spec) throw new ReadError("Unknown operation. Nothing sent.", 0)
    operation = spec.id
    privateRead = spec.effect === "private-read"
    errors = errorMaps[spec.errors] as Record<string, string>
    const key =
      "../../generated/checks/" + ("guard" in spec ? spec.guard : spec.id) + ".validator.js"
    validate = entry[key] ?? (await checks[key]())
    const header = Object.fromEntries(
      spec.headers.filter((h) => request.headers.has(h)).map((h) => [h, request.headers.get(h)])
    )
    const { body, query, serializedBody } = options
    if (operation !== "connectAccount") {
      for (const fields of [query, body]) {
        if (!fields || typeof fields !== "object") continue
        for (const [field, value] of Object.entries(fields)) {
          if (
            /^(term|name|label|note|notes|address|reason|search)$/i.test(field) &&
            typeof value === "string" &&
            possibleSecret(value)
          )
            throw new ReadError(
              "Possible secret detected. Remove it from this field. Nothing sent.",
              0
            )
        }
      }
    }
    if (validate.tape && body && typeof body === "object" && "tape" in body) {
      try {
        if (
          typeof body.tape !== "string" ||
          new TextEncoder().encode(body.tape).length > tape.bytes ||
          !validate.tape(JSON.parse(body.tape))
        )
          throw new Error()
      } catch {
        const error = new ReadError(
          `Check the Replay JSON. Use ${tape.minimum} to ${tape.maximum} valid observations within ${tape.size}. Nothing sent.`,
          0
        )
        error.field = "tape"
        throw error
      }
    }
    if (
      !validate["request" in spec ? spec.request : "request"]({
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
    signal.throwIfAborted()
    authorize(request)
    return request
  })
  client.interceptors.response.use(async (response) => {
    signal.throwIfAborted()
    const target = response.headers.get("X-PolySia-Installation")
    if (response.status === 403 && target && /^[a-f0-9]{32}$/.test(target)) {
      void response.body?.cancel()
      lock(target)
      throw new UnverifiedScope("Sign in to the intended workspace.")
    }
    const reference = response.headers.get("X-PolySia-Reference")
    if (reference && /^[a-f0-9]{32}$/.test(reference)) hint = " Support reference " + reference
    if (privateRead && [401, 403, 409].includes(response.status)) {
      const failure = new UnverifiedScope(
        "Account access must be checked again." + hint,
        response.status
      )
      if (operation === "orderReview" && response.status === 409 && reference) {
        const body = await response.json().catch(() => undefined)
        if (
          responseCheck(409)?.(body) &&
          body.diagnostic.reference === reference &&
          body.diagnostic.scope === operation &&
          body.diagnostic.reason === "rejected" &&
          body.outcome === "refused"
        )
          failure.orderHold = orderHolds.get(body.error)
        throw failure
      }
      void response.body?.cancel()
      throw failure
    }
    if (operation === "prepareBackup" && response.status === 200) {
      if (response.headers.get("content-type") !== "application/octet-stream") {
        void response.body?.cancel()
        throw new ReadError("Backup format was not verified." + hint)
      }
      return response
    }
    if (
      response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !==
        "application/json" ||
      !responseCheck(response.status) ||
      response.headers.get("content-length") === "0"
    )
      throw new ReadError(
        response.status === 403
          ? "Access denied. The error response could not be verified." + hint
          : "The response format could not be verified." + hint
      )
    return response
  })
  client.interceptors.error.use((error, response) => {
    // A successful private response must prove its scope even when parsing or
    // generated validation fails before the feature can check the identity.
    const unreadable = typeof error === "string" || error instanceof SyntaxError
    if (privateRead && response?.ok && !cancel?.aborted && !timeout.aborted)
      return new UnverifiedScope(
        "Account evidence could not be verified." + (unreadable ? hint : "")
      )
    if (error instanceof ReadError || cancel?.aborted) return error
    if (response && !response.ok && responseCheck(response.status)?.(error)) {
      if (operation === "health" && response.status === 503) {
        const body = error as import("@/generated/api/types.gen").Unready
        if (
          (snapshot().active &&
            (snapshot().target !== response.headers.get("X-PolySia-Installation") ||
              snapshot().version !== body.release.version)) ||
          body.diagnostic.reference !== response.headers.get("X-PolySia-Reference") ||
          body.diagnostic.scope !== "health" ||
          body.diagnostic.reason !== body.error
        )
          return new ReadError("Unverified readiness response.")
        return new UnreadyWorkspace(body)
      }
      const problem = error as import("@/generated/api/types.gen").Problem
      const reference = response.headers.get("X-PolySia-Reference")
      const status = response.status
      const { scope, reason } = problem.diagnostic
      const rejection =
        reason === "rejected" ||
        (status === 403 && operation === "connections" && reason === "account_unsupported") ||
        (status === 409 &&
          (operation === "jointSupervise" || operation === "supervise") &&
          reason === "reader_limit") ||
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
            : status === 409 && reason === "reader_limit"
              ? "Not enough reader slots. Check current holders in Operations. No reader was added."
              : status === 409
                ? "This record changed or expired. Review the current record before retrying."
                : status === 404
                  ? "Record unavailable. Check the selected identity."
                  : status < 500
                    ? "Request rejected. Check your inputs and try again."
                    : "The source is unavailable. Try again shortly."
      const failure = new ReadError(
        message + " Reference " + problem.diagnostic.reference,
        status,
        problem.outcome === "refused" && status < 500 && rejection,
        problem.diagnostic.reason
      )
      failure.diagnostic = problem.diagnostic
      if (operation === "connectAccount" && status === 409 && failure.definite)
        failure.existingConnection = problem.existing_connection
      return failure
    }
    return new ReadError(
      timeout.aborted
        ? "Request timed out."
        : "Could not read the workspace response. Check the connection." + (unreadable ? hint : "")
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
