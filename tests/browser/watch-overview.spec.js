import {test, expect} from "@playwright/test";

const wallets = [1,2,3].map(i=>({id:"00000000-0000-4000-9000-00000000000"+i,
  label:["Ash","Bramble","Cedar"][i-1],address:"0x"+String(i).repeat(40)}));

test("public value shows coverage, excludes stale and missing values, and rejects late removed wallets", async ({page}, testInfo) => {
  const members = [...wallets];
  const stamp = new Date().toISOString();
  let round = 0, release, waiting, completed;
  const settled = new Promise(resolve=>{completed=resolve});
  const blocked = new Promise(resolve=>{waiting=resolve;});
  const resumed = new Promise(resolve=>{release=resolve;});
  await page.route("**/api/watched",r=>r.fulfill({json:{wallets:members}}));
  await page.route("**/api/watch-view?*",r=>{
    const details=members.find(w=>w.id===new URL(r.request().url()).searchParams.get("id"));
    return r.fulfill({json:{...details, positions:{items:[], observed_at:stamp}, portfolio:{source:"Polymarket Predictions Data API v2",stale:false,usdc:"3.10",observed_at:stamp}}});
  });
  await page.route("**/api/unwatch",r=>{
    members.splice(members.findIndex(w=>w.id === r.request().postDataJSON().id),1);
    return r.fulfill({json:{removed:true}});
  });
  await page.route("**/api/watched?overview=1",async r=>{
    round++;
    const rows=[...members].map(w=>({...w,status:"fresh",usdc:w===wallets[0]?"0":w===wallets[1]?"3.10":"1",observed_at:stamp}));
    if(round===2) {
      rows[1]={...members[1],status:"unavailable"};
      rows[2]={...members[2],status:"incompatible"};
    }
    const partial = round===2;
    const result={source:"Polymarket Predictions Data API v2",page:1,pages:1,wallets:rows, currency:"USDC", wallet_count:rows.length, fresh_count:partial?1:rows.length,
      subtotal_usdc:partial?"0":"4.10", complete:!partial, read_at:stamp, oldest_observed_at:stamp,
      newest_observed_at:stamp, fresh_seconds:60, limit:4};
    if(round===3) return r.fulfill({status:503,json:{error:"Provider is busy."}});
    if(round===4) {waiting(); await resumed;}
    try {await r.fulfill({json:result})} finally {if(round===4) completed()}
  });
  await page.setViewportSize({width:390,height:844});
  await page.goto("/accounts");
  const overview=page.locator("#overview-value");
  const list=page.locator("#wallet-list");
  const read=page.locator("#overview-refresh");
  await read.focus();
  await read.press("Enter");
  await expect(overview).toContainText("Total public position value · 4.10 USDC");
  await expect(overview).toContainText("3 of 3 wallets covered");
  await read.click();
  await expect(overview).toContainText("Partial public position value · 0 USDC");
  await expect(overview).toContainText("1 of 3 wallets covered");
  await expect(list.locator(".list-item").filter({hasText:"Bramble"})).toContainText("Last available");
  await expect(list.locator(".list-item").filter({hasText:"Cedar"})).toContainText("Provider value unverified");
  await expect(list.locator(".list-item").filter({hasText:"Cedar"})).not.toContainText("USDC");
  expect(await page.locator("body").evaluate(node=>node.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({path:testInfo.outputPath("watch-overview-390.png"),fullPage:true});
  await read.click();
  await expect(overview).toContainText("Last report");
  await expect(overview).toContainText("Provider is busy.");
  await page.setViewportSize({width:1366,height:900});
  await page.screenshot({path:testInfo.outputPath("watch-overview-1366.png"),fullPage:true});
  await read.click();
  await blocked;
  await list.getByRole("button",{name:"Bramble"}).click();
  await expect(page.locator("#wallet-detail h3")).toHaveText("Bramble");
  await page.getByRole("button",{name:"Remove from watched wallets"}).click();
  await expect(page.locator("#feedback")).toContainText("removed");
  release(); await settled;
  await expect(list).not.toContainText("Bramble");
  await expect(overview).not.toContainText("4.10");
  await expect(page.locator("#wallet-detail")).not.toContainText(wallets[1].address);
  await expect(read).toBeEnabled();
});

test("an owner can inspect five wallets in two groups and see the evidence age", async ({page}) => {
  const members=Array.from({length:5}, (_,i)=>({id:"00000000-0000-4000-9000-00000000000"+i,label:"Wallet "+(i+1),address:"0x"+String(i+1).repeat(40)}));
  const stamp="2026-12-03T08:00:00.000Z";
  await page.clock.install({time:new Date(stamp)});
  await page.route("**/api/watched",r=>r.fulfill({json:{wallets:members}}));
  await page.route("**/api/watch-view?*",r=>r.fulfill({json:{...members[0],positions:{unavailable:true},portfolio:{unavailable:true}}}));
  const pages=[];
  await page.route("**/api/watched?overview=1*",r=>{
    const group=Number(new URL(r.request().url()).searchParams.get("page") || 1);
    pages.push(group);
    const complete=group===2;
    const rows=members.map((w,i)=>complete || i<4 ? {...w,status:"fresh",usdc:"1",observed_at:stamp} : {...w,status:"deferred"});
    return r.fulfill({json:{source:"Polymarket Predictions Data API v2",wallets:rows,currency:"USDC",wallet_count:5,fresh_count:complete?5:4,
      subtotal_usdc:complete?"5":"4", complete,read_at:stamp,oldest_observed_at:stamp,
      newest_observed_at:stamp,fresh_seconds:60,limit:4,page:group,pages:2}});
  });
  await page.goto("/accounts");
  await page.getByRole("button",{name:"Read position values"}).click();
  const result=page.locator("#overview-value");
  await expect(result).toContainText("4 of 5 wallets covered");
  const next=page.getByRole("button",{name:"Next group"});
  await next.focus();
  await next.press("Enter");
  await expect(result).toContainText("Total public position value · 5 USDC");
  await expect(result).toContainText("Group 2 of 2");
  await page.clock.fastForward(61000);
  await expect(result).toContainText("Last report");
  await expect(page.locator("#wallet-list")).toContainText("Last available");
  expect(pages).toEqual([1,2]);
  await page.getByRole("button",{name:"Previous group"}).click();
  await expect(result).toContainText("Group 1 of 2");
});
