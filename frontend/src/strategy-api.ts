import {isOperationError,isSavedDraft} from "./generated/validate.cjs";
import type {SavedDraft} from "./generated/types";

export type Definition = Pick<SavedDraft,"id"|"revision"|"address"|"name"|"budget_usd"|"entry_usd"> & {policy_version:1|3};

async function post(path:string,body:object,signal?:AbortSignal):Promise<unknown> {
  const timeout=AbortSignal.timeout(25000);
  const response=await fetch("/api/"+path,{method:"POST",cache:"no-store",
    headers:{"Content-Type":"application/json"},body:JSON.stringify(body),
    signal:signal ? AbortSignal.any([signal,timeout]) : timeout});
  const result:unknown=await response.json().catch(()=>null);
  if (!response.ok) throw new Error(isOperationError(result) ? result.error : "The workspace could not complete this request.");
  return result;
}

export function readDraft(item:unknown):Definition {
  if (!isSavedDraft(item)) throw new Error("This saved draft has an unsupported or incomplete definition. Reload the workspace to verify it.");
  const {id,revision,address,name,budget_usd,entry_usd,policy_version=1}=item;
  return {id,revision,address,name,budget_usd,entry_usd,policy_version};
}

export async function previewDraft(draft:Definition,signal:AbortSignal) {
  const result=await post("preview",draft,signal);
  if (!result || typeof result!=="object" || !("preview" in result) || typeof result.preview!=="string" || !result.preview.trim())
    throw new Error("The workspace returned an incomplete preview.");
  return {text:result.preview,readAt:new Date().toISOString()};
}

// The server canonicalizes decimal input. Compare its text receipt without floating-point arithmetic.
export function decimalText(value:string) {
  const [whole,fraction=""]=value.split(".");
  return whole.replace(/^0+(?=\d)/,"")+"."+fraction.padEnd(2,"0");
}

export async function saveDraft(draft:Definition) {
  const result=await post("draft",draft);
  if (!isSavedDraft(result) || result.id!==draft.id || result.revision!==draft.revision+1 ||
      result.address!==draft.address || result.name!==draft.name.trim() ||
      (result.policy_version ?? 1)!==draft.policy_version ||
      decimalText(result.budget_usd)!==decimalText(draft.budget_usd) ||
      decimalText(result.entry_usd)!==decimalText(draft.entry_usd))
    throw new Error("Could not verify the saved revision. Reopen Saved workspace to check it before retrying.");
  return readDraft(result);
}

export async function activateDraft(draft:Definition) {
  const result=await post("activate",{draft:draft.id,revision:draft.revision});
  if (!result || typeof result!=="object" || !("run" in result) || typeof result.run!=="string" ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(result.run))
    throw new Error("Could not verify which run started. Open Shadow runs to check it.");
  return result.run;
}
