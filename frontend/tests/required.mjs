import { test } from "node:test"
import assert from "node:assert/strict"
import {
  copyFileSync,
  readFileSync,
  mkdirSync,
  mkdtempDisposableSync,
  writeFileSync,
} from "node:fs"
import { resolve, join } from "node:path"
import { tmpdir } from "node:os"
import { spawnSync } from "node:child_process"
import Required from "./required.ts"
import { verifyReplay } from "./target.mjs"
import {
  identities,
  verifyInventory,
  reviewed,
  digest,
  checkMode,
  reconcile,
  receipt,
  verifyReceipts,
} from "./check-browser.mjs"

test("the complete title path and partition survive discovery, selection and execution", () => {
  const paths = ["A", "B"].map((name) => ["", "", "shadow.installed.spec.ts", name])
  const other = ["", "", "installed.spec.ts", "B"]
  const all = [...paths, other]
  const expected = identities(all, "shadow")
  reconcile(paths.toReversed(), expected, "shadow")
  assert.equal(identities(all, "research").length, 1)
  assert.throws(() => identities(all, "selected", [other[2]]), /Missing selected/)
  const local = ["boundary.spec.ts", "entry.spec.ts"].map((file) => ["", "", file, "local"])
  const mixed = [...all, ...local]
  const complete = [...mixed, ["", "", "execution.installed.spec.ts", "submit"]]
  const hashes = Object.fromEntries(
    Object.keys(reviewed).map((mode) => [mode, digest(identities(complete, mode))])
  )
  verifyInventory(complete, hashes)
  assert.throws(
    () => verifyInventory([...mixed, ["", "", "execution.installed.spec.ts", "changed"]], hashes),
    /changed execution inventory/
  )
  for (const files of [local, local.toReversed()]) {
    reconcile(
      local,
      identities(
        mixed,
        "selected",
        files.map((row) => row[2])
      ),
      "selected"
    )
  }
  for (const actual of [[], [paths[0]], [paths[0], other], [paths[0], paths[0]]])
    assert.throws(() => reconcile(actual, expected, "shadow"), /Empty|Incomplete|Duplicated/)
  assert.throws(() => identities(all, "selected", ["missing.spec.ts"]), /Missing selected/)
  const baseline = digest(
    identities(
      [
        ["", "", "a.spec.ts", "A"],
        ["", "", "b.spec.ts", "B"],
      ],
      "controlled"
    )
  )
  assert.notEqual(digest(identities([["", "", "a.spec.ts", "A"]], "controlled")), baseline)
})

test("only first-attempt passes can create execution evidence", async () => {
  const reporter = new Required()
  const pass = { status: "passed", retry: 0 }
  for (const results of [
    [],
    [{ ...pass, status: "skipped" }],
    [{ ...pass, retry: 1 }],
    [pass, pass],
  ]) {
    reporter.onBegin({}, { allTests: () => [{ results, expectedStatus: "passed" }] })
    assert.equal((await reporter.onEnd()).status, "failed")
  }
  const fixture = {
    POLYSIA_TEST_EFFECTS: "1",
    POLYSIA_TEST_SHADOW: "1",
    POLYSIA_TEST_FIXTURE: "a".repeat(64),
  }
  checkMode("execution", fixture)
  assert.throws(() => checkMode("shadow", fixture), /Unexpected test fixture/)
  assert.throws(() => checkMode("research", fixture), /Wrong Shadow mode/)
  assert.throws(() => checkMode("selected", { GITHUB_ACTIONS: "true" }), /Local selection/)
})

test("Replay rejects missing, stale or mismatched files before installed work", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "replay-"))
  const file = join(dir.path, "match.json")
  const shadow = {
    POLYSIA_REPLAY_FILE: file,
    POLYSIA_TEST_PROJECT: "polysia-ci",
    POLYSIA_TEST_REVISION: "a".repeat(40),
  }
  const execution = { ...shadow, POLYSIA_TEST_FIXTURE: "b".repeat(64) }
  assert.throws(() => verifyReplay({}), /POLYSIA_REPLAY_FILE/)
  assert.throws(() => verifyReplay({ ...shadow, POLYSIA_REPLAY_FILE: "relative" }), /absolute/)
  assert.throws(() =>
    verifyReplay({ ...shadow, POLYSIA_REPLAY_FILE: join(dir.path, "absent", "x") })
  )
  verifyReplay(shadow)
  assert.throws(() => verifyReplay(execution), /Shadow first/)
  writeFileSync(file, "{}")
  assert.throws(() => verifyReplay(shadow), /already exists/)
  assert.throws(() => verifyReplay(execution), /Replay must match/)
  const match = {
    account: crypto.randomUUID(),
    draft: crypto.randomUUID(),
    intent: crypto.randomUUID(),
    snapshot: "c".repeat(64),
    revision: 1,
    project: shadow.POLYSIA_TEST_PROJECT,
    release: shadow.POLYSIA_TEST_REVISION,
  }
  writeFileSync(file, JSON.stringify(match))
  verifyReplay(execution)
  for (const key of ["POLYSIA_TEST_PROJECT", "POLYSIA_TEST_REVISION"])
    assert.throws(() => verifyReplay({ ...execution, [key]: "different" }), /Replay must match/)
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), match)
})

test("a missing partition cannot be replaced by another or by a different revision", () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "browser-"))
  const env = {
    RUNNER_TEMP: temp.path,
    POLYSIA_TEST_RUN: "100-1",
    POLYSIA_TEST_REVISION: "a".repeat(40),
  }
  const hashes = Object.fromEntries(Object.keys(reviewed).map((mode) => [mode, digest([mode])]))
  for (const [mode, hash] of Object.entries(hashes)) {
    assert.throws(() => verifyReceipts(env, hashes), /ENOENT/)
    writeFileSync(receipt(mode, env), hash)
  }
  verifyReceipts(env, hashes)
  assert.throws(() => verifyReceipts(env, { ...hashes, research: null }), /Missing reviewed/)
  assert.throws(() => verifyReceipts(env, { controlled: hashes.controlled }), /Missing reviewed/)
  assert.throws(
    () => verifyReceipts({ ...env, POLYSIA_TEST_REVISION: "b".repeat(40) }, hashes),
    /ENOENT/
  )
  writeFileSync(receipt("execution", env), hashes.shadow)
  assert.throws(() => verifyReceipts(env, hashes), /Invalid browser evidence/)
})

test("native selection rejects a filtered execution or a missing reporter", () => {
  using dir = mkdtempDisposableSync(resolve("browser-"))
  const tests = join(dir.path, "tests")
  mkdirSync(tests)
  for (const file of ["inventory.config.ts", "required.ts", "partitions.json"])
    copyFileSync(join("tests", file), join(tests, file))
  const source = 'import {test} from "@playwright/test"; test("one",()=>{}); test("two",()=>{});'
  writeFileSync(join(tests, "sample.spec.ts"), source)
  const gate = join(tests, "check-browser.mjs")
  const baseline = digest(
    identities(
      ["one", "two"].map((title) => ["", "", "sample.spec.ts", title]),
      "controlled"
    )
  )
  writeFileSync(
    gate,
    readFileSync("tests/check-browser.mjs", "utf8").replace(reviewed.controlled, baseline)
  )
  const env = { ...process.env }
  delete env.GITHUB_ACTIONS
  const run = (config, status, message) => {
    writeFileSync(
      join(dir.path, "playwright.config.ts"),
      'export default {testDir:"./tests",' + config + "}"
    )
    const result = spawnSync(process.execPath, [gate, "selected", "sample.spec.ts"], {
      cwd: dir.path,
      encoding: "utf8",
      env,
      timeout: 30000,
    })
    const log = result.stdout + result.stderr
    assert.equal(result.status, status, log)
    assert.match(log, message)
  }
  const reporter = 'reporter:[["./tests/required.ts"]]'
  run(reporter, 0, /Verified selected 2/)
  run(reporter + ",grep:/one/", 1, /Incomplete or unexpected/)
  run('reporter:"list"', 1, /ENOENT.*executed.json/)
  writeFileSync(join(tests, "sample.spec.ts"), source.replace('test("two",()=>{});', ""))
  run(reporter, 1, /Incomplete or changed controlled inventory/)
  writeFileSync(
    join(tests, "sample.spec.ts"),
    source + 'import {writeFileSync} from "node:fs";test("new",()=>writeFileSync("proof","ran"));'
  )
  run(reporter, 1, /Incomplete or changed controlled inventory/)
  assert.equal(readFileSync(join(dir.path, "proof"), "utf8"), "ran")
})
