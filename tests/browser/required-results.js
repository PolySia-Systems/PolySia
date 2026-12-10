import assert from "node:assert/strict";
import {globSync, readFileSync} from "node:fs";

const read = path => JSON.parse(readFileSync(path, "utf8"));
const [inventory, execution] = process.argv.slice(2).map(read);
const metadata = {
  sourceRevision:process.env.POLYSIA_TEST_REVISION, project:process.env.POLYSIA_TEST_PROJECT,
  origin:process.env.POLYSIA_TEST_URL, invocation:process.env.POLYSIA_TEST_RUN,
};
function specs(report) {
  for (const [field, expected] of Object.entries(metadata)) {
    assert.ok(expected && report.config.metadata[field] === expected, "Wrong browser receipt " + field);
  }
  assert.deepEqual(report.errors, [], "Playwright reported a suite error");
  function cases(suite) {
    return [...(suite.specs ?? []), ...(suite.suites ?? []).flatMap(cases)];
  }
  return report.suites.flatMap(cases);
}

const all = specs(inventory);
const files = globSync("**/*.spec.js", {cwd:import.meta.dirname, exclude:["node_modules/**", "test-results/**"]});
assert.deepEqual(new Set(all.map(spec => spec.file)), new Set(files.map(file => file.replaceAll("\\", "/"))),
                 "Full discovery omitted a source spec");
const required = all.filter(spec => !spec.tags.includes("public-provider"));
assert.ok(required.length, "Empty deterministic browser suite");
const results = specs(execution);
const entries = specs => specs.flatMap(spec => spec.tests.map(test => [spec.id + "/" + test.projectId, test]));
const expected = new Map(entries(required));
const observed = new Map(entries(results));
assert.deepEqual(new Set(observed.keys()), new Set(expected.keys()), "Mandatory browser selection differs from discovery");
for (const [id, test] of observed) {
  assert.equal(test.expectedStatus, "passed", "Non-passing expectation for " + id);
  assert.deepEqual(test.results.map(result => result.status), ["passed"], "Incomplete or unstable result for " + id);
}
console.log(`Verified ${observed.size} deterministic browser cases; ${all.length - required.length} public-provider cases excluded.`);
