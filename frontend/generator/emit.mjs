import { createClient } from "@hey-api/openapi-ts"
import {
  api,
  guardGroups,
  entryPath,
  readSettings,
  inputLimits,
  reviewedSettings,
  registry,
  uri,
  base,
} from "./registry.mjs"
import standalone from "ajv/dist/standalone/index.js"
import { access, mkdir, writeFile } from "node:fs/promises"
import { resolve } from "node:path"

const output = resolve(".contracts/stage")
const checks = output + "/checks"
await mkdir(checks, { recursive: true })
const jobs = await createClient({
  input: entryPath,
  output: { path: output + "/api", clean: true, module: { extension: ".ts" } },
  plugins: [
    "@hey-api/typescript",
    "@hey-api/sdk",
    { name: "@hey-api/client-fetch", responseStyle: "data", throwOnError: true },
  ],
})
// An input error can resolve to zero jobs. Never publish guards without their SDK.
if (jobs.length !== 1) throw Error("Contract generation requires one SDK")
await access(output + "/api/sdk.gen.ts")
await writeFile(checks + "/package.json", JSON.stringify({ type: "commonjs" }))
const ajv = await registry()
const object = (properties, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
})
const schema = (location) => ({ $ref: uri + "#/" + location })
const ids = new Set()
const metadata = {}
const failures = {}
const errorMaps = []
const classify = guardGroups()
const bundles = new Map()
for (const [path, methods] of Object.entries(api.paths)) {
  for (const [method, operation] of Object.entries(methods)) {
    const { operationId: id, parameters = [], requestBody, responses } = operation
    if (!/^[a-zA-Z]\w+$/.test(id) || ids.has(id)) throw Error("Duplicate or invalid operation ID")
    ids.add(id)
    if (!operation.tags?.includes("Browser")) continue
    const location = "paths/" + path.replaceAll("/", "~1") + "/" + method
    const input = {}
    for (const kind of ["query", "header"]) {
      const fields = parameters.filter((p) => p.in === kind)
      if (!fields.length) continue
      input[kind] = object(
        Object.fromEntries(
          fields.map((p) => [
            p.name,
            schema(location + "/parameters/" + parameters.indexOf(p) + "/schema"),
          ])
        ),
        fields.filter((p) => p.required).map((p) => p.name)
      )
    }
    if (requestBody) input.body = schema(location + "/requestBody/content/application~1json/schema")
    const { guard, request } = classify(operation)
    if (!bundles.has(guard)) bundles.set(guard, {})
    const guards = bundles.get(guard)
    const register = (key, value) => {
      if (Object.hasOwn(guards, key)) return
      const resource = new URL("checks/" + id + "/" + key, base).href
      ajv.addSchema(value, resource)
      guards[key] = resource
    }
    register(
      request,
      object(
        input,
        Object.keys(input).filter((k) => k !== "header")
      )
    )
    if (id === "jointReview" || id === "jointStart") {
      const name = id === "jointStart" ? "ReviewedReplay" : "Replay"
      const source = api.components.schemas[name].properties.tape
      if (source.contentMediaType !== "application/json" || !source.contentSchema?.$ref)
        throw Error("Missing Replay tape contract")
      register("tape", schema("components/schemas/" + name + "/properties/tape/contentSchema"))
    }
    const errors = {}
    for (const [status, response] of Object.entries(responses)) {
      if (
        id === "prepareBackup" &&
        status === "200" &&
        response.content?.["application/octet-stream"]?.schema?.format === "binary"
      )
        continue
      if (!response.content?.["application/json"]) throw Error("Missing JSON representation")
      const value = response.content["application/json"].schema
      if (
        !(id === "health" && status === "503") &&
        Number(status) >= 400 &&
        value.$ref &&
        Object.keys(value).length === 1
      ) {
        const resource = new URL(value.$ref, uri).href
        const name =
          Object.keys(failures).find((key) => failures[key] === resource) ??
          "error" + Object.keys(failures).length
        failures[name] = resource
        errors[status] = name
      } else {
        const key = "status" + status
        if (value.$ref && Object.keys(value).length === 1)
          guards[key] = new URL(value.$ref, uri).href
        else
          register(
            key,
            schema(location + "/responses/" + status + "/content/application~1json/schema")
          )
      }
    }
    const key = JSON.stringify(errors)
    if (!errorMaps.includes(key)) errorMaps.push(key)
    metadata[id] = {
      ...(guard !== id && { guard }),
      ...(request !== "request" && { request }),
      errors: errorMaps.indexOf(key),
      path,
      method: method.toUpperCase(),
      headers: Object.keys(input.header?.properties ?? {}),
      effect: operation["x-effect"],
      limit: operation["x-body-limit"] ?? 4096,
    }
  }
}
for (const [guard, guards] of bundles)
  await writeFile(checks + "/" + guard + ".validator.js", standalone.default(ajv, guards))
await writeFile(checks + "/failures.validator.js", standalone.default(ajv, failures))
const { ResearchBoard, Ranking, Definitions } = api.components.schemas
const metrics = ResearchBoard.properties.sort.enum
for (const key of metrics) {
  if (!Object.hasOwn(Definitions.properties, key) || !Object.hasOwn(Ranking.properties, key))
    throw Error("Missing ranking definition or value for " + key)
}
await writeFile(output + "/errors.json", JSON.stringify(errorMaps.map((key) => JSON.parse(key))))
await writeFile(output + "/operations.json", JSON.stringify(metadata))
await writeFile(output + "/signals.json", JSON.stringify(api["x-operator-signals"]))
await writeFile(output + "/defaults.json", JSON.stringify(api["x-workspace-defaults"]))
const choices = reviewedSettings(api)
await writeFile(output + "/choices.json", JSON.stringify(choices))
for (const [name, limits] of Object.entries(inputLimits(api, choices)))
  await writeFile(output + "/" + name + ".json", JSON.stringify(limits))
await writeFile(output + "/limits.json", JSON.stringify(readSettings(api)))
await writeFile(output + "/metrics.json", JSON.stringify(metrics))
await writeFile(output + "/entry.json", JSON.stringify(api["x-shadow-entry"]))
await writeFile(output + "/observation.json", JSON.stringify(api["x-observation-text"]))
