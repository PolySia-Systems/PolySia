import {isDiagnostic} from "./generated/isDiagnostic.cjs";
import {isHealth} from "./generated/isHealth.cjs";
import {isReleaseNotice} from "./generated/isReleaseNotice.cjs";
import {isOperationError} from "./generated/isOperationError.cjs";
import type {Diagnostic, RequestRelease} from "./generated/types";

function usableDiagnostic(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("diagnostic" in value) || isDiagnostic(value.diagnostic)) return value;
  const {diagnostic: _unavailable, ...core} = value;
  return core;
}

export function startupHealth() {
  const node = document.getElementById("initial-health");
  const value = usableDiagnostic(JSON.parse(node?.textContent || "null"));
  if (!isHealth(value)) throw new Error("Unrecognized runtime information.");
  return value;
}

export class OperationsError extends Error {
  constructor(message: string, readonly diagnostic?: Diagnostic) { super(message); }
}

async function problem(response: Response) {
  const body = usableDiagnostic(await response.json().catch(() => null));
  return isOperationError(body) ? new OperationsError(body.error, body.diagnostic)
    : new OperationsError("Workspace returned HTTP " + response.status + ".");
}

export async function releaseStatus(id?: string, signal?: AbortSignal) {
  const abort = AbortSignal.timeout(6000);
  const response = await fetch(id ? "/api/release-request" : "/api/release-status", {
    cache: "no-store", signal: signal ? AbortSignal.any([signal, abort]) : abort,
    ...(id ? {method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({id} satisfies RequestRelease)} : {}),
  });
  if (!response.ok) throw await problem(response);
  const notice: unknown = await response.json();
  if (!isReleaseNotice(notice) || (notice.phase === "staged" && (!notice.id || !notice.target))) {
    throw new Error("The release notice is incomplete.");
  }
  return notice;
}

export async function prepareBackup() {
  const response = await fetch("/operations/backup", {method:"POST", body:"", cache:"no-store"});
  if (!response.ok) throw await problem(response);
  const checksum = response.headers.get("X-Backup-SHA256");
  const size = Number(response.headers.get("Content-Length"));
  if (!checksum || !/^[0-9a-f]{64}$/.test(checksum) || !Number.isSafeInteger(size) || size <= 0 || size >= 256 * 1024 * 1024)
    throw new Error("The backup receipt is incomplete.");
  const blob = await response.blob();
  if (blob.size !== size) throw new Error("Download interrupted.");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  if (Array.from(digest, b => b.toString(16).padStart(2, "0")).join("") !== checksum)
    throw new Error("The received file differs from its SHA-256 receipt.");
  return {checksum, size, warning:response.headers.get("X-Backup-Capacity-Warning"),
    url:URL.createObjectURL(blob), time:new Date().toISOString()};
}
