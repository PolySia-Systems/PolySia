import type {WalletPositionPage, SavedWallet, WalletOverview, WalletPortfolio} from "./generated/types";
import {isWalletPositionPage, isWalletPortfolio} from "./generated/validate.cjs";

export type Wallet = SavedWallet;
type Unavailable = {unavailable:true; temporary?:boolean};
export type PublicReport = {portfolio:WalletPortfolio | null; positions:WalletPositionPage | null; notice:string};
export type Overview = WalletOverview;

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

const utc = new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",day:"2-digit",month:"short",year:"numeric",
  hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});
export function source(part:{stale?:boolean;observed_at:string}) {
  return (part.stale ? "Last available result · " : "Observed ") + utc.format(new Date(part.observed_at))+" UTC";
}

function unavailable(part:unknown):part is Unavailable {
  return typeof part === "object" && part !== null && "unavailable" in part && part.unavailable === true;
}

export async function readReport(wallet:Wallet, previous:PublicReport|undefined, signal:AbortSignal):Promise<PublicReport> {
  try {
    const data = await walletApi<Wallet & {positions:unknown;portfolio:unknown}>(
      "watch-view?"+new URLSearchParams({id:wallet.id}),{signal});
    if (data.id !== wallet.id || data.address !== wallet.address)
      throw new WalletError("The returned wallet differs from the selection.",502);
    const positions = acceptsPage(data.positions,wallet,null) ? data.positions : null;
    const portfolio = isWalletPortfolio(data.portfolio) && Number.isFinite(Date.parse(data.portfolio.observed_at)) ? data.portfolio : null;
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
