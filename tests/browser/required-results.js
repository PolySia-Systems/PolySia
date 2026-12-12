import assert from "node:assert/strict";
import {globSync, readFileSync} from "node:fs";
import config from "./playwright.config.js";

const metadata = {
  sourceRevision:process.env.POLYSIA_TEST_REVISION, project:process.env.POLYSIA_TEST_PROJECT,
  origin:process.env.POLYSIA_TEST_URL, invocation:process.env.POLYSIA_TEST_RUN,
};
const projects = (config.projects ?? [{}]).map(({name = ""}) => name);
const files = globSync("**/*.spec.js", {cwd:import.meta.dirname, exclude:["node_modules/**", "test-results/**"]});
const sources = new Set(files.map(file => file.replaceAll("\\", "/")));

function cases(report, collected) {
  for (const [field, expected] of Object.entries(metadata)) {
    assert.ok(expected && report.config.metadata[field] === expected, "Wrong browser receipt " + field);
  }
  assert.deepEqual(report.errors, [], "Playwright reported a suite error");
  assert.deepEqual(report.config.projects.map(p => [p.id, p.name]), projects.map(name => [name, name]),
                   "Browser projects differ from the checked configuration");
  const entries = new Map(), ids = new Set(), found = new Set();
  function visit(suite) {
    assert.ok(sources.has(suite.file) && Array.isArray(suite.specs), "Invalid browser suite");
    for (const spec of suite.specs) {
      assert.equal(spec.file, suite.file);
      assert.ok(typeof spec.id === "string" && /^[a-f0-9]{20}-[a-f0-9]{20}$/.test(spec.id) &&
                !ids.has(spec.id), "Invalid or duplicate browser spec ID");
      ids.add(spec.id);
      found.add(spec.file);
      assert.ok(typeof spec.title === "string" && spec.title.trim() && spec.ok === true);
      assert.ok(Array.isArray(spec.tags) && spec.tags.every(tag => typeof tag === "string" && tag));
      assert.ok(Array.isArray(spec.tests) && spec.tests.length, "Empty browser spec " + spec.file);
      for (const test of spec.tests) {
        const {projectId, projectName, results} = test;
        assert.ok(Object.hasOwn(test, "projectId") && typeof projectId === "string" &&
                  projects.includes(projectId) && projectName === projectId, "Invalid browser project");
        const id = JSON.stringify([spec.id, projectId]);
        assert.ok(!entries.has(id), "Duplicate browser test " + id);
        assert.equal(test.expectedStatus, "passed", "Non-passing expectation for " + id);
        if (collected) {
          assert.deepEqual(results, []);
          assert.equal(test.status, "skipped");
        } else {
          assert.equal(test.status, "expected");
          assert.ok(Array.isArray(results) && results.length === 1, "Missing or retried result " + id);
          const [result] = results;
          assert.ok(result.status === "passed" && result.retry === 0 && !result.error &&
                    Number.isInteger(result.workerIndex) && result.workerIndex >= 0, "Invalid pass " + id);
          assert.deepEqual(result.errors, []);
        }
        entries.set(id, {file:spec.file, title:spec.title, line:spec.line, column:spec.column, tags:spec.tags});
      }
    }
    if (suite.suites !== undefined) suite.suites.forEach(visit);
  }
  report.suites.forEach(visit);
  if (collected) assert.deepEqual(found, sources, "Full discovery omitted a source spec");
  const {expected, skipped, unexpected, flaky} = report.stats;
  assert.deepEqual([expected, skipped, unexpected, flaky],
                   collected ? [0, entries.size, 0, 0] : [entries.size, 0, 0, 0], "Invalid browser totals");
  return entries;
}

export function verify(inventory, execution) {
  const all = cases(inventory, true);
  const required = new Map([...all].filter(([, spec]) => !spec.tags.includes("public-provider")));
  assert.ok(required.size, "Empty deterministic browser suite");
  assert.deepEqual(cases(execution, false), required, "Mandatory browser selection differs from discovery");
  return {required:required.size, excluded:all.size - required.size};
}

if (import.meta.main) {
  const {required, excluded} = verify(...process.argv.slice(2).map(path => JSON.parse(readFileSync(path, "utf8"))));
  console.log("Verified " + required + " deterministic browser cases, " + excluded + " public-provider cases excluded.");
}
