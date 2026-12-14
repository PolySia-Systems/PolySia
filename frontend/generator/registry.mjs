import Ajv2020 from "ajv/dist/2020.js"
import addFormats from "ajv-formats"
import { readFile, readdir } from "node:fs/promises"

export const base = "https://polysia.invalid/contracts/"
export const uri = new URL("polysia.openapi.json", base).href

const json = async (path) => JSON.parse(await readFile(path, "utf8"))
export async function registry(api) {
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
