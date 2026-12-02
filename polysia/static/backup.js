const prepare = document.querySelector("#backup-download");
const statusLine = document.querySelector("#backup-status");
const receipt = document.querySelector("#backup-receipt");
const file = document.querySelector("#backup-file");
let fileUrl;

prepare.addEventListener("click", async () => {
  prepare.disabled = true;
  statusLine.textContent = "Preparing a consistent database snapshotâ€¦";
  try {
    const response = await fetch("/operations/backup", {method:"POST", body:"", cache:"no-store"});
    if (!response.ok) {
      const problem = await response.json();
      throw new Error(problem.error);
    }
    const checksum = response.headers.get("X-Backup-SHA256");
    const size = Number(response.headers.get("Content-Length"));
    if (!/^[0-9a-f]{64}$/.test(checksum) || size <= 0 || size >= 256 * 1024 * 1024)
      throw new Error("The backup receipt is incomplete. Prepare a new backup.");
    const blob = await response.blob();
    if (blob.size !== size) throw new Error("Download interrupted. Prepare a new backup.");
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
    const verified = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
    if (verified !== checksum) throw new Error("The received file differs from its SHA-256 receipt.");
    const nextUrl = URL.createObjectURL(blob);
    if (fileUrl) URL.revokeObjectURL(fileUrl);
    fileUrl = nextUrl;
    file.href = fileUrl;
    file.download = "polysia-" + checksum + ".sql";
    document.querySelector("#backup-sha").textContent = checksum;
    document.querySelector("#backup-time").textContent = new Date().toLocaleString();
    receipt.hidden = false;
    statusLine.textContent = "Ready to save Â· " + size.toLocaleString() + " bytes";
  } catch (error) {
    statusLine.textContent = error.message + (fileUrl ? " Your previous backup is still available." : "") + " You can retry here.";
  } finally {
    prepare.disabled = false;
  }
});
