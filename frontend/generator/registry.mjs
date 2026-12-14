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

export async function registry() {
  const ajv = new Ajv2020({
    strict: true,
    messages: false,
    inlineRefs: false,
    allowUnionTypes: true,
    code: { source: true, optimize: 2 },
  })
  addFormats(ajv)
  ajv.addVocabulary(["components", "paths"])
  ajv.addSchema({ components: api.components, paths: api.paths }, uri)
  for (const name of await readdir("../contracts")) {
    if (name.endsWith(".schema.json"))
      ajv.addSchema({ $id: new URL(name, base).href, ...(await json("../contracts/" + name)) })
  }
  const review = "../docs/api/selection-review-v1.schema.json"
  ajv.addSchema({ $id: new URL(review, base).href, ...(await json(review)) })
  return ajv
}
