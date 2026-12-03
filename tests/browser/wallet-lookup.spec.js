import {test, expect} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

for (const deliberate of [false,true]) {
  test("saving during initial wallet load respects "+(deliberate?"a later wallet choice":"the submitted wallet"),async({page})=>{
    const wallet=(n,label)=>({id:`00000000-0000-4000-8000-00000000000${n}`,address:"0x"+String(n).repeat(40),label});
    const first=wallet(1,"First watch"),chosen=wallet(2,"Next watch"),saved=wallet(3,"New watch");
    const gate=()=>{let open;const wait=new Promise(resolve=>{open=resolve});return {wait,open}};
    const firstList=gate(),saving=gate(),finishSave=gate();
    let reads=0;
    await page.route("**/api/watched",async route=>{
      const initial=++reads===1;
      if(initial) await firstList.wait;
      await route.fulfill({json:{wallets:initial?[first,chosen]:[first,chosen,saved]}});
    });
    await page.route("**/api/watch",async route=>{
      expect(route.request().postDataJSON()).toEqual({address:saved.address,label:saved.label});
      saving.open();await finishSave.wait;await route.fulfill({json:saved});
    });
    await page.route("**/api/watch-view?*",route=>{
      const id=new URL(route.request().url()).searchParams.get("id");
      const target=[first,chosen,saved].find(w=>w.id===id);
      return route.fulfill({json:{...target,positions:{unavailable:true},portfolio:{unavailable:true}}});
    });
    await page.goto("/accounts");
    await page.getByText("Add or rename a wallet").click();
    await page.getByLabel("Trading wallet address").fill(saved.address);
    await page.getByLabel("Private label").fill(saved.label);
    await page.getByRole("button",{name:"Save wallet"}).click();
    await saving.wait;firstList.open();
    const detail=page.locator("#wallet-detail");
    await expect(detail).toContainText(first.address);
    if(deliberate){
      await page.getByRole("button",{name:chosen.label}).click();
      await expect(detail).toContainText(chosen.address);
    }
    finishSave.open();
    await expect(page.locator("#feedback")).toHaveText("Wallet saved.");
    await expect(detail).toContainText(deliberate?chosen.address:saved.address);
  });
}

test("wallet lookup retains only matching time-stamped evidence during an outage", async ({page}) => {
  const signer = "0x" + "4".repeat(40);
  const wallet = "0x" + "5".repeat(40);
  const response = {requested_address:signer,access:"view_only",source:"Polymarket Gamma public profile",stale:false,trading_wallet:wallet,wallet_type:"DEPOSIT_WALLET",observed_at:"2026-03-01T10:00:00Z"};
  let status = 200;
  await page.route("**/api/watched", route => route.fulfill({json:{wallets:[]}}));
  await page.route("**/api/resolve-wallet?*", route => route.fulfill({status,
    json:status === 200 ? response : {error:status === 503 ? "Provider interrupted." : "Evidence unavailable."}}));
  await page.goto("/accounts");
  await expect(page.locator("[data-wallet-ui=react]")).toBeAttached();
  await page.getByText("Find a trading wallet").click();
  const input = page.getByLabel("Public signer or profile address");
  await input.fill(signer);
  const lookup = page.getByRole("button",{name:"Look up wallet"});
  const result = page.locator("#lookup-result");
  await lookup.click();
  await expect(result).toContainText(wallet);
  status = 503;
  await lookup.click();
  await expect(result).toContainText("Last available result · 2026-03-01T10:00:00.000Z");
  await expect(result).toContainText(wallet);
  await expect(result.getByRole("button",{name:"Use this trading wallet"})).toHaveCount(0);
  status = 200;
  const retry=result.getByRole("button",{name:"Retry lookup"});
  await retry.focus();await retry.press("Enter");
  await expect(result).toContainText("Observed ");
  await expect(input).toBeFocused();
  status = 502;
  await lookup.click();
  await expect(result).toContainText("could not be verified");
  await expect(result).not.toContainText(wallet);
  status = 503;
  await lookup.click();
  await expect(result).toContainText("temporarily unavailable");
  await expect(result).not.toContainText(wallet);
  status = 200;
  await lookup.click();
  await expect(result).toContainText(wallet);
  await input.fill("0x"+"7".repeat(40));
  await expect(result).toBeEmpty();
});

test("overlapping lookup, keyboard handoff and explicit save on narrow and wide layouts",async ({page}) => {
  const a="0x"+"1".repeat(40), b="0x"+"2".repeat(40), wallet="0x"+"3".repeat(40);
  const saved=[];
  await page.route("**/api/watched",route=>route.fulfill({json:{wallets:saved}}));
  await page.route("**/api/watch",route=>{
    const body=route.request().postDataJSON();
    const row={...body,id:"00000000-0000-4000-8000-000000000001"};
    saved.push(row);
    return route.fulfill({json:row});
  });
  let release,started;
  const held=new Promise(resolve=>{release=resolve});
  const arrived=new Promise(resolve=>{started=resolve});
  await page.route("**/api/resolve-wallet?*",async route=>{
    const address=new URL(route.request().url()).searchParams.get("address");
    if(address===a){started();await held}
    await route.fulfill({json:{requested_address:address,trading_wallet:address===a?a:wallet,wallet_type:null,
      source:"Polymarket Gamma public profile",access:"view_only",stale:false,observed_at:new Date().toISOString()}});
  });
  await page.goto("/accounts");
  await expect(page.locator("[data-wallet-ui=react]")).toBeAttached();
  await page.getByText("Find a trading wallet").click();
  const input=page.getByLabel("Public signer or profile address");
  await input.fill(a); await input.press("Enter"); await arrived;
  await input.fill(b); await input.press("Enter");
  const result=page.locator("#lookup-result");
  await expect(result).toContainText(wallet);
  release();
  for(const width of [320,390,1366]){
    await page.setViewportSize({width,height:850});
    await expect(result).toContainText("Signer relationship unverified");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const audit=await new AxeBuilder({page}).include("#lookup-wallet").withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();
    expect(audit.violations).toEqual([]);
    await result.scrollIntoViewIfNeeded();
    await page.screenshot({path:test.info().outputPath("lookup-"+width+".png")});
  }
  const use=result.getByRole("button",{name:"Use this trading wallet"});
  await use.focus();await use.press("Enter");
  await expect(page.getByLabel("Trading wallet address",{exact:true})).toHaveValue(wallet);
  const label=page.getByLabel("Private label");
  await expect(label).toBeFocused();
  expect(saved).toHaveLength(0);
  await label.fill("Watched example");
  await page.getByRole("button",{name:"Save wallet"}).click();
  await expect.poll(()=>saved.length).toBe(1);
  expect(saved[0]).toMatchObject({label:"Watched example",address:wallet});
});

test("classic explicit and unavailable bundle keep the lookup functional",async({page})=>{
  for(const path of ["/accounts?ui=classic","/accounts"]){
    await page.route("**/ui/workspace-*.js",route=>route.abort());
    const signer="0x"+"4".repeat(40);
    let modified={};
    await page.route("**/api/resolve-wallet?*",route=>route.fulfill({json:{
      requested_address:signer,trading_wallet:"0x"+"5".repeat(40),wallet_type:null,
      source:"Polymarket Gamma public profile",access:"view_only",observed_at:new Date().toISOString(),stale:false,...modified}}));
    await page.goto(path);
    await page.getByText("Find a trading wallet").click();
    await page.getByLabel("Public signer or profile address").fill(signer);
    const submit=page.getByRole("button",{name:"Look up wallet"});
    for (const bad of [{requested_address:"0x"+"6".repeat(40)},{wallet_type:"SESSION_SIGNER"},
      {access:"authorized"},{observed_at:"2016-12-31T23:59:60Z"}]) {
      modified={};await submit.click();
      await expect(page.getByRole("button",{name:"Use this trading wallet"})).toBeVisible();
      modified=bad;await submit.click();
      await expect(page.locator("#lookup-result")).toContainText("could not be verified");
      await expect(page.getByRole("button",{name:"Use this trading wallet"})).toHaveCount(0);
    }
    modified={};await submit.click();
    await page.getByRole("button",{name:"Use this trading wallet"}).click();
    await expect(page.getByLabel("Private label")).toBeFocused();
    await expect(page.locator("[data-wallet-ui=react]")).toHaveCount(0);
  }
});

test("incompatible classification and mismatched input cannot offer a wallet",async({page})=>{
  const address="0x"+"7".repeat(40), wallet="0x"+"8".repeat(40);
  const result={requested_address:address,trading_wallet:wallet,wallet_type:"DEPOSIT_WALLET",
    source:"Polymarket Gamma public profile",access:"view_only",stale:false,observed_at:new Date().toISOString()};
  let modified={};
  await page.route("**/api/resolve-wallet?*",route=>route.fulfill({json:{...result,...modified}}));
  await page.goto("/accounts");
  await expect(page.locator("[data-wallet-ui=react]")).toBeAttached();
  await page.getByText("Find a trading wallet").click();
  await page.getByLabel("Public signer or profile address").fill(address);
  const submit=page.getByRole("button",{name:"Look up wallet"});
  for(const incompatible of [{requested_address:wallet},{wallet_type:"AUTHORIZED"},{trading_wallet:address},
    {observed_at:"2016-12-31T23:59:60Z"}]){
    modified={};await submit.click();
    await expect(page.getByRole("button",{name:"Use this trading wallet"})).toBeVisible();
    modified=incompatible;await submit.click();
    await expect(page.locator("#lookup-result")).toContainText("could not be verified");
    await expect(page.getByRole("button",{name:"Use this trading wallet"})).toHaveCount(0);
  }
});
