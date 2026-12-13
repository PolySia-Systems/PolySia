import { glob, mkdir, readFile, writeFile, unlink } from "node:fs/promises"
import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"
import standalone from "ajv/dist/standalone/index.js"
import { compile } from "json-schema-to-typescript"

// Only local versioned schemas. Resolve pointers in the referenced document's
// scope, never against a copy embedded in another operation.
const files = [
  "research.openapi.json",
  "strategy-draft-v1.schema.json",
  "market-rules-v1.schema.json",
  "wallet-position-page-v1.schema.json",
  "entry-capacity-v1.schema.json",
  "entry-quote-v1.schema.json",
  "../docs/api/selection-review-v1.schema.json",
]
const docs = new Map()
for (const path of files) docs.set(path, JSON.parse(await readFile("../contracts/" + path, "utf8")))
const api = docs.get(files[0])
if (api.openapi !== "3.1.1") throw Error("Check OpenAPI dialect")
function resolve(value, root = api) {
  if (Array.isArray(value)) return value.map((v) => resolve(v, root))
  if (value === null || typeof value !== "object") return value
  const { $ref, $schema, $defs: _defs, ...rest } = value
  if ($schema && $schema !== "https://json-schema.org/draft/2020-12/schema")
    throw Error("Unsupported dialect")
  if (typeof rest.title === "string") delete rest.title
  const result = Object.fromEntries(Object.entries(rest).map(([key, v]) => [key, resolve(v, root)]))
  if (!$ref) return result
  const [file, pointer] = $ref.split("#")
  const document = file ? docs.get(file) : root
  const target = pointer
    ? pointer
        .split("/")
        .slice(1)
        .reduce((o, k) => o?.[k], document)
    : document
  if (!target) throw Error("Unresolved " + $ref)
  const base = resolve(target, document)
  if (Object.keys(result).some((k) => k in base))
    throw Error("Overlapping schema constraints on " + $ref)
  return { ...base, ...result }
}
const object = (properties) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
})
const content = (message) => message.content["application/json"].schema
const dir = "src/generated/"
await mkdir(dir, { recursive: true })
const types = (schema, name) =>
  compile(schema, name, { bannerComment: "", format: false, maxItems: 0 })

// Emit application modules only for operations with actual consumers.
const consumers = new Set()
const emitted = new Set()
for await (const file of glob("src/**/*.{ts,tsx}")) {
  for (const match of (await readFile(file, "utf8")).matchAll(/@\/generated\/(\w+)\.cjs/g))
    consumers.add(match[1])
}
for (const [path, route] of Object.entries(api.paths)) {
  for (const [method, definition] of Object.entries(route)) {
    const { operationId: id, requestBody, parameters = [], responses } = resolve(definition)
    const shape = {}
    for (const kind of ["query", "header"]) {
      const fields = parameters.filter((p) => p.in === kind)
      if (fields.length)
        shape[kind] = {
          ...object(Object.fromEntries(fields.map((p) => [p.name, p.schema]))),
          required: fields.filter((p) => p.required).map((p) => p.name),
        }
    }
    if (requestBody) shape.body = content(requestBody)
    const input = object(shape)
    const result = content(responses[200])
    const statuses = Object.keys(responses).filter((s) => s !== "200")
    const error = content(responses[400])
    for (const status of statuses)
      if (JSON.stringify(content(responses[status])) !== JSON.stringify(error))
        throw Error("Check error schema for " + path)
    const ajv = new Ajv2020({ code: { source: true }, allowUnionTypes: true })
    addFormats(ajv)
    const guards = { accepts: "Request", valid: "Result", failed: "Failure" }
    let declarations = ""
    for (const [guard, name] of Object.entries(guards)) {
      const schema = { Request: input, Result: result, Failure: error }[name]
      ajv.addSchema(schema, name)
      declarations +=
        (await types(schema, name)) +
        "\nexport function " +
        guard +
        "(value: unknown): value is " +
        name +
        "\n"
    }

    const metadata = { path, method: method.toUpperCase(), statuses: statuses.map(Number) }
    let source = standalone.default(ajv, guards)
    for (const [key, value] of Object.entries(metadata)) {
      source += "\nexports." + key + "=" + JSON.stringify(value) + ";"
      declarations += "export declare const " + key + ": " + JSON.stringify(value) + "\n"
    }
    if (!consumers.has(id)) continue
    if (!/^\w+$/.test(id) || emitted.has(id)) throw Error("Invalid operation identity")
    emitted.add(id)
    await writeFile(dir + id + ".d.cts", declarations)
    await writeFile(dir + id + ".cjs", source)
  }
}
for (const id of consumers) if (!emitted.has(id)) throw Error("Unknown operation " + id)
for await (const name of glob("*.{cjs,d.cts}", { cwd: dir })) {
  const id = name.split(".")[0]
  if (!emitted.has(id) && /^\w+\.(cjs|d\.cts)$/.test(name)) await unlink(dir + name)
}
const { sort, definitions, rows } = api.components.schemas.ResearchBoard.properties
for (const key of sort.enum) {
  if (!Object.hasOwn(definitions.properties, key) || !Object.hasOwn(rows.items.properties, key))
    throw new Error("Missing ranking definition or value for " + key)
}
await writeFile(
  dir + "metrics.ts",
  "export const metricKeys = " + JSON.stringify(sort.enum) + " as const\n"
)
