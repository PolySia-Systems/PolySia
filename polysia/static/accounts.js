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
const overviewValue = document.querySelector("#overview-value");
const overviewRefresh = document.querySelector("#overview-refresh");
let overviewRead = null, overviewVersion = 0, overviewBusy = false, overviewMessage = "";
const previousGroup = document.querySelector("#overview-previous");
const nextGroup = document.querySelector("#overview-next");
let overviewExpiry = null, expiresAt = null, overviewHistorical = false, listFailure = "";

function setWallets(wallets) {
  const identity = wallet => wallet.id + ":" + wallet.address + ":" + wallet.label;
  const signature = members => members.map(identity).sort().join("|");
  if (!knownWallets || signature(wallets) !== signature(knownWallets)) {
    ++overviewVersion;
    overviewBusy = false;
    overviewRead = null;
    overviewHistorical = false;
    overviewMessage = "";
    clearTimeout(overviewExpiry);
  }
  const byId = new Map(wallets.map(wallet => [wallet.id, wallet]));
  for (const [id, report] of reports) {
    if (byId.get(id)?.address !== report.address) reports.delete(id);
  }
  if (selected && (!byId.has(selected) ||
      knownWallets?.find(wallet => wallet.id === selected)?.address !== byId.get(selected).address)) {
    selected = null;
    ++readVersion;
    ++selectedVersion;
    detail.replaceChildren(text("p", "Select a saved wallet."));
  }
  knownWallets = wallets;
}

function readTime(value) {
  return new Date(value).toISOString().replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
}

function renderOverview() {
  const v = overviewRead;
  const groupHadFocus = [previousGroup, nextGroup].includes(document.activeElement);
  overviewValue.replaceChildren();
  if (v && v.wallet_count) {
    const historical = overviewHistorical || !!listFailure;
    const label = v.complete ? "Total public position value" : "Partial public position value";
    const heading = v.subtotal_usdc == null ? "Position value unavailable" :
      (historical ? "Last report · " : "") + label + " · " + v.subtotal_usdc + " USDC";
    overviewValue.append(text("strong", heading));
    const details = v.fresh_count + " of " + v.wallet_count + " wallets covered at " + readTime(v.read_at) + ".";
    overviewValue.append(text("p", details));
    if (v.oldest_observed_at) {
      const oldest = readTime(v.oldest_observed_at);
      const newest = readTime(v.newest_observed_at);
      overviewValue.append(text("small", "Provider reads " + oldest + (newest === oldest ? "" : " to " + newest) + "."));
    }
    if (v.pages > 1) {
      overviewValue.append(text("p", "Group " + v.page + " of " + v.pages + " · up to " + v.limit +
        " wallets per read, in address order. Other groups contribute while their readings are fresh."));
    }
  } else if (knownWallets?.length) {
    overviewValue.append(text("p", "Read the saved wallets to compare their public position values."));
  }
  if (overviewMessage) overviewValue.append(text("p", overviewMessage));
  previousGroup.hidden = !(v?.pages > 1 && v.page > 1);
  nextGroup.hidden = !(v?.pages > 1 && v.page < v.pages);
  previousGroup.disabled = nextGroup.disabled = overviewBusy || !!listFailure;
  overviewRefresh.disabled = !knownWallets?.length || overviewBusy || !!listFailure;
  overviewRefresh.textContent = overviewBusy ? "Reading position values…" : v ? "Refresh position values" : "Read position values";
  if (groupHadFocus && document.activeElement.hidden && !overviewRefresh.disabled) overviewRefresh.focus();
}

function checkOverviewAge() {
  if (overviewRead && !overviewHistorical && expiresAt !== null && Date.now() >= expiresAt) {
    overviewHistorical = true;
    renderWalletList();
  }
}
document.addEventListener("visibilitychange", checkOverviewAge);
window.addEventListener("pageshow", checkOverviewAge);

async function readOverview(page = overviewRead?.page || 1) {
  const started = Date.now();
  const version = ++overviewVersion;
  ++listVersion;
  overviewBusy = true;
  overviewMessage = "";
  renderOverview();
  try {
    const v = await api("watched?overview=1" + (page > 1 ? "&page=" + page : ""));
    if (version !== overviewVersion) return;
    if (v.currency !== "USDC") {
      const error = new Error("The returned valuation currency could not be verified.");
      error.status = 502;
      throw error;
    }
    const previous = new Map((overviewRead?.wallets || []).map(w => [w.id, w]));
    for (const row of v.wallets) {
      const last = previous.get(row.id);
      if (row.status === "unavailable" && last?.address === row.address && last.usdc != null) {
        Object.assign(row, {status:"stale", usdc:last.usdc, observed_at:last.observed_at});
      }
    }
    setWallets(v.wallets);
    walletListObserved = new Date().toISOString();
    listFailure = "";
    overviewRead = v;
    overviewHistorical = false;
    clearTimeout(overviewExpiry);
    expiresAt = null;
    if (v.oldest_observed_at) {
      const remaining = Date.parse(v.oldest_observed_at) + v.fresh_seconds * 1000 - Date.parse(v.read_at);
      expiresAt = started + remaining;
      overviewHistorical = Date.now() >= expiresAt;
      if (!overviewHistorical) overviewExpiry = setTimeout(checkOverviewAge, expiresAt - Date.now());
    }
  } catch (error) {
    if (version !== overviewVersion) return;
    if (error.status && ![408, 429, 500, 503, 504].includes(error.status)) {
      overviewRead = null;
      clearTimeout(overviewExpiry);
    }
    overviewHistorical = true;
    overviewMessage = error.message + (overviewRead ? " Previous values are shown with their read times." : "");
  }
  overviewBusy = false;
  renderWalletList();
}
overviewRefresh.onclick = () => readOverview();
previousGroup.onclick = () => readOverview(overviewRead.page - 1);
nextGroup.onclick = () => readOverview(overviewRead.page + 1);

function missingWallet(id) {
  reports.delete(id);
  if (knownWallets) setWallets(knownWallets.filter(wallet => wallet.id !== id));
  renderWalletList();
  detail.replaceChildren(text("p","This watched wallet is unavailable."));
  void refresh();
}

function renderReport(id, v, status = "", retry = false, refreshing = false) {
    const wallet=text("p",v.address); wallet.className="wallet";
    const p=v.portfolio, pos=v.positions;
    detail.replaceChildren(text("h3",v.label),wallet,text("p","View only · Ownership unverified · Trading disabled"),
      text("h4","Public portfolio value"),text("p",p.unavailable ? "Unavailable" : p.usdc+" USDC · "+source(p)),
      text("p","Spendable cash and private orders require authenticated access."));
    if(pos.unavailable) detail.append(text("h4","Open Predictions positions"),text("p","Position data unavailable."));
    else {
      const host = document.createElement("wallet-position-page");
      detail.append(host);
      showPositionPages(host,v,refreshing,() => missingWallet(id));
    }
    const remove=button("Remove from watched wallets",async()=>{
      remove.disabled=true;
      try {
        await api("unwatch",{id});
        reports.delete(id);
        if(knownWallets) setWallets(knownWallets.filter(wallet=>wallet.id!==id));
        ++listVersion; renderWalletList();
        if(selected===id){selected=null; ++readVersion; detail.replaceChildren(text("p","Select a saved wallet."));}
        await refresh(); feedback.textContent="Wallet removed from your local watch list.";
      } catch(error){feedback.textContent=error.message;} finally {remove.disabled=false;}
    });
    if (status) detail.append(text("p",status));
    detail.append(button(retry ? "Retry" : "Refresh public data",()=>inspect(id)),remove);
}

async function inspect(id, {automatic=false}={}) {
  if (!automatic) ++selectedVersion;
  selected=id;
  const version=++readVersion;
  const previous=reports.get(id);
  if(previous) renderReport(id,previous,"Refreshing public data…",false,true);
  else detail.replaceChildren(text("p","Reading the public portfolio…"));
  try {
    const v=await api("watch-view?"+new URLSearchParams({id}));
    if (version!==readVersion) return;
    const wallet = knownWallets?.find(item => item.id === id);
    if(v.id !== id || !wallet || v.address !== wallet.address) {
      reports.delete(id);
      detail.replaceChildren(text("p", "The returned wallet differs from the selection."), button("Retry",()=>inspect(id)));
      return;
    }
    let partial = false;
    if (!v.positions?.unavailable && !validPositionPage(v.positions,wallet,null)) {
      v.positions = {unavailable:true,temporary:false};
    }
    for (const key of ["portfolio","positions"]) {
      if(v[key].unavailable) {
        partial = true;
        if(v[key].temporary !== false && previous && !previous[key].unavailable) v[key]={...previous[key],stale:true};
      }
    }
    reports.set(id,v);
    renderReport(id,v,partial ? "Some public data could not be refreshed." : "",partial);
  } catch(error) {
    if(version!==readVersion) return;
    if(error.status === 404) {missingWallet(id); return;}
    if(previous && (!error.status || [408, 429, 500, 503, 504].includes(error.status))) {
      const stale={...previous, portfolio:{...previous.portfolio,stale:true},positions:{...previous.positions,stale:true}};
      reports.set(id,stale);
      renderReport(id,stale,error.message,true);
    } else detail.replaceChildren(text("p",error.message),button("Retry",()=>inspect(id)));
  }
}
function renderWalletList() {
  renderOverview();
  const error = listFailure;
  list.replaceChildren();
  if(error) {
    const age=walletListObserved ? " Last successful list read " + walletListObserved + "." : "";
    list.append(text("p",error + age),button("Retry wallet list",()=>refresh(true)));
  }
  for(const wallet of knownWallets || []) {
    const row=document.createElement("div"); row.className="list-item";
    const identity = document.createElement("div");
    const address = text("small", wallet.address.slice(0,6) + "…" + wallet.address.slice(-4));
    address.title = wallet.address;
    address.className = "subline";
    identity.append(button(wallet.label,()=>inspect(wallet.id)), address);
    row.append(identity);
    const value = overviewRead?.wallets.find(item => item.id === wallet.id && item.address === wallet.address);
    if (value) {
      const group = document.createElement("div");
      if (value.usdc != null) {
        group.append(text("strong", value.usdc + " USDC"));
        const last = value.status === "stale" || overviewHistorical || listFailure;
        const stamp = text("small", (last ? "Last available · " : "Read · ") + readTime(value.observed_at));
        stamp.className = "subline";
        group.append(stamp);
      } else {
        const labels = {unavailable:"Temporarily unavailable", incompatible:"Provider value unverified",
                        deferred:"Outside this read"};
        group.append(text("small", labels[value.status]));
      }
      row.append(group);
    }
    list.append(row);
  }
  if(knownWallets && !knownWallets.length) list.append(text("p","Add a public trading wallet to watch its positions."));
}
async function refresh(auto=false) {
  const n=++listVersion;
  try {
    const {wallets}=await api("watched");
    if(n!==listVersion) return;
    setWallets(wallets); listFailure=""; walletListObserved=new Date().toISOString();
    renderWalletList();
    if(auto && wallets.length && !selected) await inspect(wallets[0].id,{automatic:true});
  } catch(error){if(n===listVersion) {listFailure=error.message; renderWalletList();}}
}
form.onsubmit=async event=>{
  event.preventDefault();
  const atSubmit=selectedVersion;
  const submit=form.querySelector("button");submit.disabled=true;
  try {
    const saved=await api("watch",Object.fromEntries(new FormData(form)));
    setWallets([...(knownWallets || []).filter(w=>w.id!==saved.id),saved]);
    ++listVersion; renderWalletList();
    await refresh(); form.reset(); document.querySelector("#add-wallet").open=false;
    feedback.textContent="Wallet saved."; if(selectedVersion===atSubmit) await inspect(saved.id);
  } catch(error){feedback.textContent=error.message;} finally {submit.disabled=false;}
};
const resolveForm=document.querySelector("#resolve-form");
const lookupResult=document.querySelector("#lookup-result");
function validLookupTime(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/i.test(value)
      || !Number.isFinite(Date.parse(value)) || Number(value.slice(11,13)) > 23) return false;
  // Date.parse normalizes some impossible calendar dates, e.g. February 30.
  return new Date(value.slice(0,10)+"T00:00:00Z").toISOString().slice(0,10) === value.slice(0,10);
}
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
      text("p",result.wallet_type ? "SDK address match · "+({DEPOSIT_WALLET:"Deposit wallet",POLY_PROXY:"Proxy wallet",
        GNOSIS_SAFE:"Safe wallet"}[result.wallet_type]) : "Signer relationship unverified"),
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
    // Classic mode also operates when generated JS is unavailable. Verify the
    // public lookup contract before retaining a response or offering handoff.
    if (!result || result.requested_address !== input || typeof result.trading_wallet !== "string"
        || !/^0x[0-9a-f]{40}$/.test(result.trading_wallet) || result.access !== "view_only"
        || result.source !== "Polymarket Gamma public profile" || typeof result.stale !== "boolean"
        || ![null,"DEPOSIT_WALLET","POLY_PROXY","GNOSIS_SAFE"].includes(result.wallet_type)
        || (result.trading_wallet === input && result.wallet_type !== null)
        || !validLookupTime(result.observed_at)) {
      throw Object.assign(new Error("The public wallet evidence could not be verified."),{status:502});
    }
    lastLookup = {input,result};
    renderLookup(result);
  } catch (error) {
    if (version !== lookupVersion) return;
    const temporary = !error.status || [408, 429, 500, 503, 504].includes(error.status);
    const result = previous && temporary ? {...previous,stale:true} : null;
    lastLookup = result ? {input,result} : null;
    renderLookup(result,error.message);
    if (temporary) lookupResult.append(button("Retry lookup",() => {
      resolveForm.elements.address.focus(); resolveForm.requestSubmit();
    }));
  }
};
refresh(true);
