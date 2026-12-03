"use strict";

function validPositionPage(page, wallet, cursor) {
  const opaque = value => value === null || (typeof value === "string" && /^[!-~]{1,4096}$/.test(value));
  const amount = value => typeof value === "string" && /^[0-9]{1,256}(\.[0-9]{1,128})?$/.test(value);
  return page?.wallet_id === wallet.id && page.address === wallet.address && page.currency === "USDC"
    && page.source === "Polymarket Predictions Data API v2" && validLookupTime(page.observed_at)
    && typeof page.stale === "boolean" && page.cursor === cursor && opaque(page.cursor) && opaque(page.next_cursor)
    && typeof page.limit_reached === "boolean" && page.more === (page.next_cursor !== null)
    && Array.isArray(page.items) && page.items.length <= 15
    && (!page.more || (page.next_cursor !== cursor && !page.limit_reached && page.items.length > 0))
    && page.items.every(row => row && typeof row.asset_id === "string" && row.asset_id.length >= 1 && row.asset_id.length <= 128
      && (row.status === "OPEN" || row.status === "REDEEMABLE")
      && typeof row.title === "string" && row.title.length > 0 && (row.outcome === null || typeof row.outcome === "string")
      && amount(row.value_usdc) && amount(row.shares))
    && new Set(page.items.map(row => row.asset_id)).size === page.items.length;
}

function paintClassicPositions(host, view) {
  const heading = text("h4",view.heading);
  heading.tabIndex = -1;
  const rows = document.createElement("dl");
  for (const row of view.items) {
    const pair = document.createElement("div");
    pair.dataset.asset = row.asset_id;
    pair.append(text("dt",row.title+" · "+(row.outcome || "Unknown outcome")+(row.status === "REDEEMABLE" ? " · Redeemable" : "")),
      text("dd",row.shares+" shares · "+row.value_usdc+" USDC"));
    rows.append(pair);
  }
  const coverage = text("p",view.coverage);
  coverage.className = "hint";
  const actions = document.createElement("div");
  actions.className = "run-actions";
  for (const action of view.actions) {
    const control = button(action.label,action.run);
    control.disabled = action.disabled;
    actions.append(control);
  }
  host.replaceChildren(heading,text("p",view.scope),text("small",view.observation),rows,coverage);
  if (view.message) {
    const notice = text("p",view.message);
    notice.setAttribute("role","status");
    host.append(notice);
  }
  host.append(actions);
  if (view.focusHeading) heading.focus();
}

function showPositionPages(host, wallet, refreshing, onRemoved) {
  let page = wallet.positions, index = 0, pending = false, message = "", recovery = null;
  const visited = [null];
  const current = () => host.isConnected && selected === wallet.id;
  function render(focusHeading = false) {
    const actions = [];
    function action(label, target, cursor) {
      actions.push({label,disabled:pending || refreshing,run:() => read(target,cursor)});
    }
    if (recovery?.restart) action("Return to first page",0,null);
    else {
      if (index > 0) action("Previous positions",index-1,visited[index-1]);
      if (recovery) action("Retry positions",recovery.target,recovery.cursor);
      else if (page.next_cursor) action("Next positions",index+1,page.next_cursor);
    }
    const count = page.items.length;
    const coverage = page.limit_reached ? "The source limit was reached. More positions may exist."
      : page.more ? "More positions are available."
      : index === 0 && !count ? "No positions matched this public view." : "The source returned no further page.";
    host.view = {
      heading:"Open Predictions positions · Page "+(index+1),
      scope:"Polymarket shows active, non-archived markets with a 0.1-share minimum, highest current value first.",
      observation:source(page), items:page.items,
      coverage:count+" "+(count === 1 ? "position" : "positions")+" on this page. "+coverage
        + (index > 0 || page.more ? " Positions can change between reads." : ""),
      message, actions, focusHeading,
    };
    if (host.paint) host.paint();
    else paintClassicPositions(host,host.view);
  }
  async function read(target,cursor) {
    if (pending || refreshing || !current()) return;
    pending = true;
    message = "Reading position page "+(target+1)+"…";
    render(true);
    try {
      const params = new URLSearchParams({id:wallet.id});
      if (cursor) params.set("cursor",cursor);
      const result = await api("watch-positions?"+params);
      if (!current()) return;
      if (!validPositionPage(result,wallet,cursor) || (result.next_cursor && visited.slice(0,target+1).includes(result.next_cursor))) {
        throw Object.assign(new Error("The returned position page could not be verified."),{status:502});
      }
      visited.splice(target,visited.length-target,cursor);
      page = result; index = target; recovery = null; message = "";
    } catch (error) {
      if (!current()) return;
      if (error.status === 404) {onRemoved(); return;}
      const restart = [400,409,502].includes(error.status);
      recovery = {restart,target,cursor};
      message = restart ? "The requested page could not be verified. Start again from page 1."
        : "Position page "+(target+1)+" could not be read. You can retry.";
      message += " Showing the earlier observation for page "+(index+1)+".";
    } finally {
      pending = false;
      // Respect users who moved focus to a different control while waiting.
      if (current()) render(host.contains(document.activeElement));
    }
  }
  render();
}
