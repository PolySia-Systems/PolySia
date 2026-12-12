import {queryOptions,type QueryClient} from "@tanstack/react-query";
import type {ResearchBoard,ResearchDetail,ResearchStanding,ResearchWorkspace} from "./generated/types";
import {isResearchShortlist} from "./generated/isResearchShortlist.cjs";
import {isResearchBoard} from "./generated/isResearchBoard.cjs";
import {isResearchDetail} from "./generated/isResearchDetail.cjs";
import {isResearchStanding} from "./generated/isResearchStanding.cjs";
import {isResearchWorkspace} from "./generated/isResearchWorkspace.cjs";
import {isResearchProfileSearch} from "./generated/isResearchProfileSearch.cjs";
import {isResearchSettings} from "./generated/isResearchSettings.cjs";
import {isResearchSelectionReceipt} from "./generated/isResearchSelectionReceipt.cjs";
import {decimalText} from "./strategy-api";
import {workspaceJson} from "./workspace-request";

export type Scope=Pick<ResearchBoard,"family"|"period"|"sort">&{category?:"overall"|"sports"|"esports"};
export const topics={overall:"Overall",sports:"Sports",esports:"Esports"} as const;
export function topic(value:unknown): Scope["category"] {return value==="sports" || value==="esports" ? value : "overall"}
function sameCategory(scope:Scope,actual:string|null|undefined) { return scope.family!=="predictions" || (actual??"overall")===(scope.category??"overall") }
export type Row=ResearchBoard["rows"][number];
export type Preferences=ResearchWorkspace["preferences"];
export const periods={day:"Day",week:"Week",month:"Month",all:"Lifetime"};
export const families={predictions:"Predictions",perps:"Perps",combos:"Combos"};
export const addressPattern=/^0x[0-9a-f]{40}$/;
function queryString(params:Record<string,string>) {return new URLSearchParams(params).toString()}
export function addressName(row:{name:string;address:string}) {return row.name && row.name.toLowerCase()!==row.address ? row.name : row.address.slice(0,8)+"…"+row.address.slice(-6)}
export {amount, localTime} from "./display-format";
const illustrationHeaders={"X-PolySia-Entry-Illustrations":"1"};
export async function checked<T>(path:string,guard:(v:unknown)=>v is T,options:{body?:unknown;signal?:AbortSignal;headers?:Record<string,string>}={}) {
  const value=await workspaceJson<unknown>(path,options);
  if (!guard(value)) throw new Error("The workspace response is incomplete. Refresh to check it again.");
  return value;
}
const mismatch=()=>new Error("The returned evidence belongs to a different research scope.");
export const workspaceSource=queryOptions({
  queryKey:["research-workspace"],
  queryFn:({signal})=>workspaceJson<unknown>("workspace",{signal,timeoutMs:25000}),
  staleTime:15000,
});
function selectWorkspace(value:unknown):ResearchWorkspace {
  if (!isResearchWorkspace(value)) throw new Error("The workspace response is incomplete. Refresh to check it again.");
  return value;
}
export const workspaceQuery={...workspaceSource,select:selectWorkspace};
export async function setPreferences(client:QueryClient,workspace:ResearchWorkspace,changes:Partial<Record<keyof Preferences,string>>,period=workspace.period) {
  const result=await checked("settings",isResearchSettings,{body:{revision:workspace.revision,period,preferences:changes}});
  if(result.revision!==workspace.revision+1 || result.period!==period || Object.entries(changes).some(([k,v])=>(k==="entry_usd" || k==="budget_usd" ? decimalText(result.preferences[k])!==decimalText(v) : result.preferences[k as keyof Preferences]!==v))) throw mismatch();
  const state=client.getQueryState(workspaceSource.queryKey);
  if (state?.data===workspace && state.fetchStatus==="idle" && !state.isInvalidated) {
    // The receipt advances only settings. Preserve the age of unrelated observations.
    client.setQueryData(workspaceSource.queryKey,{...workspace,period:result.period,revision:result.revision,preferences:result.preferences},{updatedAt:state.dataUpdatedAt});
  } else {
    await client.invalidateQueries({queryKey:workspaceSource.queryKey});
  }
  return result;
}
export async function board(scope:Scope,cursor:string|null,signal:AbortSignal) {
  const result=await checked("explore-board?"+queryString({...scope,...cursor && {cursor}}),isResearchBoard,{signal});
  if (result.family!==scope.family || result.period!==scope.period || result.sort!==scope.sort || !sameCategory(scope,result.category) || result.next_cursor && (!result.rows.length || result.next_cursor===cursor)) throw mismatch();
  return result;
}
export function standingQuery(scope:Scope,address:string) {return queryOptions({
  queryKey:["research-standing",scope.family,scope.period,scope.category,address],enabled:addressPattern.test(address),staleTime:15000,
  queryFn:async({signal})=>{
    const result=await checked("explore-wallet?"+queryString({family:scope.family,period:scope.period,address,...scope.category && {category:scope.category}}),isResearchStanding,{signal});
    if(result.family!==scope.family || result.period!==scope.period || !sameCategory(scope,result.category) || result.address!==address || result.rows.length>1 || result.rows.some(r=>r.address!==address)) throw mismatch();
    return result;
  }});
}
export async function search(term:string,cursor:string|null,signal:AbortSignal) {
  const result=await checked("explore-search?"+queryString({term,...cursor && {cursor}}),isResearchProfileSearch,{signal});
  if(result.next_cursor && (!result.profiles.length || result.next_cursor===cursor)) throw mismatch();
  return result;
}
export async function detail(family:Scope["family"],address:string,panel:ResearchDetail["panel"],cursor:string|null,signal:AbortSignal) {
  const result=await checked("explore-detail?"+queryString({family,address,panel,...cursor && {cursor}}),isResearchDetail,{signal,
    headers:family==="predictions" && panel==="positions" ? {"X-PolySia-Position-Identity":"1"} : undefined});
  if(result.family!==family || result.address!==address || result.panel!==panel) throw mismatch();
  const next=result.next_cursor;
  const explainedOmission=panel==="activity" && Boolean(result.reason?.trim());
  if(next!==null && (!next.length || next.length>4096 || /[^\x20-\x7e]/.test(next) || next===cursor ||
      (!result.rows.length && !explainedOmission))) throw mismatch();
  return result;
}
export async function saveSelection(data:ResearchStanding) {
  if(!data.observation_id) throw new Error("Refresh the standing before saving this selection.");
  const receipt=await checked("selection",isResearchSelectionReceipt,{body:{address:data.address,family:data.family,period:data.period,observation_id:data.observation_id,...data.category && {category:data.category}}});
  if(receipt.address!==data.address || receipt.family!==data.family || !receipt.visible) throw mismatch();
  return receipt;
}

export type Budget=Pick<Preferences,"budget_usd"|"entry_usd"|"policy">;
export async function checkBudget(addresses:string[],settings:Budget,signal:AbortSignal) {
  const result=await checked("research-shortlist",isResearchShortlist,{body:{addresses,...settings},signal,headers:illustrationHeaders});
  const counts=result.results.map(r=>r.status);
  if(result.policy!==settings.policy || decimalText(result.budget_usd)!==decimalText(settings.budget_usd)
    || decimalText(result.entry_usd)!==decimalText(settings.entry_usd) || result.considered!==addresses.length
    || counts.length!==addresses.length || result.results.some((r,i)=>r.address!==addresses[i])
    || counts.filter(v=>v==="observed_fit").length!==result.eligible || counts.filter(v=>v==="no_match").length!==result.excluded
    || counts.filter(v=>v==="insufficient_evidence").length!==result.unknown) throw mismatch();
  return result;
}
export async function editBookmark(item:ResearchWorkspace["selections"][number],fields:{label:string;note:string;visible:boolean}) {
  const {address,family,revision}=item;
  const result=await checked("selection-edit",isResearchSelectionReceipt,{body:{address,family,revision,...fields}});
  if(result.address!==address || result.family!==family || result.revision!==revision+1 || result.visible!==fields.visible) throw mismatch();
  return result;
}
