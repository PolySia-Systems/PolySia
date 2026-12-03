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
    return r.fulfill({json:{...wallet,portfolio:{usdc:"3.10",observed_at:stamp},positions:receipt(wallet)}});
  });
}

for (const mode of ["react","classic","blocked module"]) {
  test(mode+" positions retain the prior page through failure and navigate by keyboard",async({page},info)=>{
    await setup(page);
    if(mode==="blocked module") await page.route("**/ui/workspace-*.js",r=>r.abort());
    let attempts=0;
    await page.route("**/api/watch-positions?*",r=>{
      attempts++;
      const {searchParams}=new URL(r.request().url());
      expect(searchParams.get("id")).toBe(wallets[0].id);
      if(attempts===1) return r.fulfill({status:503,json:{error:"Offline"}});
      return r.fulfill({json:{...receipt(wallets[0],searchParams.get("cursor")),stale:attempts===2}});
    });
    await page.goto("/accounts"+(mode==="classic"?"?ui=classic":""));
    const panel=page.locator("wallet-position-page");
    const heading=panel.getByRole("heading");
    if(mode==="react") await expect(panel.locator("[data-positions-ui=react]")).toBeVisible();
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
    if(mode==="react") for(const width of [320,390,1366]) {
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
}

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
  const panel=page.locator("wallet-position-page");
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
  let start, release;
  const started = new Promise(resolve=>{start=resolve});
  const held = new Promise(resolve=>{release=resolve});
  await page.route("**/api/watch-positions?*",async r=>{
    start(); await held; await r.fulfill({json:receipt(wallets[0],"issued")});
  });
  await page.goto("/accounts");
  await page.getByRole("button",{name:"Next positions"}).click();
  await started;
  await page.getByRole("button",{name:"Elm",exact:true}).click();
  const panel=page.locator("wallet-position-page");
  await expect(panel).toContainText("Elm market 1");
  const done=page.waitForResponse(r=>r.url().includes("watch-positions?"));
  release(); await done;
  await expect(panel).toContainText("Elm market 1");
  await expect(panel).not.toContainText("Birch");
});
