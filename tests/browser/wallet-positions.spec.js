import {test, expect} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const wallets = [1,2].map(n=>({id:"00000000-0000-4000-8000-00000000000"+n,
  address:"0x"+String(n).repeat(40),label:n===1?"Birch":"Elm"}));
const stamp = "2026-03-01T10:00:00Z";
function receipt(wallet,cursor=null) {
  const rows = cursor ? [2,3] : [1,2]; // A changing list may overlap across independent reads.
  return {wallet_id:wallet.id,address:wallet.address,currency:"USDC",cursor,next_cursor:cursor?null:"issued",
    limit_reached:false,more:!cursor,source:"Polymarket Predictions Data API v2",stale:false,observed_at:stamp,
    items:rows.map(n=>({asset_id:String(n),title:wallet.label+" market "+n,outcome:"Yes",status:n===2?"REDEEMABLE":"OPEN",
      shares:"200.0000000000000000001",value_usdc:"0.00000000000000000017"}))};
}
async function setup(page) {
  await page.route("**/api/watched",r=>r.fulfill({json:{wallets}}));
  await page.route("**/api/watch-view?*",r=>{
    const wallet = wallets.find(w=>w.id===new URL(r.request().url()).searchParams.get("id"));
    return r.fulfill({json:{...wallet,portfolio:{source:"Polymarket Predictions Data API v2",stale:false,usdc:"3.10",observed_at:stamp},positions:receipt(wallet)}});
  });
}

test("Wallet positions retain the prior page through failure and navigate by keyboard",async({page},info)=>{
    await setup(page);
    let attempts=0;
    await page.route("**/api/watch-positions?*",r=>{
      attempts++;
      const {searchParams}=new URL(r.request().url());
      expect(searchParams.get("id")).toBe(wallets[0].id);
      if(attempts===1) return r.fulfill({status:503,json:{error:"Offline"}});
      return r.fulfill({json:{...receipt(wallets[0],searchParams.get("cursor")),stale:attempts===2}});
    });
    await page.goto("/accounts");
    const panel=page.getByRole("region",{name:"Open Predictions positions"});
    const heading=panel.getByRole("heading");
    const next=panel.getByRole("button",{name:"Next positions"});
    await next.focus(); await next.press("Enter");
    await expect(panel).toContainText("Showing the earlier observation for page 1");
    await expect(panel).toContainText("Birch market 1");
    await expect(heading).toBeFocused();
    await panel.getByRole("button",{name:"Retry positions"}).press("Enter");
    await expect(heading).toHaveText("Open Predictions positions · Page 2");
    await expect(heading).toBeFocused();
    await expect(panel).toContainText("Last available result");
    await expect(panel.locator("dt")).toHaveCount(2);
    await expect(panel).toContainText("Birch market 3");
    await expect(panel).toContainText("0.1-share minimum, highest current value first");
    await expect(panel).toContainText("Birch market 2 · Yes · Redeemable");
    const amount=panel.locator(".position-amount").first();
    await expect(amount.locator("strong")).toHaveText("0.00000000000000000017 USDC");
    await expect(amount.locator("span")).toHaveText("200.0000000000000000001 shares");
    await expect(next).toHaveCount(0);
    expect(attempts).toBe(2);
    for(const width of [320,390,1366]) {
      await page.setViewportSize({width,height:844});
      await heading.scrollIntoViewIfNeeded();
      expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const audit=await new AxeBuilder({page}).withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();
      expect(audit.violations).toEqual([]);
      await page.screenshot({path:info.outputPath("positions-"+width+".png")});
    }
    await panel.getByRole("button",{name:"Previous positions"}).click();
    await expect(heading).toHaveText("Open Predictions positions · Page 1");
    await expect(panel).toContainText("Birch market 1");
    expect(attempts).toBe(3);
});

test("wrong query, currency or page identity cannot replace evidence; cursor expiry restarts explicitly",async({page})=>{
  await setup(page);
  const invalid = [{currency:"USD"},{address:wallets[1].address},{wallet_id:wallets[1].id},{cursor:"wrong"},
    {observed_at:"2026-02-31T12:00:00Z"},{items:[{...receipt(wallets[0]).items[0],shares:1}]},
    {next_cursor:"issued",more:true},{items:Array(16).fill(receipt(wallets[0]).items[0])}];
  let bad=0;
  await page.route("**/api/watch-positions?*",r=>{
    const cursor=new URL(r.request().url()).searchParams.get("cursor");
    if(!cursor) return r.fulfill({json:receipt(wallets[0])});
    if(bad===invalid.length) return r.fulfill({status:409,json:{error:"Expired"}});
    return r.fulfill({json:{...receipt(wallets[0],cursor),...invalid[bad++]}});
  });
  await page.goto("/accounts");
  const panel=page.getByRole("region",{name:"Open Predictions positions"});
  for(let n=0;n<=invalid.length;n++) {
    await panel.getByRole("button",{name:"Next positions"}).click();
    await expect(panel).toContainText("could not be verified");
    await expect(panel).not.toContainText("Birch market 3");
    await panel.getByRole("button",{name:"Return to first page"}).click();
    await expect(panel).toContainText("Open Predictions positions · Page 1");
  }
});

test("a late continuation cannot overwrite a newly selected wallet",async({page})=>{
  await setup(page);
  let start, release, completed;
  const settled = new Promise(resolve=>{completed=resolve});
  const started = new Promise(resolve=>{start=resolve});
  const held = new Promise(resolve=>{release=resolve});
  await page.route("**/api/watch-positions?*",async r=>{
    start(); await held; try {await r.fulfill({json:receipt(wallets[0],"issued")})} finally {completed()}
  });
  await page.goto("/accounts");
  await page.getByRole("button",{name:"Next positions"}).click();
  await started;
  await page.getByRole("button",{name:"Elm",exact:true}).click();
  const panel=page.getByRole("region",{name:"Open Predictions positions"});
  await expect(panel).toContainText("Elm market 1");
  release(); await settled;
  await expect(page.getByRole("heading",{name:"Elm",exact:true})).toBeVisible();
  await expect(panel).toContainText("Elm market 1");
  await expect(panel).not.toContainText("Birch");
});

test("copy and manual selection belong to the displayed watched wallet",async({page})=>{
  await setup(page);
  await page.setViewportSize({width:390,height:844});
  await page.goto("/accounts");
  const detail=page.locator("#wallet-detail"),copy=detail.getByRole("button",{name:"Copy wallet address"});
  await page.context().grantPermissions(["clipboard-read","clipboard-write"]);
  await copy.press("Enter");
  await expect(detail).toContainText("Wallet address copied.");
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe(wallets[0].address);
  // A second keyboard action can arrive before the wallet selection paints.
  await page.evaluate(()=>{
    const frame=window.requestAnimationFrame, pending=[];
    window.requestAnimationFrame=callback=>-pending.push(callback);
    window.finishWalletFrame=()=>{
      window.requestAnimationFrame=frame;
      for (const callback of pending) callback(performance.now());
      delete window.finishWalletFrame;
    };
  });
  await page.getByRole("button",{name:"Elm",exact:true}).press("Enter");
  await expect(detail).not.toContainText("Wallet address copied.");
  await expect(detail.getByRole("link",{name:"PolygonScan"})).toHaveCount(0);
  await page.evaluate(()=>Object.defineProperty(navigator,"clipboard",{value:undefined}));
  await copy.press("Enter");
  await expect(detail).toContainText("Address selected. Use your device’s Copy command.");
  await page.evaluate(()=>window.finishWalletFrame());
  expect(await page.evaluate(()=>window.getSelection().toString())).toBe(wallets[1].address);
  await expect(detail.locator(".wallet-address code")).toBeFocused();
  await page.getByRole("button",{name:"Birch",exact:true}).press("Enter");
  await expect(detail.getByRole("heading",{name:"Birch",exact:true})).toBeFocused();
});

test("market rules stay with the exact held outcome through failure, retry and wallet change",async({page},info)=>{
  const identity=(n)=>({slug:"close-vote-"+n,asset_id:String(n),condition_id:"0x"+String(n).repeat(64)});
  const items=receipt(wallets[0]).items.map((row,i)=>({...row,title:"Will the vote pass?",market_identity:identity(i+1),outcome:i?"No":"Yes"}));
  const exact="Resolves under the final certified vote.\n\nA tie resolves 50–50.";
  await setup(page);
  await page.route("**/api/watch-view?*",r=>{
    const wallet=wallets.find(w=>w.id===new URL(r.request().url()).searchParams.get("id"));
    return r.fulfill({json:{...wallet,portfolio:{unavailable:true},positions:{...receipt(wallet),items:wallet===wallets[0]?items:[
      {...items[0],title:"Other wallet’s holding",market_identity:{...identity(1),asset_id:"2"}}
    ]}}});
  });
  let fault="",release,started;
  const held=new Promise(resolve=>{release=resolve}),arrived=new Promise(resolve=>{started=resolve});
  const requests=[],writes=[];
  page.on("request",r=>{if(r.method()==="POST")writes.push(r.url())});
  await page.route("**/api/market-rules?*",async r=>{
    const tuple=Object.fromEntries(new URL(r.request().url()).searchParams);
    requests.push(tuple);
    const row=items.find(i=>i.asset_id===tuple.asset_id);
    expect(tuple).toEqual(row.market_identity);
    if(fault==="delay"){started();await held}
    if(fault==="outage" || fault==="missing")return r.fulfill({status:fault==="outage"?503:404,json:{error:"Source unavailable"}});
    const result={...tuple,outcome:row.outcome,question:row.title,rules:exact,closed:false,scheduled_end:stamp,
      source_url:"https://gamma-api.polymarket.com/markets/slug/"+tuple.slug,source:"Polymarket Gamma market",observed_at:stamp,stale:false};
    if(fault==="outcome") result.outcome="No";
    if(fault==="token") result.asset_id="2";
    if(fault==="link") result.source_url="https://gamma-api.polymarket.com/markets/slug/other";
    if(fault==="stale") result.stale=true;
    return r.fulfill({json:result});
  });
  await page.goto("/accounts");
  const panel=page.getByRole("region",{name:"Open Predictions positions"});
  const first=panel.getByRole("button",{name:"Market rules for Will the vote pass? · Yes",exact:true});
  await expect(first).toBeVisible();
  expect(requests).toEqual([]);
  await first.press("Enter");
  const dialog=page.getByRole("dialog",{name:items[0].title});
  await expect(dialog.locator(".rules-text")).toHaveText(exact);
  await expect(dialog.getByRole("link",{name:"Polymarket Gamma market"})).toHaveAttribute("href","https://gamma-api.polymarket.com/markets/slug/close-vote-1");
  await dialog.getByText("Market identifiers",{exact:true}).click();
  await expect(dialog).toContainText(identity(1).condition_id);
  for(const [width,theme] of [[1440,"light"],[390,"dark"],[320,"light"]]){
    await page.setViewportSize({width,height:844});
    await page.emulateMedia({colorScheme:theme,reducedMotion:"reduce"});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const audit=await new AxeBuilder({page}).include("dialog").withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();
    expect(audit.violations).toEqual([]);
    await page.screenshot({path:info.outputPath("rules-"+theme+"-"+width+".png")});
  }
  fault="outage";
  await dialog.getByRole("button",{name:"Refresh market rules"}).click();
  await expect(dialog).toContainText("temporarily unavailable");
  await expect(dialog).toContainText("Last available result");
  await expect(dialog.locator(".rules-text")).toHaveText(exact);
  for(const failure of ["outcome","token","link","missing"]){
    fault=failure;await dialog.getByRole("button",{name:"Retry market rules"}).press("Enter");
    await expect(dialog).toContainText(failure==="missing"?"no longer supplies":"did not verify");
    await expect(dialog.locator(".rules-text")).toHaveCount(0);
    await expect(dialog.getByRole("link")).toHaveCount(0);
  }
  fault="stale";await dialog.getByRole("button",{name:"Retry market rules"}).press("Enter");
  await expect(dialog).toContainText("Last available result");await expect(dialog.locator(".rules-text")).toHaveText(exact);
  await page.keyboard.press("Escape");await expect(first).toBeFocused();
  fault="delay";
  await panel.getByRole("button",{name:"Market rules for Will the vote pass? · No"}).press("Enter");await arrived;
  await expect(page.getByRole("dialog")).not.toContainText(exact);
  await page.keyboard.press("Escape");
  await page.getByRole("button",{name:wallets[1].label,exact:true}).press("Enter");
  release();
  await expect(panel).toContainText("Other wallet’s holding");
  await expect(panel.getByRole("button",{name:/Market rules/})).toHaveCount(0);
  await expect(panel).toContainText("Market identity unavailable");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(requests.at(-1)).toEqual(identity(2));
  expect(writes).toEqual([]);
});

test("returning viewer opens two real Predictions position pages", {tag:"@public-provider"}, async({page},info)=>{
  const address = "0x629c2844d5c0e36774a67fe10dcd43ca31a76c01";
  const label = "Public position sample";
  const directory = await (await page.request.get("/api/watched")).json();
  expect(directory.wallets.some(w=>w.address === address),"use a disposable workspace without this bookmark").toBe(false);
  await page.goto("/accounts");
  await page.getByText("Find a trading wallet",{exact:true}).click();
  await page.getByLabel("Public signer or profile address").fill(address);
  await page.getByRole("button",{name:"Look up wallet"}).press("Enter");
  await page.getByRole("button",{name:"Use this trading wallet"}).press("Enter",{timeout:35000});
  await expect(page.getByLabel("Trading wallet address")).toHaveValue(address);
  expect((await (await page.request.get("/api/watched")).json()).wallets.some(w=>w.address===address)).toBe(false);
  await page.getByLabel("Private label").fill(label);
  await page.getByRole("button",{name:"Save wallet"}).click();
  await expect(page.getByRole("heading",{name:label})).toBeVisible();
  await page.reload();
  await page.getByRole("button",{name:label,exact:true}).click();
  const panel = page.getByRole("region",{name:"Open Predictions positions"});
  const assets = ()=>panel.locator("[data-asset]").evaluateAll(nodes=>nodes.map(node=>node.dataset.asset));
  await expect(panel.locator("[data-asset]")).toHaveCount(15,{timeout:35000});
  const first = await assets();
  const next = panel.getByRole("button",{name:"Next positions"});
  const read = page.waitForResponse(r=>new URL(r.url()).pathname === "/api/watch-positions");
  await next.press("Enter");
  const receipt = await read;
  expect(receipt.status()).toBe(200);
  const second = await receipt.json();
  await expect(panel.getByRole("heading")).toHaveText("Open Predictions positions · Page 2");
  await expect(panel.getByRole("heading")).toBeFocused();
  expect(await assets()).toEqual(second.items.map(row=>row.asset_id));
  expect(second.items.length).toBe(15);
  expect(second.address).toBe(address);
  expect(second.currency).toBe("USDC");
  expect(await assets()).not.toEqual(first);
  await info.attach("public-position-receipt",{body:JSON.stringify({first_count:first.length,second_count:second.items.length,
    different_asset_ids:second.items.filter(row=>!first.includes(row.asset_id)).length,source:second.source,observed_at:second.observed_at,
    first_asset:first[0],second_asset:second.items[0].asset_id}),contentType:"application/json"});
  for(const width of [390,1366]) {
    await page.setViewportSize({width,height:844});
    await panel.getByRole("heading").scrollIntoViewIfNeeded();
    await page.screenshot({path:info.outputPath("public-positions-"+width+".png")});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.getByRole("button",{name:"Remove from watched wallets"}).click();
  await expect(page.locator("#feedback")).toContainText("removed");
});
