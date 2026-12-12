import {test} from "node:test";
import {execFileSync} from "node:child_process";
import {copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {join} from "node:path";
import {pathToFileURL} from "node:url";

async function receipts(t, projects) {
  const cwd = mkdtempSync(join(import.meta.dirname, ".receipt-"));
  t.after(() => rmSync(cwd, {recursive:true, force:true}));
  const metadata = {sourceRevision:"a".repeat(40), project:"polysia-ci", origin:"http://127.0.0.1:1", invocation:"control"};
  Object.assign(process.env, {POLYSIA_TEST_REVISION:metadata.sourceRevision, POLYSIA_TEST_PROJECT:metadata.project,
    POLYSIA_TEST_URL:metadata.origin, POLYSIA_TEST_RUN:metadata.invocation});
  const validator = join(cwd, "required-results.js");
  copyFileSync(join(import.meta.dirname, "required-results.js"), validator);
  writeFileSync(join(cwd, "playwright.config.js"), "export default " +
    JSON.stringify({metadata, projects, outputDir:"./out", workers:1}));
  writeFileSync(join(cwd, "control.spec.js"), [
    'import {test, expect} from "@playwright/test";',
    'test("healthy", () => expect(1).toBe(1));',
    'test("separate", {tag:"@public-provider"}, () => expect(2).toBe(2));',
  ].join("\n"));
  function report(name, flags) {
    const path = join(cwd, name + ".json");
    execFileSync(process.execPath, [join(import.meta.dirname, "node_modules/@playwright/test/cli.js"),
      "test", "--reporter=json", ...flags], {cwd, timeout:30000,
      env:{...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME:path}});
    return JSON.parse(readFileSync(path, "utf8"));
  }
  return {verify:(await import(pathToFileURL(validator))).verify,
    list:report("list", ["--list", "--grep", ".*", "--grep-invert", "(?!)"]),
    run:report("run", ["--grep-invert", "@public-provider"])};
}

test("locked Playwright reports bind an unnamed project to one real pass", {plan:30}, async t => {
  const {verify, list, run} = await receipts(t);
  t.assert.deepEqual(verify(list, run), {required:1, excluded:1});
  for (const change of [
    spec => delete spec.tests[0].projectId,
    spec => spec.tests[0].projectId = null,
    spec => spec.tests[0].projectId = spec.tests[0].projectName = "invented",
    spec => spec.id = "",
    spec => spec.tests = [],
    spec => spec.tags = ["public-provider"],
  ]) {
    const copies = structuredClone([list, run]);
    for (const receipt of copies) change(receipt.suites[0].specs[0]);
    t.assert.throws(() => verify(...copies), undefined, String(change));
  }
  for (const index of [0, 1]) {
    const copies = structuredClone([list, run]);
    const specs = copies[index].suites[0].specs;
    specs.push(specs[0]);
    t.assert.throws(() => verify(...copies), /duplicate/i);
    for (const key of ["origin", "sourceRevision", "project", "invocation"]) {
      const wrong = structuredClone([list, run]);
      wrong[index].config.metadata[key] = "wrong";
      t.assert.throws(() => verify(...wrong), /receipt/);
    }
  }
  for (const change of [
    spec => spec.file = "wrong.spec.js",
    spec => spec.tags = ["public-provider"],
    spec => spec.tests[0].expectedStatus = "skipped",
    spec => spec.tests[0].results = [],
    spec => spec.tests[0].results.push(spec.tests[0].results[0]),
    spec => spec.tests[0].results[0].retry = 1,
    spec => spec.tests[0].results[0].status = "skipped",
    spec => spec.tests[0].results[0].status = "failed",
    spec => spec.tests.push(spec.tests[0]),
    spec => spec.tests.unshift({...spec.tests[0], results:[{status:"failed"}]}),
  ]) {
    const copy = structuredClone(run);
    change(copy.suites[0].specs[0]);
    t.assert.throws(() => verify(list, copy), undefined, String(change));
  }
  t.assert.throws(() => verify(list, {...run, errors:[{}]}));
  t.assert.throws(() => verify(list, {...run, suites:[]}));
  t.assert.throws(() => verify(list, {...run, suites:[...run.suites, ...list.suites]}));
});

test("locked Playwright preserves two configured project identities", {plan:1}, async t => {
  const {verify, list, run} = await receipts(t, [{name:"one"}, {name:"two"}]);
  t.assert.deepEqual(verify(list, run), {required:2, excluded:2});
});
