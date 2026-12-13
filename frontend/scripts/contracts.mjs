import { mkdir, readFile, writeFile } from "node:fs/promises"
import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"
import standalone from "ajv/dist/standalone/index.js"
import { compile } from "json-schema-to-typescript"

// Both outputs come from the same producer schemas. No compiler in the client.
const api = JSON.parse(await readFile("../contracts/research.openapi.json", "utf8"))
const ajv = new Ajv2020({ code: { source: true }, allowUnionTypes: true })
addFormats(ajv)
const names = { isBoard: "ResearchBoard", isWorkspace: "ResearchWorkspace" }
let types = ""
for (const [guard, name] of Object.entries(names)) {
  const schema = api.components.schemas[name]
  ajv.addSchema(schema, name)
  types +=
    (await compile(schema, name, { bannerComment: "", format: false })) +
    "\nexport function " +
    guard +
    "(value: unknown): value is " +
    name +
    "\n"
}
await mkdir("src/generated", { recursive: true })
await writeFile("src/generated/contracts.cjs", standalone.default(ajv, names))
await writeFile("src/generated/contracts.d.cts", types)

// Only server-defined sortable metrics may produce columns or evidence values.
const { sort, definitions, rows } = api.components.schemas.ResearchBoard.properties
for (const key of sort.enum) {
  if (!Object.hasOwn(definitions.properties, key) || !Object.hasOwn(rows.items.properties, key))
    throw new Error("Missing ranking definition or value for " + key)
}
await writeFile(
  "src/generated/metrics.ts",
  "export const metricKeys = " + JSON.stringify(sort.enum) + " as const\n"
)
