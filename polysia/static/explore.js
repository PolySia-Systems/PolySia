"use strict";

const id = key => document.getElementById(key);
const selected = new Map();
const fmt = new Intl.NumberFormat("en-US", {maximumFractionDigits: 2});
let generation = 0, searchRevision = 0, evidenceRevision = 0, budgetRevision = 0;
let nextCursor = null, firstWallet = null, inspectedWallet = null, loaded = new Set();

function node(tag, value, className) {
  const result = document.createElement(tag);
  if (value !== undefined) result.textContent = value;
  if (className) result.className = className;
  return result;
}
function button(label, fn, style = "secondary outline") {
  const result = node("button", label, style);
  result.type = "button";
  result.onclick = fn;
  return result;
}
function scope() { return {family:id("family").value, period:id("period").value}; }
function label(key) { return id(key).selectedOptions[0].textContent; }
function short(wallet) { return wallet.slice(0, 7) + "…" + wallet.slice(-5); }
function display(row) { return !row.name || row.name.toLowerCase() === row.address ? short(row.address) : row.name; }
function number(value) { return value == null ? "Unknown" : fmt.format(Number(value)); }
function pnlUnit() { return scope().family === "perps" ? "USD" : "USDC"; }
function volumeLabel() { return scope().family === "perps" ? "Volume · USD notional" : "Volume · shares"; }
function time(value) { return new Date(value).toISOString().slice(0,19).replace("T"," ") + " UTC"; }
function stamp(page) {
  return page.source + " · Read " + time(page.observed_at) + (page.stale ? " · Cached during outage" : "") +
    (page.provider_at ? " · Published " + time(page.provider_at) : "");
}
async function request(path, params, post = false) {
  const options = {signal:AbortSignal.timeout(30000)};
  if (post) Object.assign(options, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(params)});
  const res = await fetch("/api/" + path + (post ? "" : "?" + new URLSearchParams(params)), options);
  const data = await res.json();
  if (!res.ok) {
    const error = new Error(data.error || "Public data is unavailable.");
    error.status = res.status; throw error;
  }
  return data;
}
function compare(row) {
  if (selected.has(row.address)) selected.delete(row.address);
  else if (selected.size < 3) selected.set(row.address, row);
  renderCompare();
}
function renderCompare() {
  const area = id("compare");
  area.replaceChildren(node("p", selected.size ? label("family") + " · " + label("period") +
    " · Official PnL ranks. Each card shows its observation time." : "Select up to three wallets from the same board and period."));
  const list = node("div", undefined, "compare-list");
  for (const row of selected.values()) {
    const card = node("article");
    card.append(node("h3", display(row)), node("p", row.address, "wallet"),
      node("strong", number(row.pnl) + " " + pnlUnit()), node("p", "PnL rank " + (row.rank ?? "unranked")),
      node("p", scope().family === "combos" ? "Volume board unavailable" : volumeLabel() + " · " + number(row.volume)),
      node("p", stamp(row.page), "hint"), button("Remove", () => compare(row)));
    list.append(card);
  }
  area.append(list);
  for (const box of document.querySelectorAll("input[data-wallet]")) {
    box.checked = selected.has(box.dataset.wallet);
    box.disabled = !box.checked && selected.size === 3;
  }
}
function explain() {
  const {family,period} = scope();
  if (family === "perps") return "Realized USD PnL includes trading fees and funding. Calendar windows start in UTC. Browse the top 1,000 or look up a wallet beyond that ceiling. Viewing only.";
  const metric = period === "all" ? "Lifetime PnL is realized in USDC." : "Window PnL measures marked equity change net of flows in USDC.";
  return metric + (family === "combos" ? " Combos combine multiple outcomes. Polymarket publishes a PnL board only. Viewing only." :
    " Overall includes Combos. Shadow follows eligible binary Predictions buys. Ranked returns include activity outside that policy.");
}
let boardScope = "";
async function board(append = false) {
  const version = ++generation;
  const key = JSON.stringify(scope());
  if (key !== boardScope) {
    boardScope = key;
    ++searchRevision; ++budgetRevision; ++evidenceRevision;
    firstWallet = inspectedWallet = nextCursor = null;
    loaded = new Set(); selected.clear(); renderCompare();
    id("rankings").replaceChildren(); id("search-results").replaceChildren(); id("source").textContent = "";
    id("fit").replaceChildren(); id("evidence").textContent = "Choose a trader from the rankings or search results.";
  }
  id("definition").textContent = explain();
  id("pnl-unit").textContent = "PnL · " + pnlUnit();
  id("next").hidden = id("reload").hidden = true;
  id("board-status").textContent = "Loading rankings…";
  const params = scope();
  if (append) params.cursor = nextCursor;
  try {
    const page = await request("explore-board", params);
    if (version !== generation) return;
    if (!append) {
      id("rankings").replaceChildren();
      loaded = new Set(); firstWallet = null;
    }
    for (const raw of page.rows) {
      if (loaded.has(raw.address)) continue;
      loaded.add(raw.address);
      const row = {...raw, page:{source:page.source, observed_at:page.observed_at, stale:page.stale, provider_at:page.provider_at}};
      if (!firstWallet) firstWallet = row;
      const tr = node("tr"), name = node("td"), cell = node("td"), box = node("input");
      name.append(button(display(row), () => inspect(row), "trader"));
      box.type = "checkbox"; box.dataset.wallet = row.address;
      box.setAttribute("aria-label", "Compare " + display(row)); box.onchange = () => compare(row); cell.append(box);
      tr.append(node("td", row.rank ?? "Unranked"), name, node("td", number(row.pnl), "number"), cell);
      id("rankings").append(tr);
    }
    id("board-status").textContent = page.rows.length ? "" : "No ranked wallets returned for this window.";
    id("source").textContent = loaded.size + " wallets loaded · Last page read · " + stamp(page) +
      (page.total != null ? " · " + number(page.total) + " ranked accounts" : "");
    nextCursor = page.next_cursor; id("next").hidden = !nextCursor; renderCompare();
  } catch (error) {
    if (version !== generation) return;
    const continuePage = Boolean(append && nextCursor && ![400,409].includes(error.status));
    id("board-status").textContent = error.message + (loaded.size ? " Showing previous results." : "");
    id("reload").textContent = continuePage ? "Retry next page" : "Reload board";
    id("reload").onclick = () => board(continuePage);
    id("reload").hidden = false;
  }
}
function inspect(row) {
  ++evidenceRevision; ++budgetRevision;
  inspectedWallet = row; id("fit").replaceChildren();
  const panel = id("evidence"); const metrics = node("dl");
  const values = [["PnL rank", row.rank ?? "Unranked"], ["PnL · " + pnlUnit(), number(row.pnl)]];
  if (scope().family !== "combos") values.push([volumeLabel(), number(row.volume)]);
  for (const [k,v] of values) { const pair = node("div"); pair.append(node("dt",k), node("dd",v)); metrics.append(pair); }
  const check = node("input"); check.type = "checkbox"; check.dataset.wallet = row.address;
  const toggle = node("label"); toggle.append(check, document.createTextNode(" Compare " + display(row)));
  check.onchange = () => compare(row);
  panel.replaceChildren(node("h3", display(row)), node("p", row.address, "wallet"), metrics,
    node("p", label("family") + " · " + label("period") + " · " + stamp(row.page), "hint"),
    node("p", "Individual history and position totals are unavailable in this view.", "hint"), toggle);
  renderCompare(); id("inspect-title").focus();
}
async function lookup(address) {
  const revision = ++evidenceRevision;
  ++budgetRevision; inspectedWallet = null; id("fit").replaceChildren();
  id("evidence").textContent = "Looking up the wallet on this board…";
  try {
    const page = await request("explore-wallet", {...scope(),address});
    if (revision !== evidenceRevision) return;
    if (page.rows.length) inspect({...page.rows[0],page});
    else id("evidence").textContent = "The provider returned no wallet standing for this scope and period.";
  } catch (error) { if (revision === evidenceRevision) id("evidence").textContent = error.message; }
}
async function search(term, cursor) {
  const revision = ++searchRevision, area = id("search-results");
  if (!cursor) area.replaceChildren();
  if (/^0x/i.test(term)) { await lookup(term); return; }
  const status = node("p","Searching public profiles…"); area.append(status);
  try {
    const page = await request("explore-search", cursor ? {term,cursor} : {term});
    if (revision !== searchRevision) return;
    status.textContent = page.profiles.length + " addressable profiles on this page · " + stamp(page);
    for (const profile of page.profiles) {
      area.append(button(display(profile) + " · " + short(profile.address), () => lookup(profile.address)));
    }
    if (page.next_cursor) {
      const more = button("More search results", () => { more.remove(); search(term,page.next_cursor); });
      area.append(more);
    }
    if (page.depth_limited) area.append(node("p", "Provider search depth reached. Completeness is unknown."));
  } catch (error) { if (revision === searchRevision) status.textContent = error.message; }
}
async function budgetCheck() {
  const revision = ++budgetRevision, area = id("fit");
  const wallet = inspectedWallet || firstWallet;
  if (scope().family !== "predictions") {area.textContent = "This instrument supports viewing only. Choose Predictions to check a Shadow budget."; return;}
  if (!wallet) {area.textContent = "Load the Predictions board or inspect a wallet first."; return;}
  const budget = id("budget").value, policy = id("policy").value, period = scope().period;
  area.textContent = "Checking the wallet and holding preference…";
  try {
    const info = await request("explore-sample",{address:wallet.address,budget,policy});
    if (revision !== budgetRevision) return;
    area.replaceChildren(node("h3",info.outcome), node("p","$" + info.budget + " · " + display(wallet) + " · " + label("policy")), node("p",info.reason));
    if (info.sample_size != null) area.append(node("p", info.sample_size + " recent wallet activities inspected" +
      (info.more ? " · Further activity available." : ".") + (info.market ? " Sampled buy · " + info.market + " · " + time(info.trade_at) : ""), "hint"));
    if (info.book) area.append(node("p","Book " + time(info.book.at) + " · Ask " + info.book.ask + " · " + info.book.depth +
      " shares at ask · Minimum " + info.book.minimum + " shares · $" + info.book.minimum_cost + " including the 1% assumed Shadow fee.", "hint"));
    if (info.source) area.append(node("p",stamp(info),"hint"));
    if (info.policy !== policy) throw new Error("The budget check returned a different exit policy.");
    area.append(node("p","A research draft keeps this wallet and total budget. Per-entry cap is $" + info.entry_usd + ". Review the draft before starting Shadow.", "hint"));
    const save = button("Save same-budget draft", async () => {
      save.disabled = true;
      try {
        await request("selection",{address:wallet.address,period},true);
        if (revision !== budgetRevision) return;
        await request("draft",{id:requestId,revision:0,address:wallet.address,
          name:(display(wallet).slice(0,55) + " · budget check"),budget_usd:info.budget,
          entry_usd:info.entry_usd,policy},true);
        if (revision === budgetRevision) location.assign("/#saved");
      } catch (error) { if (revision === budgetRevision) {area.append(node("p",error.message)); save.disabled = false;} }
    }, "primary");
    const requestId = crypto.randomUUID(); area.append(save);
  } catch (error) { if (revision === budgetRevision) area.textContent = error.message; }
}
id("lookup").onsubmit = event => {event.preventDefault(); search(id("term").value.trim());};
id("budget-form").onsubmit = event => {event.preventDefault(); budgetCheck();};
id("budget-form").oninput = () => {++budgetRevision; id("fit").replaceChildren();};
id("family").onchange = id("period").onchange = () => board();
id("next").onclick = () => board(true); id("reload").onclick = () => board();
board();
