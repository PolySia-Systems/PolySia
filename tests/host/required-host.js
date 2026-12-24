import assert from "node:assert/strict";
import {globSync, readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {join, resolve} from "node:path";
import {run} from "node:test";

// Review the full literal title set before changing a frontend suite fingerprint.
const reviewed = {
  "tests/architecture.mjs": "97defed74b01ad9d5e64eff18927b40a463bff9083b394bbb9d16a3cee189a22",
  "tests/contracts.mjs": "62b43041dddb9e5dae2c286b638bfc8da6ea9af34eca9288bf420d2fba7bda86",
  "tests/required.mjs": "6e85c4c2f1e24dcd91ab644d14358399c6b0962bd0b1944654dc42c65c20bdf0",
};

function leaves(file, pattern) {
  const names = new Set();
  for (const [, name] of readFileSync(file, "utf8").matchAll(pattern)) {
    assert.ok(!names.has(name), "Duplicate native case " + name);
    names.add(name);
  }
  assert.ok(names.size, "No native cases in " + file);
  return names;
}

function inventory(args) {
  if (args.length) {
    const [file] = args;
    assert.ok(args.length === 1 && Object.hasOwn(reviewed, file), "Unknown suite or filter");
    const names = leaves(file, /^test\("([^"\\]+)",/gm);
    const digest = createHash("sha256").update([...names].sort().join("\n")).digest("hex");
    assert.equal(digest, reviewed[file], "Review changed native cases in " + file);
    return new Map([[resolve(file), names]]);
  }
  const cases = new Map();
  for (const file of globSync("*.test.js", {cwd:import.meta.dirname})) {
    const path = join(import.meta.dirname, file);
    cases.set(path, leaves(path, /\btest\("([^"\\]+)", \{plan:[1-9]\d*[,}]/g));
  }
  assert.ok(cases.size, "No host test files");
  return cases;
}

if (import.meta.main) {
  const { engines } = JSON.parse(readFileSync(join(import.meta.dirname, "package.json"), "utf8"));
  assert.equal(process.versions.node, engines.node, "Unexpected host Node version");
  const required = inventory(process.argv.slice(2));
  const files = [...required.keys()];
  const totals = new Map(files.map(file => [file, required.get(file).size]));
  const count = [...totals.values()].reduce((sum, size) => sum + size);
  totals.set(undefined, count); // The aggregate follows the individual file summaries.
  for await (const {type, data} of run({files, forbidOnly:true})) {
    if (type === "test:fail") {
      // The test runner can terminate before an uncaught error reaches stderr.
      // Report only a reviewed title and source location, never assertion values.
      const error = data.details.error;
      const location = error.cause?.stack?.match(/^\s+at .*[/\\]([\w.-]+\.(?:mjs|js):\d+:\d+)\)?$/m);
      console.error("Failed", required.get(data.file)?.has(data.name) ? data.name : "native suite",
                    location?.[1] ?? "at line " + data.line);
      throw error;
    }
    if (type === "test:pass") {
      assert.ok(!data.skip && !data.todo && data.details.type === "test" &&
                data.file === data.entryFile && required.get(data.file)?.delete(data.name),
                "Skipped, TODO or unexpected native case " + data.name);
      console.log("Passed", data.name);
    }
    if (type === "test:summary") {
      assert.ok(data.success && totals.has(data.file));
      assert.equal(data.counts.passed, totals.get(data.file));
      assert.equal(data.counts.tests, data.counts.passed);
      totals.delete(data.file);
    }
  }
  assert.ok(!totals.size && [...required.values()].every(names => !names.size), "Incomplete native run");
  console.log("Verified " + count + " native cases.");
}
