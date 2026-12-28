import { accessSync, constants, lstatSync, readFileSync, mkdtempSync, rmdirSync } from "node:fs"
import { dirname, isAbsolute, join } from "node:path"
import { tmpdir } from "node:os"
import { verifyOrigin } from "../../tests/host/verify-target.js"

export function verifyReplay(env) {
  const file = env.POLYSIA_REPLAY_FILE
  if (!file || !isAbsolute(file))
    throw new Error("Set POLYSIA_REPLAY_FILE to a new absolute file path before running Shadow")
  const entry = lstatSync(file, { throwIfNoEntry: false })
  if (!env.POLYSIA_TEST_FIXTURE) {
    if (entry) throw new Error("Replay output already exists. Choose a fresh file for this run")
    const parent = dirname(file)
    if (!lstatSync(parent).isDirectory()) throw new Error("Invalid Replay output directory")
    accessSync(parent, constants.W_OK | constants.X_OK)
    return
  }
  if (!entry?.isFile() || entry.size > 4096)
    throw new Error("Run Shadow first and use its Replay file for Execution")
  const match = JSON.parse(readFileSync(file, "utf8"))
  const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
  if (
    !match ||
    match.revision !== 1 ||
    !["account", "draft", "intent"].every((key) => uuid.test(match[key])) ||
    !/^[a-f0-9]{64}$/.test(match.snapshot) ||
    !env.POLYSIA_TEST_PROJECT ||
    match.project !== env.POLYSIA_TEST_PROJECT ||
    !env.POLYSIA_TEST_REVISION ||
    match.release !== env.POLYSIA_TEST_REVISION
  )
    throw new Error("Replay must match this project and release")
}

export default async function checkTarget() {
  if (process.env.POLYSIA_TEST_SHADOW === "1") verifyReplay(process.env)
  const installed = process.env.POLYSIA_TEST_URL
  if (process.env.POLYSIA_TEST_EFFECTS === "1" && !installed)
    throw new Error("Installed effects require a verified QA origin")
  if (installed) {
    await verifyOrigin(installed)
    if (process.env.POLYSIA_TEST_FIXTURE) return
    // A console issues one outstanding challenge per installation. Serialize only
    // sign-in across workers. The directory never contains credentials or sessions.
    const directory = mkdtempSync(join(tmpdir(), "polysia-owner-"))
    process.env.POLYSIA_TEST_ENTRY = directory
    return () => rmdirSync(directory)
  } else if (process.env.POLYSIA_TEST_REVISION || process.env.GITHUB_ACTIONS) {
    throw new Error("Missing installed QA target")
  }
}
