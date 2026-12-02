"use strict";

const apply = document.querySelector("#update-apply");
const feedback = document.querySelector("#update-status");
const refresh = document.querySelector("#update-refresh");
let selected = null, serial = 0, timer;
const phases = {
  unconfigured: "No operator-staged release is configured.",
  staged: "Ready to install",
  requested: "Request saved. You can close this page.",
  applying: "Installing. This workspace may briefly disconnect.",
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
    feedback.textContent = [phases[data.phase] || "Unknown update state.", data.target, data.detail].filter(Boolean).join(" · ");
    apply.hidden = data.phase !== "staged";
    apply.disabled = false;
    if (["requested","applying"].includes(data.phase)) timer = setTimeout(readRelease, 3000);
  } catch (error) {
    if (request !== serial) return;
    feedback.textContent = "Waiting for the workspace. " + error.message;
    apply.hidden = true;
    timer = setTimeout(readRelease, 5000);
  }
}
refresh.onclick = () => readRelease();
apply.onclick = () => readRelease(true);
readRelease();
