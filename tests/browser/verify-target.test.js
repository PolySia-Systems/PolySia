import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import verifyTarget from "./verify-target.js";

test("the installed-suite entry reads only the intended ready Shadow release", async t => {
  const project = "polysia-gates-qa", revision = "a".repeat(40);
  // Node runs this test file in an isolated child process.
  process.env.POLYSIA_TEST_PROJECT = project;
  process.env.POLYSIA_TEST_REVISION = revision;
  const healthy = {application:"polysia", environment:project, mode:"shadow", live_enabled:false,
                   ready:true, release:{source_revision:revision}};
  let body = JSON.stringify(healthy), status = 200;
  const requests = [];
  const server = createServer((request, response) => {
    requests.push([request.method, request.url]);
    response.writeHead(status, {"Content-Type":"application/json"});
    response.end(body);
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const config = {projects:[{use:{baseURL:"http://127.0.0.1:" + server.address().port}}]};
  await verifyTarget(config);
  for (const [field, value, reason] of [
    ["application", "other", /application identity/], ["mode", "live", /Shadow mode/],
    ["live_enabled", true, /explicitly disabled/], ["live_enabled", undefined, /explicitly disabled/],
    ["live_enabled", "false", /explicitly disabled/], ["environment", "polysia-other-qa", /namespace/],
    ["ready", false, /unavailable/], ["release", {source_revision:"f".repeat(40)}, /release revision/],
  ]) {
    body = JSON.stringify({...healthy, [field]:value});
    await assert.rejects(verifyTarget(config), reason);
  }
  body = "{";
  await assert.rejects(verifyTarget(config), SyntaxError);
  status = 503;
  await assert.rejects(verifyTarget(config), /readiness request failed/);
  const before = requests.length;
  for (const protectedProject of ["polysia-dev", "polysia-r-fixture-qa", "polysia-private", ""]) {
    process.env.POLYSIA_TEST_PROJECT = protectedProject;
    await assert.rejects(verifyTarget(config), /exact disposable QA project/);
  }
  assert.equal(requests.length, before);
  assert.ok(requests.every(([method, path]) => method === "GET" && path === "/health"));
});
