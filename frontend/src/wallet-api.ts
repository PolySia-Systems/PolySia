import type {WalletPositionPage} from "./generated/types";
import {isWalletPositionPage} from "./generated/validate.cjs";

export type Wallet = {id:string; address:string; label:string};
type Unavailable = {unavailable:true; temporary?:boolean};
export type Portfolio = {usdc:string; observed_at:string; stale?:boolean};
export type PublicReport = {portfolio:Portfolio | null; positions:WalletPositionPage | null; notice:string};
export type OverviewRow = Wallet & {status:"fresh" | "stale" | "unavailable" | "incompatible" | "deferred"; usdc?:string; observed_at?:string};
export type Overview = {currency:string; wallets:OverviewRow[]; wallet_count:number; fresh_count:number;
  subtotal_usdc:string|null; complete:boolean; read_at:string; oldest_observed_at:string|null; newest_observed_at:string|null;
  fresh_seconds:number; limit:number; page?:number; pages?:number};

export class WalletError extends Error {
  constructor(message:string,readonly status:number){super(message)}
}

export function temporary(error:unknown) {
  return !(error instanceof WalletError) || [408,429,500,503,504].includes(error.status);
}
export function message(error:unknown) {
  return error instanceof Error ? error.message : "The request was interrupted.";
}

export async function walletApi<T>(path:string, options:{body?:unknown;signal?:AbortSignal} = {}):Promise<T> {
  const timeout = AbortSignal.timeout(32000);
  const response = await fetch("/api/"+path,{
    cache:"no-store", signal:options.signal ? AbortSignal.any([options.signal,timeout]) : timeout,
    ...(options.body === undefined ? {} : {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(options.body)}),
  });
  const result = await response.json().catch(()=>null);
  if (!response.ok) throw new WalletError(typeof result?.error === "string" ? result.error : "Request failed.",response.status);
  if (result === null) throw new WalletError("The public data could not be verified.",502);
  return result;
}

export function acceptsPage(page:unknown, wallet:Wallet, cursor:string|null):page is WalletPositionPage {
  return isWalletPositionPage(page) && Number.isFinite(Date.parse(page.observed_at))
    && page.wallet_id === wallet.id && page.address === wallet.address && page.cursor === cursor
    && page.more === (page.next_cursor !== null)
    && (!page.more || (page.next_cursor !== cursor && !page.limit_reached && page.items.length > 0))
    && new Set(page.items.map(row=>row.asset_id)).size === page.items.length;
}

export function source(part:{stale?:boolean;observed_at:string}) {
  return (part.stale ? "Last available result · " : "Observed ") + new Date(part.observed_at).toISOString();
}

function unavailable(part:unknown):part is Unavailable {
  return typeof part === "object" && part !== null && "unavailable" in part && part.unavailable === true;
}

export async function readReport(wallet:Wallet, previous:PublicReport|undefined, signal:AbortSignal):Promise<PublicReport> {
  try {
    const data = await walletApi<Wallet & {positions:unknown;portfolio:Portfolio|Unavailable}>(
      "watch-view?"+new URLSearchParams({id:wallet.id}),{signal});
    if (data.id !== wallet.id || data.address !== wallet.address)
      throw new WalletError("The returned wallet differs from the selection.",502);
    const positions = acceptsPage(data.positions,wallet,null) ? data.positions : null;
    const portfolio = data.portfolio && !unavailable(data.portfolio) && typeof data.portfolio.usdc === "string"
      && /^\d+(\.\d+)?$/.test(data.portfolio.usdc) && Number.isFinite(Date.parse(data.portfolio.observed_at)) ? data.portfolio : null;
    return {
      positions:positions ?? (unavailable(data.positions) && data.positions.temporary !== false && previous?.positions ? {...previous.positions,stale:true} : null),
      portfolio:portfolio ?? (unavailable(data.portfolio) && data.portfolio.temporary !== false && previous?.portfolio ? {...previous.portfolio,stale:true} : null),
      notice:portfolio && positions ? "" : "Some public data could not be refreshed.",
    };
  } catch (error) {
    if (signal.aborted || !previous || !temporary(error)) throw error;
    return {positions:previous.positions && {...previous.positions,stale:true},
      portfolio:previous.portfolio && {...previous.portfolio,stale:true},notice:message(error)};
  }
}
