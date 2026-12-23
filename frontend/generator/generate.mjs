import { hash } from "node:crypto"
import {
  existsSync,
  globSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs"
import { join, resolve } from "node:path"
import { Database } from "node:sqlite"

const output = "src/generated"
const stage = ".contracts/stage"
const previous = ".contracts/previous"
const digest = (value) => hash("sha256", value)

// Include names, hidden entries and empty directories. Never follow an output link.
function identity(path) {
  const stat = lstatSync(path)
  if (stat.isFile()) return "file:" + digest(readFileSync(path))
  if (!stat.isDirectory()) throw Error("Unexpected contract artifact: " + path)
  const entries = readdirSync(path)
    .sort()
    .map((name) => [name, identity(join(path, name))])
  return "dir:" + digest(JSON.stringify(entries))
}

function inputs() {
  const generator = import.meta.dirname
  const files = [
    "../contracts",
    ...globSync(["openapi-ts.config*", ".openapi-tsrc", "tsconfig*.json"]),
    ...globSync("*.mjs", { cwd: generator }).map((name) => join(generator, name)),
    ...[generator, resolve(generator, "..")].flatMap((dir) =>
      ["package.json", "package-lock.json", "node_modules/.package-lock.json"].map((f) =>
        join(dir, f)
      )
    ),
  ]
  const { NODE_OPTIONS, NODE_PATH, NODE_ENV, HEYAPI_CODEGEN_ENV } = process.env
  return digest(
    JSON.stringify([
      process.versions,
      process.platform,
      process.arch,
      process.execArgv,
      Intl.DateTimeFormat().resolvedOptions(),
      NODE_OPTIONS,
      NODE_PATH,
      NODE_ENV,
      HEYAPI_CODEGEN_ENV,
      files.sort().map((file) => [file, identity(file)]),
    ])
  )
}

// Previewing a selection can read an existing receipt but must not publish files.
if (process.argv.includes("--verify")) {
  using current = new Database(".contracts/generation.sqlite", { readOnly: true })
  const receipt = current.prepare("SELECT inputs, outputs FROM generation").get()
  if (!receipt || receipt.inputs !== inputs() || receipt.outputs !== identity(output))
    throw new Error("Run npm run contracts before selecting affected browser tests")
} else await generate()

async function generate() {
  // A process exit releases the writer lock and rolls back an unfinished receipt.
  // Take it before reading the registry or checking the previous output.
  mkdirSync(".contracts", { recursive: true })
  if (!lstatSync(".contracts").isDirectory()) throw Error("Expected a local generation directory")
  using state = new Database(".contracts/generation.sqlite", { timeout: 60000 })
  state.exec("BEGIN IMMEDIATE")
  state.exec("CREATE TABLE IF NOT EXISTS generation (inputs TEXT, outputs TEXT)")
  const receipt = state.prepare("SELECT inputs, outputs FROM generation").get()
  const key = inputs()
  const discard = (path) => rmSync(path, { recursive: true, force: true })
  discard(stage)
  discard(previous)
  if (
    !process.argv.includes("--clean") &&
    receipt?.inputs === key &&
    existsSync(output) &&
    identity(output) === receipt.outputs
  ) {
    if (key !== inputs()) throw Error("Contract inputs changed during verification")
    console.log("Contracts verified. Reusing generated files.")
  } else {
    try {
      await import("./emit.mjs")
      const result = identity(stage)
      if (key !== inputs()) throw Error("Contract inputs changed during generation")
      mkdirSync("src", { recursive: true })
      if (existsSync(output)) renameSync(output, previous)
      renameSync(stage, output)
      state.exec("DELETE FROM generation")
      state.prepare("INSERT INTO generation VALUES (?, ?)").run(key, result)
      discard(previous)
      console.log("Contracts generated.")
    } finally {
      discard(stage)
    }
  }
  state.exec("COMMIT")
}
