import {decimalText} from "./strategy-api";
import {WalletError} from "./wallet-api";
import {isJointForwardReport,isOperationError,isSavedDraft} from "./generated/validate.cjs";
import type {JointForwardReport,SavedDraft} from "./generated/types";

export const forwardMode="joint_shadow_forward";
export const accountUrl=(id:string)=>"/joint-shadow?forward="+encodeURIComponent(id);
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isAccountId=(id:unknown):id is string=>typeof id==="string" && uuid.test(id);
function object(v:unknown):v is Record<string,unknown> {return v!==null && typeof v==="object" && !Array.isArray(v)}

export async function api(path:string,body?:object,signal?:AbortSignal):Promise<unknown> {
  const timeout=AbortSignal.timeout(25000);
  const response=await fetch("/api/"+path,{cache:"no-store",signal:signal ? AbortSignal.any([signal,timeout]) : timeout,
    ...(body ? {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)} : {})});
  const data:unknown=await response.json().catch(()=>null);
  if (!response.ok) throw new WalletError(isOperationError(data) ? data.error : "The workspace returned HTTP "+response.status+".",response.status);
  return data;
}

export async function drafts(signal:AbortSignal, eitherPolicy=false):Promise<SavedDraft[]> {
  const data=await api("workspace",undefined,signal);
  if (!object(data) || !Array.isArray(data.drafts) || !data.drafts.every(isSavedDraft))
    throw new Error("Could not verify the saved strategy revisions.");
  return eitherPolicy ? data.drafts : data.drafts.filter(d=>d.policy==="exit_on_later_sale");
}
export async function directory(cursor:string|null,signal:AbortSignal,mode=forwardMode) {
  const params=new URLSearchParams({mode});
  if (cursor) params.set("cursor",cursor);
  const data=await api("joint-list?"+params,undefined,signal);
  if (!object(data) || !Array.isArray(data.accounts)) throw new Error("Could not verify the shared account directory.");
  const accounts:{id:string;names:string[]}[]=[];
  for (const row of data.accounts) {
    if (!object(row)) throw new Error("Invalid account directory entry.");
    if (row.mode!==mode) throw new Error("The shared directory returned another account type.");
    if (!isAccountId(row.id) || !object(row.members)) throw new Error("Could not verify a saved account.");
    const names=Object.values(row.members).map(m=>{
      if (!object(m) || typeof m.name!=="string") throw new Error("Missing strategy name in the directory.");
      return m.name;
    });
    if (names.length!==2) throw new Error("Could not verify the strategies in a saved account.");
    accounts.push({id:row.id,names});
  }
  const next=data.next_cursor;
  if (next!==null && (typeof next!=="string" || !/^[1-9]\d{0,18}:[a-f0-9-]{36}$/.test(next) ||
      !accounts.length || !next.endsWith(":"+accounts[accounts.length-1].id) || next===cursor))
    throw new Error("Could not verify the continuation for these accounts.");
  return {accounts,next};
}
function verify(data:unknown,id:string):JointForwardReport {
  if (!isJointForwardReport(data) || data.shared_account_id!==id) throw new Error("The shared account receipt is incomplete or belongs to another account.");
  const members=Object.keys(data.config.members);
  if (members.length!==2 || Object.keys(data.state.members).length!==2 ||
      members.some(key=>!isAccountId(key) || !Object.hasOwn(data.state.members,key)) ||
      (data.state.pending && !members.includes(data.state.pending.member)))
    throw new Error("The allocation records do not match the saved strategies.");
  if ((data.state.restore_hold || !data.state.supervised) && members.some(key=>!data.state.members[key].paused))
    throw new Error("The reported entry controls conflict with the monitoring state.");
  if (Object.keys(data.state.disputes || {}).length && (!/^0(?:\.0+)?$/.test(data.shared_spendable_usd) ||
      members.some(key=>!data.state.members[key].paused)))
    throw new Error("The disputed settlement conflicts with the reported spending controls.");
  if (data.config.reader_slots!==new Set(Object.values(data.config.members).map(m=>m.leader)).size)
    throw new Error("The configured reader slots differ from the selected wallets.");
  return data;
}
export async function readAccount(id:string,signal:AbortSignal) {
  if (!isAccountId(id)) throw new Error("Select an account with a valid identifier.");
  return verify(await api("joint-report?"+new URLSearchParams({shared_account_id:id}),undefined,signal),id);
}
export type CreateInput={drafts:[string,number][];cash:string;asset_cap_usd:string};
export async function createAccount(id:string,input:CreateInput) {
  const report=verify(await api("joint-forward-start",{shared_account_id:id,...input}),id);
  if (!input.drafts.every(([key,revision])=>report.config.members[key]?.revision===revision) ||
      decimalText(report.request.starting_cash_usd)!==decimalText(input.cash) ||
      decimalText(report.request.asset_cap_usd)!==decimalText(input.asset_cap_usd))
    throw new Error("Could not verify the saved revisions and limits in this account.");
  return report;
}
export type Control="supervise"|"unsupervise"|"pause"|"resume"|"release";
export async function control(report:JointForwardReport,action:Control,member?:string) {
  return verify(await api("joint-"+action,{shared_account_id:report.shared_account_id,version:report.version,...(member ? {member} : {})}),report.shared_account_id);
}
