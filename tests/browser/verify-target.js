export async function verifyOrigin(baseURL) {
  const { POLYSIA_TEST_PROJECT: project, POLYSIA_TEST_REVISION: revision } = process.env;
  if (!/^polysia-(?:ci|(?:[a-z0-9]+-)*qa(?:-[a-z0-9]+)*)$/.test(project ?? "") ||
      project.startsWith("polysia-r-")) {
    throw new Error("Set POLYSIA_TEST_PROJECT to the exact disposable QA project.");
  }
  if (!/^[0-9a-f]{40}$/.test(revision ?? "")) throw new Error("Set POLYSIA_TEST_REVISION to the intended source revision.");
  const url = new URL(baseURL);
  if (url.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Use a loopback HTTP origin for the QA target.");
  }
  const response = await fetch(new URL("/health", url), {
    redirect: "error", signal: AbortSignal.timeout(10000),
  });
  if (response.status !== 200) throw new Error("QA readiness request failed.");
  const health = await response.json();
  if (health?.application !== "polysia") throw new Error("Unexpected application identity.");
  if (health.environment !== project) throw new Error("Unexpected QA namespace.");
  if (health.mode !== "shadow") throw new Error("Expected Shadow mode.");
  if (health.live_enabled !== false) throw new Error("Expected Live explicitly disabled.");
  if (health.ready !== true) throw new Error("QA workspace is unavailable.");
  if (health.release?.source_revision !== revision) throw new Error("Unexpected QA release revision.");
}

export default async function verifyTarget(config) {
  for (const project of config.projects) await verifyOrigin(project.use.baseURL);
}
