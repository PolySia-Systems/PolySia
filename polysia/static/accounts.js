"use strict";

const list = document.querySelector("#wallet-list");
const detail = document.querySelector("#wallet-detail");
const feedback = document.querySelector("#feedback");
const form = document.querySelector("#wallet-form");
let selected = null, readVersion = 0, listVersion = 0;
function text(tag, value) {
  const node=document.createElement(tag); node.textContent=value; return node;
}
function button(label, fn) {
  const node=text("button",label); node.type="button"; node.className="secondary outline";
  node.onclick=fn; return node;
}
async function api(path, body) {
  const response = await fetch("/api/"+path, {signal:AbortSignal.timeout(32000),
    ...(body ? {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)} : {})});
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || "Request failed.");
    error.status = response.status;
    throw error;
  }
  return data;
}
function source(group) {
  return (group.stale ? "Last available result · " : "Observed ") + new Date(group.observed_at).toISOString();
}
const reports = new Map();
let knownWallets = null, walletListObserved = null, selectedVersion = 0;
function renderReport(id, v, status = "", retry = false) {
    const wallet=text("p",v.address); wallet.className="wallet";
    const p=v.portfolio, pos=v.positions;
    detail.replaceChildren(text("h3",v.label),wallet,text("p","View only · Ownership unverified · Trading disabled"),
      text("h4","Public portfolio value"),text("p",p.unavailable ? "Unavailable" : p.usdc+" USDC · "+source(p)),
      text("p","Spendable cash and private orders require authenticated access."),text("h4","Open Predictions positions"));
    if(pos.unavailable) detail.append(text("p","Position data unavailable."));
    else {
      detail.append(text("small",source(pos)));
      const rows=document.createElement("dl");
      for(const row of pos.items) {
        const pair=document.createElement("div");
        pair.append(text("dt",row.title+" · "+(row.outcome || "Unknown outcome")),text("dd",row.shares+" shares · "+row.value_usdc+" USDC"));
        rows.append(pair);
      }
      detail.append(rows);
      if(!pos.items.length) detail.append(text("p","No open positions reported."));
      if(pos.more) detail.append(text("p","Showing the first 15 open positions."));
    }
    const remove=button("Remove from watched wallets",async()=>{
      remove.disabled=true;
      try {
        await api("unwatch",{id});
        reports.delete(id);
        if(knownWallets) knownWallets=knownWallets.filter(wallet=>wallet.id!==id);
        ++listVersion; renderWalletList();
        if(selected===id){selected=null; ++readVersion; detail.replaceChildren(text("p","Select a saved wallet."));}
        await refresh(); feedback.textContent="Wallet removed from your local watch list.";
      } catch(error){feedback.textContent=error.message;} finally {remove.disabled=false;}
    });
    if (status) detail.append(text("p",status));
    detail.append(button(retry ? "Retry" : "Refresh public data",()=>inspect(id)),remove);
}

async function inspect(id) {
  ++selectedVersion;
  selected=id;
  const version=++readVersion;
  const previous=reports.get(id);
  if(previous) renderReport(id,previous,"Refreshing public data…");
  else detail.replaceChildren(text("p","Reading the public portfolio…"));
  try {
    const v=await api("watch-view?"+new URLSearchParams({id}));
    if (version!==readVersion) return;
    if(v.id !== id) throw new Error("The returned wallet differs from the selection.");
    let partial = false;
    for (const key of ["portfolio","positions"]) {
      if(v[key].unavailable) {
        partial = true;
        if(previous && !previous[key].unavailable) v[key]={...previous[key],stale:true};
      }
    }
    reports.set(id,v);
    renderReport(id,v,partial ? "Some public data could not be refreshed." : "",partial);
  } catch(error) {
    if(version!==readVersion) return;
    if(previous) {
      const stale={...previous, portfolio:{...previous.portfolio,stale:true},positions:{...previous.positions,stale:true}};
      reports.set(id,stale);
      renderReport(id,stale,error.message,true);
    } else detail.replaceChildren(text("p",error.message),button("Retry",()=>inspect(id)));
  }
}
function renderWalletList(error) {
  list.replaceChildren();
  if(error) {
    const age=walletListObserved ? " Last successful list read " + walletListObserved + "." : "";
    list.append(text("p",error + age),button("Retry wallet list",()=>refresh(true)));
  }
  for(const wallet of knownWallets || []) {
    const row=document.createElement("div"); row.className="list-item";
    row.append(button(wallet.label,()=>inspect(wallet.id))); list.append(row);
  }
  if(knownWallets && !knownWallets.length) list.append(text("p","Add a public trading wallet to watch its positions."));
}
async function refresh(auto=false) {
  const n=++listVersion;
  try {
    const {wallets}=await api("watched");
    if(n!==listVersion) return;
    knownWallets=wallets;walletListObserved=new Date().toISOString();
    renderWalletList();
    if(auto && wallets.length && !selected) await inspect(wallets[0].id);
  } catch(error){if(n===listVersion) renderWalletList(error.message);}
}
form.onsubmit=async event=>{
  event.preventDefault();
  const atSubmit=selectedVersion;
  const submit=form.querySelector("button");submit.disabled=true;
  try {
    const saved=await api("watch",Object.fromEntries(new FormData(form)));
    knownWallets=[...(knownWallets || []).filter(w=>w.id!==saved.id),saved];
    ++listVersion; renderWalletList();
    await refresh(); form.reset(); document.querySelector("#add-wallet").open=false;
    feedback.textContent="Wallet saved."; if(selectedVersion===atSubmit) await inspect(saved.id);
  } catch(error){feedback.textContent=error.message;} finally {submit.disabled=false;}
};
const resolveForm=document.querySelector("#resolve-form");
const lookupResult=document.querySelector("#lookup-result");
let lookupVersion = 0, lastLookup = null;
resolveForm.oninput = () => {
  ++lookupVersion;
  lastLookup = null;
  lookupResult.replaceChildren();
};
function renderLookup(result, message = "") {
  lookupResult.replaceChildren();
  if (result) {
    const address = text("p",result.trading_wallet);
    address.className = "wallet";
    lookupResult.append(text("strong","Public trading wallet"), address,
      text("p",result.wallet_type ? "SDK address match · "+result.wallet_type : "Signer relationship unverified"),
      text("p",source(result)+" · View only"));
    if (!result.stale) lookupResult.append(button("Use this trading wallet",() => {
      document.querySelector("#add-wallet").open = true;
      form.elements.address.value = result.trading_wallet;
      form.elements.label.focus();
    }));
  }
  if (message) lookupResult.append(text("p",message));
}
resolveForm.onsubmit = async event => {
  event.preventDefault();
  const version = ++lookupVersion;
  const input = resolveForm.elements.address.value.toLowerCase();
  const previous = lastLookup?.input === input ? lastLookup.result : null;
  renderLookup(previous, "Reading the Polymarket profile…");
  try {
    const result = await api("resolve-wallet?"+new URLSearchParams({address:input}));
    if (version !== lookupVersion) return;
    lastLookup = {input,result};
    renderLookup(result);
  } catch (error) {
    if (version !== lookupVersion) return;
    const temporary = !error.status || [408, 429, 500, 503, 504].includes(error.status);
    const result = previous && temporary ? {...previous,stale:true} : null;
    lastLookup = result ? {input,result} : null;
    renderLookup(result,error.message);
    if (temporary) lookupResult.append(button("Retry lookup",() => resolveForm.requestSubmit()));
  }
};
refresh(true);
