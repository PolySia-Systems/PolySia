import assert from "node:assert/strict";
import test from "node:test";
import verifyTarget from "./verify-target.js";

test("writes can only be exercised on the intended disposable workspace", async t => {
  const health = { application: "polysia", environment: "", mode: "shadow", live_enabled: false };
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.href, "http://127.0.0.1:19800/health");
    assert.equal(options.method ?? "GET", "GET");
    return Response.json(health);
  });
  const config = { projects: [{ use: { baseURL: "http://127.0.0.1:19800" } }] };
  const restored = "polysia-r-" + "a".repeat(30);
  const original = process.env.POLYSIA_TEST_PROJECT;
  try {
    for (const [actual, expected, allowed] of [
      ["polysia-ci", null, true], ["polysia-positions-qa", null, true],
      ["polysia-private", null, false], ["polysia-private", "polysia-private", true],
      ["polysia-positions-qa", "polysia-other-qa", false],
      ["polysia-dev", "polysia-dev", false], [restored, null, false], [restored, restored, false],
    ]) {
      health.environment = actual;
      if (expected === null) delete process.env.POLYSIA_TEST_PROJECT;
      else process.env.POLYSIA_TEST_PROJECT = expected;
      const before = fetch.mock.callCount();
      if (allowed) await verifyTarget(config);
      else await assert.rejects(verifyTarget(config), /isolated nontrading installation/);
      assert.equal(fetch.mock.callCount(), before + 1);
    }
  } finally {
    if (original === undefined) delete process.env.POLYSIA_TEST_PROJECT;
    else process.env.POLYSIA_TEST_PROJECT = original;
  }
});
