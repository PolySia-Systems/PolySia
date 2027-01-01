import partitions from "./partitions.json" with { type: "json" }
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

// Review additions, removals and replacements against the previous inventory
// before updating these digests. Each covers sorted, complete Playwright title paths.
// An unreviewed journey has no qualifying digest. Neither a missing file nor
// a receipt for a different submission can establish installed coverage.
export const reviewed = {
  controlled: "9e1d93ff8e608980106f45e2352ac0db4784de400c42f96c4db223aa5f49ce86",
  research: "a411d0aba623c3c6550fe94d51dbc3311853a92b5130196d82c87b731fb6d4a6",
  shadow: "7a6b13594c71a18ee1616012dfc9f83e03d493bc766dfe40110a4d21acd02522",
  execution: "8737c9758bc9212fb1ab71cfaec447e0b47d08892950bc642da92057c0301bd8",
}
const installed = new Map(Object.entries(partitions).map(([mode, file]) => [file, mode]))

export function identities(paths, mode, files = []) {
  const cases = paths.filter(([, , file]) => {
    const owner = installed.get(file) ?? "controlled"
    return mode === "selected" ? owner === "controlled" && files.includes(file) : owner === mode
  })
  for (const file of files)
    assert(
      cases.some((path) => path[2] === file),
      "Missing selected spec " + file
    )
  return ordered(cases)
}

function ordered(paths) {
  const ids = paths.map((path) => JSON.stringify(path)).sort()
  assert(ids.length, "Empty browser partition")
  assert.equal(new Set(ids).size, ids.length, "Duplicated browser identity")
  return ids
}

export function digest(ids) {
  return createHash("sha256").update(ids.join("\n")).digest("hex")
}

export function checkMode(mode, env) {
  const effects = mode !== "controlled" && mode !== "selected"
  const fixture = mode === "research" || mode === "execution"
  assert.equal(env.POLYSIA_TEST_EFFECTS, effects ? "1" : undefined, "Wrong effects mode")
  assert.equal(
    env.POLYSIA_TEST_SHADOW,
    mode === "shadow" || mode === "execution" ? "1" : undefined,
    "Wrong Shadow mode"
  )
  if (fixture)
    assert.match(env.POLYSIA_TEST_FIXTURE ?? "", /^[0-9a-f]{64}$/, "Missing test fixture")
  else assert.equal(env.POLYSIA_TEST_FIXTURE, undefined, "Unexpected test fixture")
  if (env.GITHUB_ACTIONS) {
    assert.notEqual(mode, "selected", "Local selection cannot qualify CI")
    assert.equal(
      env.POLYSIA_TEST_URL,
      fixture ? "http://127.0.0.1:18764" : "http://127.0.0.1:18765"
    )
  }
}

function playwright(report, ...args) {
  execFileSync(
    process.execPath,
    [
      fileURLToPath(import.meta.resolve("@playwright/test/cli")),
      "test",
      ...args,
      ...(process.env.GITHUB_ACTIONS && !args.includes("--list") ? ["--max-failures=1"] : []),
    ],
    {
      stdio: "inherit",
      env: { ...process.env, POLYSIA_CASES: report },
    }
  )
  return JSON.parse(readFileSync(report, "utf8"))
}

export function receipt(mode, env) {
  const { RUNNER_TEMP, POLYSIA_TEST_REVISION, POLYSIA_TEST_RUN } = env
  assert.match(POLYSIA_TEST_REVISION, /^[0-9a-f]{40}$/)
  assert.match(POLYSIA_TEST_RUN, /^\d+-\d+$/)
  return join(RUNNER_TEMP, `browser-${POLYSIA_TEST_RUN}-${POLYSIA_TEST_REVISION}-${mode}.txt`)
}

export function verifyReceipts(env, inventory = reviewed) {
  for (const mode of ["controlled", ...Object.keys(partitions)]) {
    const expected = inventory[mode]
    assert.ok(
      typeof expected === "string" && /^[a-f0-9]{64}$/.test(expected),
      "Missing reviewed browser evidence for " + mode
    )
    assert.equal(
      readFileSync(receipt(mode, env), "utf8"),
      expected,
      "Invalid browser evidence for " + mode
    )
  }
}

export function reconcile(actual, expected, mode) {
  assert.deepEqual(
    ordered(actual),
    expected,
    "Incomplete or unexpected browser results for " + mode
  )
}

export function verifyInventory(listed, expected = reviewed) {
  for (const [mode, hash] of Object.entries(expected)) {
    assert.equal(
      digest(identities(listed, mode)),
      hash,
      "Incomplete or changed " + mode + " inventory. Review npm run required -- inventory."
    )
  }
}

function run(mode, ...files) {
  if (mode === "selected") {
    assert(files.length && files.length === new Set(files).size)
    for (const file of files) assert.match(file, /^[\w][\w.-]*\.spec\.ts$/)
  } else assert(!files.length, "Filters are not permitted for required browser runs")
  if (mode === "verify") return verifyReceipts(process.env)
  using temp = mkdtempDisposableSync(join(tmpdir(), "browser-"))
  const listed = playwright(
    join(temp.path, "listed.json"),
    "--config",
    "tests/inventory.config.ts",
    "--list"
  )
  if (mode === "inventory") {
    for (const name of Object.keys(reviewed)) {
      if (!listed.some(([, , file]) => (installed.get(file) ?? "controlled") === name)) {
        console.log(name, "0 • unqualified")
        continue
      }
      const expected = identities(listed, name)
      for (const id of expected) console.log(name, id)
      console.log(name, expected.length, digest(expected))
    }
    return
  }
  checkMode(mode, process.env)
  const expected = identities(listed, mode, files)
  const partition = mode === "selected" ? "controlled" : mode
  const hash = digest(mode === "selected" ? identities(listed, partition) : expected)
  const verify = () =>
    assert.equal(
      hash,
      reviewed[partition],
      "Incomplete or changed " + partition + " inventory. Review npm run required -- inventory."
    )
  // Local additions should run immediately. No changed partition can pass
  // until its identity changes are accounted for, even on a selected run.
  if (mode === "controlled" && process.env.GITHUB_ACTIONS) verifyInventory(listed)
  else if (mode !== "selected") verify()
  const actual = playwright(
    join(temp.path, "executed.json"),
    ...files.map((file) => "[/\\\\]" + file.replaceAll(".", "\\.") + "$")
  )
  reconcile(actual, expected, mode)
  if (mode === "selected") verify()
  if (process.env.GITHUB_ACTIONS)
    writeFileSync(receipt(mode, process.env), digest(expected), { flag: "wx" })
  console.log("Verified", mode, expected.length, "browser cases")
}

if (import.meta.main) run(...process.argv.slice(2))
