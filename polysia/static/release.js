"use strict";

const apply = document.querySelector("#update-apply");
const feedback = document.querySelector("#update-status");
const refresh = document.querySelector("#update-refresh");
let selected = null, serial = 0, timer;
let lastConfirmed = null;
const phases = {
  unconfigured: "No operator-staged release is configured.",
  withdrawn: "The operator withdrew this release offer.",
  staged: "Ready to install",
  requested: "Request saved. You can close this page.",
  applying: "Installing. This workspace may briefly disconnect.",
  rolling_back: "The operator is restoring the previous release.",
  rollback_failed: "The operator needs to repair release recovery.",
  rolled_back: "The previous release is running and verified.",
  verified: "Installed and checked on this host.",
  failed: "Installation needs operator attention."
};
async function readRelease(submit = false) {
  const request = ++serial;
  clearTimeout(timer);
  apply.disabled = true;
  try {
    const response = await fetch(submit ? "/api/release-request" : "/api/release-status", {
      ...(submit ? {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({id:selected})} : {}),
      signal:AbortSignal.timeout(6000), cache:"no-store"
    });
    const data = await response.json();
    if (request !== serial) return;
    if (!response.ok) throw new Error(data.error || "Could not read release information.");
    selected = data.id || null;
    const summary = [phases[data.phase] || "Unknown update state.", data.target, data.detail].filter(Boolean).join(" · ");
    lastConfirmed = {summary, at: new Date().toISOString()};
    feedback.textContent = summary;
    apply.hidden = data.phase !== "staged";
    apply.disabled = false;
    if (["requested","applying","rolling_back"].includes(data.phase)) timer = setTimeout(readRelease, 3000);
  } catch (error) {
    if (request !== serial) return;
    selected = null;
    const failure = submit ? "Installation request unconfirmed." : "Waiting for the workspace.";
    const previous = lastConfirmed ? " Last confirmed " + lastConfirmed.at + " (stale): " + lastConfirmed.summary : "";
    feedback.textContent = failure + " " + error.message + previous;
    apply.hidden = true;
    timer = setTimeout(readRelease, 5000);
  }
}
refresh.onclick = () => readRelease();
apply.onclick = () => readRelease(true);
readRelease();
