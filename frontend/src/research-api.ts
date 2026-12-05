import {queryOptions} from "@tanstack/react-query";
import type {ResearchBoard,ResearchDetail,ResearchStanding,ResearchWorkspace} from "./generated/types";
import {isResearchBoard,isResearchDetail,isResearchStanding,isResearchWorkspace,isResearchProfileSearch,isResearchSettings,isResearchSelectionReceipt} from "./generated/validate.cjs";
import {walletApi} from "./wallet-api";

export type Scope=Pick<ResearchBoard,"family"|"period"|"sort">;
export type Row=ResearchBoard["rows"][number];
export type Preferences=ResearchWorkspace["preferences"];
export const periods={day:"Day",week:"Week",month:"Month",all:"Lifetime"};
export const families={predictions:"Predictions",perps:"Perps",combos:"Combos"};
export const addressPattern=/^0x[0-9a-f]{40}$/;
export function queryString(params:Record<string,string>) {return new URLSearchParams(params).toString()}
export function addressName(row:{name:string;address:string}) {return row.name && row.name.toLowerCase()!==row.address ? row.name : row.address.slice(0,8)+"…"+row.address.slice(-6)}
export function amount(value:string|null|undefined) {
  if (value==null) return "Unavailable";
  const [whole,fraction]=value.replace(/^-/,"").split(".");
  const sign=value.startsWith("-") && /[1-9]/.test(value) ? "-" : "";
  return sign+BigInt(whole).toLocaleString("en-US")+(fraction ? "."+fraction : "");
}
export function localTime(iso:string,zone="UTC") {return new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:zone}).format(new Date(iso))+" "+zone}
export async function checked<T>(path:string,guard:(v:unknown)=>v is T,options:{body?:unknown;signal?:AbortSignal}={}) {
  const value=await walletApi<unknown>(path,options);
  if (!guard(value)) throw new Error("The workspace response is incomplete. Refresh to check it again.");
  return value;
}
const mismatch=()=>new Error("The returned evidence belongs to a different research scope.");
export const workspaceQuery=queryOptions({queryKey:["research-workspace"],queryFn:({signal})=>checked("workspace",isResearchWorkspace,{signal}),staleTime:15000});
export async function setPreferences(workspace:ResearchWorkspace,changes:Partial<Record<keyof Preferences,string>>,period=workspace.period) {
  const result=await checked("settings",isResearchSettings,{body:{revision:workspace.revision,period,preferences:changes}});
  if(result.revision<=workspace.revision || result.period!==period || Object.entries(changes).some(([k,v])=>String(result.preferences[k as keyof Preferences])!==v)) throw mismatch();
  return result;
}
export async function board(scope:Scope,cursor:string|null,signal:AbortSignal) {
  const result=await checked("explore-board?"+queryString({...scope,...cursor && {cursor}}),isResearchBoard,{signal});
  if (result.family!==scope.family || result.period!==scope.period || result.sort!==scope.sort || result.next_cursor && (!result.rows.length || result.next_cursor===cursor)) throw mismatch();
  return result;
}
export function standingQuery(scope:Scope,address:string) {return queryOptions({
  queryKey:["research-standing",scope.family,scope.period,address],enabled:addressPattern.test(address),staleTime:15000,
  queryFn:async({signal})=>{
    const result=await checked("explore-wallet?"+queryString({family:scope.family,period:scope.period,address}),isResearchStanding,{signal});
    if(result.family!==scope.family || result.period!==scope.period || result.address!==address || result.rows.length>1 || result.rows.some(r=>r.address!==address)) throw mismatch();
    return result;
  }});
}
export async function search(term:string,cursor:string|null,signal:AbortSignal) {
  const result=await checked("explore-search?"+queryString({term,...cursor && {cursor}}),isResearchProfileSearch,{signal});
  if(result.next_cursor && (!result.profiles.length || result.next_cursor===cursor)) throw mismatch();
  return result;
}
export async function detail(family:Scope["family"],address:string,panel:ResearchDetail["panel"],cursor:string|null,signal:AbortSignal) {
  const result=await checked("explore-detail?"+queryString({family,address,panel,...cursor && {cursor}}),isResearchDetail,{signal});
  if(result.family!==family || result.address!==address || result.panel!==panel || result.next_cursor && (!result.rows.length || result.next_cursor===cursor)) throw mismatch();
  return result;
}
export async function saveSelection(data:ResearchStanding) {
  if(!data.observation_id) throw new Error("Refresh the standing before saving this selection.");
  const receipt=await checked("selection",isResearchSelectionReceipt,{body:{address:data.address,family:data.family,period:data.period,observation_id:data.observation_id}});
  if(receipt.address!==data.address || receipt.family!==data.family || !receipt.visible) throw mismatch();
  return receipt;
}
