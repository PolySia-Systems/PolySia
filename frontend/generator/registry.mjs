import { $RefParser } from "@hey-api/json-schema-ref-parser"
import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"
import { readFile, readdir } from "node:fs/promises"

export const base = "https://polysia.invalid/contracts/"
export const uri = new URL("polysia.openapi.json", base).href

const json = async (path) => JSON.parse(await readFile(path, "utf8"))
export const entryPath = "../contracts/polysia.openapi.json"

// Only expand local OpenAPI Response Objects for the path-based Ajv guards.
// Leave the SDK input and JSON Schema references in their original documents.
export async function resolveResponses(api) {
  // The exporter shares only direct responses. A reference here can mask sibling fields.
  for (const [name, response] of Object.entries(api.components.responses)) {
    if (
      response === null ||
      typeof response !== "object" ||
      Array.isArray(response) ||
      "$ref" in response ||
      typeof response.description !== "string"
    )
      throw Error(`Expected a direct response object: ${name}`)
  }
  const parser = new $RefParser()
  await parser.parse({ pathOrUrlOrSchema: api })
  for (const methods of Object.values(api.paths)) {
    for (const { responses } of Object.values(methods)) {
      for (const [status, response] of Object.entries(responses)) {
        if (!("$ref" in response)) continue
        const ref = response.$ref
        if (
          typeof ref !== "string" ||
          !/^#\/components\/responses\/[a-zA-Z0-9._-]+$/.test(ref) ||
          Object.keys(response).length !== 1
        )
          throw Error("Expected an unambiguous local response reference")
        responses[status] = parser.$refs.get(ref)
      }
    }
  }
  return api
}

export const api = await resolveResponses(await json(entryPath))

// All references here share a single OpenAPI root. Match the complete resolved
// response map, including exceptional statuses and headers. Only group distinct
// requests for the large control receipt measured on the production build.
export function guardGroups() {
  const groups = new Map()
  return ({ operationId: id, parameters = [], requestBody, responses }) => {
    const success = responses[200]?.content?.["application/json"]?.schema?.$ref
    const share = success === "#/components/schemas/ControlReceipt"
    const input = JSON.stringify([parameters, requestBody])
    const separate = [
      "health",
      "prepareBackup",
      "jointReview",
      "jointStart",
      "workspace",
      "exploreBoard",
    ].includes(id)
    const key = separate ? id : JSON.stringify([responses, share ? null : input])
    if (!groups.has(key)) groups.set(key, { guard: id, requests: new Map() })
    const { guard, requests } = groups.get(key)
    if (!requests.has(input)) requests.set(input, requests.size ? "request_" + id : "request")
    return { guard, request: requests.get(input) }
  }
}

export function readSettings(document) {
  const schemas = document.components.schemas
  const writable = Object.values(document.paths)
    .flatMap((path) => Object.values(path))
    .filter((op) => op.operationId === "applyLimits" || op.operationId === "previewLimits")
  if (writable.length !== 2) throw Error("Missing read controls")
  function resolve(node) {
    return schemas[node?.$ref?.split("/").at(-1)]
  }
  let settings
  for (const operation of writable) {
    const body = resolve(operation.requestBody.content["application/json"].schema)
    if (Object.keys(body.properties).sort().join() !== "change,lifetime,reference,revision")
      throw Error("Unclassified read command")
    const fields = resolve(body.properties.change).properties
    if (Object.keys(fields).sort().join() !== "budget,concurrency")
      throw Error("Unclassified read limit")
    const result = Object.fromEntries(
      Object.entries(fields).map(([name, schema]) => {
        const value = schema.anyOf.find((s) => s.type === "integer")
        const meta = value["x-setting"]
        if (
          meta?.owner !== "Operations" ||
          meta.category !== "operator" ||
          !meta.scope ||
          !meta.unit ||
          !meta.timing ||
          !meta.operation ||
          meta.default !== "Auto" ||
          value.minimum !== 1 ||
          !Number.isSafeInteger(value.maximum)
        )
          throw Error("Unclassified read limit")
        return [name, { ...meta, minimum: value.minimum, maximum: value.maximum }]
      })
    )
    if (settings && JSON.stringify(result) !== JSON.stringify(settings))
      throw Error("Inconsistent read controls")
    settings = result
  }
  return settings
}

export async function registry() {
  const ajv = new Ajv2020({
    strict: true,
    messages: false,
    inlineRefs: false,
    allowUnionTypes: true,
    code: { source: true, optimize: 2 },
  })
  addFormats(ajv)
  ajv.addVocabulary(["components", "paths", "x-setting"])
  ajv.addSchema({ components: api.components, paths: api.paths }, uri)
  for (const name of await readdir("../contracts")) {
    if (name.endsWith(".schema.json"))
      ajv.addSchema({ $id: new URL(name, base).href, ...(await json("../contracts/" + name)) })
  }
  return ajv
}

// Follow operation inputs, including nested rule objects and each union variant.
// Transport fields are not editable settings and cannot become settings by annotation.
export function reviewedSettings(document) {
  const groups = [
    [
      "Builder",
      ["draft", "preview", "entryExample"],
      ["address", "edit_base", "id", "name", "review", "revision"],
    ],
    [
      "Shared",
      ["jointReview", "jointStart", "jointForwardStart"],
      ["shared_account_id", "review", "source", "window", "tape"],
    ],
    ["Settings", ["settings"], ["revision", "command", "preferences"]],
  ]
  const result = {}
  const operations = Object.values(document.paths).flatMap((path) => Object.values(path))
  function resolve(node) {
    if (!node.$ref) return node
    return document.components.schemas[node.$ref.split("/").at(-1)]
  }
  for (const [owner, ids, transport] of groups) {
    const settings = (result[owner] = {})
    function check(node, prefix = "") {
      const schema = resolve(node)
      if (!schema?.properties || schema.additionalProperties !== false)
        throw Error("Open setting object")
      for (const [name, field] of Object.entries(schema.properties)) {
        const key = prefix + name
        if (!prefix && transport.includes(name)) {
          if (field["x-setting"]) throw Error("Control field cannot be edited")
          if (name === "preferences") check(field, "preferences.")
          continue
        }
        if (key === "rules.version" && field.const === 1) continue
        const meta = field["x-setting"]
        if (
          meta?.category !== (owner === "Settings" ? "preference" : "financial") ||
          meta.owner !== owner ||
          !meta.scope ||
          !meta.unit ||
          !meta.operation ||
          !meta.timing ||
          !meta.default ||
          /secret|credential|signer|private_key|token_key|live_enabled/i.test(name)
        )
          throw Error("Unclassified or protected setting " + key)
        const { enum: choices, minimum, maximum, pattern } = field
        // The worked example requires an explicit size. Old drafts can omit it.
        const guidance = {
          ...meta,
          choices,
          minimum,
          maximum,
          pattern,
          ...(field.items && {
            minItems: field.minItems,
            maxItems: field.maxItems,
            itemPattern: field.items.pattern,
          }),
        }
        if (
          key === "sizing" &&
          schema.required.includes(name) &&
          meta.default === "Required" &&
          settings[key]
        )
          guidance.default = settings[key].default
        if (settings[key] && JSON.stringify(settings[key]) !== JSON.stringify(guidance))
          throw Error("Inconsistent setting " + key)
        settings[key] = guidance
        if (field.$ref) check(field, key + ".")
        if (field.items?.$ref) check(field.items, key + ".")
      }
    }
    for (const id of ids) {
      const op = operations.find((o) => o.operationId === id)
      const input = op?.requestBody?.content?.["application/json"]?.schema
      if (!input) throw Error("Missing editor " + id)
      for (const variant of input.anyOf ?? input.oneOf ?? [input]) check(variant)
    }
  }
  const defaults = document["x-workspace-defaults"]
  const editors = new Set([
    "preferences.discovery_layout",
    ...Object.keys(defaults).map((key) => (key === "period" ? key : "preferences." + key)),
  ])
  for (const key of Object.keys(result.Settings)) {
    if (key.startsWith("preferences.discovery_layout.")) continue
    if (!editors.delete(key)) throw Error("Unconsumed writable preference " + key)
  }
  if (editors.size) throw Error("No writable field for a shipped preference")
  return result
}

// Extract the same schemas used by the standalone guards. Only cross-field
// constraints and the raw tape byte ceiling need additional server metadata.
export function inputLimits(document, choices) {
  const { money, tape_bytes, search } = document["x-input-limits"]
  const { Replay, ReviewedReplay, ReplayTape, StartSearch, ResearchTrial } =
    document.components.schemas
  function range(minimum, maximum) {
    if (
      !Number.isSafeInteger(minimum) ||
      minimum <= 0 ||
      !Number.isSafeInteger(maximum) ||
      maximum < minimum
    )
      throw Error("Invalid input limits")
    return { minimum, maximum }
  }
  const bounds = ({ minimum, maximum }) => range(minimum, maximum)
  const pattern = choices.Builder.budget_usd.pattern
  for (const fields of [...Object.values(choices), ResearchTrial.properties]) {
    for (const [name, field] of Object.entries(fields))
      if ((name.endsWith("_usd") || name === "cash") && (!pattern || field.pattern !== pattern))
        throw Error("Inconsistent money inputs")
  }
  range(money.minimum_cents, money.maximum_cents)
  range(money.places, 18)
  function display(cents) {
    const digits = String(cents).padStart(money.places + 1, "0")
    const fraction = digits.slice(-money.places).replace(/0+$/, "")
    return (
      BigInt(digits.slice(0, -money.places)).toLocaleString("en-US") +
      (fraction ? "." + fraction : "")
    )
  }
  const decimals =
    money.places === 2
      ? "two decimals"
      : money.places === 1
        ? "one decimal"
        : money.places + " decimals"
  for (const replay of [Replay, ReviewedReplay])
    if (replay.properties.tape.contentSchema.$ref !== "#/components/schemas/ReplayTape")
      throw Error("Inconsistent Replay tapes")
  if (!Number.isSafeInteger(tape_bytes) || tape_bytes <= 0) throw Error("Invalid tape size")
  const fields = StartSearch.properties
  const cycles = bounds(fields.cycles)
  const minutes = bounds(fields.minutes)
  const units = bounds(fields.units)
  range(search.scheduled_cycles, cycles.maximum)
  range(search.attempts_per_check, units.maximum)
  range(search.minutes_per_additional_check, minutes.maximum)
  for (const flags of [search.trial_requires, search.spare_attempt]) {
    if (
      !Array.isArray(flags) ||
      !flags.length ||
      flags.some((key) => fields[key]?.type !== "boolean")
    )
      throw Error("Invalid search options")
  }
  return {
    money: {
      ...money,
      pattern,
      guidance: `Use ${display(money.minimum_cents)} to ${display(money.maximum_cents)} USD with up to ${decimals}.`,
    },
    tape: {
      ...range(ReplayTape.minItems, ReplayTape.maxItems),
      bytes: tape_bytes,
      size: tape_bytes % 1024 === 0 ? tape_bytes / 1024 + " KiB" : tape_bytes + " bytes",
    },
    search: { ...search, cycles, minutes, units, runs: bounds(ResearchTrial.properties.max_runs) },
  }
}
