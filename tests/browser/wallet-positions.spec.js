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
    await expect(panel).toContainText("200.0000000000000000001 shares · 0.00000000000000000017 USDC");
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
