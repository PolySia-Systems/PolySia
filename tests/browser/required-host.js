import assert from "node:assert/strict";
import {globSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {run} from "node:test";

// Keep required host registrations literal, with native assertion plans.
// An empty file gets a synthetic pass but never produces a matching leaf.
export function inventory(directory) {
  const cases = new Map();
  for (const file of globSync("*.test.js", {cwd:directory})) {
    const path = join(directory, file);
    const names = new Set();
    for (const match of readFileSync(path, "utf8").matchAll(/\btest\("([^"\\]+)", \{plan:[1-9]\d*[,}]/g)) {
      assert.ok(!names.has(match[1]), "Duplicate host case " + match[1]);
      names.add(match[1]);
    }
    assert.ok(names.size, "No planned host cases in " + file);
    cases.set(path, names);
  }
  assert.ok(cases.size, "No host test files");
  return cases;
}

if (import.meta.main) {
  const required = inventory(import.meta.dirname);
  const files = [...required.keys()];
  const totals = new Map(files.map(file => [file, required.get(file).size]));
  const count = [...totals.values()].reduce((sum, size) => sum + size);
  totals.set(undefined, count); // The aggregate follows the individual file summaries.
  for await (const {type, data} of run({files, forbidOnly:true})) {
    if (type === "test:fail") throw data.details.error;
    if (type === "test:pass") {
      assert.ok(!data.skip && !data.todo && data.details.type === "test" &&
                data.file === data.entryFile && required.get(data.file)?.delete(data.name),
                "Skipped, TODO or unexpected host case " + data.name);
      console.log("Passed", data.name);
    }
    if (type === "test:summary") {
      assert.ok(data.success && totals.has(data.file));
      assert.equal(data.counts.passed, totals.get(data.file));
      assert.equal(data.counts.tests, data.counts.passed);
      totals.delete(data.file);
    }
  }
  assert.ok(!totals.size && [...required.values()].every(names => !names.size), "Incomplete host run");
  console.log("Verified " + count + " native host cases.");
}
