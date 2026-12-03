export default async function verifyTarget(config) {
  const { baseURL } = config.projects[0].use;
  const response = await fetch(new URL("/health", baseURL), { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("Cannot verify the browser test installation.");
  const health = await response.json();
  const project = health.environment;
  const expected = process.env.POLYSIA_TEST_PROJECT;
  const disposable = typeof project === "string" && project.startsWith("polysia-") &&
    project !== "polysia-dev" && !project.startsWith("polysia-r-") &&
    (expected ? project === expected : project === "polysia-ci" || project.split("-").includes("qa"));
  if (health.application !== "polysia" || health.mode !== "shadow" ||
      !disposable || health.live_enabled !== false) {
    throw new Error("Browser tests require an isolated nontrading installation. Check POLYSIA_TEST_URL.");
  }
}
