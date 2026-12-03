export default async function verifyTarget(config) {
  const { baseURL } = config.projects[0].use;
  const response = await fetch(new URL("/health", baseURL), { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("Cannot verify the browser test installation.");
  const health = await response.json();
  if (health.application !== "polysia" || health.mode !== "shadow" ||
      typeof health.environment !== "string" || !health.environment.trim() ||
      health.environment === "polysia-dev" || health.live_enabled !== false) {
    throw new Error("Browser tests require an isolated nontrading installation. Check POLYSIA_TEST_URL.");
  }
}
