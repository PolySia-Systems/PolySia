import {spawnSync} from "node:child_process";
import {resolve} from "node:path";

const [scope, ...extra] = process.argv.slice(2);
if (!["host","offline","builder"].includes(scope) || extra.length)
  throw new Error("Choose host, offline or builder. Unknown impact requires the complete Repository check.");

const root = resolve(import.meta.dirname, "../..");
function run(command, args, cwd = root) {
  const started = performance.now();
  const result = spawnSync(command, args, {cwd, stdio:"inherit"});
  console.log(args.join(" "), ((performance.now()-started)/1000).toFixed(2)+"s");
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

console.log("Focused feedback only. Required delivery still needs the complete Repository check.");
run("git", ["diff","--check","HEAD"]);
if (scope === "host") {
  run(process.execPath, ["tests/browser/required-host.js"]);
  run(process.platform === "win32" ? "python" : "python3", ["-m","tests.required_unittest","tools/tests"]);
} else {
  const offline = scope === "offline";
  if (offline) {
    for (const step of ["lint:hooks","build"])
      run(process.execPath, [process.env.npm_execpath,"--prefix","frontend","run",step]);
  }
  const selection = offline ? ["--config","explore-offline.config.js"] :
    ["strategy-builder.spec.js","editor-integrity.spec.js","--grep-invert","@public-provider"];
  run(process.execPath, ["node_modules/@playwright/test/cli.js","test",...selection,
    "--update-snapshots=none","--trace=off","--forbid-only","--retries=0","--reporter=line"],
    import.meta.dirname);
}
