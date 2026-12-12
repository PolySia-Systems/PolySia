import {test, expect} from "@playwright/test";

test("public wallet remains view only across rename, reload and removal", {tag:"@public-provider"}, async ({page}) => {
  const title="Wallet QA "+Date.now();
  // Read an unrelated current public board participant in this disposable namespace.
  const board=await page.request.get("/api/explore-board?family=predictions&period=week&sort=pnl");
  expect(board.ok()).toBe(true);
  const pageData=await board.json();
  expect(pageData).toMatchObject({family:"predictions",category:"overall",period:"week",sort:"pnl",stale:false});
  const watched=await page.request.get("/api/watched");
  expect(watched.ok()).toBe(true);
  const existing=new Set((await watched.json()).wallets.map(wallet=>wallet.address));
  const address=pageData.rows.find(row=>!existing.has(row.address))?.address;
  expect(address,"A fresh board participant outside the watched list is required").toMatch(/^0x[0-9a-f]{40}$/);
  await page.goto("/accounts");
  await page.getByText("Add or rename a wallet").click();
  await page.getByLabel("Trading wallet address").fill(address);
  await page.getByLabel("Private label").fill(title);
  await page.getByRole("button",{name:"Save wallet",exact:true}).click();
  await expect(page.locator("#wallet-detail")).toContainText("Trading disabled",{timeout:35000});
  await expect(page.locator("#wallet-detail")).toContainText(address);
  await expect(page.locator("#wallet-detail")).toContainText("Public position value");
  const original=await (await page.request.get("/api/watched")).json();
  const wallet=original.wallets.find(w=>w.address===address);
  const changed=await page.request.post("/api/watch",{headers:{origin:new URL(page.url()).origin},
    data:{address,label:title+" renamed"}});
  expect(changed.ok()).toBe(true);
  expect((await changed.json()).id).toBe(wallet.id);
  await page.reload();
  await page.getByRole("button",{name:title+" renamed",exact:true}).click();
  await expect(page.locator("#wallet-detail")).toContainText("Ownership unverified");
  await page.getByRole("button",{name:"Remove from watched wallets"}).click();
  await expect(page.locator("#feedback")).toContainText("removed");
  const after=await (await page.request.get("/api/watched")).json();
  expect(after.wallets.some(w=>w.id===wallet.id)).toBe(false);
});

test("failed refresh retains wallet-specific timestamps and partial results", async ({page}) => {
  const id="00000000-0000-4000-9000-000000000001";
  const item={id,address:"0x"+"7".repeat(40),label:"Public sample"};
  let attempt=0;
  await page.route("**/api/watched",r=>r.fulfill({json:{wallets:[item]}}));
  await page.route("**/api/watch-view?*",r=>{
    attempt++;
    if(attempt===2) return r.fulfill({status:503,json:{error:"Provider interrupted."}});
    const stamp="2026-03-01T10:00:00Z";
    const portfolio={source:"Polymarket Predictions Data API v2",stale:false,usdc:"3.25",observed_at:stamp};
    const positions={wallet_id:id,address:item.address,currency:"USDC",cursor:null,next_cursor:null,limit_reached:false,
      source:"Polymarket Predictions Data API v2",stale:false,items:[],more:false,observed_at:stamp};
    return r.fulfill({json:{...item,portfolio:attempt===3?{unavailable:true}:portfolio,positions}});
  });
  await page.goto("/accounts");
  await expect(page.locator("#wallet-detail")).toContainText("3.25 USDC");
  await page.getByRole("button",{name:"Refresh public data"}).click();
  await expect(page.locator("#wallet-detail")).toContainText("Provider interrupted.");
  await expect(page.locator(".portfolio-value strong")).toHaveText("3.25 USDC");
  await expect(page.locator(".portfolio-value time")).toContainText("Last available result");
  await expect(page.locator("#wallet-detail")).toContainText("Trading disabled");
  await page.getByRole("button",{name:"Retry",exact:true}).click();
  await expect(page.locator("#wallet-detail")).toContainText("Some public data could not be refreshed");
  await expect(page.locator(".portfolio-value strong")).toHaveText("3.25 USDC");
  await expect(page.locator(".portfolio-value time")).toContainText("Last available result");
  await expect(page.locator(".positions small time")).toHaveAttribute("datetime","2026-03-01T10:00:00Z");
  await expect(page.locator(".portfolio-value strong")).toHaveText("3.25 USDC");
  await page.getByRole("button",{name:"Retry",exact:true}).click();
  await expect(page.locator(".portfolio-value time")).toHaveText("Observed 01 Mar 2026, 10:00:00 UTC");
  await expect(page.locator(".portfolio-value small")).toContainText("Polymarket Predictions Data API v2");
});

test("late wallet save respects selection and removal survives a list outage", async ({page}) => {
  const wallets=["One","Two","Three"].map((label,i)=>({
    id:"00000000-0000-4000-9000-00000000000"+(i+1),address:"0x"+String(i+1).repeat(40),label
  }));
  let offline=false, delayedRoute;
  const waiting=new Promise(resolve=>{delayedRoute=resolve;});
  let release;
  const saved=new Promise(resolve=>{release=resolve;});
  await page.route("**/api/watched",r=>offline ? r.fulfill({status:503,json:{error:"List offline."}}) : r.fulfill({json:{wallets}}));
  await page.route("**/api/watch-view?*",r=>{
    const wallet=wallets.find(w=>w.id===new URL(r.request().url()).searchParams.get("id"));
    return r.fulfill({json:{...wallet,portfolio:{unavailable:true},positions:{unavailable:true}}});
  });
  await page.route("**/api/watch",async r=>{delayedRoute();await saved;await r.fulfill({json:wallets[0]});});
  await page.route("**/api/unwatch",r=>{offline=true;return r.fulfill({json:{removed:true}});});
  await page.goto("/accounts");
  await expect(page.locator("#wallet-detail h2")).toHaveText("One");
  await page.getByText("Add or rename a wallet").click();
  await page.getByLabel("Trading wallet address").fill(wallets[0].address);
  await page.getByLabel("Private label").fill("One");
  await page.getByRole("button",{name:"Save wallet",exact:true}).click();
  await waiting;
  await page.getByRole("button",{name:"Two",exact:true}).click();
  await expect(page.locator("#wallet-detail h2")).toHaveText("Two");
  release(); await expect(page.locator("#feedback")).toContainText("Wallet saved");
  await expect(page.locator("#wallet-detail h2")).toHaveText("Two");
  await page.getByRole("button",{name:"Remove from watched wallets"}).click();
  await expect(page.getByRole("status").filter({hasText:"List offline."})).toContainText("Last successful list read");
  await expect(page.getByRole("button",{name:"Two",exact:true})).toHaveCount(0);
  await page.getByRole("button",{name:"Three",exact:true}).click();
  await expect(page.locator("#wallet-detail h2")).toHaveText("Three");
});

for (const change of ["address","bookmark","removed"]) {
  test("returning viewer keeps the selected wallet and resolves a changed "+change, async({page})=>{
    const wallets=["Alder","Birch"].map((label,i)=>({
      id:"00000000-0000-4000-9000-00000000000"+(i+1),address:"0x"+String(i+1).repeat(40),label
    }));
    let available=wallets;
    const writes=[],reads=[];
    page.on("request",r=>{if(r.method()==="POST") writes.push(r.url())});
    await page.route("**/api/watched",r=>r.fulfill({json:{wallets:available}}));
    await page.route("**/api/watch-view?*",r=>{
      const id=new URL(r.request().url()).searchParams.get("id");
      reads.push(id);
      const wallet=available.find(w=>w.id===id);
      return r.fulfill({json:{...wallet,portfolio:{unavailable:true},positions:{unavailable:true}}});
    });
    await page.goto("/accounts");
    const detail=page.locator("#wallet-detail h2");
    await expect(detail).toHaveText("Alder");
    await page.getByRole("button",{name:"Birch",exact:true}).click();
    await expect(detail).toHaveText("Birch");
    await page.reload();
    await expect(detail).toHaveText("Birch");
    const browserData=await page.evaluate(()=>JSON.stringify([sessionStorage,localStorage]));
    expect(browserData).not.toContain("Birch");
    await page.getByRole("link",{name:"Operations",exact:true}).click();
    // Observe the mounted destination before accessing browser history.
    await expect(page.getByRole("link",{name:"Operations",exact:true})).toHaveAttribute("aria-current","page");
    await page.goBack();
    await expect(detail).toHaveText("Birch");
    available=[wallets[0]];
    if(change==="address") available.push({...wallets[1],address:"0x"+"9".repeat(40)});
    if(change==="bookmark") available.push({...wallets[1],id:"00000000-0000-4000-9000-000000000003"});
    await page.getByRole("link",{name:"Operations",exact:true}).click();
    // Observe the mounted destination before accessing browser history.
    await expect(page.getByRole("link",{name:"Operations",exact:true})).toHaveAttribute("aria-current","page");
    const before=reads.length;
    await page.goBack();
    await expect(page.locator("#feedback")).toContainText("previously viewed wallet");
    await expect(detail).toHaveText("Public account view");
    expect(reads.slice(before)).toEqual([]);
    await page.getByRole("button",{name:"Alder",exact:true}).click();
    await expect(detail).toHaveText("Alder");
    await page.reload();
    await expect(detail).toHaveText("Alder");
    expect(writes).toEqual([]);
  });
}
